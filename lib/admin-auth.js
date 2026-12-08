'use strict';

const crypto = require('node:crypto');

const COOKIE_NAME = 'pointage_admin_session';
const IT_COOKIE_NAME = 'pointage_it_session';
const SESSION_TTL_SECONDS = 8 * 60 * 60;

function getAdminAuthConfig() {
  const password = process.env.ADMIN_PASSWORD;
  const secret = process.env.ADMIN_AUTH_SECRET;
  if (!password || password.length < 12 || !secret || secret.length < 32) return null;
  return { password, secret };
}

function getITAuthConfig() {
  const password = process.env.IT_PASSWORD;
  const secret = process.env.IT_AUTH_SECRET;
  if (!password || password.length < 12 || !secret || secret.length < 32) return null;
  return { password, secret };
}

function safeEqual(expectedValue, receivedValue) {
  const expected = Buffer.from(expectedValue);
  const received = Buffer.from(receivedValue);
  return expected.length === received.length && crypto.timingSafeEqual(expected, received);
}

function createSessionToken(secret, now = Date.now(), role = 'admin') {
  const payload = Buffer.from(JSON.stringify({
    expiresAt: Math.floor(now / 1000) + SESSION_TTL_SECONDS,
    role
  })).toString('base64url');
  const signature = crypto.createHmac('sha256', secret).update(payload).digest('base64url');
  return `${payload}.${signature}`;
}

function verifySessionToken(token, secret, now = Date.now(), expectedRole) {
  if (typeof token !== 'string') return false;
  const parts = token.split('.');
  if (parts.length !== 2) return false;

  const [payload, signature] = parts;
  const expectedSignature = crypto.createHmac('sha256', secret).update(payload).digest('base64url');
  if (!safeEqual(expectedSignature, signature)) return false;

  try {
    const data = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
    return Number.isInteger(data.expiresAt) &&
      data.expiresAt > Math.floor(now / 1000) &&
      (!expectedRole ||
        data.role === expectedRole ||
        (expectedRole === 'admin' && data.role === undefined));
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
  return Boolean(config && verifySessionToken(getCookie(request, COOKIE_NAME), config.secret, Date.now(), 'admin'));
}

function isITRequest(request) {
  const config = getITAuthConfig();
  return Boolean(config && verifySessionToken(getCookie(request, IT_COOKIE_NAME), config.secret, Date.now(), 'it'));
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

function sessionCookie(token, request, cookieName = COOKIE_NAME) {
  const secure = request.headers && request.headers['x-forwarded-proto'] === 'https' ? '; Secure' : '';
  return `${cookieName}=${token}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${SESSION_TTL_SECONDS}${secure}`;
}

function expiredSessionCookie(request, cookieName = COOKIE_NAME) {
  const secure = request.headers && request.headers['x-forwarded-proto'] === 'https' ? '; Secure' : '';
  return `${cookieName}=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0${secure}`;
}

module.exports = {
  COOKIE_NAME,
  IT_COOKIE_NAME,
  SESSION_TTL_SECONDS,
  createSessionToken,
  expiredSessionCookie,
  getAdminAuthConfig,
  getITAuthConfig,
  isAdminRequest,
  isITRequest,
  isSameOriginRequest,
  safeEqual,
  sessionCookie,
  verifySessionToken
};
