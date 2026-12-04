'use strict';

const RECIPIENTS = [
  'informaticien@mediayab.com',
  'rh@mediayab.com',
  'b.nguessan@mediayab.com'
];
const MAX_ITEMS = 2000;

function requiredText(value, field, maxLength) {
  if (typeof value !== 'string' || !value.trim() || value.length > maxLength) {
    throw new Error(`Champ invalide : ${field}.`);
  }
  return value.trim();
}

function normalizeItems(items, summary) {
  if (!Array.isArray(items) || items.length > MAX_ITEMS) {
    throw new Error('Liste de pointages invalide.');
  }

  return items.map(item => {
    if (!item || typeof item !== 'object' || Array.isArray(item)) {
      throw new Error('Entrée de pointage invalide.');
    }

    const normalized = {
      name: requiredText(item.name, 'name', 120),
      arrivee: requiredText(item.arrivee, 'arrivee', 40),
      status: requiredText(item.status, 'status', 100)
    };
    if (summary) {
      normalized.depart = requiredText(item.depart, 'depart', 40);
      normalized.total = requiredText(String(item.total ?? ''), 'total', 40);
    }
    return normalized;
  });
}

function normalizePayload(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    throw new Error('Données de courriel invalides.');
  }

  if (body.isAttendanceCheck === true || body.isSummary === true) {
    const isSummary = body.isSummary === true;
    return {
      [isSummary ? 'isSummary' : 'isAttendanceCheck']: true,
      date: requiredText(body.date, 'date', 40),
      items: normalizeItems(body.items, isSummary),
      recipients: RECIPIENTS
    };
  }

  return {
    name: requiredText(body.name, 'name', 120),
    time: requiredText(body.time, 'time', 40),
    statusType: requiredText(body.statusType, 'statusType', 100),
    motif: typeof body.motif === 'string' ? body.motif.slice(0, 1000) : '',
    recipients: RECIPIENTS
  };
}

module.exports = async function handler(request, response) {
  if (request.method !== 'POST') {
    response.setHeader('Allow', 'POST');
    return response.status(405).json({ error: 'Méthode non autorisée.' });
  }

  const origin = request.headers && request.headers.origin;
  const requestHost = request.headers &&
    (request.headers['x-forwarded-host'] || request.headers.host);
  let sameOrigin = false;
  try {
    sameOrigin = typeof origin === 'string' &&
      typeof requestHost === 'string' &&
      new URL(origin).host === requestHost.split(',')[0].trim();
  } catch {
    sameOrigin = false;
  }
  if (!sameOrigin) {
    return response.status(403).json({ error: 'Origine de la demande non autorisée.' });
  }

  const endpoint = process.env.MAIL_ENDPOINT_URL;
  const token = process.env.MAIL_ENDPOINT_TOKEN;
  if (!endpoint || !token || token.length < 32) {
    return response.status(503).json({ error: 'Le service de courriel n’est pas configuré sur le serveur.' });
  }

  let url;
  try {
    url = new URL(endpoint);
  } catch {
    return response.status(503).json({ error: 'L’URL du service de courriel est invalide.' });
  }
  if (url.protocol !== 'https:') {
    return response.status(503).json({ error: 'Le service de courriel doit utiliser HTTPS.' });
  }

  let payload;
  try {
    payload = normalizePayload(request.body);
  } catch (error) {
    return response.status(400).json({ error: error.message });
  }

  try {
    const mailResponse = await fetch(url, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(20000)
    });
    const result = await mailResponse.json().catch(() => null);
    if (!mailResponse.ok || !result || result.success !== true) {
      console.error('Le service PHP a refusé le courriel :', mailResponse.status);
      return response.status(502).json({
        error: result && typeof result.message === 'string'
          ? result.message
          : 'Le service de courriel a refusé la demande.'
      });
    }
    return response.status(200).json({ success: true });
  } catch (error) {
    console.error('Impossible de joindre le service PHP de courriel :', error);
    return response.status(502).json({ error: 'Impossible de joindre le serveur de courriel.' });
  }
};

module.exports.config = {
  api: {
    bodyParser: {
      sizeLimit: '1mb'
    }
  }
};
