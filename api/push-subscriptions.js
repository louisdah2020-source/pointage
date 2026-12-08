'use strict';

const crypto = require('node:crypto');
const {
  configureWebPush,
  getMissingConfiguration,
  getPushConfiguration
} = require('../lib/push-notifications');
const {
  isAdminRequest,
  isITRequest,
  isSameOriginRequest
} = require('../lib/admin-auth');

function getRole(request) {
  if (isAdminRequest(request)) return 'admin';
  if (isITRequest(request)) return 'it';
  return null;
}

function validEndpoint(value) {
  if (typeof value !== 'string' || value.length > 2048) return false;
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && !url.username && !url.password;
  } catch {
    return false;
  }
}

function validSubscription(value) {
  return value && typeof value === 'object' &&
    validEndpoint(value.endpoint) &&
    value.keys && typeof value.keys === 'object' &&
    typeof value.keys.p256dh === 'string' &&
    /^[A-Za-z0-9+/_=-]{8,256}$/.test(value.keys.p256dh) &&
    typeof value.keys.auth === 'string' &&
    /^[A-Za-z0-9+/_=-]{8,128}$/.test(value.keys.auth);
}

function endpointHash(endpoint) {
  return crypto.createHash('sha256').update(endpoint).digest('hex');
}

async function databaseRequest(config, url, options = {}) {
  const response = await fetch(url, {
    ...options,
    headers: {
      apikey: config.serviceRoleKey,
      Authorization: `Bearer ${config.serviceRoleKey}`,
      ...(options.body ? { 'Content-Type': 'application/json' } : {}),
      ...(options.headers || {})
    }
  });
  if (!response.ok) {
    throw new Error(`Écriture des abonnements push refusée (${response.status}).`);
  }
  const text = await response.text();
  return text ? JSON.parse(text) : null;
}

module.exports = async function handler(request, response) {
  response.setHeader('Cache-Control', 'no-store');
  if (!['GET', 'POST'].includes(request.method)) {
    response.setHeader('Allow', 'GET, POST');
    return response.status(405).json({ error: 'Méthode non autorisée.' });
  }

  const role = getRole(request);
  if (!role) {
    return response.status(401).json({ error: 'Connexion administrateur ou IT requise.' });
  }

  const config = getPushConfiguration();
  const missing = getMissingConfiguration(config);
  if (missing.length) {
    return response.status(503).json({
      error: 'Les notifications push ne sont pas configurées sur le serveur.',
      missing
    });
  }
  try {
    configureWebPush(config);
  } catch (error) {
    console.error('Configuration VAPID invalide :', error);
    return response.status(503).json({ error: 'Les clés de notification push sont invalides.' });
  }

  if (request.method === 'GET') {
    const endpoint = request.query && request.query.endpoint;
    let subscribed = false;
    let registered = false;
    if (endpoint !== undefined) {
      if (!validEndpoint(endpoint)) {
        return response.status(400).json({ error: 'Abonnement push invalide.' });
      }
      const url = new URL('/rest/v1/push_subscriptions', config.supabaseUrl);
      url.searchParams.set('select', 'role');
      url.searchParams.set('endpoint_hash', `eq.${endpointHash(endpoint)}`);
      try {
        const rows = await databaseRequest(config, url);
        registered = Array.isArray(rows) && rows.length > 0;
        subscribed = registered && rows.some(row => row.role === role);
      } catch (error) {
        console.error('Échec de la vérification d’un abonnement push :', error);
        return response.status(502).json({ error: 'Impossible de vérifier l’abonnement push.' });
      }
    }
    return response.status(200).json({ publicKey: config.publicKey, subscribed, registered });
  }

  if (!isSameOriginRequest(request)) {
    return response.status(403).json({ error: 'Origine de la requête non autorisée.' });
  }

  const body = request.body && typeof request.body === 'object' ? request.body : {};
  if (body.action === 'subscribe') {
    if (!validSubscription(body.subscription)) {
      return response.status(400).json({ error: 'Abonnement push invalide.' });
    }

    const subscription = body.subscription;
    const url = new URL('/rest/v1/push_subscriptions', config.supabaseUrl);
    url.searchParams.set('on_conflict', 'role,endpoint_hash');
    try {
      await databaseRequest(config, url, {
        method: 'POST',
        headers: { Prefer: 'resolution=merge-duplicates,return=minimal' },
        body: JSON.stringify([{
          role,
          endpoint_hash: endpointHash(subscription.endpoint),
          endpoint: subscription.endpoint,
          subscription,
          updated_at: new Date().toISOString()
        }])
      });
    } catch (error) {
      console.error('Échec de l’enregistrement d’un abonnement push :', error);
      return response.status(502).json({ error: 'Impossible d’enregistrer l’abonnement push.' });
    }
    return response.status(200).json({ success: true, subscribed: true });
  }

  if (body.action === 'unsubscribe') {
    if (!validEndpoint(body.endpoint)) {
      return response.status(400).json({ error: 'Abonnement push invalide.' });
    }
    const hash = endpointHash(body.endpoint);
    const url = new URL('/rest/v1/push_subscriptions', config.supabaseUrl);
    url.searchParams.set('role', `eq.${role}`);
    url.searchParams.set('endpoint_hash', `eq.${hash}`);
    try {
      await databaseRequest(config, url, { method: 'DELETE' });

      const remainingUrl = new URL('/rest/v1/push_subscriptions', config.supabaseUrl);
      remainingUrl.searchParams.set('select', 'role');
      remainingUrl.searchParams.set('endpoint_hash', `eq.${hash}`);
      const remaining = await databaseRequest(config, remainingUrl);
      return response.status(200).json({
        success: true,
        subscribed: false,
        unsubscribeClient: !Array.isArray(remaining) || remaining.length === 0
      });
    } catch (error) {
      console.error('Échec de la suppression d’un abonnement push :', error);
      return response.status(502).json({ error: 'Impossible de supprimer l’abonnement push.' });
    }
  }

  return response.status(400).json({ error: 'Action de notification invalide.' });
};
