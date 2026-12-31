'use strict';








 

const { resolveProfile } = require('./identity');

const LOGIN_URL = 'https://discord.com/login';
const CACHE_TTL_MS = 30 * 60_000;
const REQUEST_TIMEOUT_MS = 10_000;
const CACHE = new Map(); 

function parseBuildNumber(html) {
  const match = /["']?BUILD_NUMBER["']?\s*:\s*["']?(\d+)/.exec(String(html || ''));
  if (!match) return null;
  const value = Number(match[1]);
  return Number.isSafeInteger(value) && value > 0 ? value : null;
}

function parseSetCookies(headers) {
  let list = [];
  if (headers && typeof headers.getSetCookie === 'function') {
    list = headers.getSetCookie();
  } else if (headers && typeof headers.get === 'function') {
    const raw = headers.get('set-cookie');
    if (raw) list = [raw];
  }

  const cookies = {};
  for (const entry of list || []) {
    const pair = String(entry).split(';')[0];
    const eq = pair.indexOf('=');
    if (eq <= 0) continue;
    const name = pair.slice(0, eq).trim();
    const value = pair.slice(eq + 1).trim();
    if ((name === '__dcfduid' || name === '__sdcfduid') && value) cookies[name] = value;
  }
  return cookies;
}

function cookieHeaderFrom(cookies) {
  const parts = [];
  if (cookies && cookies.__dcfduid) parts.push(`__dcfduid=${cookies.__dcfduid}`);
  if (cookies && cookies.__sdcfduid) parts.push(`__sdcfduid=${cookies.__sdcfduid}`);
  return parts.join('; ');
}

 
function buildLoginRequestHeaders(profile) {
  const headers = {
    'user-agent': profile.userAgent,
    accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8',
    'accept-language': profile.headers['accept-language'] || 'en-US,en;q=0.9',
    'sec-fetch-dest': 'document',
    'sec-fetch-mode': 'navigate',
    'sec-fetch-site': 'none',
    'sec-fetch-user': '?1',
    'upgrade-insecure-requests': '1',
  };
  if (profile.headers['sec-ch-ua']) {
    headers['sec-ch-ua'] = profile.headers['sec-ch-ua'];
    headers['sec-ch-ua-mobile'] = profile.headers['sec-ch-ua-mobile'];
    headers['sec-ch-ua-platform'] = profile.headers['sec-ch-ua-platform'];
  }
  return headers;
}

async function fetchDiscordBootstrap(profileId, options = {}) {
  const profile = resolveProfile(profileId);
  const fetchImpl = options.fetchImpl || globalThis.fetch;
  if (typeof fetchImpl !== 'function') return null;

  const timeoutMs = Math.max(1000, Number(options.timeoutMs) || REQUEST_TIMEOUT_MS);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  if (timer.unref) timer.unref();

  try {
    const response = await fetchImpl(LOGIN_URL, {
      method: 'GET',
      headers: buildLoginRequestHeaders(profile),
      redirect: 'follow',
      signal: controller.signal,
    });
    if (!response || !response.ok) return null;
    const html = await response.text();
    const cookies = parseSetCookies(response.headers);
    const cookie = cookieHeaderFrom(cookies);
    return {
      profile: profile.id,
      buildNumber: parseBuildNumber(html),
      cookies,
      cookie: cookie || null,
      fetchedAt: Date.now(),
    };
  } catch (error) {
    return null;
  } finally {
    clearTimeout(timer);
  }
}




 
async function getDiscordBootstrap(profileId, options = {}) {
  const profile = resolveProfile(profileId);
  const cached = CACHE.get(profile.id);
  const ttlMs = Number.isFinite(options.ttlMs) ? options.ttlMs : CACHE_TTL_MS;
  if (cached && Date.now() - cached.fetchedAt < ttlMs) return cached.value;

  const value = await fetchDiscordBootstrap(profile.id, options);
  if (value) {
    CACHE.set(profile.id, { value, fetchedAt: value.fetchedAt });
    return value;
  }
  return cached ? cached.value : null;
}

function clearBootstrapCache() {
  CACHE.clear();
}

module.exports = {
  LOGIN_URL,
  CACHE_TTL_MS,
  parseBuildNumber,
  parseSetCookies,
  cookieHeaderFrom,
  buildLoginRequestHeaders,
  fetchDiscordBootstrap,
  getDiscordBootstrap,
  clearBootstrapCache,
};
