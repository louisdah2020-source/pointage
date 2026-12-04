const { isAdminRequest, isSameOriginRequest } = require('../lib/admin-auth');

module.exports = async function handler(request, response) {
  if (request.method !== 'POST') return response.status(405).json({ error: 'Méthode non autorisée.' });

  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  const supabaseUrl = process.env.SUPABASE_URL;
  if (!serviceRoleKey || !supabaseUrl) {
    return response.status(503).json({ error: 'La suppression sécurisée n’est pas configurée sur le serveur.' });
  }

  if (!isSameOriginRequest(request)) {
    return response.status(403).json({ error: 'Origine de la requête non autorisée.' });
  }
  if (!isAdminRequest(request)) {
    return response.status(401).json({ error: 'Connexion administrateur requise.' });
  }

  if (!request.body || typeof request.body !== 'object') {
    return response.status(400).json({ error: 'Identifiant invalide.' });
  }
  const { id } = request.body;
  const identifier = typeof id === 'number' && Number.isSafeInteger(id) && id > 0
    ? String(id)
    : id;
  const isUuid = typeof identifier === 'string' &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(identifier);
  const isNumericId = typeof identifier === 'string' && /^[1-9]\d{0,18}$/.test(identifier);
  if (!isUuid && !isNumericId) {
    return response.status(400).json({ error: 'Identifiant invalide.' });
  }

  try {
    const url = new URL('/rest/v1/pointages', supabaseUrl);
    url.searchParams.set('id', `eq.${identifier}`);
    const supabaseResponse = await fetch(url, {
      method: 'DELETE',
      headers: {
        apikey: serviceRoleKey,
        Authorization: `Bearer ${serviceRoleKey}`,
        Prefer: 'return=representation'
      }
    });

    if (!supabaseResponse.ok) {
      console.error('Erreur Supabase lors de la suppression:', supabaseResponse.status);
      return response.status(502).json({ error: 'Supabase a refusé la suppression.' });
    }

    const deleted = await supabaseResponse.json();
    if (!deleted.length) return response.status(404).json({ error: 'Ce pointage est introuvable.' });
    return response.status(200).json({ success: true });
  } catch (error) {
    console.error('Erreur de suppression du pointage:', error);
    return response.status(500).json({ error: 'Erreur interne lors de la suppression.' });
  }
};