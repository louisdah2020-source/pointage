'use strict';

const crypto = require('node:crypto');
const {
  parsePerformanceWorkbook,
  upsertReports
} = require('../scripts/import-performance-report');

const BUCKET = 'performance-reports';
const MAX_FILE_BYTES = 3 * 1024 * 1024;
const CAMPAIGNS = ['UNADEV', 'APF'];

module.exports = async function handler(request, response) {
  if (request.method !== 'POST') {
    response.setHeader('Allow', 'POST');
    return response.status(405).json({ error: 'Méthode non autorisée.' });
  }

  const uploadPassword = process.env.PERFORMANCE_UPLOAD_PASSWORD;
  const supabaseUrl = process.env.SUPABASE_URL;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!uploadPassword || uploadPassword.length < 16 || !supabaseUrl || !serviceKey) {
    return response.status(503).json({ error: 'Le dépôt sécurisé n’est pas configuré sur le serveur.' });
  }

  const body = request.body && typeof request.body === 'object' ? request.body : {};
  if (typeof body.password !== 'string') {
    return response.status(400).json({ error: 'Code de dépôt manquant.' });
  }
  const expectedPassword = Buffer.from(uploadPassword);
  const receivedPassword = Buffer.from(body.password);
  if (expectedPassword.length !== receivedPassword.length ||
      !crypto.timingSafeEqual(expectedPassword, receivedPassword)) {
    return response.status(401).json({ error: 'Code de dépôt incorrect.' });
  }

  if (!CAMPAIGNS.includes(body.campaign)) {
    return response.status(400).json({ error: 'Sélectionnez une campagne valide (UNADEV ou APF).' });
  }
  if (typeof body.fileName !== 'string' || !body.fileName.toLowerCase().endsWith('.xlsx')) {
    return response.status(400).json({ error: 'Nom de classeur Excel invalide.' });
  }

  if (typeof body.fileBase64 !== 'string' ||
      body.fileBase64.length > Math.ceil(MAX_FILE_BYTES / 3) * 4 + 8) {
    return response.status(413).json({ error: 'Fichier manquant ou trop volumineux (maximum 3 Mo).' });
  }

  const workbookBuffer = Buffer.from(body.fileBase64, 'base64');
  if (workbookBuffer.length === 0 || workbookBuffer.length > MAX_FILE_BYTES ||
      workbookBuffer.toString('base64').replace(/=+$/, '') !== body.fileBase64.replace(/=+$/, '')) {
    return response.status(400).json({ error: 'Le fichier transmis est invalide.' });
  }

  const sourceFile = body.fileName.replace(/\\/g, '/').split('/').pop();
  const storageFileName = sourceFile.replace(/[^a-zA-Z0-9._-]/g, '_');
  const objectPath = `reports/${body.campaign}/${crypto.randomUUID()}-${storageFileName}`;

  let records;
  try {
    records = await parsePerformanceWorkbook(workbookBuffer, sourceFile, body.campaign);
  } catch (error) {
    return response.status(422).json({ error: `Classeur Excel invalide : ${error.message}` });
  }

  try {
    const encodedPath = objectPath.split('/').map(encodeURIComponent).join('/');
    const storageUrl = `${supabaseUrl.replace(/\/+$/, '')}/storage/v1/object/${BUCKET}/${encodedPath}`;
    const storageResponse = await fetch(storageUrl, {
      method: 'POST',
      headers: {
        apikey: serviceKey,
        Authorization: `Bearer ${serviceKey}`,
        'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        'x-upsert': 'true'
      },
      body: workbookBuffer,
      signal: AbortSignal.timeout(30000)
    });

    if (!storageResponse.ok) {
      console.error('Supabase Storage a refusé le classeur :', storageResponse.status);
      return response.status(502).json({ error: 'Impossible d’enregistrer le classeur dans Supabase Storage.' });
    }

    await upsertReports(supabaseUrl, serviceKey, records);
    return response.status(200).json({ success: true, imported: records.length });
  } catch (error) {
    console.error('Erreur lors de l’import du rapport de performance :', error);
    return response.status(502).json({ error: 'Le classeur a été reçu, mais sa synchronisation Supabase a échoué.' });
  }
};

module.exports.config = {
  api: {
    bodyParser: {
      sizeLimit: '4.4mb'
    }
  }
};
