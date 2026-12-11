import crypto from 'node:crypto';
import path from 'node:path';

const WINDOWS_RESERVED = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\..*)?$/i;

/**
 * Produces a safe cross-platform filename component (no directories).
 * @param {string} value
 * @param {string} [fallback]
 * @param {string} [extension] optional extension without a leading dot
 */
export function sanitizeFilename(value, fallback = 'apex-youtube', extension = '') {
  let name = String(value ?? '')
    .replace(/[\u0000-\u001f\u007f]/g, ' ')
    .replace(/[<>:"/\\|?*]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/[. ]+$/g, '');

  // Drop path-like "." and ".." fragments left after separators became spaces.
  name = name.split(' ').filter((token) => !/^\.+$/.test(token)).join(' ').trim();

  if (!name || name === '.' || name === '..') name = fallback;
  if (WINDOWS_RESERVED.test(name)) name = `${name} file`;
  if (name.length > 110) name = name.slice(0, 110).trim();
  if (/^[. ]+$/.test(name)) name = fallback;

  const ext = String(extension || '').replace(/^\.+/, '').replace(/[^a-z0-9]/gi, '').slice(0, 8);
  return ext ? `${name}.${ext}` : name;
}

/**
 * Builds an attachment/inline Content-Disposition header that survives Unicode.
 * @param {'attachment'|'inline'} type
 * @param {string} filename
 */
export function contentDisposition(type, filename) {
  const safe = sanitizeFilename(filename, 'apex-youtube');
  const ascii = safe.replace(/[^\x20-\x7e]/g, '_').replace(/["\\]/g, '_');
  const encoded = encodeURIComponent(safe).replace(/['()]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
  return `${type}; filename="${ascii}"; filename*=UTF-8''${encoded}`;
}

/**
 * Parses yt-dlp human sizes such as "10.00MiB", "~ 1.2GiB", "512KiB".
 * @param {string} text
 * @returns {number|null}
 */
export function parseByteSize(text) {
  const match = String(text || '').match(/([\d.]+)\s*([KMGT]?)i?B/i);
  if (!match) return null;
  const value = Number.parseFloat(match[1]);
  if (!Number.isFinite(value)) return null;
  const units = { '': 1, K: 1024, M: 1024 ** 2, G: 1024 ** 3, T: 1024 ** 4 };
  return Math.round(value * (units[match[2].toUpperCase()] || 1));
}

/** @param {number|null|undefined} bytes */
export function formatBytes(bytes) {
  const n = Number(bytes);
  if (!Number.isFinite(n) || n < 0) return null;
  if (n < 1024) return `${n} B`;
  const units = ['KB', 'MB', 'GB', 'TB'];
  let value = n / 1024;
  let index = 0;
  while (value >= 1024 && index < units.length - 1) {
    value /= 1024;
    index += 1;
  }
  return `${value.toFixed(value >= 10 ? 1 : 2)} ${units[index]}`;
}

/** @param {number} [bytes] */
export function randomId(bytes = 12) {
  return crypto.randomBytes(bytes).toString('hex');
}

const MIME_BY_EXT = {
  '.mp4': 'video/mp4',
  '.m4v': 'video/mp4',
  '.webm': 'video/webm',
  '.mkv': 'video/x-matroska',
  '.mov': 'video/quicktime',
  '.m4a': 'audio/mp4',
  '.mp3': 'audio/mpeg',
  '.opus': 'audio/ogg',
  '.ogg': 'audio/ogg',
  '.wav': 'audio/wav',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.svg': 'image/svg+xml',
  '.zip': 'application/zip'
};

/** @param {string} filename */
export function mimeForFilename(filename) {
  return MIME_BY_EXT[path.extname(String(filename || '')).toLowerCase()] || 'application/octet-stream';
}

const ERROR_MAP = [
  [/\b(sign in to confirm|confirm (?:that )?you(?:'|’)re not a bot|not a bot|confirm you(?:'|’)re a human)\b/i,
    'YouTube is asking this server to verify the request. Open Settings → YouTube account access and connect cookies from your own signed-in browser session, then retry. Cookies reduce this check but do not guarantee access.'],
  [/\b(private video|private content|login required|members[- ]only|requires payment|join this channel)\b/i,
    'This video is private, members-only, or requires a signed-in account. Apex only downloads public content.'],
  [/\b(age[- ]restricted|confirm your age|inappropriate for some users)\b/i,
    'YouTube marks this video as age-restricted. Apex does not bypass age gates.'],
  [/\b(video unavailable|this video is unavailable|has been removed|deleted video|not available in your country|blocked it in your country)\b/i,
    'YouTube reports that this video is unavailable, removed, or region-blocked.'],
  [/\b(live event will begin|premieres in|is upcoming|upcoming live)\b/i,
    'This is an upcoming or live stream. Wait until the finished video is public.'],
  [/\b(is live|live stream|currently live)\b/i,
    'Live streams cannot be downloaded while they are live. Try again after the stream ends.'],
  [/\b(drm|protected by drm)\b/i,
    'This video is DRM-protected and cannot be downloaded.'],
  [/\b(unsupported url|not a valid url|is not a valid)\b/i,
    'That link does not point to a downloadable YouTube video.'],
  [/\b(sign in|bot|confirm you.re not a bot|cookies)\b/i,
    'YouTube asked for verification for this request. If you control a YouTube account, connect its cookies under Settings → YouTube account access, then retry. Otherwise try again later.'],
  [/\b(timed out|timeout|connection reset|network is unreachable|getaddrinfo)\b/i,
    'YouTube could not be reached in time. Check the server connection and try again.'],
  [/\b(http error 403|forbidden)\b/i,
    'YouTube temporarily refused this media request (HTTP 403). Retry the download.'],
  [/\b(no space left|enospc)\b/i,
    'The server is out of disk space. Free space or increase storage, then retry.'],
  [/\b(requested format not available|requested format is not available)\b/i,
    'That exact format is no longer available. Pick another quality and try again.']
];

/**
 * Converts noisy yt-dlp stderr into a short, honest message.
 * @param {string} stderr
 * @param {string} [fallback]
 */
export function friendlyYtDlpError(stderr, fallback = 'YouTube extraction failed.') {
  const text = String(stderr || '');
  for (const [pattern, message] of ERROR_MAP) {
    if (pattern.test(text)) return message;
  }
  const useful = text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line && !line.startsWith('[debug]'))
    .filter((line) => /error|unable|failed|warning/i.test(line))
    .slice(-2)
    .join(' ')
    .replace(/^ERROR:\s*/i, '')
    .slice(0, 300);
  return useful || fallback;
}

/**
 * Trims arbitrary text to a safe display length without splitting surrogate pairs.
 * @param {unknown} value
 * @param {number} [max]
 */
export function clampText(value, max = 6000) {
  const text = typeof value === 'string' ? value : '';
  if (text.length <= max) return text;
  return `${text.slice(0, max).replace(/[\uD800-\uDBFF]$/, '')}…`;
}
