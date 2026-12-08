'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const handler = require('../api/cron-attendance');
const { COOKIE_NAME, createSessionToken } = require('../lib/admin-auth');

const ADMIN_AUTH_SECRET = 'test-session-signing-secret-that-is-long-enough';
const REQUEST_HEADERS = {
  origin: 'https://pointage.example.com',
  host: 'pointage.example.com',
  'x-forwarded-proto': 'https'
};

function createResponse() {
  return {
    statusCode: null,
    body: null,
    headers: {},
    status(code) {
      this.statusCode = code;
      return this;
    },
    setHeader(name, value) {
      this.headers[name] = value;
    },
    json(body) {
      this.body = body;
      return this;
    }
  };
}

function setEnvironment() {
  process.env.ADMIN_PASSWORD = 'a-strong-administrator-password';
  process.env.ADMIN_AUTH_SECRET = ADMIN_AUTH_SECRET;
  process.env.SUPABASE_URL = 'https://supabase.example.com';
  process.env.SUPABASE_ANON_KEY = 'test-anon-key';
  process.env.RESEND_API_KEY = 're_test_api_key';
  process.env.MAIL_FROM = 'Pointage <notifications@mediayab.com>';
}

function adminHeaders() {
  const token = createSessionToken(ADMIN_AUTH_SECRET);
  return {
    ...REQUEST_HEADERS,
    cookie: `${COOKIE_NAME}=${token}`
  };
}

test('manual scheduled reports require an authenticated same-origin admin session', async () => {
  setEnvironment();
  const originalFetch = global.fetch;
  global.fetch = async () => {
    throw new Error('fetch must not run for unauthorized requests');
  };

  try {
    const unauthorizedResponse = createResponse();
    await handler({ method: 'POST', headers: REQUEST_HEADERS, body: {} }, unauthorizedResponse);
    assert.equal(unauthorizedResponse.statusCode, 401);

    const crossOriginResponse = createResponse();
    await handler({
      method: 'POST',
      headers: { ...adminHeaders(), origin: 'https://attacker.example' },
      body: {}
    }, crossOriginResponse);
    assert.equal(crossOriginResponse.statusCode, 403);
  } finally {
    global.fetch = originalFetch;
  }
});

test('manual send delivers the attendance and statistics reports through Resend', async () => {
  setEnvironment();
  const originalFetch = global.fetch;
  const sentEmails = [];
  global.fetch = async (input, options) => {
    const url = new URL(String(input));
    if (url.pathname.endsWith('/rest/v1/agents')) {
      return {
        ok: true,
        json: async () => [{ name: 'Agent Test', is_active: true, date_sortie: null }]
      };
    }
    if (url.pathname.endsWith('/rest/v1/pointages')) {
      return {
        ok: true,
        json: async () => [{
          name: 'Agent Test',
          arrivee: '10:10',
          depart: null,
          total: null,
          status: 'RETARD'
        }]
      };
    }
    if (url.pathname.endsWith('/rest/v1/monthly_performance_reports')) {
      const month = new Date().toISOString().slice(0, 7);
      return {
        ok: true,
        json: async () => [{
          campaign: 'APF',
          agent_name: 'Agent Test',
          agent_key: 'AGENT TEST',
          source_sheet: 'Recap Mois',
          period_end: `${month}-01`,
          imported_at: new Date().toISOString(),
          metrics: { 'TX Promesse': 1.95 }
        }]
      };
    }

    assert.equal(url.href, 'https://api.resend.com/emails');
    assert.equal(options.headers.Authorization, `Bearer ${process.env.RESEND_API_KEY}`);
    sentEmails.push(JSON.parse(options.body));
    return { ok: true, status: 200, json: async () => ({ id: `test_email_${sentEmails.length}` }) };
  };

  try {
    const response = createResponse();
    await handler({
      method: 'POST',
      headers: adminHeaders(),
      body: {}
    }, response);

    assert.equal(response.statusCode, 200);
    assert.equal(response.body.success, true);
    assert.deepEqual(response.body.results.map(result => result.type), ['check', 'performance']);
    assert.deepEqual(sentEmails.map(email => email.subject.includes('Bilan des retards')), [true, false]);
    assert.match(sentEmails[0].html, /EN RETARD/);
    assert.match(sentEmails[1].html, /Agent Test/);
    assert.match(sentEmails[1].html, /ROUGE/);
  } finally {
    global.fetch = originalFetch;
  }
});
