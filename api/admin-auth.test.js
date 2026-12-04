'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const login = require('./admin-login');
const logout = require('./admin-logout');
const deletePointage = require('./delete-pointage');
const { COOKIE_NAME, createSessionToken, isAdminRequest, verifySessionToken } = require('../lib/admin-auth');

const ADMIN_AUTH_SECRET = 'test-session-signing-secret-that-is-long-enough';
const ADMIN_EMAIL = 'admin@example.com';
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
  process.env.ADMIN_AUTH_SECRET = ADMIN_AUTH_SECRET;
  process.env.SUPABASE_URL = 'https://example.supabase.co';
  process.env.SUPABASE_ANON_KEY = 'test-anon-key';
  process.env.ADMIN_EMAILS = ADMIN_EMAIL;
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'test-service-role-key';
}

function mockGoogleUser(email = ADMIN_EMAIL, provider = 'google') {
  return async (url, options) => {
    assert.match(String(url), /\/auth\/v1\/user$/);
    assert.equal(options.headers.apikey, process.env.SUPABASE_ANON_KEY);
    assert.match(options.headers.Authorization, /^Bearer google-access-token$/);
    return {
      ok: true,
      json: async () => ({
        email,
        app_metadata: { provider },
        identities: [{ provider }]
      })
    };
  };
}

test('Google admin login issues a secure session cookie and logout clears it', async () => {
  setAdminEnvironment();
  const originalFetch = global.fetch;
  global.fetch = mockGoogleUser();

  try {
    const loginResponse = createResponse();
    await login({
      method: 'POST',
      headers: REQUEST_HEADERS,
      body: { access_token: 'google-access-token' }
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
  } finally {
    global.fetch = originalFetch;
  }
});

test('Google admin login rejects unapproved accounts and non-Google providers', async () => {
  setAdminEnvironment();
  const originalFetch = global.fetch;

  try {
    global.fetch = mockGoogleUser('other@example.com');
    const unapprovedResponse = createResponse();
    await login({
      method: 'POST',
      headers: REQUEST_HEADERS,
      body: { access_token: 'google-access-token' }
    }, unapprovedResponse);
    assert.equal(unapprovedResponse.statusCode, 403);

    global.fetch = mockGoogleUser(ADMIN_EMAIL, 'github');
    const nonGoogleResponse = createResponse();
    await login({
      method: 'POST',
      headers: REQUEST_HEADERS,
      body: { access_token: 'google-access-token' }
    }, nonGoogleResponse);
    assert.equal(nonGoogleResponse.statusCode, 403);
  } finally {
    global.fetch = originalFetch;
  }
});

test('Google admin login rejects invalid and cross-origin requests', async () => {
  setAdminEnvironment();
  const originalFetch = global.fetch;
  global.fetch = async () => {
    throw new Error('fetch must not be called for invalid requests');
  };

  try {
    const missingTokenResponse = createResponse();
    await login({
      method: 'POST',
      headers: REQUEST_HEADERS,
      body: {}
    }, missingTokenResponse);
    assert.equal(missingTokenResponse.statusCode, 400);

    const crossOriginResponse = createResponse();
    await login({
      method: 'POST',
      headers: { ...REQUEST_HEADERS, origin: 'https://attacker.example' },
      body: { access_token: 'google-access-token' }
    }, crossOriginResponse);
    assert.equal(crossOriginResponse.statusCode, 403);
  } finally {
    global.fetch = originalFetch;
  }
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
  global.fetch = async (url, options) => {
    assert.match(String(url), /\/rest\/v1\/pointages\?id=eq\./);
    assert.equal(options.method, 'DELETE');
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
  } finally {
    global.fetch = originalFetch;
  }
});
