'use strict';

const webPush = require('web-push');

const PUSH_EVENTS = {
  it_ticket: {
    roles: ['admin', 'it'],
    title: 'Nouveau ticket IT',
    body: 'Un nouveau ticket attend l’équipe IT.'
  },
  it_ticket_updated: {
    roles: ['admin'],
    title: 'Mise à jour d’un ticket IT',
    body: 'Le statut d’un ticket IT a été mis à jour.'
  },
  leave_request: {
    roles: ['admin'],
    title: 'Nouvelle demande de congé',
    body: 'Une demande de congé ou permission attend une décision.'
  }
};

function getPushConfiguration() {
  return {
    supabaseUrl: process.env.SUPABASE_URL,
    serviceRoleKey: process.env.SUPABASE_SERVICE_ROLE_KEY,
    publicKey: process.env.PUSH_VAPID_PUBLIC_KEY,
    privateKey: process.env.PUSH_VAPID_PRIVATE_KEY,
    subject: process.env.PUSH_VAPID_SUBJECT
  };
}

function getMissingConfiguration(config) {
  return Object.entries({
    SUPABASE_URL: config.supabaseUrl,
    SUPABASE_SERVICE_ROLE_KEY: config.serviceRoleKey,
    PUSH_VAPID_PUBLIC_KEY: config.publicKey,
    PUSH_VAPID_PRIVATE_KEY: config.privateKey,
    PUSH_VAPID_SUBJECT: config.subject
  }).filter(([, value]) => !value).map(([name]) => name);
}

function configureWebPush(config, webPushClient = webPush) {
  webPushClient.setVapidDetails(config.subject, config.publicKey, config.privateKey);
}

async function requestSubscriptions(config, roles, fetchImpl) {
  const url = new URL('/rest/v1/push_subscriptions', config.supabaseUrl);
  url.searchParams.set('select', 'role,endpoint_hash,subscription');
  url.searchParams.set('role', `in.(${roles.join(',')})`);

  const response = await fetchImpl(url, {
    headers: {
      apikey: config.serviceRoleKey,
      Authorization: `Bearer ${config.serviceRoleKey}`
    }
  });
  if (!response.ok) {
    throw new Error(`Lecture des abonnements push refusée (${response.status}).`);
  }

  const subscriptions = await response.json();
  if (!Array.isArray(subscriptions)) {
    throw new Error('Réponse invalide pour les abonnements push.');
  }
  return subscriptions;
}

async function removeExpiredSubscription(config, subscription, fetchImpl) {
  const url = new URL('/rest/v1/push_subscriptions', config.supabaseUrl);
  url.searchParams.set('endpoint_hash', `eq.${subscription.endpoint_hash}`);

  const response = await fetchImpl(url, {
    method: 'DELETE',
    headers: {
      apikey: config.serviceRoleKey,
      Authorization: `Bearer ${config.serviceRoleKey}`
    }
  });
  if (!response.ok) {
    throw new Error(`Suppression de l’abonnement push expiré refusée (${response.status}).`);
  }
}

async function sendPushNotification(eventName, dependencies = {}) {
  const event = PUSH_EVENTS[eventName];
  if (!event) throw new Error('Type de notification push invalide.');

  const config = getPushConfiguration();
  const missing = getMissingConfiguration(config);
  if (missing.length) {
    return { status: 'not_configured', delivered: 0, failed: 0, missing };
  }

  const fetchImpl = dependencies.fetch || fetch;
  const webPushClient = dependencies.webPush || webPush;
  configureWebPush(config, webPushClient);

  const subscriptions = await requestSubscriptions(config, event.roles, fetchImpl);
  const uniqueSubscriptions = Array.from(
    new Map(subscriptions
      .filter(subscription => event.roles.includes(subscription.role))
      .map(subscription => [subscription.endpoint_hash, subscription])).values()
  );
  let delivered = 0;
  let failed = 0;

  await Promise.all(uniqueSubscriptions.map(async subscription => {
    try {
      await webPushClient.sendNotification(subscription.subscription, JSON.stringify({
        title: event.title,
        body: event.body,
        url: '/'
      }));
      delivered++;
    } catch (error) {
      if (error.statusCode === 404 || error.statusCode === 410) {
        try {
          await removeExpiredSubscription(config, subscription, fetchImpl);
        } catch (removeError) {
          console.error('Impossible de supprimer un abonnement push expiré :', removeError);
        }
        return;
      }

      failed++;
      console.error(`Échec d’une notification push (${eventName}) :`, error);
    }
  }));

  return {
    status: failed ? (delivered ? 'partial' : 'failed') : (delivered ? 'sent' : 'no_subscribers'),
    delivered,
    failed
  };
}

module.exports = {
  getMissingConfiguration,
  getPushConfiguration,
  configureWebPush,
  sendPushNotification
};
