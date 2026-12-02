'use strict';

const path = require('node:path');
const ExcelJS = require('exceljs');

const REPORT_TABLE = 'monthly_performance_reports';
const DEFAULT_BUCKET = 'performance-reports';
const DEFAULT_OBJECT = 'reporting-mensuel.xlsx';
const DEFAULT_CAMPAIGN = 'UNADEV';
const CAMPAIGNS = ['UNADEV', 'APF'];
const PAGE_SIZE = 100;

function normalizeAgentName(value) {
  return String(value)
    .replace(/\s*-\s*MED\s*$/i, '')
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, ' ')
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .sort()
    .join(' ');
}

function parseIsoDate(year, month, day, sheetName) {
  const date = `${year}-${month}-${day}`;
  const parsed = new Date(`${date}T00:00:00Z`);
  if (Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== date) {
    throw new Error(`Date de période invalide dans la feuille « ${sheetName} ».`);
  }
  return date;
}

function getExcelCellValue(cell) {
  const value = cell.value;
  if (value && typeof value === 'object') {
    if (Object.hasOwn(value, 'result')) return value.result;
    if (Array.isArray(value.richText)) return value.richText.map(part => part.text).join('');
  }
  return value;
}

async function parsePerformanceWorkbook(buffer, sourceFile, campaign = DEFAULT_CAMPAIGN) {
  if (!CAMPAIGNS.includes(campaign)) {
    throw new Error('Campagne invalide.');
  }

  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(buffer);
  const sheetNames = workbook.worksheets.map(sheet => sheet.name).filter(name =>
    name.trim().toLowerCase() === 'recap mois' || /^s\d+$/i.test(name.trim())
  );
  if (!sheetNames.some(name => name.trim().toLowerCase() === 'recap mois')) {
    throw new Error('La feuille « Recap Mois » est introuvable.');
  }

  const records = [];
  for (const sheetName of sheetNames) {
    const sheet = workbook.getWorksheet(sheetName);
    const titleCell = sheet.getCell(1, 1);
    const title = String(titleCell.text || getExcelCellValue(titleCell) || '');
    const period = title.match(/(\d{4})\/(\d{2})\/(\d{2})\s*(?:→|->|–|-)\s*(\d{4})\/(\d{2})\/(\d{2})/);
    if (!period) {
      throw new Error(`Impossible de lire la période dans la feuille « ${sheetName} ».`);
    }

    const periodStart = parseIsoDate(period[1], period[2], period[3], sheetName);
    const periodEnd = parseIsoDate(period[4], period[5], period[6], sheetName);
    if (periodStart > periodEnd) {
      throw new Error(`La période est inversée dans la feuille « ${sheetName} ».`);
    }

    const headers = [];
    for (let columnIndex = 1; columnIndex <= sheet.columnCount; columnIndex++) {
      headers.push(String(getExcelCellValue(sheet.getCell(3, columnIndex)) || '').trim());
    }
    if (!headers[0]) {
      throw new Error(`Les en-têtes sont absents dans la feuille « ${sheetName} ».`);
    }

    for (let rowIndex = 4; rowIndex <= sheet.rowCount; rowIndex++) {
      const row = sheet.getRow(rowIndex);
      const agentName = String(getExcelCellValue(row.getCell(1)) || '').trim();
      if (!agentName || agentName.toUpperCase() === 'TOTAL') continue;

      const metrics = {};
      for (let columnIndex = 2; columnIndex <= headers.length; columnIndex++) {
        const label = headers[columnIndex - 1];
        const value = getExcelCellValue(row.getCell(columnIndex));
        if (!label || value === null || value === '') continue;

        const numericValue = typeof value === 'number' ? value : Number(String(value).replace(',', '.'));
        if (!Number.isFinite(numericValue)) {
          throw new Error(`Valeur non numérique dans « ${sheetName} », ligne ${rowIndex + 1}, indicateur « ${label} ».`);
        }
        metrics[label] = numericValue;
      }

      if (Object.keys(metrics).length === 0) continue;
      records.push({
        campaign,
        agent_name: agentName,
        agent_key: normalizeAgentName(agentName),
        source_sheet: sheetName,
        period_start: periodStart,
        period_end: periodEnd,
        period_label: `${periodStart} au ${periodEnd}`,
        metrics,
        source_file: sourceFile
      });
    }
  }

  if (records.length === 0) {
    throw new Error('Aucune ligne d’agent exploitable n’a été trouvée dans le classeur.');
  }
  return records;
}

function getRequiredEnvironment(name) {
  const value = process.env[name];
  if (!value) throw new Error(`La variable ${name} doit être configurée dans les secrets GitHub Actions.`);
  return value;
}

async function fetchPrivateWorkbook(supabaseUrl, serviceKey, bucket, objectPath) {
  const encodedPath = objectPath.split('/').map(encodeURIComponent).join('/');
  const url = `${supabaseUrl.replace(/\/+$/, '')}/storage/v1/object/${encodeURIComponent(bucket)}/${encodedPath}`;
  const response = await fetch(url, {
    headers: {
      apikey: serviceKey,
      Authorization: `Bearer ${serviceKey}`
    },
    signal: AbortSignal.timeout(30000)
  });
  if (!response.ok) {
    throw new Error(`Téléchargement du classeur depuis Supabase Storage refusé (${response.status}).`);
  }
  return Buffer.from(await response.arrayBuffer());
}

async function upsertReports(supabaseUrl, serviceKey, records) {
  const url = new URL(`${supabaseUrl.replace(/\/+$/, '')}/rest/v1/${REPORT_TABLE}`);
  url.searchParams.set('on_conflict', 'campaign,agent_key,source_sheet,period_start,period_end');

  for (let offset = 0; offset < records.length; offset += PAGE_SIZE) {
    const batch = records.slice(offset, offset + PAGE_SIZE).map(record => ({
      ...record,
      imported_at: new Date().toISOString()
    }));
    const response = await fetch(url, {
      method: 'POST',
      headers: {
        apikey: serviceKey,
        Authorization: `Bearer ${serviceKey}`,
        'Content-Type': 'application/json',
        Prefer: 'resolution=merge-duplicates,return=minimal'
      },
      body: JSON.stringify(batch),
      signal: AbortSignal.timeout(30000)
    });
    if (!response.ok) {
      const detail = (await response.text()).slice(0, 1000);
      throw new Error(`Écriture Supabase refusée (${response.status}) : ${detail}`);
    }
  }
}

async function main() {
  const supabaseUrl = getRequiredEnvironment('SUPABASE_URL');
  const serviceKey = getRequiredEnvironment('SUPABASE_SERVICE_ROLE_KEY');
  const bucket = process.env.PERFORMANCE_REPORTS_BUCKET || DEFAULT_BUCKET;
  const objectPath = process.env.PERFORMANCE_REPORTS_OBJECT || DEFAULT_OBJECT;
  const campaign = process.env.PERFORMANCE_REPORTS_CAMPAIGN || DEFAULT_CAMPAIGN;
  const sourceFile = path.posix.basename(objectPath);

  const buffer = await fetchPrivateWorkbook(supabaseUrl, serviceKey, bucket, objectPath);
  const records = await parsePerformanceWorkbook(buffer, sourceFile, campaign);
  await upsertReports(supabaseUrl, serviceKey, records);
  console.log(`Reporting synchronisé : ${records.length} lignes depuis ${bucket}/${objectPath}.`);
}

if (require.main === module) {
  main().catch(error => {
    console.error(`Échec de la synchronisation du reporting : ${error.message}`);
    process.exitCode = 1;
  });
}

module.exports = { normalizeAgentName, parsePerformanceWorkbook, upsertReports };
