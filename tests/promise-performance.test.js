'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const { findLowPromisePerformanceAgents } = require('../api/promise-performance');

function agent(name, overrides = {}) {
  return { name, is_active: true, date_sortie: null, ...overrides };
}

function report(agentName, rate, overrides = {}) {
  return {
    agent_key: require('../scripts/import-performance-report').normalizeAgentName(agentName),
    agent_name: agentName,
    campaign: 'APF',
    source_sheet: 'Recap Mois',
    period_end: '2026-12-01',
    imported_at: '2026-12-02T10:00:00Z',
    metrics: { 'TX Promesse': rate },
    ...overrides
  };
}

test('categorizes rates at the red and orange thresholds and excludes higher rates', () => {
  const agents = [
    agent('Agent Rouge'),
    agent('Agent Seuil'),
    agent('Agent Maximum'),
    agent('Agent Conforme')
  ];
  const reports = [
    report('Agent Rouge', 2.00),
    report('Agent Seuil', 2.01),
    report('Agent Maximum', 2.80),
    report('Agent Conforme', 2.81)
  ];

  const alerts = findLowPromisePerformanceAgents(agents, reports, '2026-12');

  assert.deepEqual(alerts.map(item => [item.name, item.level]), [
    ['Agent Rouge', 'RED'],
    ['Agent Seuil', 'ORANGE'],
    ['Agent Maximum', 'ORANGE']
  ]);
});

test('prefers the current-month recap and skips inactive agents', () => {
  const agents = [
    agent('Agent Actif'),
    agent('Agent Inactif', { is_active: false }),
    agent('Agent Sorti', { date_sortie: '2026-11-30' })
  ];
  const reports = [
    report('Agent Actif', 2.9, {
      source_sheet: 'S49',
      period_end: '2026-12-07'
    }),
    report('Agent Actif', 2.0, {
      source_sheet: 'Recap Mois',
      period_end: '2026-12-01',
      imported_at: '2026-12-02T10:00:00Z'
    }),
    report('Agent Inactif', 1.5),
    report('Agent Sorti', 1.4)
  ];

  const alerts = findLowPromisePerformanceAgents(agents, reports, '2026-12');

  assert.equal(alerts.length, 1);
  assert.equal(alerts[0].name, 'Agent Actif');
  assert.equal(alerts[0].rate, 2.0);
});

test('uses only the latest imported recap snapshot and ignores stale agents', () => {
  const agents = [agent('Agent Actuel'), agent('Agent Absent du dernier fichier')];
  const reports = [
    report('Agent Actuel', 2.6, {
      period_end: '2026-12-07',
      imported_at: '2026-12-08T09:54:23.966Z'
    }),
    report('Agent Actuel', 1.8, {
      period_end: '2026-12-31',
      imported_at: '2026-12-07T09:01:34.508Z'
    }),
    report('Agent Absent du dernier fichier', 1.9, {
      period_end: '2026-12-31',
      imported_at: '2026-12-07T09:01:34.508Z'
    })
  ];

  const alerts = findLowPromisePerformanceAgents(agents, reports, '2026-12');

  assert.deepEqual(alerts.map(item => [item.name, item.rate]), [['Agent Actuel', 2.6]]);
});

test('matches the supported agent-name aliases', () => {
  const alerts = findLowPromisePerformanceAgents(
    [agent('GUSTAVE KOUAKOU')],
    [report('GUSTAVE KOUAKOU ROMAIN', 1.9)],
    '2026-12'
  );

  assert.equal(alerts.length, 1);
  assert.equal(alerts[0].level, 'RED');
});
