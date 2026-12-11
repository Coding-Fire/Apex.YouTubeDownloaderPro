import http from 'node:http';
import fs from 'node:fs/promises';
import fsSync from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

import config from './config.js';
import { parseYouTubeInput } from './lib/urlParser.js';
import {
  extractVideo,
  extractPlaylist,
  extractChannel,
  enrichWithChannelAvatar,
  videoCache,
  playlistCache,
  channelCache
} from './lib/youtube.js';
import { DownloadManager } from './lib/downloads.js';
import { streamImage } from './lib/proxy.js';
import { streamZipFiles, cleanArchiveName } from './lib/zip.js';
import { getEngineStatus, runYtDlp } from './lib/ytdlp.js';
import {
  AccessError,
  accessStore,
  normalizeAccessId,
  withAccess
} from './lib/access.js';
import { contentDisposition, friendlyYtDlpError, mimeForFilename } from './lib/utils.js';

const brotliCompress = promisify(zlib.brotliCompress);
const gzipCompress = promisify(zlib.gzip);

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.json': 'application/json; charset=utf-8',
  '.ico': 'image/x-icon',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webmanifest': 'application/manifest+json'
};

const SPA_ROUTES = new Set(['/video', '/shorts', '/playlist', '/channel', '/manager', '/settings']);
const STATIC_FILES = [
  'index.html',
  'styles.css',
  'app.js',
  'api-config.js',
  'theme-init.js',
  'favicon.svg',
  'Apex.YouTubeDownloaderPro Logo.jpeg',
  'favicon_io/favicon.ico',
  'favicon_io/favicon-16x16.png',
  'favicon_io/favicon-32x32.png',
  'favicon_io/apple-touch-icon.png',
  'favicon_io/android-chrome-192x192.png',
  'favicon_io/android-chrome-512x512.png',
  'favicon_io/site.webmanifest'
];

const STATIC_ALIASES = new Map([
  ['/favicon.ico', '/favicon_io/favicon.ico'],
  ['/apple-touch-icon.png', '/favicon_io/apple-touch-icon.png']
]);

/**
 * @param {http.IncomingMessage} req
 * @param {number} [maxBytes]
 */
async function readJsonBody(req, maxBytes = 256 * 1024) {
  const chunks = [];
  let total = 0;
  for await (const chunk of req) {
    total += chunk.length;
    if (total > maxBytes) {
      throw Object.assign(new Error('Request payload is too large.'), { statusCode: 413, code: 'PAYLOAD_TOO_LARGE' });
    }
    chunks.push(chunk);
  }
  const raw = Buffer.concat(chunks).toString('utf8').trim();
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw new Error('not an object');
    }
    return parsed;
  } catch {
    throw Object.assign(new Error('Invalid JSON payload.'), { statusCode: 400, code: 'BAD_JSON' });
  }
}

/**
 * @param {http.IncomingMessage} req
 * @param {http.ServerResponse} res
 * @param {number} statusCode
 * @param {any} payload
 * @param {Record<string, string>} [extraHeaders]
 */
async function sendJson(req, res, statusCode, payload, extraHeaders = {}) {
  const raw = Buffer.from(JSON.stringify(payload), 'utf8');
  const acceptEncoding = String(req.headers['accept-encoding'] || '');
  const headers = {
    'Content-Type': 'application/json; charset=utf-8',
    'X-Content-Type-Options': 'nosniff',
    'Cache-Control': 'no-store',
    ...extraHeaders
  };

  if (raw.length > 1024 && acceptEncoding.includes('br')) {
    const compressed = await brotliCompress(raw, {
      params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 4 }
    });
    res.writeHead(statusCode, { ...headers, 'Content-Encoding': 'br', 'Content-Length': String(compressed.length) });
    res.end(compressed);
    return;
  }
  if (raw.length > 1024 && acceptEncoding.includes('gzip')) {
    const compressed = await gzipCompress(raw);
    res.writeHead(statusCode, { ...headers, 'Content-Encoding': 'gzip', 'Content-Length': String(compressed.length) });
    res.end(compressed);
    return;
  }

  res.writeHead(statusCode, { ...headers, 'Content-Length': String(raw.length) });
  res.end(raw);
}

function securityHeaders() {
  return {
    'Content-Security-Policy': [
      "default-src 'self'",
      "base-uri 'none'",
      "object-src 'none'",
      "frame-ancestors 'none'",
      "form-action 'self'",
      "img-src 'self' data:",
      "media-src 'self' blob:",
      "font-src 'self'",
      "style-src 'self' 'unsafe-inline'",
      "script-src 'self'",
      "connect-src 'self'"
    ].join('; '),
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
    'Referrer-Policy': 'strict-origin-when-cross-origin',
    'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), payment=(), usb=()',
    'Cross-Origin-Opener-Policy': 'same-origin'
  };
}

/**
 * Fixed-window rate limiter keyed by client IP. This is deliberately small and
 * dependency-free; a production deployment can place a WAF/reverse proxy in
 * front for stronger protection.
 */
class RateLimiter {
  constructor() {
    /** @type {Map<string, { count: number, resetAt: number }>} */
    this.buckets = new Map();
    this.timer = setInterval(() => this.sweep(), 60_000);
    this.timer.unref?.();
  }

  /** @param {http.IncomingMessage} req */
  clientKey(req) {
    if (config.trustProxy) {
      const forwarded = String(req.headers['x-forwarded-for'] || '').split(',')[0].trim();
      if (forwarded && forwarded.length <= 64) return forwarded;
    }
    return req.socket.remoteAddress || 'unknown';
  }

  /**
   * @param {http.IncomingMessage} req
   * @param {number} limit
   * @param {string} [scope]
   * @returns {{ allowed: boolean, retryAfterSeconds: number, remaining: number }}
   */
  take(req, limit, scope = 'global') {
    const key = `${scope}:${this.clientKey(req)}`;
    const now = Date.now();
    let bucket = this.buckets.get(key);
    if (!bucket || now >= bucket.resetAt) {
      bucket = { count: 0, resetAt: now + config.rateLimitWindowMs };
      this.buckets.set(key, bucket);
    }
    bucket.count += 1;
    const allowed = bucket.count <= limit;
    return {
      allowed,
      remaining: Math.max(0, limit - bucket.count),
      retryAfterSeconds: Math.max(1, Math.ceil((bucket.resetAt - now) / 1000))
    };
  }

  sweep() {
    const now = Date.now();
    for (const [key, bucket] of this.buckets) {
      if (now >= bucket.resetAt) this.buckets.delete(key);
    }
  }
}

async function loadStaticAssets() {
  const assets = new Map();
  for (const name of STATIC_FILES) {
    try {
      const raw = await fs.readFile(path.join(config.publicDir, name));
      const etag = `"${crypto.createHash('sha1').update(raw).digest('base64url')}"`;
      const [br, gz] = await Promise.all([
        brotliCompress(raw, { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 5 } }),
        gzipCompress(raw)
      ]);
      assets.set(`/${name}`, {
        raw,
        br,
        gz,
        etag,
        contentType: MIME_TYPES[path.extname(name)] || 'application/octet-stream'
      });
    } catch {
      // Optional asset absent.
    }
  }
  return assets;
}

function safeInt(value, fallback, min, max) {
  const number = Number.parseInt(String(value ?? ''), 10);
  if (!Number.isFinite(number)) return fallback;
  return Math.min(max, Math.max(min, number));
}

/**
 * @param {http.IncomingMessage} req
 * @param {http.ServerResponse} res
 * @param {import('./lib/downloads.js').DownloadManager} downloads
 */
async function streamJobFile(req, res, downloads, id) {
  const file = downloads.getJobFile(id);
  if (!file) {
    await sendJson(req, res, 404, { error: 'This file is not ready or has expired.', code: 'FILE_NOT_READY' });
    return;
  }
  const resolved = path.resolve(file.path);
  if (!resolved.startsWith(path.resolve(config.downloadsDir) + path.sep)) {
    await sendJson(req, res, 403, { error: 'Invalid file location.', code: 'FORBIDDEN_FILE' });
    return;
  }

  const stat = await fs.stat(resolved);
  const total = stat.size;
  const rangeHeader = String(req.headers.range || '');
  const baseHeaders = {
    'Content-Type': file.contentType,
    'Content-Disposition': contentDisposition('attachment', file.fileName),
    'Accept-Ranges': 'bytes',
    'Cache-Control': 'private, no-store',
    'X-Content-Type-Options': 'nosniff'
  };

  let start = 0;
  let end = total - 1;
  let status = 200;
  if (rangeHeader) {
    const match = rangeHeader.match(/^bytes=(\d*)-(\d*)$/);
    if (!match) {
      res.writeHead(416, { ...baseHeaders, 'Content-Range': `bytes */${total}` });
      res.end();
      return;
    }
    if (match[1] === '' && match[2] === '') {
      res.writeHead(416, { ...baseHeaders, 'Content-Range': `bytes */${total}` });
      res.end();
      return;
    }
    if (match[1] === '') {
      const suffix = Number.parseInt(match[2], 10);
      start = Math.max(0, total - suffix);
    } else {
      start = Number.parseInt(match[1], 10);
      if (match[2] !== '') end = Math.min(total - 1, Number.parseInt(match[2], 10));
    }
    if (!Number.isFinite(start) || !Number.isFinite(end) || start > end || start >= total) {
      res.writeHead(416, { ...baseHeaders, 'Content-Range': `bytes */${total}` });
      res.end();
      return;
    }
    status = 206;
    baseHeaders['Content-Range'] = `bytes ${start}-${end}/${total}`;
    baseHeaders['Content-Length'] = String(end - start + 1);
  } else {
    baseHeaders['Content-Length'] = String(total);
  }

  res.writeHead(status, baseHeaders);
  if (req.method === 'HEAD') {
    res.end();
    return;
  }

  const stream = fsSync.createReadStream(resolved, { start, end });
  stream.on('error', () => {
    if (!res.destroyed) res.destroy();
  });
  res.on('close', () => stream.destroy());
  stream.pipe(res);
}

/**
 * Builds the application server.
 * @param {{ isDev?: boolean }} [options]
 */
export async function createAppServer({ isDev = config.isDev } = {}) {
  const rateLimiter = new RateLimiter();
  const downloads = await new DownloadManager().init();
  let staticAssets = await loadStaticAssets();

  const server = http.createServer(async (req, res) => {
    const reqStart = performance.now();
    const baseHeaders = securityHeaders();
    for (const [key, value] of Object.entries(baseHeaders)) res.setHeader(key, value);

    let urlObj;
    try {
      urlObj = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
    } catch {
      res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Bad request');
      return;
    }
    const pathname = urlObj.pathname;
    const isApi = pathname.startsWith('/api/');
    const accessId = normalizeAccessId(req.headers['x-apex-access']);
    const cookieText = accessStore.getCookies(accessId);

    if (isApi) {
      const origin = req.headers.origin;
      if (origin && config.allowedOrigins.includes(origin)) {
        res.setHeader('Access-Control-Allow-Origin', origin);
        res.setHeader('Vary', 'Origin');
        res.setHeader('Access-Control-Allow-Methods', 'GET, HEAD, POST, DELETE, OPTIONS');
        res.setHeader('Access-Control-Allow-Headers', 'Content-Type, X-Apex-Access');
        res.setHeader('Access-Control-Max-Age', '86400');
      }
      if (req.method === 'OPTIONS') {
        res.writeHead(origin && !config.allowedOrigins.includes(origin) ? 403 : 204);
        res.end();
        return;
      }
    }

    try {
      if (!isApi) {
        if (req.method !== 'GET' && req.method !== 'HEAD') {
          await sendJson(req, res, 405, { error: 'Method not allowed.' });
          return;
        }

        if (isDev) staticAssets = await loadStaticAssets();
        const isRoute = pathname === '/' || pathname === '/index.html' || SPA_ROUTES.has(pathname.replace(/\/+$/, ''));
        let decodedPath = pathname;
        try { decodedPath = decodeURIComponent(pathname); } catch {}
        const aliasPath = STATIC_ALIASES.get(decodedPath) || decodedPath;
        const assetKey = isRoute ? '/index.html' : aliasPath;
        const asset = staticAssets.get(assetKey);
        if (asset) {
          if (req.headers['if-none-match'] === asset.etag) {
            res.writeHead(304, { ETag: asset.etag });
            res.end();
            return;
          }
          const acceptEncoding = String(req.headers['accept-encoding'] || '');
          const isHtml = assetKey === '/index.html';
          const headers = {
            'Content-Type': asset.contentType,
            'ETag': asset.etag,
            'Cache-Control': isHtml ? 'no-cache' : 'public, max-age=3600',
            'X-Content-Type-Options': 'nosniff'
          };
          let body = asset.raw;
          if (acceptEncoding.includes('br')) {
            body = asset.br;
            headers['Content-Encoding'] = 'br';
          } else if (acceptEncoding.includes('gzip')) {
            body = asset.gz;
            headers['Content-Encoding'] = 'gzip';
          }
          headers['Content-Length'] = String(body.length);
          res.writeHead(200, headers);
          res.end(req.method === 'HEAD' ? undefined : body);
          return;
        }

        await sendJson(req, res, 404, { error: 'Page not found.' });
        return;
      }

      // All API methods are rate limited. Extraction and downloads have tighter
      // buckets than polling endpoints.
      const isExtract = pathname === '/api/extract';
      const isQueue = req.method === 'POST' && (pathname === '/api/downloads' || pathname === '/api/downloads/batch');
      const limit = isExtract ? config.extractRateLimit : isQueue ? config.downloadRateLimit : config.rateLimitRequests;
      const rate = rateLimiter.take(req, limit, isExtract ? 'extract' : isQueue ? 'download' : 'api');
      res.setHeader('X-RateLimit-Remaining', String(rate.remaining));
      if (!rate.allowed) {
        await sendJson(req, res, 429, {
          error: `Too many requests. Try again in ${rate.retryAfterSeconds} seconds.`,
          code: 'RATE_LIMITED'
        }, { 'Retry-After': String(rate.retryAfterSeconds) });
        return;
      }

      if (pathname === '/api/health' && req.method === 'GET') {
        const refresh = urlObj.searchParams.get('refresh') === '1';
        const engines = await getEngineStatus({ force: refresh });
        await sendJson(req, res, 200, {
          ok: true,
          status: 'ok',
          app: config.appName,
          version: config.version,
          uptimeSeconds: Math.round(process.uptime()),
          node: process.version,
          engines,
          queue: downloads.stats(),
          cache: {
            video: videoCache.stats(),
            playlist: playlistCache.stats(),
            channel: channelCache.stats()
          },
          limits: {
            maxPlaylistItems: config.maxPlaylistItems,
            channelPageSize: config.channelPageSize,
            channelAllMaxEntries: config.channelAllMaxEntries,
            maxBatchItems: config.maxBatchItems,
            maxZipItems: config.maxZipItems,
            maxZipBytes: config.maxZipBytes,
            retentionMinutes: Math.round(config.retentionMs / 60_000)
          },
          access: {
            enabled: config.cookieAccessEnabled,
            profiles: accessStore.size
          }
        });
        return;
      }

      if (pathname === '/api/access' && req.method === 'GET') {
        await sendJson(req, res, 200, {
          ok: true,
          access: accessStore.status(accessId),
          supported: 'Netscape cookies.txt export or a Cookie header from a signed-in youtube.com session',
          note: 'Cookies are kept in server memory for this browser session only. Apex never asks for a Google password and does not bypass DRM, private videos, or age gates.'
        });
        return;
      }

      if (pathname === '/api/access' && req.method === 'POST') {
        if (!accessId) {
          await sendJson(req, res, 400, {
            error: 'A browser access token is required. Reload Apex and try again.',
            code: 'MISSING_ACCESS_ID'
          });
          return;
        }
        const body = await readJsonBody(req, Math.min(1024 * 1024, config.cookieMaxBytes + 16 * 1024));
        const status = accessStore.setCookies(accessId, body.cookies);
        await sendJson(req, res, 200, { ok: true, access: status });
        return;
      }

      if (pathname === '/api/access' && req.method === 'DELETE') {
        accessStore.clear(accessId);
        await sendJson(req, res, 200, { ok: true, access: accessStore.status(accessId) });
        return;
      }

      if (pathname === '/api/access/verify' && req.method === 'POST') {
        if (!cookieText) {
          await sendJson(req, res, 400, {
            error: 'Connect YouTube cookies before testing account access.',
            code: 'NO_ACCESS_PROFILE'
          });
          return;
        }
        if (!config.cookieAccessEnabled) {
          await sendJson(req, res, 403, {
            error: 'Server-side YouTube cookies are disabled with ALLOW_COOKIE_ACCESS=0.',
            code: 'COOKIE_ACCESS_DISABLED'
          });
          return;
        }
        const started = Date.now();
        const result = await withAccess(cookieText, () => runYtDlp([
          '--simulate',
          '--skip-download',
          '--no-warnings',
          '--no-playlist',
          '--print', '%(title)s',
          '--',
          'https://www.youtube.com/watch?v=Lbnb_HZP9io'
        ], { timeoutMs: 45_000, allowFailure: true }));
        if (result.code !== 0) {
          throw new AccessError(
            `The cookie request did not reach YouTube successfully. ${friendlyYtDlpError(result.stderr, 'Check that the cookies are current and belong to your own account.')}`,
            { statusCode: 502, code: 'ACCESS_TEST_FAILED' }
          );
        }
        const title = result.stdout.split(/\r?\n/).map((line) => line.trim()).find(Boolean) || 'YouTube video';
        await sendJson(req, res, 200, {
          ok: true,
          title: title.slice(0, 200),
          elapsedMs: Date.now() - started,
          signedInLikely: Boolean(accessStore.status(accessId).signInLikely)
        });
        return;
      }

      if (pathname === '/api/extract' && req.method === 'POST') {
        const body = await readJsonBody(req, 16 * 1024);
        const parsed = parseYouTubeInput(body.url);
        if (!parsed) {
          await sendJson(req, res, 400, {
            error: 'Enter a valid YouTube video, Shorts, playlist, channel, @handle, or youtu.be link.',
            code: 'INVALID_URL'
          });
          return;
        }

        const result = await withAccess(cookieText, async () => {
          if (parsed.kind === 'video' || parsed.kind === 'shorts') {
            return extractVideo(parsed);
          }
          if (parsed.kind === 'playlist') {
            return extractPlaylist(parsed, {
              limit: safeInt(body.limit, config.maxPlaylistItems, 1, config.maxPlaylistItems)
            });
          }
          const tab = String(body.tab || parsed.tab || 'videos');
          return extractChannel(parsed, {
            tab,
            query: String(body.query || '').slice(0, 120),
            offset: safeInt(body.offset, 0, 0, 10_000),
            limit: safeInt(body.limit, config.channelPageSize, 1, 48),
            all: body.all === true
          });
        });

        const totalMs = Math.max(0.1, Number((performance.now() - reqStart).toFixed(1)));
        await sendJson(req, res, 200, {
          ok: true,
          kind: result.kind || result.data?.kind,
          cache: result.cache || 'MISS',
          fetchMs: result.fetchMs ?? null,
          totalMs,
          data: result.data
        }, {
          'X-Cache': result.cache || 'MISS',
          'X-Response-Time': `${totalMs}ms`
        });
        return;
      }

      // Image proxy. Only allow-listed YouTube image hosts are fetched.
      if (pathname === '/api/image' && (req.method === 'GET' || req.method === 'HEAD')) {
        if (req.method === 'HEAD') {
          const url = urlObj.searchParams.get('url') || '';
          if (!url) {
            await sendJson(req, res, 400, { error: 'Missing image URL.' });
            return;
          }
          // The proxy streams a GET; for HEAD just answer 200 so <img> previews
          // never fail. Real bytes are served by GET.
          res.writeHead(200, { 'Content-Type': 'image/jpeg', 'Cache-Control': 'public, max-age=21600' });
          res.end();
          return;
        }
        await streamImage(req, res, {
          url: urlObj.searchParams.get('url') || '',
          download: urlObj.searchParams.get('download') === '1',
          filename: urlObj.searchParams.get('filename') || ''
        });
        return;
      }

      if (pathname === '/api/maintenance/cache' && req.method === 'POST') {
        videoCache.store.clear();
        playlistCache.store.clear();
        channelCache.store.clear();
        await sendJson(req, res, 200, { ok: true, cleared: true });
        return;
      }

      if (pathname === '/api/downloads' && req.method === 'GET') {
        await sendJson(req, res, 200, {
          ok: true,
          jobs: downloads.list(),
          stats: downloads.stats(),
          serverTime: Date.now()
        });
        return;
      }

      if (pathname === '/api/downloads' && req.method === 'POST') {
        const body = await readJsonBody(req, 32 * 1024);
        const job = await downloads.createVideoJob({
          url: body.url,
          selection: body.selection || {},
          group: body.group || {},
          accessId
        });
        await sendJson(req, res, 202, { ok: true, job }, { Location: `/api/downloads/${job.id}` });
        return;
      }

      if (pathname === '/api/downloads/batch' && req.method === 'POST') {
        const body = await readJsonBody(req, 256 * 1024);
        const groupName = String(body.group?.name || body.name || 'Apex collection').slice(0, 120);
        const result = downloads.createBatchJobs({
          items: Array.isArray(body.items) ? body.items : [],
          group: {
            id: body.group?.id ? String(body.group.id).slice(0, 80) : crypto.randomBytes(8).toString('hex'),
            name: groupName
          },
          accessId
        });
        await sendJson(req, res, 202, { ok: true, ...result });
        return;
      }

      if (pathname === '/api/downloads/bulk' && req.method === 'POST') {
        const body = await readJsonBody(req, 64 * 1024);
        const result = await downloads.bulkAction({
          action: String(body.action || ''),
          ids: Array.isArray(body.ids) ? body.ids : [],
          all: body.all === true
        });
        await sendJson(req, res, 200, { ok: true, ...result });
        return;
      }

      if (pathname === '/api/downloads/zip' && req.method === 'GET') {
        const ids = String(urlObj.searchParams.get('ids') || '')
          .split(',')
          .map((id) => id.trim())
          .filter(Boolean);
        const files = downloads.getZipFiles(ids);
        const archiveName = cleanArchiveName(urlObj.searchParams.get('name') || 'apex-youtube-downloads');
        await streamZipFiles(res, files.map((file) => ({ path: file.path, name: file.name || file.job?.fileName })), { archiveName });
        return;
      }

      const jobMatch = pathname.match(/^\/api\/downloads\/([a-f0-9]{16,32})(?:\/(pause|resume|cancel|retry|file))?$/i);
      if (jobMatch) {
        const id = jobMatch[1];
        const action = jobMatch[2] || '';
        if (!action && req.method === 'GET') {
          const job = downloads.get(id);
          if (!job) {
            await sendJson(req, res, 404, { error: 'Download not found.', code: 'JOB_NOT_FOUND' });
            return;
          }
          await sendJson(req, res, 200, { ok: true, job });
          return;
        }
        if (!action && req.method === 'DELETE') {
          const result = await downloads.remove(id);
          await sendJson(req, res, 200, { ok: true, ...result });
          return;
        }
        if (action === 'file' && (req.method === 'GET' || req.method === 'HEAD')) {
          await streamJobFile(req, res, downloads, id);
          return;
        }
        if (action && req.method === 'POST') {
          if (action === 'pause') {
            await sendJson(req, res, 200, { ok: true, job: downloads.pause(id) });
            return;
          }
          if (action === 'resume') {
            await sendJson(req, res, 200, { ok: true, job: downloads.resume(id) });
            return;
          }
          if (action === 'cancel') {
            await sendJson(req, res, 200, { ok: true, job: await downloads.cancel(id) });
            return;
          }
          if (action === 'retry') {
            await sendJson(req, res, 200, { ok: true, job: downloads.retry(id) });
            return;
          }
        }
        await sendJson(req, res, 405, { error: 'Method not allowed for this download action.' });
        return;
      }

      await sendJson(req, res, 404, { error: 'API endpoint not found.' });
    } catch (error) {
      if (res.headersSent) {
        if (!res.destroyed) res.destroy();
        return;
      }
      const status = Number(error.statusCode) || 500;
      if (status >= 500) {
        console.error(`[${new Date().toISOString()}] ${req.method} ${pathname} -> ${status}:`, error.message);
      }
      await sendJson(req, res, status, {
        error: error.message || 'Unexpected server error.',
        code: error.code || 'SERVER_ERROR'
      }).catch(() => {
        if (!res.destroyed) res.destroy();
      });
    }
  });

  server.keepAliveTimeout = 65_000;
  server.headersTimeout = 66_000;
  server.requestTimeout = 15 * 60_000;

  return { server, downloads, rateLimiter };
}

const isDirectRun = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isDirectRun) {
  const { server, downloads } = await createAppServer();
  server.listen(config.port, config.host, () => {
    const shownHost = config.host === '0.0.0.0' ? '127.0.0.1' : config.host;
    console.log(`${config.appName} v${config.version} running at http://${shownHost}:${config.port}`);
    console.log(`yt-dlp: ${config.ytDlpPath}`);
    console.log(`FFmpeg: ${config.ffmpegPath}`);
    console.log(`Downloads: ${config.downloadsDir}`);
  });

  let shuttingDown = false;
  const shutdown = async (signal) => {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log(`\n${signal} received. Pausing downloads and shutting down…`);
    try { await downloads.shutdown(); } catch {}
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(0), 6_000).unref();
  };
  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
}
