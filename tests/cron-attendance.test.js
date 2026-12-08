'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const handler = require('../api/cron-attendance');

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

function setEnvironment() {
  process.env.CRON_SECRET = 'test-cron-secret';
  process.env.SUPABASE_URL = 'https://supabase.example.com';
  process.env.SUPABASE_ANON_KEY = 'test-anon-key';
  process.env.RESEND_API_KEY = 're_test_api_key';
  process.env.MAIL_FROM = 'Pointage <notifications@mediayab.com>';
}

test('scheduled TX Promise report sends low active-agent rates to the configured recipients', async () => {
  setEnvironment();
  const month = new Date().toISOString().slice(0, 7);
  const originalFetch = global.fetch;
  let mailPayload;
  global.fetch = async (input, options) => {
    const url = new URL(input);
    if (url.pathname.endsWith('/rest/v1/agents')) {
      return {
        ok: true,
        json: async () => [
          { name: 'Agent Rouge', is_active: true, date_sortie: null },
          { name: 'Agent Conforme', is_active: true, date_sortie: null },
          { name: 'Agent Sorti', is_active: true, date_sortie: '2026-01-01' }
        ]
      };
    }
    if (url.pathname.endsWith('/rest/v1/monthly_performance_reports')) {
      return {
        ok: true,
        json: async () => [
          {
            campaign: 'APF',
            agent_name: 'Agent Rouge',
            agent_key: 'AGENT ROUGE',
            source_sheet: 'Recap Mois',
            period_end: `${month}-01`,
            imported_at: new Date().toISOString(),
            metrics: { 'TX Promesse': 1.95 }
          },
          {
            campaign: 'APF',
            agent_name: 'Agent Conforme',
            agent_key: 'AGENT CONFORME',
            source_sheet: 'Recap Mois',
            period_end: `${month}-01`,
            imported_at: new Date().toISOString(),
            metrics: { 'TX Promesse': 3.1 }
          },
          {
            campaign: 'APF',
            agent_name: 'Agent Sorti',
            agent_key: 'AGENT SORTI',
            source_sheet: 'Recap Mois',
            period_end: `${month}-01`,
            imported_at: new Date().toISOString(),
            metrics: { 'TX Promesse': 1.8 }
          }
        ]
      };
    }

    assert.equal(url.hostname, 'api.resend.com');
    mailPayload = JSON.parse(options.body);
    assert.equal(options.headers.Authorization, `Bearer ${process.env.RESEND_API_KEY}`);
    return { ok: true, status: 200, json: async () => ({ id: 'email_test_id' }) };
  };

  try {
    const response = createResponse();
    await handler({
      method: 'GET',
      headers: { authorization: `Bearer ${process.env.CRON_SECRET}`, host: 'pointage.example.com' },
      query: { type: 'performance' },
      url: '/api/cron-attendance?type=performance'
    }, response);

    assert.equal(response.statusCode, 200);
    assert.equal(response.body.sent, true);
    assert.equal(response.body.count, 1);
    assert.equal(mailPayload.to.length, 3);
    assert.match(mailPayload.subject, /Alerte TX Promesse/);
    assert.match(mailPayload.html, /Agent Rouge/);
    assert.match(mailPayload.html, /ROUGE/);
  } finally {
    global.fetch = originalFetch;
  }
});

test('does not send a TX Promise email when no active agent is under the limit', async () => {
  setEnvironment();
  const originalFetch = global.fetch;
  global.fetch = async input => {
    const url = new URL(input);
    if (url.pathname.endsWith('/rest/v1/agents')) {
      return { ok: true, json: async () => [] };
    }
    if (url.pathname.endsWith('/rest/v1/monthly_performance_reports')) {
      return { ok: true, json: async () => [] };
    }
    throw new Error('Resend must not be called when there are no alerts');
  };

  try {
    const response = createResponse();
    await handler({
      method: 'GET',
      headers: { authorization: `Bearer ${process.env.CRON_SECRET}`, host: 'pointage.example.com' },
      query: { type: 'performance' },
      url: '/api/cron-attendance?type=performance'
    }, response);

    assert.equal(response.statusCode, 200);
    assert.equal(response.body.sent, false);
    assert.equal(response.body.count, 0);
  } finally {
    global.fetch = originalFetch;
  }
});

test('falls back to pointage ID ordering when the database has no created_at column', async () => {
  setEnvironment();
  const originalFetch = global.fetch;
  const pointageOrders = [];
  let mailPayload;
  global.fetch = async (input, options) => {
    const url = new URL(input);
    if (url.pathname.endsWith('/rest/v1/agents')) {
      return {
        ok: true,
        json: async () => [{ name: 'Agent Test', is_active: true, date_sortie: null }]
      };
    }
    if (url.pathname.endsWith('/rest/v1/pointages')) {
      pointageOrders.push(url.searchParams.get('order'));
      if (pointageOrders.length === 1) {
        return {
          ok: false,
          status: 400,
          json: async () => ({
            code: '42703',
            message: 'column pointages.created_at does not exist'
          })
        };
      }
      return { ok: true, json: async () => [] };
    }

    assert.equal(url.hostname, 'api.resend.com');
    mailPayload = JSON.parse(options.body);
    return { ok: true, status: 200, json: async () => ({ id: 'email_test_id' }) };
  };

  try {
    const response = createResponse();
    await handler({
      method: 'GET',
      headers: { authorization: `Bearer ${process.env.CRON_SECRET}`, host: 'pointage.example.com' },
      query: { type: 'check' },
      url: '/api/cron-attendance?type=check'
    }, response);

    assert.equal(response.statusCode, 200);
    assert.deepEqual(pointageOrders, ['created_at.desc,id.desc', 'id.desc']);
    assert.match(mailPayload.html, /Agent Test/);
  } finally {
    global.fetch = originalFetch;
  }
});
