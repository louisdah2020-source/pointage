'use strict';

const crypto = require('node:crypto');

const COOKIE_NAME = 'pointage_admin_session';
const SESSION_TTL_SECONDS = 8 * 60 * 60;

function getAdminAuthConfig() {
  const secret = process.env.ADMIN_AUTH_SECRET;
  if (!secret || secret.length < 32) return null;
  return { secret };
}

function safeEqual(expectedValue, receivedValue) {
  const expected = Buffer.from(expectedValue);
  const received = Buffer.from(receivedValue);
  return expected.length === received.length && crypto.timingSafeEqual(expected, received);
}

function createSessionToken(secret, now = Date.now()) {
  const payload = Buffer.from(JSON.stringify({
    expiresAt: Math.floor(now / 1000) + SESSION_TTL_SECONDS
  })).toString('base64url');
  const signature = crypto.createHmac('sha256', secret).update(payload).digest('base64url');
  return `${payload}.${signature}`;
}

function verifySessionToken(token, secret, now = Date.now()) {
  if (typeof token !== 'string') return false;
  const parts = token.split('.');
  if (parts.length !== 2) return false;

  const [payload, signature] = parts;
  const expectedSignature = crypto.createHmac('sha256', secret).update(payload).digest('base64url');
  if (!safeEqual(expectedSignature, signature)) return false;

  try {
    const data = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
    return Number.isInteger(data.expiresAt) && data.expiresAt > Math.floor(now / 1000);
  } catch {
    return false;
  }
}

function getCookie(request, name) {
  const cookieHeader = request.headers && request.headers.cookie;
  if (typeof cookieHeader !== 'string') return null;

  for (const part of cookieHeader.split(';')) {
    const separator = part.indexOf('=');
    if (separator < 0 || part.slice(0, separator).trim() !== name) continue;
    return part.slice(separator + 1).trim();
  }
  return null;
}

function isAdminRequest(request) {
  const config = getAdminAuthConfig();
  return Boolean(config && verifySessionToken(getCookie(request, COOKIE_NAME), config.secret));
}

async function verifyGoogleAdminAccessToken(accessToken) {
  const supabaseUrl = process.env.SUPABASE_URL;
  const supabaseKey = process.env.SUPABASE_ANON_KEY;
  const allowedEmails = (process.env.ADMIN_EMAILS || '')
    .split(',')
    .map(email => email.trim().toLowerCase())
    .filter(Boolean);

  if (!supabaseUrl || !supabaseKey || allowedEmails.length === 0) {
    return { status: 503, error: 'La connexion Google administrateur n’est pas configurée.' };
  }

  const userResponse = await fetch(new URL('/auth/v1/user', supabaseUrl), {
    headers: {
      apikey: supabaseKey,
      Authorization: `Bearer ${accessToken}`
    },
    signal: AbortSignal.timeout(10000)
  });
  if (!userResponse.ok) return { status: 401, error: 'Session Google invalide.' };

  const user = await userResponse.json();
  const providers = [
    user.app_metadata && user.app_metadata.provider,
    ...(Array.isArray(user.identities) ? user.identities.map(identity => identity.provider) : [])
  ];
  if (!providers.includes('google')) {
    return { status: 403, error: 'Connectez-vous avec un compte Google autorisé.' };
  }

  const email = typeof user.email === 'string' ? user.email.toLowerCase() : '';
  if (!allowedEmails.includes(email)) {
    return { status: 403, error: 'Ce compte Google n’est pas autorisé comme administrateur.' };
  }

  return { status: 200, email };
}

function isSameOriginRequest(request) {
  const headers = request.headers || {};
  if (typeof headers.origin !== 'string' || typeof headers.host !== 'string') return false;

  try {
    const origin = new URL(headers.origin);
    if (origin.host !== headers.host.toLowerCase()) return false;
    const forwardedProtocol = headers['x-forwarded-proto'];
    return !forwardedProtocol || origin.protocol === `${forwardedProtocol}:`;
  } catch {
    return false;
  }
}

function sessionCookie(token, request) {
  const secure = request.headers && request.headers['x-forwarded-proto'] === 'https' ? '; Secure' : '';
  return `${COOKIE_NAME}=${token}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${SESSION_TTL_SECONDS}${secure}`;
}

function expiredSessionCookie(request) {
  const secure = request.headers && request.headers['x-forwarded-proto'] === 'https' ? '; Secure' : '';
  return `${COOKIE_NAME}=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0${secure}`;
}

module.exports = {
  COOKIE_NAME,
  SESSION_TTL_SECONDS,
  createSessionToken,
  expiredSessionCookie,
  getAdminAuthConfig,
  isAdminRequest,
  isSameOriginRequest,
  safeEqual,
  sessionCookie,
  verifyGoogleAdminAccessToken,
  verifySessionToken
};
