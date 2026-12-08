'use strict';

const {
  createSessionToken,
  getAdminAuthConfig,
  getITAuthConfig,
  IT_COOKIE_NAME,
  isSameOriginRequest,
  safeEqual,
  sessionCookie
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
  const role = body.role || 'admin';
  if (role !== 'admin' && role !== 'it') {
    return response.status(400).json({ error: 'Type de connexion invalide.' });
  }

  const config = role === 'it' ? getITAuthConfig() : getAdminAuthConfig();
  if (!config) {
    const area = role === 'it' ? 'IT' : 'administrateur';
    return response.status(503).json({ error: `La connexion ${area} n’est pas configurée.` });
  }

  const password = body.password;
  if (typeof password !== 'string' || !safeEqual(config.password, password)) {
    const area = role === 'it' ? 'IT' : 'administrateur';
    return response.status(401).json({ error: `Mot de passe ${area} incorrect.` });
  }

  const token = createSessionToken(config.secret, Date.now(), role);
  response.setHeader('Cache-Control', 'no-store');
  const cookieName = role === 'it' ? IT_COOKIE_NAME : undefined;
  response.setHeader('Set-Cookie', sessionCookie(token, request, cookieName));
  return response.status(200).json({ success: true });
};
