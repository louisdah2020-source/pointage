'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const login = require('../api/admin-login');
const logout = require('../api/admin-logout');
const deletePointage = require('../api/delete-pointage');
const { COOKIE_NAME, createSessionToken, isAdminRequest, verifySessionToken } = require('../lib/admin-auth');

const ADMIN_AUTH_SECRET = 'test-session-signing-secret-that-is-long-enough';
const ADMIN_PASSWORD = 'a-strong-administrator-password';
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
    json(body) {
      this.body = body;
      return this;
    },
    setHeader(name, value) {
      this.headers[name] = value;
    }
  };
}

function setAdminEnvironment() {
  process.env.ADMIN_PASSWORD = ADMIN_PASSWORD;
  process.env.ADMIN_AUTH_SECRET = ADMIN_AUTH_SECRET;
  process.env.SUPABASE_URL = 'https://example.supabase.co';
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'test-service-role-key';
}

test('admin login issues a secure session cookie and logout clears it', async () => {
  setAdminEnvironment();
  const loginResponse = createResponse();
  await login({
    method: 'POST',
    headers: REQUEST_HEADERS,
    body: { password: ADMIN_PASSWORD }
  }, loginResponse);

  assert.equal(loginResponse.statusCode, 200);
  assert.match(loginResponse.headers['Set-Cookie'], /HttpOnly; SameSite=Strict; Path=\/; Max-Age=28800; Secure/);
  const token = loginResponse.headers['Set-Cookie'].match(new RegExp(`${COOKIE_NAME}=([^;]+)`))[1];
  assert.equal(isAdminRequest({
    headers: { cookie: `${COOKIE_NAME}=${token}` }
  }), true);

  const logoutResponse = createResponse();
  await logout({ method: 'POST', headers: REQUEST_HEADERS }, logoutResponse);
  assert.equal(logoutResponse.statusCode, 200);
  assert.match(logoutResponse.headers['Set-Cookie'], /Max-Age=0; Secure/);
});

test('admin login rejects an incorrect password, missing password, and cross-origin request', async () => {
  setAdminEnvironment();
  const incorrectPasswordResponse = createResponse();
  await login({
    method: 'POST',
    headers: REQUEST_HEADERS,
    body: { password: 'wrong-password' }
  }, incorrectPasswordResponse);
  assert.equal(incorrectPasswordResponse.statusCode, 401);

  const missingPasswordResponse = createResponse();
  await login({
    method: 'POST',
    headers: REQUEST_HEADERS,
    body: {}
  }, missingPasswordResponse);
  assert.equal(missingPasswordResponse.statusCode, 401);

  const crossOriginResponse = createResponse();
  await login({
    method: 'POST',
    headers: { ...REQUEST_HEADERS, origin: 'https://attacker.example' },
    body: { password: ADMIN_PASSWORD }
  }, crossOriginResponse);
  assert.equal(crossOriginResponse.statusCode, 403);
});

test('admin login does not accept the shorter manager password as server configuration', async () => {
  process.env.ADMIN_PASSWORD = 'MANAGER123';
  process.env.ADMIN_AUTH_SECRET = ADMIN_AUTH_SECRET;

  const response = createResponse();
  await login({
    method: 'POST',
    headers: REQUEST_HEADERS,
    body: { password: 'MANAGER123' }
  }, response);
  assert.equal(response.statusCode, 503);
});

test('session tokens reject tampering and expiration', () => {
  const now = Date.now();
  const token = createSessionToken(ADMIN_AUTH_SECRET, now);
  assert.equal(verifySessionToken(token, ADMIN_AUTH_SECRET, now), true);
  assert.equal(verifySessionToken(`${token}x`, ADMIN_AUTH_SECRET, now), false);
  assert.equal(verifySessionToken(token, ADMIN_AUTH_SECRET, now + 8 * 60 * 60 * 1000), false);
});

test('pointage deletion requires an admin session and then deletes the requested row', async () => {
  setAdminEnvironment();
  const originalFetch = global.fetch;
  const requestedIds = [];
  global.fetch = async (url, options) => {
    const requestUrl = new URL(String(url));
    assert.equal(requestUrl.pathname, '/rest/v1/pointages');
    assert.equal(options.method, 'DELETE');
    requestedIds.push(requestUrl.searchParams.get('id'));
    return { ok: true, status: 200, json: async () => [{ id: '123e4567-e89b-12d3-a456-426614174000' }] };
  };

  try {
    const unauthorizedResponse = createResponse();
    await deletePointage({
      method: 'POST',
      headers: REQUEST_HEADERS,
      body: { id: '123e4567-e89b-12d3-a456-426614174000' }
    }, unauthorizedResponse);
    assert.equal(unauthorizedResponse.statusCode, 401);

    const token = createSessionToken(ADMIN_AUTH_SECRET);
    const response = createResponse();
    await deletePointage({
      method: 'POST',
      headers: {
        ...REQUEST_HEADERS,
        cookie: `${COOKIE_NAME}=${token}`
      },
      body: { id: '123e4567-e89b-12d3-a456-426614174000' }
    }, response);
    assert.equal(response.statusCode, 200);
    assert.deepEqual(response.body, { success: true });

    const numericResponse = createResponse();
    await deletePointage({
      method: 'POST',
      headers: {
        ...REQUEST_HEADERS,
        cookie: `${COOKIE_NAME}=${token}`
      },
      body: { id: '123' }
    }, numericResponse);
    assert.equal(numericResponse.statusCode, 200);
    assert.deepEqual(requestedIds, [
      'eq.123e4567-e89b-12d3-a456-426614174000',
      'eq.123'
    ]);

    const invalidIdResponse = createResponse();
    await deletePointage({
      method: 'POST',
      headers: {
        ...REQUEST_HEADERS,
        cookie: `${COOKIE_NAME}=${token}`
      },
      body: { id: '123&name=eq.other' }
    }, invalidIdResponse);
    assert.equal(invalidIdResponse.statusCode, 400);
    assert.equal(requestedIds.length, 2);
  } finally {
    global.fetch = originalFetch;
  }
});
