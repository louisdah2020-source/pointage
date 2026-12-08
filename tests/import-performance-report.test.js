'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const ExcelJS = require('exceljs');
const handler = require('../api/import-performance-report');

function createResponse() {
  return {
    statusCode: null,
    body: null,
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(body) {
      this.body = body;
      return this;
    }
  };
}

function setUploadEnvironment() {
  process.env.PERFORMANCE_UPLOAD_PASSWORD = 'a-strong-test-password';
  process.env.SUPABASE_URL = 'https://example.supabase.co';
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'test-service-role-key';
}

test('rejects an incorrect upload password before making network requests', async () => {
  setUploadEnvironment();
  const originalFetch = global.fetch;
  global.fetch = async () => {
    throw new Error('fetch must not be called for an invalid password');
  };

  try {
    const response = createResponse();
    await handler({ method: 'POST', body: { password: 'wrong-password' } }, response);
    assert.equal(response.statusCode, 401);
  } finally {
    global.fetch = originalFetch;
  }
});

test('rejects an unknown campaign before making network requests', async () => {
  setUploadEnvironment();
  const originalFetch = global.fetch;
  global.fetch = async () => {
    throw new Error('fetch must not be called for an invalid campaign');
  };

  try {
    const response = createResponse();
    await handler({
      method: 'POST',
      body: {
        password: process.env.PERFORMANCE_UPLOAD_PASSWORD,
        campaign: 'AUTRE',
        fileName: 'report.xlsx',
        fileBase64: 'c2FtcGxl'
      }
    }, response);
    assert.equal(response.statusCode, 400);
  } finally {
    global.fetch = originalFetch;
  }
});

test('stores and imports a valid workbook through the protected endpoint', async () => {
  setUploadEnvironment();
  const workbook = new ExcelJS.Workbook();
  workbook.addWorksheet('Recap Mois').addRows([
    ['REPORTING AGENTS 2026/11/02 → 2026/11/24'],
    ['Filter'],
    ['TA', 'CU'],
    ['KOUAKOU Romain Gustave - MED', 214],
    ['Agent Autre - MED', 100]
  ]);
  const fileBase64 = Buffer.from(await workbook.xlsx.writeBuffer()).toString('base64');
  const originalFetch = global.fetch;
  const requests = [];
  global.fetch = async (url, options) => {
    requests.push({ url: String(url), options });
    return { ok: true, status: 201, text: async () => '' };
  };

  try {
    const response = createResponse();
    await handler({
      method: 'POST',
      body: {
        password: process.env.PERFORMANCE_UPLOAD_PASSWORD,
        campaign: 'APF',
        fileName: 'reporting-mensuel.xlsx',
        fileBase64
      }
    }, response);

    assert.equal(response.statusCode, 200);
    assert.equal(response.body.imported, 2);
    assert.equal(requests.length, 2);
    assert.match(requests[0].url, /storage\/v1\/object\/performance-reports\/reports\/APF\/[a-f0-9-]+-reporting-mensuel\.xlsx$/);
    assert.match(requests[1].url, /rest\/v1\/monthly_performance_reports/);
    const importedRecords = JSON.parse(requests[1].options.body);
    assert.equal(importedRecords[0].campaign, 'APF');
    assert.equal(importedRecords[0].imported_at, importedRecords[1].imported_at);
    assert.match(requests[1].url, /on_conflict=campaign%2Cagent_key%2Csource_sheet%2Cperiod_start%2Cperiod_end/);
  } finally {
    global.fetch = originalFetch;
  }
});
