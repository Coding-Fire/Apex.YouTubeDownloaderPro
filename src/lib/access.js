import { AsyncLocalStorage } from 'node:async_hooks';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import config from '../config.js';

/**
 * Optional YouTube account access.
 *
 * Apex never asks for a Google password and never performs a fake OAuth flow.
 * The only supported mechanism is user-supplied browser cookies, which yt-dlp
 * and Apex's public-page reader can use to avoid some server-verification
 * prompts. Cookies are kept in server memory, keyed by an opaque browser
 * session token, and are written to a short-lived 0600 file only while a
 * yt-dlp process is running.
 */

export class AccessError extends Error {
  constructor(message, { statusCode = 400, code = 'ACCESS_ERROR' } = {}) {
    super(message);
    this.name = 'AccessError';
    this.statusCode = statusCode;
    this.code = code;
  }
}

const COOKIE_NAME_RE = /^[!#$%&'*+\-.^_`|~0-9A-Za-z]{1,128}$/;
const ACCESS_ID_RE = /^[A-Za-z0-9_-]{16,128}$/;
const ALLOWED_COOKIE_DOMAIN_RE = /^\.?([a-z0-9-]+\.)*(youtube\.com|google\.com)$/i;

/** Armed while a request/download uses a cookie profile. */
const accessContext = new AsyncLocalStorage();

/** @param {unknown} value */
export function normalizeAccessId(value) {
  const id = String(value || '').trim();
  return ACCESS_ID_RE.test(id) ? id : '';
}

/** @param {string} id */
export function hashAccessId(id) {
  return crypto.createHash('sha256').update(String(id)).digest('hex');
}

function assertCookieName(name) {
  if (!COOKIE_NAME_RE.test(name)) {
    throw new AccessError(`The cookie name “${name.slice(0, 40)}” is not valid.`, {
      code: 'BAD_COOKIE_NAME'
    });
  }
}

function assertCookieValue(value) {
  if (String(value).length > 4096 || /[\u0000-\u001f\u007f]/.test(String(value))) {
    throw new AccessError('A cookie value is too long or contains control characters.', {
      code: 'BAD_COOKIE_VALUE'
    });
  }
}

function cookieDomainAllowed(domain) {
  return ALLOWED_COOKIE_DOMAIN_RE.test(String(domain || '').replace(/^\./, ''));
}

function normalizeDomain(raw) {
  const domain = String(raw || '').trim().toLowerCase();
  if (!/^\.?[a-z0-9.-]+$/.test(domain)) return '';
  const bare = domain.replace(/^\./, '');
  if (!cookieDomainAllowed(bare)) return '';
  return domain.startsWith('.') ? domain : `.${bare}`;
}

function normalizePath(raw) {
  const value = String(raw || '/').trim();
  if (!value.startsWith('/') || value.length > 512 || /[\u0000-\u001f]/.test(value)) return '/';
  return value;
}

function parseNetscapeLines(text) {
  /** @type {Map<string, string>} */
  const lines = new Map();
  const invalid = [];
  for (const rawLine of text.split(/\r?\n/)) {
    let line = rawLine.replace(/\r$/, '');
    if (!line.trim()) continue;
    let httpOnly = false;
    if (/^#HttpOnly_/i.test(line)) {
      httpOnly = true;
      line = line.slice('#HttpOnly_'.length);
    } else if (line.startsWith('#')) {
      continue;
    }

    const fields = line.split('\t');
    if (fields.length < 6) {
      invalid.push(line.slice(0, 60));
      continue;
    }
    // Standard Netscape exports have 7 fields. A few tools omit expiry and
    // produce 6; insert a session expiry so yt-dlp still reads the file.
    if (fields.length === 6) fields.splice(4, 0, '0');
    if (fields.length < 7) {
      invalid.push(line.slice(0, 60));
      continue;
    }

    const domain = normalizeDomain(fields[0]);
    const includeSubdomains = String(fields[1] || 'TRUE').toUpperCase() === 'TRUE' ? 'TRUE' : 'FALSE';
    const cookiePath = normalizePath(fields[2]);
    const secure = String(fields[3] || 'TRUE').toUpperCase() === 'TRUE' ? 'TRUE' : 'FALSE';
    const expiry = /^\d{1,12}$/.test(fields[4]) ? fields[4] : '0';
    const name = fields[5];
    const value = fields.slice(6).join('\t');

    if (!domain) {
      invalid.push(`disallowed domain for ${name || 'cookie'}`);
      continue;
    }
    try {
      assertCookieName(name);
      assertCookieValue(value);
    } catch {
      invalid.push(`invalid value for ${name || 'cookie'}`);
      continue;
    }

    // Ignore cookies that expired long ago; session cookies use expiry 0.
    if (Number(expiry) > 0 && Number(expiry) * 1000 < Date.now() - 60_000) continue;

    const normalized = `${httpOnly ? '#HttpOnly_' : ''}${domain}\t${includeSubdomains}\t${cookiePath}\t${secure}\t${expiry}\t${name}\t${value}`;
    lines.set(`${domain}\t${cookiePath}\t${name}`, normalized);
  }
  return { lines, invalid };
}

function parseHeaderLines(text) {
  /** @type {Map<string, string>} */
  const lines = new Map();
  const raw = text
    .replace(/^\s*cookie\s*:\s*/i, '')
    .split(/\r?\n/)
    .join(';');
  for (const part of raw.split(';')) {
    const piece = part.trim();
    if (!piece) continue;
    const eq = piece.indexOf('=');
    if (eq <= 0) {
      throw new AccessError(
        'Each cookie must look like name=value. A lone session ID is not a complete cookie header; use the Session ID field or a full cookies.txt export.',
        { code: 'BAD_COOKIE_HEADER' }
      );
    }
    const name = piece.slice(0, eq).trim();
    let value = piece.slice(eq + 1).trim();
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1);
    }
    try {
      assertCookieName(name);
      assertCookieValue(value);
    } catch (error) {
      throw new AccessError(`${error.message} Paste a browser cookies.txt export if the header contains unusual characters.`, {
        code: error.code || 'BAD_COOKIE_HEADER'
      });
    }
    const normalized = `.youtube.com\tTRUE\t/\tTRUE\t2147483647\t${name}\t${value}`;
    lines.set(`.youtube.com\t/\t${name}`, normalized);
  }
  return { lines, invalid: [] };
}

/**
 * Accepts either a Netscape cookies.txt export or a Cookie header string.
 * Only YouTube/Google cookie domains are kept. Values are never logged.
 *
 * @param {string} raw
 * @returns {{ cookieText: string, cookieCount: number, hasYouTubeCookies: boolean, signInLikely: boolean, warning: string|null }}
 */
export function parseCookieInput(raw) {
  const text = String(raw ?? '').replace(/^\uFEFF/, '').trim();
  if (!text) {
    throw new AccessError('Paste a cookies.txt export or a Cookie header first.', { code: 'EMPTY_COOKIES' });
  }
  if (Buffer.byteLength(text, 'utf8') > config.cookieMaxBytes) {
    throw new AccessError(`The cookie payload is larger than the ${Math.round(config.cookieMaxBytes / 1024)} KB server limit.`, {
      statusCode: 413,
      code: 'COOKIE_TOO_LARGE'
    });
  }

  const looksNetscape = /^#\s*Netscape HTTP Cookie File/i.test(text)
    || text.split(/\r?\n/).some((line) => line.split('\t').length >= 6);
  const parsed = looksNetscape ? parseNetscapeLines(text) : parseHeaderLines(text);
  const cookieText = [...parsed.lines.values()].join('\n');
  if (!cookieText) {
    const detail = parsed.invalid.length ? ` ${parsed.invalid.slice(0, 3).join('; ')}.` : '';
    throw new AccessError(`No usable YouTube or Google cookies were found.${detail}`, {
      code: 'NO_YOUTUBE_COOKIES'
    });
  }

  const summary = summarizeCookieText(cookieText);
  return {
    cookieText,
    cookieCount: summary.cookieCount,
    hasYouTubeCookies: summary.hasYouTubeCookies,
    signInLikely: summary.signInLikely,
    warning: summary.warning
  };
}

/** @param {string} cookieText */
export function summarizeCookieText(cookieText) {
  const names = new Set();
  let cookieCount = 0;
  let hasYouTubeCookies = false;
  for (const line of String(cookieText || '').split(/\r?\n/)) {
    const clean = line.startsWith('#HttpOnly_') ? line.slice('#HttpOnly_'.length) : line;
    if (!clean || clean.startsWith('#')) continue;
    const fields = clean.split('\t');
    if (fields.length < 7) continue;
    const domain = fields[0].toLowerCase();
    if (!cookieDomainAllowed(domain)) continue;
    if (domain.endsWith('youtube.com')) hasYouTubeCookies = true;
    names.add(fields[5]);
    cookieCount += 1;
  }

  const sid = names.has('SID') || names.has('__Secure-1PSID') || names.has('__Secure-3PSID');
  const proof = names.has('HSID')
    || names.has('SSID')
    || names.has('APISID')
    || names.has('SAPISID')
    || names.has('__Secure-1PAPISID')
    || names.has('__Secure-3PAPISID')
    || names.has('LOGIN_INFO');
  const signInLikely = sid && proof;

  let warning = null;
  if (!hasYouTubeCookies) {
    warning = 'These cookies are for Google but not youtube.com. YouTube downloads usually need youtube.com cookies too.';
  } else if (!sid) {
    warning = 'No YouTube sign-in session cookie (SID or __Secure-1PSID) was found. Downloads will probably still be treated as signed out.';
  } else if (!proof) {
    warning = 'A session cookie was found, but the usual companion cookies (HSID, SSID, APISID/SAPISID, or LOGIN_INFO) are missing. A lone session ID is usually not enough for YouTube.';
  } else {
    warning = 'A signed-in YouTube cookie set is loaded. YouTube can still ask for verification; cookies reduce, but do not eliminate, that risk.';
  }

  return { cookieCount, hasYouTubeCookies, signInLikely, warning };
}

/** True when a URL belongs to a host where the stored cookies apply. */
function cookieMatches(cookieDomain, cookiePath, secure, target) {
  const host = target.hostname.toLowerCase();
  const domain = cookieDomain.replace(/^\./, '').toLowerCase();
  if (host !== domain && !host.endsWith(`.${domain}`)) return false;
  const targetPath = target.pathname || '/';
  if (cookiePath && cookiePath !== '/' && !targetPath.startsWith(cookiePath)) return false;
  if (secure && target.protocol !== 'https:') return false;
  return true;
}

/**
 * Builds the Cookie header for an allow-listed fetch. This is intentionally
 * limited to YouTube/Google cookie domains and never accepts arbitrary hosts.
 *
 * @param {string} cookieText
 * @param {string} pageUrl
 */
export function cookieHeaderForUrl(cookieText, pageUrl) {
  let target;
  try {
    target = new URL(String(pageUrl));
  } catch {
    return '';
  }
  if (target.protocol !== 'https:') return '';
  const parts = [];
  let bytes = 0;
  for (const line of String(cookieText || '').split(/\r?\n/)) {
    const clean = line.startsWith('#HttpOnly_') ? line.slice('#HttpOnly_'.length) : line;
    if (!clean || clean.startsWith('#')) continue;
    const fields = clean.split('\t');
    if (fields.length < 7) continue;
    const [domain, , cookiePath, secure, expiry, name, value] = fields;
    if (!cookieMatches(domain, cookiePath, secure === 'TRUE', target)) continue;
    if (Number(expiry) > 0 && Number(expiry) * 1000 < Date.now()) continue;
    const pair = `${name}=${value}`;
    bytes += Buffer.byteLength(pair) + 2;
    if (bytes > 16 * 1024) break;
    parts.push(pair);
  }
  return parts.join('; ');
}

/** Runs a callback with a cookie profile available to yt-dlp/page fetches. */
export function withAccess(cookieText, callback) {
  return accessContext.run({ cookieText: String(cookieText || '') }, callback);
}

/** @returns {string} */
export function getActiveCookieText() {
  return accessContext.getStore()?.cookieText || '';
}

/** @returns {string} */
export function getActiveCookieHeader(pageUrl) {
  return cookieHeaderForUrl(getActiveCookieText(), pageUrl);
}

/** @returns {Promise<{ file: string, dir: string }>} */
export async function writeCookieTempFile(cookieText) {
  await fs.mkdir(config.cookieTempDir, { recursive: true });
  const dir = await fs.mkdtemp(path.join(config.cookieTempDir, 'session-'));
  const file = path.join(dir, 'cookies.txt');
  await fs.writeFile(file, cookieText, { encoding: 'utf8', mode: 0o600 });
  return { file, dir };
}

/** @param {{ dir?: string } | null} temp */
export async function removeCookieTempFile(temp) {
  if (!temp?.dir) return;
  await fs.rm(temp.dir, { recursive: true, force: true }).catch(() => {});
}

/**
 * In-memory, per-browser cookie profiles. A server restart intentionally
 * discards them: keeping account cookies on disk would be a much larger
 * security liability, and reconnecting takes a few seconds.
 */
export class AccessStore {
  constructor({ ttlMs = config.accessSessionMs, maxProfiles = config.accessMaxProfiles } = {}) {
    this.ttlMs = ttlMs;
    this.maxProfiles = Math.max(1, Number(maxProfiles) || 1);
    /** @type {Map<string, { cookieText: string, cookieCount: number, signInLikely: boolean, warning: string|null, createdAt: number, updatedAt: number, expiresAt: number }>} */
    this.profiles = new Map();
    this.timer = setInterval(() => this.sweep(), 10 * 60_000);
    this.timer.unref?.();
  }

  /** @param {string} id */
  getProfile(id) {
    const accessId = normalizeAccessId(id);
    if (!accessId) return null;
    const key = hashAccessId(accessId);
    const profile = this.profiles.get(key);
    if (!profile) return null;
    if (Date.now() >= profile.expiresAt) {
      this.profiles.delete(key);
      return null;
    }
    profile.expiresAt = Date.now() + this.ttlMs;
    return profile;
  }

  /** @param {string} id */
  getCookies(id) {
    return this.getProfile(id)?.cookieText || '';
  }

  /** @param {string} id */
  status(id) {
    const accessId = normalizeAccessId(id);
    const profile = this.getProfile(accessId);
    if (!profile) {
      return {
        enabled: config.cookieAccessEnabled,
        connected: false,
        cookieCount: 0,
        signInLikely: false,
        warning: null,
        updatedAt: null,
        expiresAt: null
      };
    }
    return {
      enabled: config.cookieAccessEnabled,
      connected: true,
      cookieCount: profile.cookieCount,
      signInLikely: profile.signInLikely,
      warning: profile.warning,
      updatedAt: profile.updatedAt,
      expiresAt: profile.expiresAt
    };
  }

  /** @param {string} id @param {string} raw */
  setCookies(id, raw) {
    if (!config.cookieAccessEnabled) {
      throw new AccessError('Server-side YouTube cookies are disabled with ALLOW_COOKIE_ACCESS=0.', {
        statusCode: 403,
        code: 'COOKIE_ACCESS_DISABLED'
      });
    }
    const accessId = normalizeAccessId(id);
    if (!accessId) {
      throw new AccessError('A valid browser access token is required before connecting cookies.', {
        statusCode: 400,
        code: 'MISSING_ACCESS_ID'
      });
    }
    const parsed = parseCookieInput(raw);
    const now = Date.now();
    const profile = {
      cookieText: parsed.cookieText,
      cookieCount: parsed.cookieCount,
      signInLikely: parsed.signInLikely,
      warning: parsed.warning,
      createdAt: now,
      updatedAt: now,
      expiresAt: now + this.ttlMs
    };
    this.profiles.set(hashAccessId(accessId), profile);
    // Bound worst-case memory: each profile can hold up to cookieMaxBytes.
    while (this.profiles.size > this.maxProfiles) {
      const oldest = this.profiles.keys().next().value;
      this.profiles.delete(oldest);
    }
    return this.status(accessId);
  }

  /** @param {string} id */
  clear(id) {
    const accessId = normalizeAccessId(id);
    if (!accessId) return false;
    return this.profiles.delete(hashAccessId(accessId));
  }

  sweep() {
    const now = Date.now();
    for (const [key, profile] of this.profiles) {
      if (now >= profile.expiresAt) this.profiles.delete(key);
    }
  }

  /** @returns {number} */
  get size() {
    return this.profiles.size;
  }
}

export const accessStore = new AccessStore();
