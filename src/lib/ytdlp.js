import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import config from '../config.js';
import {
  getActiveCookieHeader,
  getActiveCookieText,
  removeCookieTempFile,
  writeCookieTempFile
} from './access.js';
import { friendlyYtDlpError } from './utils.js';

const MAX_STDOUT_BYTES = 40 * 1024 * 1024;
const MAX_STDERR_BYTES = 512 * 1024;

const BASE_ARGS = [
  '--no-colors',
  '--no-warnings',
  '--socket-timeout', '20',
  '--retries', '2',
  '--extractor-retries', '2',
  '--cache-dir', path.join(config.dataDir, 'yt-dlp-cache')
];

/**
 * Kills a child process and its descendants. yt-dlp can spawn FFmpeg, so a
 * plain child.kill() can leave an orphaned encoder behind on Windows.
 * Only a numeric PID from the OS is passed to taskkill (no shell interpolation).
 * @param {import('node:child_process').ChildProcess} child
 */
export function killProcessTree(child) {
  if (!child || child.exitCode !== null || child.killed) return;
  const pid = child.pid;
  if (!pid) return;
  if (process.platform === 'win32') {
    try {
      const killer = spawn('taskkill', ['/pid', String(pid), '/T', '/F'], {
        windowsHide: true,
        stdio: 'ignore'
      });
      killer.on('error', () => {
        try { child.kill('SIGKILL'); } catch {}
      });
    } catch {
      try { child.kill('SIGKILL'); } catch {}
    }
  } else {
    try {
      process.kill(-pid, 'SIGTERM');
    } catch {
      try { child.kill('SIGTERM'); } catch {}
    }
  }
}

function insertCookieArgs(args, cookieFile) {
  if (!cookieFile) return args;
  const marker = args.lastIndexOf('--');
  if (marker >= 0) {
    return [...args.slice(0, marker), '--cookies', cookieFile, ...args.slice(marker)];
  }
  return [...args, '--cookies', cookieFile];
}

/**
 * Runs yt-dlp with an optional in-memory cookie profile. The profile is
 * materialized into a short-lived 0600 file, passed with --cookies, and
 * removed as soon as the process exits.
 *
 * @param {string[]} args
 * @param {{
 *   timeoutMs?: number,
 *   signal?: AbortSignal,
 *   onLine?: (line: string) => void,
 *   maxStdoutBytes?: number,
 *   allowFailure?: boolean,
 *   cookies?: string
 * }} [options]
 * @returns {Promise<{ code: number, stdout: string, stderr: string }>}
 */
export async function runYtDlp(args, options = {}) {
  const cookieText = String(options.cookies ?? getActiveCookieText() ?? '');
  let temp = null;
  try {
    if (cookieText) temp = await writeCookieTempFile(cookieText);
    return await runYtDlpProcess(insertCookieArgs(args, temp?.file), options);
  } finally {
    await removeCookieTempFile(temp);
  }
}

/**
 * @param {string[]} args
 * @param {{
 *   timeoutMs?: number,
 *   signal?: AbortSignal,
 *   onLine?: (line: string) => void,
 *   maxStdoutBytes?: number,
 *   allowFailure?: boolean
 * }} [options]
 * @returns {Promise<{ code: number, stdout: string, stderr: string }>}
 */
function runYtDlpProcess(args, options = {}) {
  const {
    timeoutMs = config.metadataTimeoutMs,
    signal,
    onLine = null,
    maxStdoutBytes = MAX_STDOUT_BYTES,
    allowFailure = false
  } = options;

  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(Object.assign(new Error('Download paused or canceled.'), { code: 'ABORTED' }));
      return;
    }

    let child;
    try {
      child = spawn(config.ytDlpPath, [...BASE_ARGS, ...args], {
        windowsHide: true,
        shell: false,
        env: {
          ...process.env,
          PYTHONIOENCODING: 'utf-8',
          NO_COLOR: '1'
        },
        stdio: ['ignore', 'pipe', 'pipe']
      });
    } catch (error) {
      reject(Object.assign(new Error(`Could not start yt-dlp: ${error.message}`), { code: 'SPAWN_FAILED' }));
      return;
    }

    const stdoutChunks = [];
    const stderrChunks = [];
    let stdoutBytes = 0;
    let stderrBytes = 0;
    let lineBuffer = '';
    let settled = false;
    let timedOut = false;
    let aborted = false;

    const cleanup = () => {
      clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
    };

    const finish = (fn, payload) => {
      if (settled) return;
      settled = true;
      cleanup();
      fn(payload);
    };

    const onAbort = () => {
      aborted = true;
      killProcessTree(child);
    };

    signal?.addEventListener('abort', onAbort, { once: true });

    const timer = setTimeout(() => {
      timedOut = true;
      killProcessTree(child);
    }, timeoutMs);
    timer.unref?.();

    if (onLine) {
      child.stdout.on('data', (chunk) => {
        lineBuffer += chunk.toString('utf8');
        const lines = lineBuffer.split(/\r?\n/);
        lineBuffer = lines.pop() || '';
        for (const line of lines) {
          if (line.trim()) {
            try { onLine(line.trim()); } catch {}
          }
        }
      });
    }

    child.stdout.on('data', (chunk) => {
      stdoutBytes += chunk.length;
      if (stdoutBytes > maxStdoutBytes) {
        killProcessTree(child);
        finish(reject, Object.assign(new Error('yt-dlp produced too much output.'), { code: 'OUTPUT_LIMIT' }));
        return;
      }
      if (!onLine) stdoutChunks.push(chunk);
    });

    child.stderr.on('data', (chunk) => {
      if (stderrBytes < MAX_STDERR_BYTES) {
        stderrChunks.push(chunk);
        stderrBytes += chunk.length;
      }
    });

    child.on('error', (error) => {
      finish(reject, Object.assign(new Error(`yt-dlp failed to launch: ${error.message}`), { code: 'SPAWN_FAILED' }));
    });

    child.on('close', (code) => {
      if (onLine && lineBuffer.trim()) {
        try { onLine(lineBuffer.trim()); } catch {}
      }
      const stdout = onLine ? '' : Buffer.concat(stdoutChunks).toString('utf8');
      const stderr = Buffer.concat(stderrChunks).toString('utf8');

      if (aborted) {
        finish(reject, Object.assign(new Error('Download paused or canceled.'), {
          code: 'ABORTED', stdout, stderr, killed: true
        }));
        return;
      }
      if (timedOut) {
        finish(reject, Object.assign(new Error('The YouTube request timed out.'), {
          code: 'TIMEOUT', stdout, stderr
        }));
        return;
      }
      if (code !== 0 && !allowFailure) {
        finish(reject, Object.assign(new Error(friendlyYtDlpError(stderr)), {
          code: 'YTDLP_ERROR', exitCode: code, stdout, stderr
        }));
        return;
      }
      finish(resolve, { code: code ?? 0, stdout, stderr });
    });
  });
}

/**
 * Fetches one JSON object from yt-dlp.
 * @param {string} url
 * @param {{ flat?: boolean, start?: number, end?: number, timeoutMs?: number }} [options]
 */
export async function fetchYtDlpJson(url, options = {}) {
  const { flat = false, start = 1, end = 1, timeoutMs = config.metadataTimeoutMs } = options;
  const args = ['--dump-single-json', '--no-playlist'];
  if (flat) {
    args.length = 1;
    args.push(
      '--flat-playlist',
      '--ignore-errors',
      '--playlist-start', String(Math.max(1, start)),
      '--playlist-end', String(Math.max(1, end))
    );
  }
  args.push('--', url);

  const { stdout } = await runYtDlp(args, { timeoutMs });
  const text = stdout.replace(/^\uFEFF/, '').trim();
  if (!text) throw Object.assign(new Error('YouTube returned no metadata for this link.'), { code: 'EMPTY_METADATA' });
  try {
    return JSON.parse(text);
  } catch {
    throw Object.assign(new Error('YouTube returned malformed metadata. Please retry.'), { code: 'BAD_METADATA' });
  }
}

/** Runs a lightweight yt-dlp version query. */
export async function getYtDlpVersion() {
  try {
    const { stdout } = await runYtDlp(['--version'], { timeoutMs: 8_000 });
    return stdout.trim().split(/\r?\n/).pop() || 'unknown';
  } catch {
    return null;
  }
}

/** Runs a lightweight FFmpeg version query. */
export async function getFfmpegVersion() {
  return new Promise((resolve) => {
    let child;
    try {
      child = spawn(config.ffmpegPath, ['-version'], {
        windowsHide: true,
        shell: false,
        stdio: ['ignore', 'pipe', 'ignore']
      });
    } catch {
      resolve(null);
      return;
    }
    let output = '';
    const timer = setTimeout(() => killProcessTree(child), 5_000);
    child.stdout.on('data', (chunk) => { output += chunk.toString('utf8'); });
    child.on('close', () => {
      clearTimeout(timer);
      const match = output.match(/ffmpeg version\s+([^\s]+)/i);
      resolve(match?.[1] || null);
    });
    child.on('error', () => {
      clearTimeout(timer);
      resolve(null);
    });
  });
}

function binaryExists(binaryPath) {
  if (!binaryPath) return false;
  if (!binaryPath.includes(path.sep) && !binaryPath.includes('/')) return true; // PATH lookup
  try {
    return fs.statSync(binaryPath).isFile();
  } catch {
    return false;
  }
}

let engineStatusCache = null;
let engineStatusAt = 0;

/**
 * Reports whether the bundled tools are present and their versions (cached).
 */
export async function getEngineStatus({ force = false } = {}) {
  if (!force && engineStatusCache && Date.now() - engineStatusAt < 10 * 60_000) {
    return engineStatusCache;
  }
  const [ytDlpVersion, ffmpegVersion] = await Promise.all([getYtDlpVersion(), getFfmpegVersion()]);
  engineStatusCache = {
    ytDlp: {
      configured: config.ytDlpPath,
      available: Boolean(ytDlpVersion) && binaryExists(config.ytDlpPath),
      version: ytDlpVersion
    },
    ffmpeg: {
      configured: config.ffmpegPath,
      available: Boolean(ffmpegVersion) && binaryExists(config.ffmpegPath),
      version: ffmpegVersion
    }
  };
  engineStatusAt = Date.now();
  return engineStatusCache;
}

/**
 * Best-effort channel avatar lookup for a single video page. yt-dlp does not
 * expose channel_thumbnail for videos, so we read the channel page og:image.
 * This is cached by the caller and never blocks a download.
 * @param {string} channelUrl
 * @returns {Promise<string|null>}
 */
export async function fetchChannelAvatarFromPage(channelUrl) {
  const html = await fetchYouTubeChannelHtml(channelUrl);
  if (!html) return null;
  const og = html.match(/<meta\s+property="og:image"\s+content="([^"]+)"/i)?.[1]
    || html.match(/<meta\s+content="([^"]+)"\s+property="og:image"/i)?.[1]
    || null;
  if (!og) return null;
  try {
    const decoded = og.replace(/&amp;/g, '&');
    const url = new URL(decoded);
    if (url.protocol !== 'https:') return null;
    if (!/^yt3\.googleusercontent\.com$|^yt3\.ggpht\.com$/i.test(url.hostname)) return null;
    return url.toString();
  } catch {
    return null;
  }
}

/**
 * Reads the public subscriber/video counts from the channel page's
 * accessibility label, e.g. "15.2 million subscribers, 6.2K videos".
 * Best-effort; returns nulls instead of guessing.
 * @param {string} channelUrl
 */
export async function fetchChannelPageStats(channelUrl) {
  const html = await fetchYouTubeChannelHtml(channelUrl);
  if (!html) return null;
  const label = html.match(/accessibilityLabel\\?":\\?"([^"\\]*\bsubscribers?\b[^"\\]*)/i)?.[1] || '';
  if (!label) return null;

  const subsText = label.match(/([\d.,]+\s*(?:thousand|million|billion|[KMB])?)\s+subscribers?/i)?.[1] || '';
  const videosText = label.match(/([\d.,]+\s*(?:thousand|million|billion|[KMB])?)\s+videos?/i)?.[1] || '';
  return {
    subscriberCount: parseCompactCount(subsText),
    videoCount: parseCompactCount(videosText)
  };
}

/**
 * @param {string} value e.g. "15.2 million", "6.2K", "1,234"
 * @returns {number|null}
 */
export function parseCompactCount(value) {
  const text = String(value || '').trim().toLowerCase().replace(/,/g, '');
  const match = text.match(/^([\d.]+)\s*(thousand|million|billion|k|m|b)?$/);
  if (!match) return null;
  const number = Number.parseFloat(match[1]);
  if (!Number.isFinite(number)) return null;
  const units = { thousand: 1e3, k: 1e3, million: 1e6, m: 1e6, billion: 1e9, b: 1e9 };
  return Math.round(number * (units[match[2]] || 1));
}

async function fetchYouTubeChannelHtml(channelUrl) {
  return fetchYouTubePage(channelUrl);
}

/**
 * Fetches a public YouTube HTML page with a strict host allow-list. Used for
 * best-effort extras such as channel artwork, public counters, and the entries
 * of a dynamically generated YouTube Mix (which yt-dlp refuses to enumerate).
 *
 * @param {string} pageUrl
 * @param {{ timeoutMs?: number }} [options]
 * @returns {Promise<string|null>}
 */
export async function fetchYouTubePage(pageUrl, { timeoutMs = 8_000 } = {}) {
  const allowedHosts = new Set([
    'youtube.com', 'www.youtube.com', 'm.youtube.com', 'music.youtube.com',
    'consent.youtube.com', 'accounts.google.com'
  ]);
  let parsed;
  try {
    parsed = new URL(String(pageUrl));
  } catch {
    return null;
  }
  if (parsed.protocol !== 'https:' || !allowedHosts.has(parsed.hostname.toLowerCase())) return null;

  try {
    const accountCookies = getActiveCookieHeader(parsed.toString());
    const cookieHeader = ['CONSENT=YES+1', accountCookies].filter(Boolean).join('; ');
    const res = await fetch(parsed.toString(), {
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
        'Accept-Language': 'en-US,en;q=0.9',
        'Accept': 'text/html,application/xhtml+xml',
        'Cookie': cookieHeader
      },
      redirect: 'follow',
      signal: AbortSignal.timeout(timeoutMs)
    });
    if (!res.ok) return null;
    if (!allowedHosts.has(new URL(res.url).hostname.toLowerCase())) return null;
    const html = await res.text();
    // Public watch/channel pages are ~1-2 MB. Refuse an unexpectedly huge
    // response instead of holding it all in memory.
    if (html.length > 12 * 1024 * 1024) return null;
    return html;
  } catch {
    return null;
  }
}

/**
 * POSTs to YouTube's own Innertube endpoint for public continuation data.
 * The URL host and path are validated before any cookie is attached.
 *
 * @param {string} pageUrl
 * @param {{ body: any, timeoutMs?: number }} options
 * @returns {Promise<any|null>}
 */
export async function postYouTubeInnertube(pageUrl, { body, timeoutMs = 15_000 } = {}) {
  let parsed;
  try {
    parsed = new URL(String(pageUrl));
  } catch {
    return null;
  }
  if (parsed.protocol !== 'https:' || !/^www\.youtube\.com$|^youtube\.com$/i.test(parsed.hostname)) return null;
  if (!parsed.pathname.startsWith('/youtubei/')) return null;

  try {
    const accountCookies = getActiveCookieHeader(parsed.toString());
    const cookieHeader = ['CONSENT=YES+1', accountCookies].filter(Boolean).join('; ');
    const res = await fetch(parsed.toString(), {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
        'Accept-Language': 'en-US,en;q=0.9',
        'Accept': 'application/json',
        'Cookie': cookieHeader,
        'X-YouTube-Client-Name': '1',
        'X-YouTube-Client-Version': '2.20261209.09.00'
      },
      body: JSON.stringify(body),
      redirect: 'error',
      signal: AbortSignal.timeout(timeoutMs)
    });
    if (!res.ok) return null;
    const text = await res.text();
    if (text.length > 12 * 1024 * 1024) return null;
    try {
      return JSON.parse(text);
    } catch {
      return null;
    }
  } catch {
    return null;
  }
}
