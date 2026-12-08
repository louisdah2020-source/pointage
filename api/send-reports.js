'use strict';

const { isAdminRequest, isSameOriginRequest } = require('../lib/admin-auth');
const { sendScheduledReport } = require('./cron-attendance');

const MANUAL_REPORT_TYPES = ['check', 'performance'];

module.exports = async function handler(request, response) {
  if (request.method !== 'POST') {
    response.setHeader('Allow', 'POST');
    return response.status(405).json({ error: 'Méthode non autorisée.' });
  }

  if (!isSameOriginRequest(request)) {
    return response.status(403).json({ error: 'Origine de la requête non autorisée.' });
  }

  if (!isAdminRequest(request)) {
    return response.status(401).json({ error: 'Connexion administrateur requise.' });
  }

  const results = [];
  for (const type of MANUAL_REPORT_TYPES) {
    try {
      results.push(await sendScheduledReport(type));
    } catch (error) {
      console.error(`Échec de l’envoi manuel du rapport ${type}:`, error);
      results.push({
        success: false,
        type,
        error: type === 'check'
          ? 'Le bilan des retards et absences n’a pas pu être envoyé.'
          : 'L’alerte statistiques n’a pas pu être envoyée.'
      });
    }
  }

  const success = results.every(result => result.success);
  return response.status(success ? 200 : 502).json({ success, results });
};
