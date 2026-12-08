'use strict';

const {
  expiredSessionCookie,
  IT_COOKIE_NAME,
  isSameOriginRequest
} = require('../lib/admin-auth');

module.exports = async function handler(request, response) {
  if (request.method !== 'POST') {
    response.setHeader('Allow', 'POST');
    return response.status(405).json({ error: 'Méthode non autorisée.' });
  }
  if (!isSameOriginRequest(request)) {
    return response.status(403).json({ error: 'Origine de la requête non autorisée.' });
  }

  const body = request.body && typeof request.body === 'object' ? request.body : {};
  if (body.role && body.role !== 'admin' && body.role !== 'it') {
    return response.status(400).json({ error: 'Type de connexion invalide.' });
  }
  const cookieName = body.role === 'it' ? IT_COOKIE_NAME : undefined;
  response.setHeader('Set-Cookie', expiredSessionCookie(request, cookieName));
  return response.status(200).json({ success: true });
};
