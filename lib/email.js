'use strict';

const RECIPIENTS = [
  'informaticien@mediayab.com',
  'rh@mediayab.com',
  'b.nguessan@mediayab.com'
];
const RESEND_ENDPOINT = 'https://api.resend.com/emails';
const MAX_ITEMS = 2000;

function requiredText(value, field, maxLength) {
  if (typeof value !== 'string' || !value.trim() || value.length > maxLength) {
    throw new Error(`Champ invalide : ${field}.`);
  }
  return value.trim();
}

function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, character => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;'
  })[character]);
}

function normalizeItems(items, summary) {
  if (!Array.isArray(items) || items.length > MAX_ITEMS) {
    throw new Error('Liste de pointages invalide.');
  }

  return items.map(item => {
    if (!item || typeof item !== 'object' || Array.isArray(item)) {
      throw new Error('Entrée de pointage invalide.');
    }

    const normalized = {
      name: requiredText(item.name, 'name', 120),
      arrivee: requiredText(item.arrivee, 'arrivee', 40),
      status: requiredText(item.status, 'status', 100)
    };
    if (summary) {
      normalized.depart = requiredText(item.depart, 'depart', 40);
      normalized.total = requiredText(String(item.total ?? ''), 'total', 40);
    }
    return normalized;
  });
}

function normalizePerformanceItems(items) {
  if (!Array.isArray(items) || items.length === 0 || items.length > MAX_ITEMS) {
    throw new Error('Liste d’alertes TX Promesse invalide.');
  }

  return items.map(item => {
    if (!item || typeof item !== 'object' || Array.isArray(item) ||
        !['RED', 'ORANGE'].includes(item.level) || !Number.isFinite(Number(item.rate))) {
      throw new Error('Entrée d’alerte TX Promesse invalide.');
    }
    return {
      name: requiredText(item.name, 'name', 120),
      campaign: requiredText(item.campaign, 'campaign', 120),
      rate: Number(item.rate),
      period_end: requiredText(item.period_end, 'period_end', 40),
      level: item.level,
      message: requiredText(item.message, 'message', 500)
    };
  });
}

function normalizePayload(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    throw new Error('Données de courriel invalides.');
  }

  if (body.isPromisePerformanceAlert === true) {
    return {
      isPromisePerformanceAlert: true,
      date: requiredText(body.date, 'date', 40),
      items: normalizePerformanceItems(body.items)
    };
  }

  if (body.isAttendanceCheck === true || body.isSummary === true) {
    const isSummary = body.isSummary === true;
    return {
      [isSummary ? 'isSummary' : 'isAttendanceCheck']: true,
      date: requiredText(body.date, 'date', 40),
      items: normalizeItems(body.items, isSummary)
    };
  }

  return {
    name: requiredText(body.name, 'name', 120),
    time: requiredText(body.time, 'time', 40),
    statusType: requiredText(body.statusType, 'statusType', 100),
    motif: typeof body.motif === 'string' ? body.motif.slice(0, 1000) : ''
  };
}

function renderTable(headers, rows) {
  const headerCells = headers.map(header =>
    `<th style="padding:10px;border-bottom:2px solid #2e3192;text-align:left;">${escapeHtml(header)}</th>`
  ).join('');
  return `<table style="width:100%;border-collapse:collapse;text-align:left;"><thead><tr style="background:#f8f9fa;">${headerCells}</tr></thead><tbody>${rows}</tbody></table>`;
}

function renderEmail(payload) {
  let subject;
  let title;
  let content;

  if (payload.isPromisePerformanceAlert) {
    subject = `Alerte TX Promesse : agents sous le seuil - ${payload.date}`;
    title = `Alerte quotidienne TX Promesse - ${payload.date}`;
    const rows = payload.items.map(item => {
      const isRed = item.level === 'RED';
      const color = isRed ? '#d9534f' : '#d98e04';
      const label = isRed ? 'ROUGE — sous 2,01' : 'ORANGE — de 2,01 à 2,80';
      return `<tr style="border-bottom:1px solid #eee;"><td style="padding:10px;font-weight:bold;">${escapeHtml(item.name)}</td><td style="padding:10px;">${escapeHtml(item.campaign)}</td><td style="padding:10px;">${escapeHtml(item.period_end)}</td><td style="padding:10px;color:${color};font-weight:bold;">${item.rate.toLocaleString('fr-FR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td><td style="padding:10px;color:${color};font-weight:bold;">${label}</td><td style="padding:10px;">${escapeHtml(item.message)}</td></tr>`;
    }).join('');
    content = `<p>Agents actifs dont le TX Promesse est inférieur ou égal à 2,80 :</p>${renderTable(['Agent', 'Campagne', 'Période arrêtée au', 'TX Promesse', 'Niveau', 'Message à transmettre'], rows)}`;
  } else if (payload.isAttendanceCheck) {
    subject = `Bilan des retards et absences - ${payload.date}`;
    title = `Bilan des retards et absences - ${payload.date} (11 h)`;
    const rows = payload.items.map(item => {
      const color = item.status === 'EN RETARD' ? '#d98e04' : '#d9534f';
      return `<tr style="border-bottom:1px solid #eee;"><td style="padding:10px;font-weight:bold;">${escapeHtml(item.name)}</td><td style="padding:10px;">${escapeHtml(item.arrivee)}</td><td style="padding:10px;color:${color};font-weight:bold;">${escapeHtml(item.status)}</td></tr>`;
    }).join('') || '<tr><td colspan="3" style="padding:12px;text-align:center;color:#00856a;">Aucun retard ni agent absent/non pointé à 11 h.</td></tr>';
    content = renderTable(['Agent', 'Arrivée', 'Situation'], rows);
  } else if (payload.isSummary) {
    subject = `Récapitulatif Journalier des Pointages - ${payload.date}`;
    title = `Rapport Journalier - ${payload.date}`;
    const rows = payload.items.map(item => {
      const color = item.status === 'PRESENT' ? '#00b894' : '#d9534f';
      return `<tr style="border-bottom:1px solid #eee;"><td style="padding:10px;font-weight:bold;">${escapeHtml(item.name)}</td><td style="padding:10px;">${escapeHtml(item.arrivee)}</td><td style="padding:10px;">${escapeHtml(item.depart)}</td><td style="padding:10px;font-weight:bold;">${escapeHtml(item.total)}h</td><td style="padding:10px;color:${color};font-weight:bold;">${escapeHtml(item.status)}</td></tr>`;
    }).join('');
    content = renderTable(['Agent', 'Arrivée', 'Départ', 'Total', 'Statut'], rows);
  } else {
    subject = `Alerte Pointage : ${payload.statusType} - ${payload.name}`;
    title = 'Alerte Pointage Système';
    const motif = payload.motif
      ? `<tr><td style="padding:8px;border:1px solid #ddd;font-weight:bold;">Motif :</td><td style="padding:8px;border:1px solid #ddd;">${escapeHtml(payload.motif)}</td></tr>`
      : '';
    content = `<p>Une nouvelle alerte de pointage a été enregistrée :</p><table style="width:100%;border-collapse:collapse;"><tr><td style="padding:8px;border:1px solid #ddd;font-weight:bold;">Agent :</td><td style="padding:8px;border:1px solid #ddd;">${escapeHtml(payload.name)}</td></tr><tr><td style="padding:8px;border:1px solid #ddd;font-weight:bold;">Heure :</td><td style="padding:8px;border:1px solid #ddd;">${escapeHtml(payload.time)}</td></tr><tr><td style="padding:8px;border:1px solid #ddd;font-weight:bold;">Statut :</td><td style="padding:8px;border:1px solid #ddd;color:#d9534f;font-weight:bold;">${escapeHtml(payload.statusType)}</td></tr>${motif}</table>`;
  }

  const html = `<div style="font-family:Arial,sans-serif;color:#333;max-width:1000px;margin:0 auto;border:1px solid #eee;border-radius:8px;overflow:hidden;"><div style="background:#2e3192;color:#fff;padding:20px;text-align:center;"><h2 style="margin:0;">${escapeHtml(title)}</h2></div><div style="padding:20px;">${content}</div></div>`;
  return { subject, html };
}

async function sendEmail(payload) {
  const apiKey = process.env.RESEND_API_KEY;
  const from = process.env.MAIL_FROM;
  if (!apiKey || !from) {
    const error = new Error('RESEND_API_KEY et MAIL_FROM doivent être configurés sur Vercel.');
    error.statusCode = 503;
    throw error;
  }

  const { subject, html } = renderEmail(payload);
  const response = await fetch(RESEND_ENDPOINT, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${apiKey}`,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({ from, to: RECIPIENTS, subject, html }),
    signal: AbortSignal.timeout(20000)
  });
  const result = await response.json().catch(() => null);
  if (!response.ok || !result || typeof result.id !== 'string') {
    console.error('Resend a refusé le courriel :', response.status, result?.message || '');
    throw new Error('Le fournisseur de courriel a refusé la demande.');
  }
  return result.id;
}

module.exports = { RECIPIENTS, normalizePayload, renderEmail, sendEmail };
