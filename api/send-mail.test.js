'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const handler = require('./send-mail');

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

function setMailEnvironment() {
  process.env.MAIL_ENDPOINT_URL = 'https://mail.example.com/send_mail.php';
  process.env.MAIL_ENDPOINT_TOKEN = 'a-secure-test-token-with-at-least-32-chars';
}

test('rejects invalid mail payloads before contacting the PHP service', async () => {
  setMailEnvironment();
  const originalFetch = global.fetch;
  global.fetch = async () => {
    throw new Error('fetch must not be called for an invalid payload');
  };

  try {
    const response = createResponse();
    await handler({
      method: 'POST',
      headers: { origin: 'https://pointage.example.com', host: 'pointage.example.com' },
      body: { name: '', time: '10:00' }
    }, response);
    assert.equal(response.statusCode, 400);
  } finally {
    global.fetch = originalFetch;
  }
});

test('forwards valid alerts with fixed recipients and server-only authorization', async () => {
  setMailEnvironment();
  const originalFetch = global.fetch;
  let request;
  global.fetch = async (url, options) => {
    request = { url: String(url), options };
    return { ok: true, status: 200, json: async () => ({ success: true }) };
  };

  try {
    const response = createResponse();
    await handler({
      method: 'POST',
      headers: { origin: 'https://pointage.example.com', host: 'pointage.example.com' },
      body: {
        name: 'Agent Test',
        time: '10:10',
        statusType: 'RETARD',
        recipients: ['attacker@example.com']
      }
    }, response);

    const forwarded = JSON.parse(request.options.body);
    assert.equal(response.statusCode, 200);
    assert.equal(forwarded.recipients.includes('attacker@example.com'), false);
    assert.equal(forwarded.recipients.length, 3);
    assert.equal(request.options.headers.Authorization, `Bearer ${process.env.MAIL_ENDPOINT_TOKEN}`);
  } finally {
    global.fetch = originalFetch;
  }
});

test('rejects cross-origin calls before contacting the PHP service', async () => {
  setMailEnvironment();
  const originalFetch = global.fetch;
  global.fetch = async () => {
    throw new Error('fetch must not be called for a cross-origin request');
  };

  try {
    const response = createResponse();
    await handler({
      method: 'POST',
      headers: { origin: 'https://attacker.example', host: 'pointage.example.com' },
      body: { name: 'Agent Test', time: '10:10', statusType: 'RETARD' }
    }, response);
    assert.equal(response.statusCode, 403);
  } finally {
    global.fetch = originalFetch;
  }
});
