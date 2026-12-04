'use strict';

const {
  createSessionToken,
  getAdminAuthConfig,
  isSameOriginRequest,
  safeEqual,
  sessionCookie
} = require('../lib/admin-auth');

module.exports = async function handler(request, response) {
  if (request.method !== 'POST') {
    response.setHeader('Allow', 'POST');
    return response.status(405).json({ error: 'Méthode non autorisée.' });
  }

  const config = getAdminAuthConfig();
  if (!config) {
    return response.status(503).json({ error: 'La connexion administrateur n’est pas configurée sur le serveur.' });
  }
  if (!isSameOriginRequest(request)) {
    return response.status(403).json({ error: 'Origine de la requête non autorisée.' });
  }

  const password = request.body && request.body.password;
  if (typeof password !== 'string' || !safeEqual(config.password, password)) {
    return response.status(401).json({ error: 'Mot de passe administrateur incorrect.' });
  }

  const token = createSessionToken(config.secret);
  response.setHeader('Cache-Control', 'no-store');
  response.setHeader('Set-Cookie', sessionCookie(token, request));
  return response.status(200).json({ success: true });
};
