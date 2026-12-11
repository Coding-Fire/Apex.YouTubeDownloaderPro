import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const rootDir = path.resolve(import.meta.dirname, '..');

/**
 * Minimal .env loader. Existing environment variables always win, so hosting
 * providers can supply secrets/configuration without editing files.
 */
function loadDotEnv() {
  try {
    const envPath = path.join(rootDir, '.env');
    if (!fs.existsSync(envPath)) return;
    const content = fs.readFileSync(envPath, 'utf8');
    for (const rawLine of content.split(/\r?\n/)) {
      const line = rawLine.trim();
      if (!line || line.startsWith('#')) continue;
      const eq = line.indexOf('=');
      if (eq <= 0) continue;
      const key = line.slice(0, eq).trim();
      let value = line.slice(eq + 1).trim();
      if (
        (value.startsWith('"') && value.endsWith('"')) ||
        (value.startsWith("'") && value.endsWith("'"))
      ) {
        value = value.slice(1, -1);
      }
      if (!(key in process.env)) process.env[key] = value;
    }
  } catch {
    // .env is optional.
  }
}

loadDotEnv();

function intEnv(name, fallback, { min = 0, max = Number.MAX_SAFE_INTEGER } = {}) {
  const value = Number.parseInt(process.env[name] || '', 10);
  if (!Number.isFinite(value)) return fallback;
  return Math.min(max, Math.max(min, value));
}

function boolEnv(name, fallback = false) {
  const value = String(process.env[name] || '').trim().toLowerCase();
  if (!value) return fallback;
  return value === '1' || value === 'true' || value === 'yes' || value === 'on';
}

function resolveBinary(explicit, fallback) {
  const candidate = explicit && explicit.trim() ? explicit.trim() : fallback;
  if (!candidate) return null;
  // Allow a bare command name (resolved by the OS) or an absolute/relative path.
  if (candidate.includes(path.sep) || candidate.includes('/')) {
    return path.resolve(rootDir, candidate);
  }
  return candidate;
}

let ytDlpPath = '';
let ffmpegPath = '';
try {
  const youtubedlConstants = require('youtube-dl-exec').constants;
  ytDlpPath = youtubedlConstants?.YOUTUBE_DL_PATH || '';
} catch {
  // Fall through to a PATH lookup below.
}
try {
  const ffmpegStatic = require('ffmpeg-static');
  ffmpegPath = typeof ffmpegStatic === 'string' ? ffmpegStatic : '';
} catch {
  // Fall through to a PATH lookup below.
}

const dataDir = path.resolve(rootDir, process.env.DATA_DIR || './data');
const allowedOrigins = [
  ...(process.env.ALLOWED_ORIGINS || process.env.FRONTEND_ORIGIN || '')
    .split(',')
    .map((origin) => origin.trim())
    .filter(Boolean),
  // These are the public frontend domains for the deployed project. Keep
  // them available even when a host's ALLOWED_ORIGINS value is incomplete.
  'https://apex-youtubedownloaderpro.vercel.app',
  'https://apex-youtubedownloaderpro.netlify.app'
];

export const config = {
  rootDir,
  publicDir: path.join(rootDir, 'public'),
  dataDir,
  downloadsDir: path.join(dataDir, 'downloads'),
  jobsFile: path.join(dataDir, 'jobs.json'),
  cookieTempDir: path.join(dataDir, '.cookie-tmp'),
  host: process.env.HOST || '0.0.0.0',
  port: intEnv('PORT', 3000, { min: 0, max: 65535 }),
  isDev: process.env.NODE_ENV === 'development',
  trustProxy: boolEnv('TRUST_PROXY', false),
  allowedOrigins: [...new Set(allowedOrigins)],

  ytDlpPath: resolveBinary(process.env.YTDLP_PATH, ytDlpPath || 'yt-dlp'),
  ffmpegPath: resolveBinary(process.env.FFMPEG_PATH, ffmpegPath || 'ffmpeg'),

  maxConcurrentDownloads: intEnv('MAX_CONCURRENT_DOWNLOADS', 2, { min: 1, max: 8 }),
  maxQueueSize: intEnv('MAX_QUEUE_SIZE', 200, { min: 1, max: 2000 }),
  maxBatchItems: intEnv('MAX_BATCH_ITEMS', 50, { min: 1, max: 200 }),
  metadataTimeoutMs: intEnv('METADATA_TIMEOUT_MS', 60_000, { min: 5_000, max: 300_000 }),
  downloadTimeoutMs: intEnv('DOWNLOAD_TIMEOUT_MS', 3_600_000, { min: 60_000, max: 21_600_000 }),
  retentionMs: intEnv('RETENTION_MINUTES', 180, { min: 5, max: 10_080 }) * 60_000,
  minFreeDiskMb: intEnv('MIN_FREE_DISK_MB', 1024, { min: 0, max: 1_048_576 }),
  maxZipBytes: intEnv('MAX_ZIP_BYTES', 4 * 1024 ** 3 - 16 * 1024 ** 2, {
    min: 1024 * 1024,
    max: 0xffffffff - 1024 * 1024
  }),
  maxZipItems: intEnv('MAX_ZIP_ITEMS', 100, { min: 1, max: 500 }),

  // Optional YouTube account cookies. They live in memory keyed by an opaque
  // per-browser token; --cookies files are created only for the lifetime of a
  // yt-dlp call. Disable this entirely on a public shared instance if desired.
  cookieAccessEnabled: boolEnv('ALLOW_COOKIE_ACCESS', true),
  cookieMaxBytes: intEnv('COOKIE_MAX_BYTES', 256 * 1024, { min: 1024, max: 1024 * 1024 }),
  accessSessionMs: intEnv('ACCESS_SESSION_HOURS', 24, { min: 1, max: 168 }) * 3_600_000,
  accessMaxProfiles: intEnv('ACCESS_MAX_PROFILES', 200, { min: 1, max: 5000 }),

  rateLimitWindowMs: intEnv('RATE_LIMIT_WINDOW_MS', 60_000, { min: 1_000 }),
  rateLimitRequests: intEnv('RATE_LIMIT_REQUESTS', 180, { min: 10 }),
  extractRateLimit: intEnv('EXTRACT_RATE_LIMIT', 30, { min: 3 }),
  downloadRateLimit: intEnv('DOWNLOAD_RATE_LIMIT', 20, { min: 2 }),

  maxPlaylistItems: 100,
  channelPageSize: 24,
  // "Load all from YouTube" is intentionally bounded: a single flat channel
  // read can otherwise produce tens of thousands of entries and an unusable
  // browser page. Hosts can raise this deliberately.
  channelAllMaxEntries: intEnv('CHANNEL_ALL_MAX_ENTRIES', 2000, { min: 48, max: 10_000 }),
  channelAllTimeoutMs: intEnv('CHANNEL_ALL_TIMEOUT_MS', 180_000, { min: 15_000, max: 600_000 }),
  appName: 'Apex.YouTubeDownloaderPro',
  version: '1.0.0'
};

export default config;
