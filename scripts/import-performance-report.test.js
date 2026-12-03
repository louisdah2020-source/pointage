'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const ExcelJS = require('exceljs');
const { normalizeAgentName, parsePerformanceWorkbook } = require('./import-performance-report');

test('normalizes report names regardless of order, accents, and MED suffix', () => {
  assert.equal(
    normalizeAgentName('KOUAKOU Romain Gustave - MED'),
    normalizeAgentName('Romain Gustave Kouakou')
  );
});

test('parses monthly and weekly sheets without treating the TA name column as a metric', async () => {
  const workbook = new ExcelJS.Workbook();
  const monthlyRows = [
    ['REPORTING AGENTS — GENEROSITY 2026/11/02 → 2026/11/24'],
    ['Filter'],
    ['TA', 'HEURES de Briefs', 'CU', 'MT DON'],
    ['KOUAKOU Romain Gustave - MED', 6.25, 214, 70],
    ['TOTAL', 6.25, 214, 70]
  ];
  const weeklyRows = [
    ['REPORTING AGENTS — GENEROSITY 2026/11/02 → 2026/11/07'],
    ['Filter'],
    ['TA', 'HEURES de Briefs', 'CU', 'MT DON'],
    ['KOUAKOU Romain Gustave - MED', 5.5, 106, 70]
  ];
  workbook.addWorksheet('Recap Mois').addRows(monthlyRows);
  workbook.addWorksheet('S45').addRows(weeklyRows);

  const records = await parsePerformanceWorkbook(await workbook.xlsx.writeBuffer(), 'report.xlsx', 'APF');

  assert.equal(records.length, 2);
  assert.equal(records[0].campaign, 'APF');
  assert.equal(records[0].agent_key, 'GUSTAVE KOUAKOU ROMAIN');
  assert.equal(records[0].period_start, '2026-11-02');
  assert.equal(records[0].metrics.CU, 214);
  assert.equal(Object.hasOwn(records[0].metrics, 'TA'), false);
  assert.equal(records[1].source_sheet, 'S45');
  assert.equal(records[1].period_end, '2026-11-07');
});

test('infers a weekly period from the monthly recap when a weekly tab has no date range', async () => {
  const workbook = new ExcelJS.Workbook();
  workbook.addWorksheet('Recap Mois').addRows([
    ['REPORTING AGENTS 01/12/2026 au 31/12/2026'],
    ['Filter'],
    ['TA', 'CU'],
    ['KOUAKOU Romain Gustave - MED', 214]
  ]);
  workbook.addWorksheet('S49').addRows([
    ['Semaine 49'],
    ['Filter'],
    ['TA', 'CU'],
    ['KOUAKOU Romain Gustave - MED', 52]
  ]);

  const records = await parsePerformanceWorkbook(await workbook.xlsx.writeBuffer(), 'report.xlsx', 'UNADEV');
  const weeklyReport = records.find(record => record.source_sheet === 'S49');

  assert.ok(weeklyReport);
  assert.equal(weeklyReport.period_start, '2026-11-30');
  assert.equal(weeklyReport.period_end, '2026-12-06');
  assert.equal(weeklyReport.metrics.CU, 52);
});

test('ignores weekly rows that say there is no data for the period', async () => {
  const workbook = new ExcelJS.Workbook();
  workbook.addWorksheet('Recap Mois').addRows([
    ['REPORTING AGENTS 2026/12/02 → 2026/12/31'],
    ['Filter'],
    ['TA', 'HEURES de Panne', 'CU'],
    ['KOUAME Emmanuel - MED', null, 33]
  ]);
  workbook.addWorksheet('S50').addRows([
    ['REPORTING AGENTS 2026/12/07 → 2026/12/12'],
    ['Filter'],
    ['TA', 'HEURES de Panne', 'CU'],
    ['Aucune donnée pour cette période', 'Aucune donnée pour cette période', 'Aucune donnée pour cette période']
  ]);

  const records = await parsePerformanceWorkbook(await workbook.xlsx.writeBuffer(), 'report.xlsx', 'UNADEV');

  assert.equal(records.length, 1);
  assert.equal(records[0].source_sheet, 'Recap Mois');
  assert.equal(records[0].metrics.CU, 33);
});

test('reports the exact Excel cell and offending value for non-numeric metrics', async () => {
  const workbook = new ExcelJS.Workbook();
  workbook.addWorksheet('Recap Mois').addRows([
    ['REPORTING AGENTS 2026/12/02 → 2026/12/31'],
    ['Filter'],
    ['TA', 'HEURES de Panne'],
    ['KOUAME Emmanuel - MED', 'à vérifier']
  ]);

  await assert.rejects(
    parsePerformanceWorkbook(await workbook.xlsx.writeBuffer(), 'report.xlsx', 'UNADEV'),
    /cellule B4, indicateur « HEURES de Panne » \(valeur reçue : « à vérifier »\)/
  );
});
