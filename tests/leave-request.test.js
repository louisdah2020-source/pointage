'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const webPush = require('web-push');
const handler = require('../api/leave-request');

function setEnvironment() {
  const keys = [
    'SUPABASE_URL',
    'SUPABASE_ANON_KEY',
    'SUPABASE_SERVICE_ROLE_KEY',
    'PUSH_VAPID_PUBLIC_KEY',
    'PUSH_VAPID_PRIVATE_KEY',
    'PUSH_VAPID_SUBJECT'
  ];
  const previous = Object.fromEntries(keys.map(key => [key, process.env[key]]));
  process.env.SUPABASE_URL = 'https://supabase.example.com';
  process.env.SUPABASE_ANON_KEY = 'anon-test-key';
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'service-role-test-key';
  const vapid = webPush.generateVAPIDKeys();
  process.env.PUSH_VAPID_PUBLIC_KEY = vapid.publicKey;
  process.env.PUSH_VAPID_PRIVATE_KEY = vapid.privateKey;
  process.env.PUSH_VAPID_SUBJECT = 'mailto:test@example.com';
  return () => {
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  };
}

function createResponse() {
  return {
    statusCode: null,
    body: null,
    setHeader() {},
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

function serviceResponse(body, status = 200) {
  const text = JSON.stringify(body);
  return {
    ok: status >= 200 && status < 300,
    status,
    text: async () => text,
    json: async () => body
  };
}

const requestHeaders = {
  origin: 'https://pointage.example.com',
  host: 'pointage.example.com',
  'x-forwarded-proto': 'https'
};

test('records a valid leave request and reports when no admin device is subscribed', async () => {
  const restore = setEnvironment();
  const originalFetch = global.fetch;
  const paths = [];
  global.fetch = async (input, options) => {
    const url = new URL(input);
    paths.push(url.pathname);
    if (url.pathname.endsWith('/agents')) return serviceResponse([{ name: 'Agent A' }]);
    if (url.pathname.endsWith('/managers')) return serviceResponse([]);
    if (url.pathname.endsWith('/demandes_conges')) {
      assert.equal(options.method, 'POST');
      assert.equal(options.headers.Authorization, 'Bearer anon-test-key');
      return serviceResponse([{ id: 'leave-id', statut: 'EN ATTENTE' }], 201);
    }
    if (url.pathname.endsWith('/push_subscriptions')) return serviceResponse([]);
    throw new Error(`Unexpected request: ${url.pathname}`);
  };

  try {
    const response = createResponse();
    await handler({
      method: 'POST',
      headers: requestHeaders,
      body: {
        agent_name: 'Agent A',
        type: 'CONGE',
        date_debut: '2026-12-10',
        date_fin: '2026-12-12',
        motif: 'Raison de la demande'
      }
    }, response);

    assert.equal(response.statusCode, 201);
    assert.equal(response.body.success, true);
    assert.equal(response.body.notification.status, 'no_subscribers');
    assert.ok(paths.some(path => path.endsWith('/demandes_conges')));
  } finally {
    global.fetch = originalFetch;
    restore();
  }
});

test('rejects invalid date ranges before writing a leave request', async () => {
  const restore = setEnvironment();
  const originalFetch = global.fetch;
  global.fetch = async () => {
    throw new Error('Invalid requests must not access Supabase');
  };

  try {
    const response = createResponse();
    await handler({
      method: 'POST',
      headers: requestHeaders,
      body: {
        agent_name: 'Agent A',
        type: 'CONGE',
        date_debut: '2026-12-13',
        date_fin: '2026-12-12',
        motif: 'Raison de la demande'
      }
    }, response);
    assert.equal(response.statusCode, 400);
  } finally {
    global.fetch = originalFetch;
    restore();
  }
});
