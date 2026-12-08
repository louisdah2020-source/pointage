'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const webPush = require('web-push');
const { createSessionToken } = require('../lib/admin-auth');
const handler = require('../api/push-subscriptions');

const ADMIN_AUTH_SECRET = 'admin-auth-secret-for-push-tests-123456';
const IT_AUTH_SECRET = 'it-auth-secret-for-push-tests-123456789';
const VAPID_KEYS = webPush.generateVAPIDKeys();
const ENV_KEYS = [
  'ADMIN_PASSWORD',
  'ADMIN_AUTH_SECRET',
  'IT_PASSWORD',
  'IT_AUTH_SECRET',
  'SUPABASE_URL',
  'SUPABASE_SERVICE_ROLE_KEY',
  'PUSH_VAPID_PUBLIC_KEY',
  'PUSH_VAPID_PRIVATE_KEY',
  'PUSH_VAPID_SUBJECT'
];

function setEnvironment() {
  const previous = Object.fromEntries(ENV_KEYS.map(key => [key, process.env[key]]));
  process.env.ADMIN_PASSWORD = 'admin-password-for-tests';
  process.env.ADMIN_AUTH_SECRET = ADMIN_AUTH_SECRET;
  process.env.IT_PASSWORD = 'it-password-for-tests';
  process.env.IT_AUTH_SECRET = IT_AUTH_SECRET;
  process.env.SUPABASE_URL = 'https://supabase.example.com';
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'service-role-test-key';
  process.env.PUSH_VAPID_PUBLIC_KEY = VAPID_KEYS.publicKey;
  process.env.PUSH_VAPID_PRIVATE_KEY = VAPID_KEYS.privateKey;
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
    headers: {},
    body: null,
    setHeader(name, value) {
      this.headers[name] = value;
    },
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

function authorizedITHeaders() {
  const token = createSessionToken(IT_AUTH_SECRET, Date.now(), 'it');
  return {
    cookie: `pointage_it_session=${token}`,
    origin: 'https://pointage.example.com',
    host: 'pointage.example.com',
    'x-forwarded-proto': 'https'
  };
}

function serviceResponse(text = '', status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    text: async () => text
  };
}

test('requires an authenticated Admin or IT session', async () => {
  const restore = setEnvironment();
  const originalFetch = global.fetch;
  global.fetch = async () => {
    throw new Error('Unauthenticated requests must not access subscriptions');
  };

  try {
    const response = createResponse();
    await handler({ method: 'GET', headers: {}, query: {} }, response);
    assert.equal(response.statusCode, 401);
  } finally {
    global.fetch = originalFetch;
    restore();
  }
});

test('returns the public VAPID key to an authenticated IT session', async () => {
  const restore = setEnvironment();
  try {
    const response = createResponse();
    await handler({ method: 'GET', headers: authorizedITHeaders(), query: {} }, response);

    assert.equal(response.statusCode, 200);
    assert.equal(response.body.publicKey, VAPID_KEYS.publicKey);
    assert.equal(response.body.subscribed, false);
    assert.equal(response.headers['Cache-Control'], 'no-store');
  } finally {
    restore();
  }
});

test('stores an IT subscription using the server-derived role', async () => {
  const restore = setEnvironment();
  const originalFetch = global.fetch;
  let savedRow;
  global.fetch = async (input, options) => {
    const url = new URL(input);
    assert.equal(url.searchParams.get('on_conflict'), 'role,endpoint_hash');
    assert.equal(options.headers.Authorization, 'Bearer service-role-test-key');
    savedRow = JSON.parse(options.body)[0];
    return serviceResponse('', 201);
  };

  try {
    const response = createResponse();
    await handler({
      method: 'POST',
      headers: authorizedITHeaders(),
      body: {
        action: 'subscribe',
        subscription: {
          endpoint: 'https://fcm.googleapis.com/fcm/send/subscription-id',
          keys: { p256dh: 'public-key-value-123', auth: 'auth-key-value-123' }
        }
      }
    }, response);

    assert.equal(response.statusCode, 200);
    assert.equal(response.body.subscribed, true);
    assert.equal(savedRow.role, 'it');
    assert.equal(savedRow.endpoint_hash.length, 64);
  } finally {
    global.fetch = originalFetch;
    restore();
  }
});

test('rejects cross-origin subscription changes before database access', async () => {
  const restore = setEnvironment();
  const originalFetch = global.fetch;
  global.fetch = async () => {
    throw new Error('Cross-origin requests must not access subscriptions');
  };

  try {
    const headers = authorizedITHeaders();
    headers.origin = 'https://other.example.com';
    const response = createResponse();
    await handler({
      method: 'POST',
      headers,
      body: { action: 'unsubscribe', endpoint: 'https://fcm.googleapis.com/subscription' }
    }, response);
    assert.equal(response.statusCode, 403);
  } finally {
    global.fetch = originalFetch;
    restore();
  }
});
