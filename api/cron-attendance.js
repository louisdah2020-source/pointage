const PAGE_SIZE = 500;
const { findLowPromisePerformanceAgents } = require('./promise-performance');
const { sendEmail } = require('../lib/email');
const { isAdminRequest, isSameOriginRequest } = require('../lib/admin-auth');
const MANUAL_REPORT_TYPES = ['check', 'performance'];

async function fetchSupabaseRows(table, columns, filters = {}) {
  const supabaseUrl = process.env.SUPABASE_URL;
  const supabaseKey = process.env.SUPABASE_ANON_KEY;
  if (!supabaseUrl || !supabaseKey) {
    throw new Error('SUPABASE_URL et SUPABASE_ANON_KEY doivent être configurés sur Vercel.');
  }

  const rows = [];
  let pointageOrder = 'created_at.desc,id.desc';
  for (let offset = 0; ; offset += PAGE_SIZE) {
    const url = new URL(`/rest/v1/${table}`, supabaseUrl);
    url.searchParams.set('select', columns);
    for (const [name, value] of Object.entries(filters)) url.searchParams.set(name, value);
    if (table === 'pointages') url.searchParams.set('order', pointageOrder);

    const options = {
      headers: {
        apikey: supabaseKey,
        Authorization: `Bearer ${supabaseKey}`,
        'Range-Unit': 'items',
        Range: `${offset}-${offset + PAGE_SIZE - 1}`
      }
    };
    let response = await fetch(url, options);
    if (table === 'pointages' && !response.ok && response.status === 400) {
      let errorBody;
      try {
        errorBody = await response.json();
      } catch {
        errorBody = null;
      }
      if (errorBody?.code === '42703' &&
          typeof errorBody.message === 'string' &&
          errorBody.message.includes('created_at')) {
        pointageOrder = 'id.desc';
        url.searchParams.set('order', pointageOrder);
        response = await fetch(url, options);
      }
    }
    if (!response.ok) throw new Error(`Lecture Supabase ${table} refusée (${response.status}).`);

    const page = await response.json();
    if (!Array.isArray(page)) throw new Error(`Réponse Supabase invalide pour ${table}.`);
    rows.push(...page);
    if (page.length < PAGE_SIZE) return rows;
  }
}

function getDailyPointage(pointages, agentName) {
  return pointages.find(pointage => pointage.name === agentName &&
    pointage.arrivee && pointage.arrivee !== 'NON POINTE') ||
    pointages.find(pointage => pointage.name === agentName);
}

async function sendScheduledReport(reportType) {
  const today = new Date().toISOString().slice(0, 10);
  const allAgents = await fetchSupabaseRows('agents', 'name,is_active,date_sortie');
  const agents = allAgents.filter(agent => agent.is_active !== false && !agent.date_sortie);

  let payload;
  if (reportType === 'performance') {
    const reports = await fetchSupabaseRows(
      'monthly_performance_reports',
      'campaign,agent_name,agent_key,source_sheet,period_end,imported_at,metrics'
    );
    const items = findLowPromisePerformanceAgents(agents, reports, today.slice(0, 7));
    if (items.length === 0) {
      return { success: true, type: reportType, date: today, count: 0, sent: false };
    }
    payload = { isPromisePerformanceAlert: true, date: today, items };
  } else {
    const pointages = await fetchSupabaseRows('pointages', 'name,iso_date,arrivee,depart,total,status', {
      iso_date: `eq.${today}`
    });
    if (reportType === 'check') {
      const items = agents.flatMap(agent => {
        const pointage = getDailyPointage(pointages, agent.name);
        if (!pointage || !pointage.arrivee || pointage.arrivee === 'NON POINTE' ||
            (pointage.status || '').includes('ABSENCE')) {
          return [{ name: agent.name, arrivee: pointage?.arrivee || '-', status: 'ABSENT / NON POINTE' }];
        }
        if (pointage.status === 'RETARD') {
          return [{ name: agent.name, arrivee: pointage.arrivee, status: 'EN RETARD' }];
        }
        return [];
      });

      payload = { isAttendanceCheck: true, date: today, items };
    } else {
      const items = agents.map(agent => {
        const pointage = getDailyPointage(pointages, agent.name);
        return {
          name: agent.name,
          arrivee: pointage?.arrivee || 'NON POINTE',
          depart: pointage?.depart || '-',
          total: pointage?.total || '0',
          status: pointage?.status || 'ABSENCE CONSTATED'
        };
      });

      payload = { isSummary: true, date: today, items };
    }
  }

  await sendEmail(payload);
  return {
    success: true,
    type: reportType,
    date: today,
    count: payload.items.length,
    ...(reportType === 'performance' ? { sent: true } : {})
  };
}

module.exports = async function handler(request, response) {
  if (request.method === 'POST') {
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
  }

  if (request.method !== 'GET') return response.status(405).json({ error: 'Méthode non autorisée.' });

  const cronSecret = process.env.CRON_SECRET;
  if (!cronSecret || request.headers.authorization !== `Bearer ${cronSecret}`) {
    return response.status(401).json({ error: 'Non autorisé.' });
  }

  const requestUrl = new URL(request.url, `https://${request.headers.host || 'localhost'}`);
  const reportType = request.query?.type || requestUrl.searchParams.get('type');
  if (!['check', 'summary', 'performance'].includes(reportType)) {
    return response.status(400).json({ error: 'Type de rapport invalide.' });
  }

  try {
    const result = await sendScheduledReport(reportType);
    return response.status(200).json(result);
  } catch (error) {
    console.error('Échec du rapport planifié de pointage:', error);
    return response.status(500).json({ error: 'Le rapport planifié n’a pas pu être envoyé.' });
  }
};

module.exports.sendScheduledReport = sendScheduledReport;