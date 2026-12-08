'use strict';

const { sendPushNotification } = require('../lib/push-notifications');
const { isSameOriginRequest } = require('../lib/admin-auth');

function getDatabaseConfig() {
  const url = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_ANON_KEY;
  if (!url || !key) return null;
  return { url: url.replace(/\/+$/, ''), key };
}

async function databaseRequest(config, table, params = {}, options = {}) {
  const url = new URL(`/rest/v1/${table}`, config.url);
  for (const [name, value] of Object.entries(params)) url.searchParams.set(name, value);

  const response = await fetch(url, {
    ...options,
    headers: {
      apikey: config.key,
      Authorization: `Bearer ${config.key}`,
      ...(options.body ? { 'Content-Type': 'application/json' } : {}),
      ...(options.headers || {})
    }
  });
  if (!response.ok) {
    throw new Error(`Supabase a refusé la demande de congé (${response.status}).`);
  }
  const text = await response.text();
  return text ? JSON.parse(text) : null;
}

function isValidDate(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

async function notifyAdministrators() {
  try {
    const result = await sendPushNotification('leave_request');
    return { status: result.status, delivered: result.delivered };
  } catch (error) {
    console.error('Échec de la notification push de congé :', error);
    return { status: 'failed', delivered: 0, failed: 1 };
  }
}

module.exports = async function handler(request, response) {
  response.setHeader('Cache-Control', 'no-store');
  if (request.method !== 'POST') {
    response.setHeader('Allow', 'POST');
    return response.status(405).json({ error: 'Méthode non autorisée.' });
  }
  if (!isSameOriginRequest(request)) {
    return response.status(403).json({ error: 'Origine de la requête non autorisée.' });
  }

  const config = getDatabaseConfig();
  if (!config) {
    return response.status(503).json({ error: 'Le service de demandes est indisponible.' });
  }

  const body = request.body && typeof request.body === 'object' ? request.body : {};
  const agentName = typeof body.agent_name === 'string' ? body.agent_name.trim() : '';
  const type = body.type;
  const start = body.date_debut;
  const end = body.date_fin;
  const reason = typeof body.motif === 'string' ? body.motif.trim() : '';
  if (!agentName || agentName.length > 120 ||
      !['CONGE', 'PERMISSION'].includes(type) ||
      !isValidDate(start) || !isValidDate(end) || start > end ||
      !reason || reason.length > 4000) {
    return response.status(400).json({ error: 'Vérifiez le profil, le type, les dates et le motif de la demande.' });
  }

  try {
    const [agents, managers] = await Promise.all([
      databaseRequest(config, 'agents', { select: 'name', name: `eq.${JSON.stringify(agentName)}`, limit: '1' }),
      databaseRequest(config, 'managers', { select: 'name', name: `eq.${JSON.stringify(agentName)}`, limit: '1' })
    ]);
    if ((!Array.isArray(agents) || agents.length === 0) &&
        (!Array.isArray(managers) || managers.length === 0)) {
      return response.status(400).json({ error: 'Le profil sélectionné est introuvable.' });
    }

    const requests = await databaseRequest(config, 'demandes_conges', {}, {
      method: 'POST',
      headers: { Prefer: 'return=representation' },
      body: JSON.stringify([{
        agent_name: agentName,
        type,
        date_debut: start,
        date_fin: end,
        motif: reason,
        statut: 'EN ATTENTE'
      }])
    });
    if (!Array.isArray(requests) || !requests.length) {
      throw new Error('Supabase n’a pas confirmé l’enregistrement de la demande.');
    }

    const notification = await notifyAdministrators();
    if (['not_configured', 'failed', 'partial'].includes(notification.status)) {
      console.warn('La demande a été enregistrée sans notification push administrateur.');
    }
    return response.status(201).json({
      success: true,
      request: requests[0],
      notification
    });
  } catch (error) {
    console.error('Erreur lors de l’enregistrement de la demande de congé :', error);
    return response.status(502).json({ error: 'La demande n’a pas pu être enregistrée.' });
  }
};
