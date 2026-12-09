'use strict';

const crypto = require('node:crypto');

const BUCKET = 'campaign-scripts';
const CAMPAIGNS = ['UNADEV', 'APF'];
const MAX_FILE_BYTES = 3 * 1024 * 1024;
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const FILE_TYPES = {
  '.pdf': { mime: 'application/pdf', signature: bytes => bytes.subarray(0, 5).toString('ascii') === '%PDF-' },
  '.doc': { mime: 'application/msword', signature: bytes => bytes.subarray(0, 8).toString('hex') === 'd0cf11e0a1b11ae1' },
  '.docx': { mime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', signature: bytes => bytes.subarray(0, 2).toString('ascii') === 'PK' }
};

function getConfig() {
  const supabaseUrl = process.env.SUPABASE_URL;
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  return supabaseUrl && serviceRoleKey
    ? { supabaseUrl: supabaseUrl.replace(/\/+$/, ''), serviceRoleKey }
    : null;
}

function jsonHeaders(config) {
  return {
    apikey: config.serviceRoleKey,
    Authorization: `Bearer ${config.serviceRoleKey}`,
    'Content-Type': 'application/json'
  };
}

function tableUrl(config, params = {}) {
  const url = new URL('/rest/v1/campaign_scripts', config.supabaseUrl);
  for (const [name, value] of Object.entries(params)) url.searchParams.set(name, value);
  return url;
}

function validTitle(value) {
  return typeof value === 'string' && value.trim().length >= 2 && value.trim().length <= 120;
}

function isSameOriginRequest(request) {
  const headers = request.headers || {};
  const origin = headers.origin;
  const forwardedHost = headers['x-forwarded-host'];
  const requestHost = (forwardedHost || headers.host || '').split(',')[0].trim().toLowerCase();
  const forwardedProtocol = (headers['x-forwarded-proto'] || '').split(',')[0].trim().toLowerCase();
  if (typeof origin !== 'string' || !requestHost) return false;

  try {
    const parsedOrigin = new URL(origin);
    if (parsedOrigin.host.toLowerCase() !== requestHost) return false;
    return !forwardedProtocol || parsedOrigin.protocol === `${forwardedProtocol}:`;
  } catch {
    return false;
  }
}

async function listScripts(config) {
  const url = tableUrl(config, {
    select: 'id,campaign,title,file_name,mime_type,size_bytes,created_at',
    order: 'campaign.asc,title.asc,created_at.desc'
  });
  const result = await fetch(url, { headers: jsonHeaders(config), signal: AbortSignal.timeout(15000) });
  if (!result.ok) throw new Error(`Lecture des scripts refusée (${result.status}).`);
  const scripts = await result.json();
  return Array.isArray(scripts) ? scripts : [];
}

async function createDownloadUrl(config, id) {
  const lookup = tableUrl(config, {
    select: 'storage_path',
    id: `eq.${id}`,
    limit: '1'
  });
  const lookupResponse = await fetch(lookup, { headers: jsonHeaders(config), signal: AbortSignal.timeout(15000) });
  if (!lookupResponse.ok) throw new Error(`Recherche du document refusée (${lookupResponse.status}).`);
  const rows = await lookupResponse.json();
  if (!Array.isArray(rows) || !rows.length) return null;

  const path = rows[0].storage_path.split('/').map(encodeURIComponent).join('/');
  const signUrl = `${config.supabaseUrl}/storage/v1/object/sign/${BUCKET}/${path}`;
  const signResponse = await fetch(signUrl, {
    method: 'POST',
    headers: jsonHeaders(config),
    body: JSON.stringify({ expiresIn: 300 }),
    signal: AbortSignal.timeout(15000)
  });
  if (!signResponse.ok) throw new Error(`Création du lien de lecture refusée (${signResponse.status}).`);
  const signed = await signResponse.json();
  if (typeof signed.signedURL !== 'string') throw new Error('Supabase n’a pas retourné de lien de lecture.');
  const signedUrl = signed.signedURL.startsWith('/object/')
    ? `${config.supabaseUrl}/storage/v1${signed.signedURL}`
    : new URL(signed.signedURL, `${config.supabaseUrl}/`).toString();
  return signedUrl;
}

async function uploadScript(config, body) {
  const password = process.env.PERFORMANCE_UPLOAD_PASSWORD;
  if (!password || password.length < 16) {
    return { status: 503, body: { error: 'Le dépôt sécurisé n’est pas configuré sur le serveur.' } };
  }
  if (typeof body.password !== 'string') {
    return { status: 400, body: { error: 'Code de dépôt manquant.' } };
  }
  const expected = Buffer.from(password);
  const received = Buffer.from(body.password);
  if (expected.length !== received.length || !crypto.timingSafeEqual(expected, received)) {
    return { status: 401, body: { error: 'Code de dépôt incorrect.' } };
  }
  if (!CAMPAIGNS.includes(body.campaign) || !validTitle(body.title)) {
    return { status: 400, body: { error: 'Sélectionnez une campagne et saisissez un titre valide.' } };
  }
  if (typeof body.fileName !== 'string' || body.fileName.length > 255) {
    return { status: 400, body: { error: 'Nom de fichier invalide.' } };
  }
  const extension = body.fileName.toLowerCase().match(/\.(pdf|doc|docx)$/)?.[0];
  const fileType = extension && FILE_TYPES[extension];
  if (!fileType) return { status: 400, body: { error: 'Seuls les fichiers PDF et Word (.doc, .docx) sont acceptés.' } };
  if (typeof body.fileBase64 !== 'string' || body.fileBase64.length > Math.ceil(MAX_FILE_BYTES / 3) * 4 + 8) {
    return { status: 413, body: { error: 'Document manquant ou trop volumineux (maximum 3 Mo).' } };
  }
  const file = Buffer.from(body.fileBase64, 'base64');
  if (!file.length || file.length > MAX_FILE_BYTES ||
      file.toString('base64').replace(/=+$/, '') !== body.fileBase64.replace(/=+$/, '') ||
      !fileType.signature(file)) {
    return { status: 400, body: { error: 'Le document transmis est invalide ou ne correspond pas à son extension.' } };
  }

  const storagePath = `${body.campaign}/${crypto.randomUUID()}${extension}`;
  const encodedPath = storagePath.split('/').map(encodeURIComponent).join('/');
  const storageUrl = `${config.supabaseUrl}/storage/v1/object/${BUCKET}/${encodedPath}`;
  const storageResponse = await fetch(storageUrl, {
    method: 'POST',
    headers: {
      ...jsonHeaders(config),
      'Content-Type': fileType.mime,
      'x-upsert': 'false'
    },
    body: file,
    signal: AbortSignal.timeout(30000)
  });
  if (!storageResponse.ok) throw new Error(`Enregistrement du document refusé (${storageResponse.status}).`);

  const insertResponse = await fetch(tableUrl(config), {
    method: 'POST',
    headers: { ...jsonHeaders(config), Prefer: 'return=representation' },
    body: JSON.stringify([{
      campaign: body.campaign,
      title: body.title.trim(),
      file_name: body.fileName.replace(/\\/g, '/').split('/').pop(),
      storage_path: storagePath,
      mime_type: fileType.mime,
      size_bytes: file.length
    }]),
    signal: AbortSignal.timeout(15000)
  });
  if (!insertResponse.ok) {
    await fetch(storageUrl, { method: 'DELETE', headers: jsonHeaders(config) }).catch(() => {});
    throw new Error(`Enregistrement des informations du document refusé (${insertResponse.status}).`);
  }
  const rows = await insertResponse.json();
  return { status: 201, body: { success: true, script: rows[0] } };
}

async function deleteScript(config, body) {
  const password = process.env.PERFORMANCE_UPLOAD_PASSWORD;
  if (!password || password.length < 16) {
    return { status: 503, body: { error: 'Le dépôt sécurisé n’est pas configuré sur le serveur.' } };
  }
  if (typeof body.password !== 'string') {
    return { status: 400, body: { error: 'Code de dépôt manquant.' } };
  }
  const expected = Buffer.from(password);
  const received = Buffer.from(body.password);
  if (expected.length !== received.length || !crypto.timingSafeEqual(expected, received)) {
    return { status: 401, body: { error: 'Code de dépôt incorrect.' } };
  }
  if (typeof body.id !== 'string' || !UUID_PATTERN.test(body.id)) {
    return { status: 400, body: { error: 'Identifiant de document invalide.' } };
  }

  const lookup = tableUrl(config, { select: 'id,storage_path', id: `eq.${body.id}`, limit: '1' });
  const lookupResponse = await fetch(lookup, { headers: jsonHeaders(config), signal: AbortSignal.timeout(15000) });
  if (!lookupResponse.ok) throw new Error(`Recherche du document refusée (${lookupResponse.status}).`);
  const matches = await lookupResponse.json();
  if (!Array.isArray(matches) || !matches.length) {
    return { status: 404, body: { error: 'Document introuvable.' } };
  }

  const deleteUrl = tableUrl(config, { id: `eq.${body.id}` });
  const deleteResponse = await fetch(deleteUrl, {
    method: 'DELETE',
    headers: { ...jsonHeaders(config), Prefer: 'return=representation' },
    signal: AbortSignal.timeout(15000)
  });
  if (!deleteResponse.ok) throw new Error(`Suppression de la fiche refusée (${deleteResponse.status}).`);
  const deletedRows = await deleteResponse.json();
  if (!Array.isArray(deletedRows) || !deletedRows.length) {
    return { status: 404, body: { error: 'Document introuvable.' } };
  }

  const encodedPath = matches[0].storage_path.split('/').map(encodeURIComponent).join('/');
  const storageUrl = `${config.supabaseUrl}/storage/v1/object/${BUCKET}/${encodedPath}`;
  const storageResponse = await fetch(storageUrl, {
    method: 'DELETE',
    headers: jsonHeaders(config),
    signal: AbortSignal.timeout(15000)
  });
  if (!storageResponse.ok) {
    console.error('La fiche a été supprimée, mais le fichier privé n’a pas pu être supprimé :', storageResponse.status);
  }
  return { status: 200, body: { success: true, storageCleanup: storageResponse.ok } };
}

module.exports = async function handler(request, response) {
  response.setHeader('Cache-Control', 'no-store');
  const config = getConfig();
  if (!config) return response.status(503).json({ error: 'Le service de scripts n’est pas configuré sur le serveur.' });

  if (request.method === 'GET') {
    const id = request.query?.id || new URL(request.url, `https://${request.headers.host || 'localhost'}`).searchParams.get('id');
    try {
      if (id !== null && id !== undefined) {
        if (typeof id !== 'string' || !UUID_PATTERN.test(id)) return response.status(400).json({ error: 'Identifiant de document invalide.' });
        const url = await createDownloadUrl(config, id);
        return url ? response.status(200).json({ success: true, url }) : response.status(404).json({ error: 'Document introuvable.' });
      }
      const scripts = await listScripts(config);
      return response.status(200).json({ scripts });
    } catch (error) {
      console.error('Erreur lors de la lecture des scripts de campagne :', error);
      return response.status(502).json({ error: 'Impossible de charger les scripts de campagne.' });
    }
  }

  if (request.method !== 'POST') {
    response.setHeader('Allow', 'GET, POST');
    return response.status(405).json({ error: 'Méthode non autorisée.' });
  }
  if (!isSameOriginRequest(request)) return response.status(403).json({ error: 'Origine de la demande non autorisée.' });
  const body = request.body && typeof request.body === 'object' ? request.body : {};
  if (!['upload', 'delete'].includes(body.action)) return response.status(400).json({ error: 'Action de script invalide.' });

  try {
    const result = body.action === 'delete'
      ? await deleteScript(config, body)
      : await uploadScript(config, body);
    return response.status(result.status).json(result.body);
  } catch (error) {
    console.error('Erreur lors du dépôt du script de campagne :', error);
    return response.status(502).json({ error: 'Le document n’a pas pu être enregistré.' });
  }
};

module.exports.config = {
  api: {
    bodyParser: {
      sizeLimit: '4.4mb'
    }
  }
};
