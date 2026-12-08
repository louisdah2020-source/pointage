'use strict';

const { isITRequest, isSameOriginRequest } = require('../lib/admin-auth');
const { sendPushNotification } = require('../lib/push-notifications');

const DEVICE_STATUSES = ['A_VERIFIER', 'FONCTIONNEL', 'EN_PANNE', 'EN_REPARATION'];
const TICKET_STATUSES = ['OUVERT', 'EN_COURS', 'RESOLU'];
const DEVICE_ID_PATTERN = /^DEV-[a-z0-9]{10,40}$/i;
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function getDatabaseConfig() {
  const url = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) return null;
  return { url: url.replace(/\/+$/, ''), key };
}

async function databaseRequest(config, path, options = {}) {
  const result = await fetch(`${config.url}/rest/v1/${path}`, {
    ...options,
    headers: {
      apikey: config.key,
      Authorization: `Bearer ${config.key}`,
      ...(options.body ? { 'Content-Type': 'application/json' } : {}),
      ...(options.headers || {})
    }
  });

  if (!result.ok) {
    const errorDetails = await result.text();
    console.error(`Erreur Supabase IT (${result.status}): ${errorDetails.slice(0, 1000)}`);
    throw new Error('Supabase a refusé la requête IT.');
  }

  const text = await result.text();
  return text ? JSON.parse(text) : null;
}

function tablePath(table, params) {
  const search = new URLSearchParams(params);
  return `${table}?${search.toString()}`;
}

function exactFilter(value) {
  return `eq.${JSON.stringify(value)}`;
}

function normalizeProfileName(value) {
  return value.normalize('NFKC').trim().toLocaleLowerCase('fr-FR');
}

function validText(value, maxLength) {
  return typeof value === 'string' && value.trim().length > 0 && value.trim().length <= maxLength;
}

async function notifyITUsers(eventName) {
  try {
    const result = await sendPushNotification(eventName);
    return { status: result.status, delivered: result.delivered };
  } catch (error) {
    console.error(`Échec de la notification push IT (${eventName}) :`, error);
    return { status: 'failed', delivered: 0, failed: 1 };
  }
}

async function loadITDashboard(response, config) {
  const [pointages, deviceStatuses, tickets] = await Promise.all([
    databaseRequest(config, tablePath('pointages', {
      select: 'id,name,date,iso_date,status,device_id,ip_address',
      device_id: 'not.is.null',
      order: 'id.desc',
      limit: '1000'
    })),
    databaseRequest(config, tablePath('it_devices', {
      select: 'device_id,status,updated_at'
    })),
    databaseRequest(config, tablePath('it_support_tickets', {
      select: 'id,created_at,updated_at,agent_name,device_id,pointage_id,subject,description,status',
      order: 'created_at.desc',
      limit: '500'
    }))
  ]);

  const latestByDevice = new Map();
  for (const pointage of pointages) {
    if (pointage.device_id && !latestByDevice.has(pointage.device_id)) {
      latestByDevice.set(pointage.device_id, pointage);
    }
  }
  const statusesByDevice = new Map(deviceStatuses.map(item => [item.device_id, item]));
  const devices = Array.from(latestByDevice, ([deviceId, latestPointage]) => ({
    device_id: deviceId,
    status: statusesByDevice.get(deviceId)?.status || 'A_VERIFIER',
    updated_at: statusesByDevice.get(deviceId)?.updated_at || null,
    latest_pointage: latestPointage
  }));

  response.setHeader('Cache-Control', 'no-store');
  return response.status(200).json({ devices, tickets });
}

async function createTicket(response, config, body) {
  const requestedAgentName = typeof body.agent_name === 'string' ? body.agent_name.trim() : '';
  const deviceId = typeof body.device_id === 'string' ? body.device_id.trim() : '';
  const subject = typeof body.subject === 'string' ? body.subject.trim() : '';
  const description = typeof body.description === 'string' ? body.description.trim() : '';

  if (!validText(requestedAgentName, 120) || !DEVICE_ID_PATTERN.test(deviceId) ||
      subject.length < 4 || subject.length > 120 ||
      description.length < 10 || description.length > 4000) {
    return response.status(400).json({ error: 'Vérifiez le profil, le sujet et la description du ticket.' });
  }

  const agents = await databaseRequest(config, tablePath('agents', {
    select: 'name',
    limit: '1000'
  }));
  const selectedAgent = agents.find(agent =>
    typeof agent.name === 'string' &&
    normalizeProfileName(agent.name) === normalizeProfileName(requestedAgentName)
  );
  if (!selectedAgent) {
    return response.status(400).json({ error: 'Le profil sélectionné est introuvable.' });
  }
  const agentName = selectedAgent.name;

  const matchingPointages = await databaseRequest(config, tablePath('pointages', {
    select: 'id',
    name: exactFilter(agentName),
    device_id: `eq.${deviceId}`,
    order: 'id.desc',
    limit: '1'
  }));

  const rows = await databaseRequest(config, 'it_support_tickets', {
    method: 'POST',
    headers: { Prefer: 'return=representation' },
    body: JSON.stringify([{
      agent_name: agentName,
      device_id: deviceId,
      pointage_id: matchingPointages[0]?.id == null ? null : String(matchingPointages[0].id),
      subject,
      description
    }])
  });

  const notification = await notifyITUsers('it_ticket');
  response.setHeader('Cache-Control', 'no-store');
  return response.status(201).json({ success: true, ticket: rows[0], notification });
}

async function updateTicket(response, config, body) {
  if (typeof body.id !== 'string' || !UUID_PATTERN.test(body.id) || !TICKET_STATUSES.includes(body.status)) {
    return response.status(400).json({ error: 'Ticket ou statut invalide.' });
  }

  const rows = await databaseRequest(config, tablePath('it_support_tickets', {
    id: `eq.${body.id}`,
    select: 'id'
  }), {
    method: 'PATCH',
    headers: { Prefer: 'return=representation' },
    body: JSON.stringify({ status: body.status, updated_at: new Date().toISOString() })
  });
  if (!rows.length) return response.status(404).json({ error: 'Ticket introuvable.' });
  const notification = await notifyITUsers('it_ticket_updated');
  return response.status(200).json({ success: true, notification });
}

async function updateDevice(response, config, body) {
  if (typeof body.device_id !== 'string' || !DEVICE_ID_PATTERN.test(body.device_id) ||
      !DEVICE_STATUSES.includes(body.status)) {
    return response.status(400).json({ error: 'Poste ou état matériel invalide.' });
  }

  await databaseRequest(config, tablePath('it_devices', { on_conflict: 'device_id' }), {
    method: 'POST',
    headers: { Prefer: 'resolution=merge-duplicates,return=minimal' },
    body: JSON.stringify([{
      device_id: body.device_id,
      status: body.status,
      updated_at: new Date().toISOString()
    }])
  });
  return response.status(200).json({ success: true });
}

module.exports = async function handler(request, response) {
  response.setHeader('Cache-Control', 'no-store');
  const config = getDatabaseConfig();
  if (!config) {
    return response.status(503).json({ error: 'Le service IT n’est pas configuré sur le serveur.' });
  }

  if (request.method === 'GET') {
    if (!isITRequest(request)) {
      return response.status(401).json({ error: 'Connexion IT requise.' });
    }
    try {
      return await loadITDashboard(response, config);
    } catch (error) {
      console.error('Erreur lors du chargement du tableau IT :', error);
      return response.status(502).json({ error: 'Impossible de charger les données IT depuis Supabase.' });
    }
  }

  if (request.method !== 'POST') {
    response.setHeader('Allow', 'GET, POST');
    return response.status(405).json({ error: 'Méthode non autorisée.' });
  }
  if (!isSameOriginRequest(request)) {
    return response.status(403).json({ error: 'Origine de la requête non autorisée.' });
  }

  const body = request.body && typeof request.body === 'object' ? request.body : {};
  if (body.action === 'create_ticket') {
    try {
      return await createTicket(response, config, body);
    } catch (error) {
      console.error('Erreur lors de la création du ticket IT :', error);
      return response.status(502).json({ error: 'Le ticket n’a pas pu être enregistré dans Supabase.' });
    }
  }

  if (!isITRequest(request)) {
    return response.status(401).json({ error: 'Connexion IT requise.' });
  }

  try {
    if (body.action === 'update_ticket') return await updateTicket(response, config, body);
    if (body.action === 'update_device') return await updateDevice(response, config, body);
    return response.status(400).json({ error: 'Action IT invalide.' });
  } catch (error) {
    console.error('Erreur lors de la mise à jour IT :', error);
    return response.status(502).json({ error: 'La mise à jour n’a pas pu être enregistrée dans Supabase.' });
  }
};
