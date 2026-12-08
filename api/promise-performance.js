'use strict';

const { normalizeAgentName } = require('../scripts/import-performance-report');

const PERFORMANCE_AGENT_ALIASES = {
  'GUSTAVE KOUAKOU': ['GUSTAVE KOUAKOU ROMAIN'],
  'OUFFOUE RAISSA': ['EDWIGE MARIE OUFFOUE'],
  'AGNIFUL AMICHIA EDITH': ['AMICHIA EDITH'],
  'FETE SANDRA': ['BETTY FETE'],
  'DEBORA GBAZERE GUEHIBO ROXANE': ['DEBORA GBAZERE GUEHIBO'],
  'DOH LOU OCTAVIE': ['DOH LOU OCTAVI'],
  'DJEJDJE MEL': ['CEDRIC DAVID DJEDJE MEL'],
  'EMMANUEL KOUAME PAUL': ['EMMANUEL KOUAME'],
  'ABO ANDRE YVES': ['ABO YVES'],
  'DAVID DRIN GUY N': ['DRIN GUY N']
};

function getAgentKeys(name) {
  const key = normalizeAgentName(name);
  return [key, ...(PERFORMANCE_AGENT_ALIASES[key] || []).map(normalizeAgentName)];
}

function getPromiseRate(report) {
  const metric = Object.entries(report.metrics || {}).find(([label]) =>
    String(label).trim().toLocaleUpperCase('fr-FR') === 'TX PROMESSE'
  );
  if (!metric || metric[1] === null || metric[1] === '') return null;
  const rate = typeof metric[1] === 'number'
    ? metric[1]
    : Number(String(metric[1]).trim().replace(',', '.'));
  return Number.isFinite(rate) ? rate : null;
}

function latestReportSnapshot(reports, currentMonth) {
  const currentMonthReports = reports.filter(report =>
    String(report.period_end || '').startsWith(currentMonth)
  );
  const currentMonthRecaps = currentMonthReports.filter(report =>
    String(report.source_sheet || '').trim().toLowerCase() === 'recap mois'
  );
  const monthlyRecaps = reports.filter(report =>
    String(report.source_sheet || '').trim().toLowerCase() === 'recap mois'
  );
  const candidates = currentMonthRecaps.length
    ? currentMonthRecaps
    : (currentMonthReports.length
      ? currentMonthReports
      : (monthlyRecaps.length ? monthlyRecaps : reports));
  const latestImport = candidates.reduce((latest, report) =>
    String(report.imported_at || '') > latest ? String(report.imported_at) : latest, '');

  if (latestImport) {
    return candidates.filter(report => String(report.imported_at || '') === latestImport);
  }

  const latestPeriod = candidates.reduce((latest, report) =>
    String(report.period_end || '') > latest ? String(report.period_end) : latest, '');
  return candidates.filter(report => String(report.period_end || '') === latestPeriod);
}

function findLowPromisePerformanceAgents(agents, reports, currentMonth) {
  const campaignSnapshots = new Map();
  for (const campaign of new Set(reports.map(report => report.campaign || 'UNADEV'))) {
    const snapshot = latestReportSnapshot(
      reports.filter(report => (report.campaign || 'UNADEV') === campaign),
      currentMonth
    ).map(report => {
      const rate = getPromiseRate(report);
      return rate === null ? null : { ...report, rate };
    }).filter(Boolean);
    campaignSnapshots.set(campaign, snapshot);
  }

  const alerts = [];

  for (const agent of agents.filter(item => item.is_active !== false && !item.date_sortie)) {
    const keys = getAgentKeys(agent.name);
    for (const [campaign, snapshot] of campaignSnapshots) {
      const report = snapshot.find(item => keys.includes(item.agent_key));
      if (!report || report.rate > 2.8) continue;

      const isRed = report.rate < 2.01;
      alerts.push({
        name: agent.name,
        campaign,
        rate: report.rate,
        period_end: report.period_end,
        level: isRed ? 'RED' : 'ORANGE',
        message: isRed
          ? 'Vos statistiques sont sous le seuil de 2,01. Merci de vous mobiliser pour les faire progresser.'
          : "Vous n'êtes pas loin de l'objectif, vous pouvez y arriver !"
      });
    }
  }

  return alerts.sort((left, right) =>
    left.rate - right.rate ||
    left.campaign.localeCompare(right.campaign) ||
    left.name.localeCompare(right.name)
  );
}

module.exports = { findLowPromisePerformanceAgents };
