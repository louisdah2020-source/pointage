'use strict';

const { normalizePayload, sendEmail } = require('../lib/email');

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

  let payload;
  try {
    payload = normalizePayload(request.body);
  } catch (error) {
    return response.status(400).json({ error: error.message });
  }

  try {
    const emailId = await sendEmail(payload);
    return response.status(200).json({ success: true, id: emailId });
  } catch (error) {
    console.error('Échec de l’envoi du courriel :', error);
    return response.status(error.statusCode || 502).json({ error: error.message });
  }
};

module.exports.config = {
  api: {
    bodyParser: {
      sizeLimit: '1mb'
    }
  }
};
