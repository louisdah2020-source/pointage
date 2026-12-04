'use strict';

const {
  createSessionToken,
  getAdminAuthConfig,
  isSameOriginRequest,
  sessionCookie,
  verifyGoogleAdminAccessToken
} = require('../lib/admin-auth');

module.exports = async function handler(request, response) {
  if (request.method !== 'POST') {
    response.setHeader('Allow', 'POST');
    return response.status(405).json({ error: 'Méthode non autorisée.' });
  }

  if (!isSameOriginRequest(request)) {
    return response.status(403).json({ error: 'Origine de la requête non autorisée.' });
  }

  const config = getAdminAuthConfig();
  if (!config) {
    return response.status(503).json({ error: 'La connexion administrateur n’est pas configurée.' });
  }

  const accessToken = request.body && request.body.access_token;
  if (typeof accessToken !== 'string' || accessToken.length > 8192) {
    return response.status(400).json({ error: 'Session Google manquante ou invalide.' });
  }

  try {
    const verification = await verifyGoogleAdminAccessToken(accessToken);
    if (verification.status !== 200) {
      return response.status(verification.status).json({ error: verification.error });
    }
  } catch (error) {
    console.error('Erreur de vérification du compte Google administrateur:', error);
    return response.status(502).json({ error: 'Impossible de vérifier le compte Google.' });
  }

  const token = createSessionToken(config.secret);
  response.setHeader('Cache-Control', 'no-store');
  response.setHeader('Set-Cookie', sessionCookie(token, request));
  return response.status(200).json({ success: true });
};
