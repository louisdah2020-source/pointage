'use strict';

const { expiredSessionCookie, isSameOriginRequest } = require('../lib/admin-auth');

module.exports = async function handler(request, response) {
  if (request.method !== 'POST') {
    response.setHeader('Allow', 'POST');
    return response.status(405).json({ error: 'Méthode non autorisée.' });
  }
  if (!isSameOriginRequest(request)) {
    return response.status(403).json({ error: 'Origine de la requête non autorisée.' });
  }

  response.setHeader('Set-Cookie', expiredSessionCookie(request));
  return response.status(200).json({ success: true });
};
