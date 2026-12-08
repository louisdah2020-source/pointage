'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const { sendPushNotification } = require('../lib/push-notifications');

const CONFIG_KEYS = [
  'SUPABASE_URL',
  'SUPABASE_SERVICE_ROLE_KEY',
  'PUSH_VAPID_PUBLIC_KEY',
  'PUSH_VAPID_PRIVATE_KEY',
  'PUSH_VAPID_SUBJECT'
];

function setConfiguration() {
  const previous = Object.fromEntries(CONFIG_KEYS.map(key => [key, process.env[key]]));
  process.env.SUPABASE_URL = 'https://supabase.example.com';
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'service-role-test-key';
  process.env.PUSH_VAPID_PUBLIC_KEY = 'public-test-key';
  process.env.PUSH_VAPID_PRIVATE_KEY = 'private-test-key';
  process.env.PUSH_VAPID_SUBJECT = 'mailto:test@example.com';
  return () => {
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  };
}

function serviceResponse(body, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body
  };
}

test('sends generic ticket alerts only to the configured admin and IT subscriptions', async () => {
  const restore = setConfiguration();
  const sent = [];
  let rolesFilter;
  const webPush = {
    setVapidDetails: (subject, publicKey, privateKey) => {
      assert.equal(subject, 'mailto:test@example.com');
      assert.equal(publicKey, 'public-test-key');
      assert.equal(privateKey, 'private-test-key');
    },
    sendNotification: async (subscription, payload) => sent.push({
      endpoint: subscription.endpoint,
      payload: JSON.parse(payload)
    })
  };

  try {
    const result = await sendPushNotification('it_ticket', {
      webPush,
      fetch: async (input, options) => {
        assert.equal(options.headers.Authorization, 'Bearer service-role-test-key');
        rolesFilter = new URL(input).searchParams.get('role');
        return serviceResponse([
          { role: 'admin', endpoint_hash: 'a'.repeat(64), subscription: { endpoint: 'admin' } },
          { role: 'it', endpoint_hash: 'b'.repeat(64), subscription: { endpoint: 'it' } },
          { role: 'it', endpoint_hash: 'a'.repeat(64), subscription: { endpoint: 'admin' } }
        ]);
      }
    });

    assert.equal(rolesFilter, 'in.(admin,it)');
    assert.equal(result.status, 'sent');
    assert.equal(result.delivered, 2);
    assert.deepEqual(sent.map(item => item.payload.title), ['Nouveau ticket IT', 'Nouveau ticket IT']);
    assert.ok(sent.every(item => !JSON.stringify(item.payload).includes('Agent')));
  } finally {
    restore();
  }
});

test('sends ticket status updates to admin devices only', async () => {
  const restore = setConfiguration();
  let rolesFilter;
  const sent = [];
  try {
    const result = await sendPushNotification('it_ticket_updated', {
      webPush: {
        setVapidDetails() {},
        sendNotification: async (subscription, payload) => sent.push({
          endpoint: subscription.endpoint,
          payload: JSON.parse(payload)
        })
      },
      fetch: async input => {
        rolesFilter = new URL(input).searchParams.get('role');
        return serviceResponse([
          { role: 'admin', endpoint_hash: 'a'.repeat(64), subscription: { endpoint: 'admin' } },
          { role: 'it', endpoint_hash: 'b'.repeat(64), subscription: { endpoint: 'it' } }
        ]);
      }
    });

    assert.equal(rolesFilter, 'in.(admin)');
    assert.equal(result.delivered, 1);
    assert.deepEqual(sent.map(item => item.endpoint), ['admin']);
    assert.equal(sent[0].payload.title, 'Mise à jour d’un ticket IT');
  } finally {
    restore();
  }
});

test('removes expired push subscriptions after the provider rejects them', async () => {
  const restore = setConfiguration();
  const requests = [];
  const webPush = {
    setVapidDetails() {},
    sendNotification: async () => {
      const error = new Error('Subscription expired');
      error.statusCode = 410;
      throw error;
    }
  };

  try {
    const result = await sendPushNotification('leave_request', {
      webPush,
      fetch: async (input, options) => {
        const url = new URL(input);
        requests.push({ url, method: options && options.method });
        if (options && options.method === 'DELETE') return serviceResponse(null, 204);
        return serviceResponse([
          { role: 'admin', endpoint_hash: 'c'.repeat(64), subscription: { endpoint: 'expired' } }
        ]);
      }
    });

    assert.equal(result.status, 'no_subscribers');
    assert.equal(result.delivered, 0);
    assert.equal(requests.length, 2);
    assert.equal(requests[0].url.searchParams.get('role'), 'in.(admin)');
    assert.equal(requests[1].method, 'DELETE');
    assert.equal(requests[1].url.searchParams.get('endpoint_hash'), `eq.${'c'.repeat(64)}`);
  } finally {
    restore();
  }
});

test('reports missing server configuration instead of attempting delivery', async () => {
  const restore = setConfiguration();
  delete process.env.PUSH_VAPID_PRIVATE_KEY;
  let fetchCalled = false;

  try {
    const result = await sendPushNotification('leave_request', {
      fetch: async () => {
        fetchCalled = true;
        throw new Error('Push delivery must not run without VAPID configuration');
      }
    });
    assert.equal(result.status, 'not_configured');
    assert.deepEqual(result.missing, ['PUSH_VAPID_PRIVATE_KEY']);
    assert.equal(fetchCalled, false);
  } finally {
    restore();
  }
});
