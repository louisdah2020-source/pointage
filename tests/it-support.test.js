'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const handler = require('../api/it-support');
const login = require('../api/admin-login');
const logout = require('../api/admin-logout');
const {
  COOKIE_NAME,
  IT_COOKIE_NAME,
  createSessionToken,
  isAdminRequest,
  isITRequest
} = require('../lib/admin-auth');

const IT_PASSWORD = 'a-strong-it-password';
const IT_AUTH_SECRET = 'test-it-session-signing-secret-that-is-long-enough';
const ADMIN_AUTH_SECRET = 'test-admin-session-signing-secret-that-is-long-enough';
const REQUEST_HEADERS = {
  origin: 'https://pointage.example.com',
  host: 'pointage.example.com',
  'x-forwarded-proto': 'https'
};
const DEVICE_ID = 'DEV-abcdefghijklmno123456789';

function createResponse() {
  return {
    statusCode: null,
    body: null,
    headers: {},
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(body) {
      this.body = body;
      return this;
    },
    setHeader(name, value) {
      this.headers[name] = value;
    }
  };
}

function setEnvironment() {
  process.env.IT_PASSWORD = IT_PASSWORD;
  process.env.IT_AUTH_SECRET = IT_AUTH_SECRET;
  process.env.ADMIN_PASSWORD = 'a-strong-admin-password';
  process.env.ADMIN_AUTH_SECRET = ADMIN_AUTH_SECRET;
  process.env.SUPABASE_URL = 'https://example.supabase.co';
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'test-service-role-key';
}

function serviceResponse(data, ok = true) {
  return { ok, status: ok ? 200 : 500, text: async () => JSON.stringify(data) };
}

test('IT login issues a distinct session that cannot access the administrator role', async () => {
  setEnvironment();
  const response = createResponse();
  await login({
    method: 'POST',
    headers: REQUEST_HEADERS,
    body: { password: IT_PASSWORD, role: 'it' }
  }, response);

  assert.equal(response.statusCode, 200);
  const token = response.headers['Set-Cookie'].match(new RegExp(`${IT_COOKIE_NAME}=([^;]+)`))[1];
  const request = { headers: { cookie: `${IT_COOKIE_NAME}=${token}` } };
  assert.equal(isITRequest(request), true);
  assert.equal(isAdminRequest(request), false);
});

test('IT logout expires only the IT session cookie', async () => {
  const response = createResponse();
  await logout({
    method: 'POST',
    headers: REQUEST_HEADERS,
    body: { role: 'it' }
  }, response);

  assert.equal(response.statusCode, 200);
  assert.match(response.headers['Set-Cookie'], new RegExp(`^${IT_COOKIE_NAME}=;`));
  assert.match(response.headers['Set-Cookie'], /Max-Age=0/);
});

test('IT dashboard requires the IT session and returns the latest pointage per browser', async () => {
  setEnvironment();
  const originalFetch = global.fetch;
  const requests = [];
  global.fetch = async input => {
    const url = new URL(String(input));
    requests.push(url.pathname);
    if (url.pathname.endsWith('/pointages')) {
      assert.equal(url.searchParams.get('order'), 'id.desc');
      assert.equal(url.searchParams.get('select').includes('created_at'), false);
      return serviceResponse([
        { id: 'latest-id', name: 'Agent A', date: '01/02/2026', iso_date: '2026-02-01', status: 'PRESENT', device_id: DEVICE_ID, ip_address: '203.0.113.1' },
        { id: 'older-id', name: 'Agent A', date: '31/01/2026', iso_date: '2026-01-31', status: 'RETARD', device_id: DEVICE_ID, ip_address: '203.0.113.1' }
      ]);
    }
    if (url.pathname.endsWith('/it_devices')) {
      return serviceResponse([{ device_id: DEVICE_ID, status: 'EN_REPARATION', updated_at: '2026-02-01T11:00:00Z' }]);
    }
    if (url.pathname.endsWith('/it_support_tickets')) return serviceResponse([]);
    throw new Error(`Unexpected Supabase request: ${url.pathname}`);
  };

  try {
    const adminToken = createSessionToken(ADMIN_AUTH_SECRET);
    const forbidden = createResponse();
    await handler({
      method: 'GET',
      headers: { cookie: `${COOKIE_NAME}=${adminToken}` }
    }, forbidden);
    assert.equal(forbidden.statusCode, 401);
    assert.equal(requests.length, 0);

    const itToken = createSessionToken(IT_AUTH_SECRET, Date.now(), 'it');
    const response = createResponse();
    await handler({
      method: 'GET',
      headers: { cookie: `${IT_COOKIE_NAME}=${itToken}` }
    }, response);
    assert.equal(response.statusCode, 200);
    assert.equal(response.body.devices.length, 1);
    assert.equal(response.body.devices[0].latest_pointage.id, 'latest-id');
    assert.equal(response.body.devices[0].status, 'EN_REPARATION');
  } finally {
    global.fetch = originalFetch;
  }
});

test('agents can create a validated ticket tied to their latest pointage on this browser', async () => {
  setEnvironment();
  const originalFetch = global.fetch;
  const inserted = [];
  let pointageNameFilter;
  global.fetch = async (input, options) => {
    const url = new URL(String(input));
    if (url.pathname.endsWith('/agents')) return serviceResponse([{ name: 'Agent A' }]);
    if (url.pathname.endsWith('/pointages')) {
      assert.equal(url.searchParams.get('order'), 'id.desc');
      pointageNameFilter = url.searchParams.get('name');
      return serviceResponse([{ id: 987654 }]);
    }
    if (url.pathname.endsWith('/it_support_tickets')) {
      inserted.push(JSON.parse(options.body)[0]);
      return serviceResponse([{ id: 'ticket-id' }]);
    }
    throw new Error(`Unexpected Supabase request: ${url.pathname}`);
  };

  try {
    const response = createResponse();
    await handler({
      method: 'POST',
      headers: REQUEST_HEADERS,
      body: {
        action: 'create_ticket',
        agent_name: 'agent a',
        device_id: DEVICE_ID,
        subject: 'Connexion impossible',
        description: 'Le poste ne se connecte plus au réseau.'
      }
    }, response);
    assert.equal(response.statusCode, 201);
    assert.equal(inserted[0].pointage_id, '987654');
    assert.equal(inserted[0].device_id, DEVICE_ID);
    assert.equal(inserted[0].agent_name, 'Agent A');
    assert.equal(pointageNameFilter, 'eq.\"Agent A\"');
  } finally {
    global.fetch = originalFetch;
  }
});

test('ticket creation rejects cross-origin requests before querying Supabase', async () => {
  setEnvironment();
  const originalFetch = global.fetch;
  global.fetch = async () => {
    throw new Error('Supabase must not be called for a cross-origin request');
  };

  try {
    const response = createResponse();
    await handler({
      method: 'POST',
      headers: { ...REQUEST_HEADERS, origin: 'https://attacker.example' },
      body: { action: 'create_ticket' }
    }, response);
    assert.equal(response.statusCode, 403);
  } finally {
    global.fetch = originalFetch;
  }
});

test('ticket and device status updates require the IT session and validate status values', async () => {
  setEnvironment();
  const originalFetch = global.fetch;
  const changes = [];
  global.fetch = async (input, options) => {
    const url = new URL(String(input));
    changes.push({ path: url.pathname, method: options.method, body: JSON.parse(options.body) });
    return serviceResponse(options.method === 'PATCH' ? [{ id: '123e4567-e89b-12d3-a456-426614174000' }] : null);
  };

  try {
    const update = {
      action: 'update_device',
      device_id: DEVICE_ID,
      status: 'EN_PANNE'
    };
    const adminToken = createSessionToken(ADMIN_AUTH_SECRET);
    const forbidden = createResponse();
    await handler({
      method: 'POST',
      headers: { ...REQUEST_HEADERS, cookie: `${COOKIE_NAME}=${adminToken}` },
      body: update
    }, forbidden);
    assert.equal(forbidden.statusCode, 401);
    assert.equal(changes.length, 0);

    const itToken = createSessionToken(IT_AUTH_SECRET, Date.now(), 'it');
    const response = createResponse();
    await handler({
      method: 'POST',
      headers: { ...REQUEST_HEADERS, cookie: `${IT_COOKIE_NAME}=${itToken}` },
      body: update
    }, response);
    assert.equal(response.statusCode, 200);
    assert.equal(changes[0].body[0].status, 'EN_PANNE');

    const ticketResponse = createResponse();
    await handler({
      method: 'POST',
      headers: { ...REQUEST_HEADERS, cookie: `${IT_COOKIE_NAME}=${itToken}` },
      body: {
        action: 'update_ticket',
        id: '123e4567-e89b-12d3-a456-426614174000',
        status: 'EN_COURS'
      }
    }, ticketResponse);
    assert.equal(ticketResponse.statusCode, 200);
    assert.equal(changes[1].body.status, 'EN_COURS');

    const invalid = createResponse();
    await handler({
      method: 'POST',
      headers: { ...REQUEST_HEADERS, cookie: `${IT_COOKIE_NAME}=${itToken}` },
      body: { ...update, status: 'UNKNOWN' }
    }, invalid);
    assert.equal(invalid.statusCode, 400);
    assert.equal(changes.length, 2);
  } finally {
    global.fetch = originalFetch;
  }
});
