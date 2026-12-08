'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const handler = require('../api/send-mail');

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
  process.env.RESEND_API_KEY = 're_test_api_key';
  process.env.MAIL_FROM = 'Pointage <notifications@mediayab.com>';
}

test('rejects invalid mail payloads before contacting Resend', async () => {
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

test('sends valid alerts through Resend with fixed recipients and server-only authorization', async () => {
  setMailEnvironment();
  const originalFetch = global.fetch;
  let request;
  global.fetch = async (url, options) => {
    request = { url: String(url), options };
    return { ok: true, status: 200, json: async () => ({ id: 'email_test_id' }) };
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
    assert.equal(request.url, 'https://api.resend.com/emails');
    assert.equal(forwarded.to.includes('attacker@example.com'), false);
    assert.equal(forwarded.to.length, 3);
    assert.equal(forwarded.from, process.env.MAIL_FROM);
    assert.equal(request.options.headers.Authorization, `Bearer ${process.env.RESEND_API_KEY}`);
    assert.match(forwarded.html, /Agent Test/);
    assert.equal(response.body.id, 'email_test_id');
  } finally {
    global.fetch = originalFetch;
  }
});

test('rejects cross-origin calls before contacting Resend', async () => {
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

test('reports missing Resend configuration without attempting delivery', async () => {
  delete process.env.RESEND_API_KEY;
  delete process.env.MAIL_FROM;
  const originalFetch = global.fetch;
  const originalConsoleError = console.error;
  global.fetch = async () => {
    throw new Error('fetch must not be called without Resend configuration');
  };
  console.error = () => {};

  try {
    const response = createResponse();
    await handler({
      method: 'POST',
      headers: { origin: 'https://pointage.example.com', host: 'pointage.example.com' },
      body: { name: 'Agent Test', time: '10:10', statusType: 'RETARD' }
    }, response);
    assert.equal(response.statusCode, 503);
    assert.match(response.body.error, /RESEND_API_KEY/);
  } finally {
    global.fetch = originalFetch;
    console.error = originalConsoleError;
  }
});
