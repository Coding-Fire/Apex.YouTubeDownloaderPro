/* Apex.YouTubeDownloaderPro — vanilla client application. */
const $ = (selector, root = document) => root.querySelector(selector);
const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];

const SETTINGS_KEY = 'apex_yt_settings_v1';
const HISTORY_KEY = 'apex_yt_history_v1';
const THEME_KEY = 'apex_yt_theme';
const AUTO_ZIP_KEY = 'apex_yt_auto_zip_v1';
const ACCESS_KEY = 'apex_yt_access_v1';
const MAX_BATCH = 50;
const MAX_JOB_SELECTION = 200;
const MAX_ZIP_SELECTION = 100;
const MIN_ZIP_PART_BYTES = 1 * 1024 * 1024;
const MAX_ZIP_PART_BYTES = 4 * 1024 ** 3 - 64 * 1024 ** 2;
const CONTENT_ROUTES = new Set(['home', 'video', 'shorts', 'playlist', 'channel']);

const DEFAULT_SETTINGS = {
  defaultMode: 'video',
  defaultQuality: 'best',
  defaultAudio: 'm4a',
  autoOpenManager: true,
  autoFetchPaste: true,
  autoDownload: false,
  autoZipMin: 4,
  splitZip: true,
  zipPartSize: '2gb',
  zipCustomSize: '750',
  zipCustomUnit: 'MB'
};

const PAGE_CONFIG = {
  home: {
    documentTitle: 'Apex.YouTube — Real YouTube Videos, Shorts, Playlists & Channels',
    title: 'YouTube, downloaded properly.<br><span class="hero-accent">No fake previews.</span>',
    badge: 'REAL MEDIA ENGINE',
    tagline: 'Videos · Shorts · Playlists · Channels · Original artwork',
    subtitle: 'Paste any public YouTube link. Apex reads the real formats with yt-dlp, merges with FFmpeg, and streams the finished file from a private download queue.',
    label: 'YouTube link, @handle, or channel ID',
    placeholder: 'Paste a link, e.g. https://www.youtube.com/watch?v=...',
    hint: 'Watch, youtu.be, Shorts, Music, playlists, channels, @handles',
    suggestions: [
      { label: 'NASA documentary', url: 'https://www.youtube.com/watch?v=Lbnb_HZP9io' },
      { label: 'NASA Short', url: 'https://www.youtube.com/shorts/k5Z7sFwFF7Q' },
      { label: 'Artemis playlist', url: 'https://www.youtube.com/playlist?list=PL2aBZuCeDwlRaF6AIey7ulmW1X0SHI1mQ' },
      { label: '@NASA channel', url: 'https://www.youtube.com/@NASA' }
    ],
    features: [
      ['01 · REAL FORMATS', 'Only what YouTube offers', 'Every quality option comes from the actual formats yt-dlp reports for that video. No invented resolutions or fake HD labels.'],
      ['02 · LOCAL PIPELINE', 'yt-dlp + FFmpeg on your server', 'Video streams are merged to MP4 and audio is converted locally. The browser only receives the finished file from a private queue.'],
      ['03 · STREAMING FILES', 'Download without buffering in RAM', 'Finished files are streamed with byte ranges. Large videos and ZIP bundles never have to sit in server memory.']
    ]
  },
  video: {
    documentTitle: 'Video Downloader — Apex.YouTube',
    title: 'Every real format,<br><span class="hero-accent">merged to MP4.</span>',
    badge: 'VIDEO DOWNLOADER',
    tagline: 'Watch links · youtu.be · embeds · YouTube Music · live replays',
    subtitle: 'Apex reads the formats YouTube actually publishes for the video, lets you pick a real quality, and merges the chosen video and audio streams with FFmpeg.',
    label: 'Public YouTube video link',
    placeholder: 'https://www.youtube.com/watch?v=… or https://youtu.be/…',
    hint: 'Watch, youtu.be, embed, live replay, or music.youtube.com',
    suggestions: [
      { label: 'NASA documentary', url: 'https://www.youtube.com/watch?v=Lbnb_HZP9io' },
      { label: 'Short via video tab', url: 'https://www.youtube.com/shorts/k5Z7sFwFF7Q' },
      { label: 'YouTube Music example', url: 'https://music.youtube.com/watch?v=Lbnb_HZP9io' }
    ]
  },
  shorts: {
    documentTitle: 'Shorts Downloader — Apex.YouTube',
    title: 'Shorts, vertical<br><span class="hero-accent">and untouched.</span>',
    badge: 'SHORTS DOWNLOADER',
    tagline: '9:16 artwork · real metadata · highest available quality',
    subtitle: 'Apex detects Shorts URLs, loads the true 1080 × 1920 vertical cover instead of a padded 16:9 frame, and lists only the formats YouTube offers for that Short.',
    label: 'Public YouTube Shorts link',
    placeholder: 'https://www.youtube.com/shorts/… or a youtu.be link',
    hint: 'Shorts URLs and youtu.be links; watch links are accepted too',
    suggestions: [
      { label: 'NASA Short', url: 'https://www.youtube.com/shorts/k5Z7sFwFF7Q' },
      { label: 'Another NASA Short', url: 'https://www.youtube.com/shorts/-62C9R_41Sc' },
      { label: 'Watch a Short', url: 'https://www.youtube.com/watch?v=myZ9kn9MIWQ' }
    ]
  },
  playlist: {
    documentTitle: 'Playlist Downloader — Apex.YouTube',
    title: 'Whole playlists,<br><span class="hero-accent">mixes included.</span>',
    badge: 'PLAYLIST & MIX DOWNLOADER',
    tagline: 'Real owner · real entries · generated YouTube Mixes · selectable batch queue',
    subtitle: 'Load up to 100 public playlist entries or the live panel of a YouTube Mix, choose a quality preset, and queue any selection. ZIP parts are built later from completed jobs in the Download Manager.',
    label: 'Public YouTube playlist or Mix link',
    placeholder: 'https://www.youtube.com/playlist?list=… or a watch link with list=RD…',
    hint: 'Playlist links, watch links with list=, and auto-generated YouTube Mix (RD…) links',
    suggestions: [
      { label: 'Artemis playlist', url: 'https://www.youtube.com/playlist?list=PL2aBZuCeDwlRaF6AIey7ulmW1X0SHI1mQ' },
      { label: 'YouTube Mix example', url: 'https://www.youtube.com/watch?v=-ZwgCqyp6reY&list=RDuWoYIOcOpwU&index=10' }
    ]
  },
  channel: {
    documentTitle: 'Channel Downloader — Apex.YouTube',
    title: 'Channels, unpacked<br><span class="hero-accent">without fake HD.</span>',
    badge: 'CHANNEL DOWNLOADER',
    tagline: 'Avatar · banner · uploads · Shorts · streams · playlists',
    subtitle: 'Browse a public channel, inspect original artwork at its true dimensions, search the channel, and queue real uploads page by page. Sorting applies only to results that are actually loaded.',
    label: 'Channel URL, @handle, or UC… channel ID',
    placeholder: 'https://www.youtube.com/@NASA  ·  @NASA  ·  UC…',
    hint: 'Channel URLs, @handles, /channel/UC…, /c/name, /user/name',
    suggestions: [
      { label: '@NASA', url: 'https://www.youtube.com/@NASA' },
      { label: '@NASA/videos', url: 'https://www.youtube.com/@NASA/videos' },
      { label: 'NASA channel ID', url: 'https://www.youtube.com/channel/UCLA_DiR1FfKNvjuUpBHmylQ' }
    ]
  }
};

const state = {
  route: 'home',
  settings: loadSettings(),
  history: loadHistory(),
  single: null,
  singleMode: 'video',
  playlistData: null,
  playlistSelection: new Set(),
  playlistPreset: null,
  channel: null,
  jobs: [],
  jobsStats: null,
  jobsHash: '',
  jobFilter: 'all',
  jobQuery: '',
  jobSelection: new Set(),
  autoZips: loadAutoZips(),
  autoZipChecking: false,
  autoQueueRunning: false,
  access: { status: null, loading: false, verifying: false },
  lastExtractionResult: null,
  jobFetching: false,
  extractToken: 0,
  extracting: false,
  health: null,
  lightbox: { scale: 1, fallbackUrl: '', url: '', title: '', naturalWidth: 0, naturalHeight: 0 },
  managerTimer: null,
  healthTimer: null,
  dragDepth: 0
};

/* ---------- Small utilities ---------- */

const HTML_ESCAPES = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
function esc(value) {
  return String(value ?? '').replace(/[&<>"']/g, (character) => HTML_ESCAPES[character]);
}

function loadSettings() {
  try {
    const parsed = JSON.parse(localStorage.getItem(SETTINGS_KEY) || 'null');
    if (!parsed || typeof parsed !== 'object') return { ...DEFAULT_SETTINGS };
    const merged = { ...DEFAULT_SETTINGS, ...parsed };
    merged.autoDownload = Boolean(merged.autoDownload);
    merged.autoZipMin = normalizeAutoZipMin(merged.autoZipMin);
    return merged;
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

function normalizeAutoZipMin(value) {
  const number = Number.parseInt(String(value ?? ''), 10);
  if (!Number.isFinite(number)) return DEFAULT_SETTINGS.autoZipMin;
  return Math.min(MAX_BATCH, Math.max(2, number));
}

function loadAutoZips() {
  try {
    const parsed = JSON.parse(localStorage.getItem(AUTO_ZIP_KEY) || '[]');
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((entry) => entry && typeof entry.groupId === 'string' && entry.groupId.length <= 80
        && typeof entry.name === 'string' && Number.isFinite(Number(entry.createdAt)))
      .slice(-20)
      .map((entry) => ({
        groupId: entry.groupId,
        name: String(entry.name).slice(0, 120) || 'Apex collection',
        createdAt: Number(entry.createdAt)
      }));
  } catch {
    return [];
  }
}

function saveAutoZips() {
  try {
    localStorage.setItem(AUTO_ZIP_KEY, JSON.stringify(state.autoZips.slice(-20)));
  } catch {}
}

function saveSettings() {
  try {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(state.settings));
  } catch {}
}

function zipUnitMultiplier(unit) {
  if (unit === 'KB') return 1024;
  if (unit === 'GB') return 1024 ** 3;
  return 1024 ** 2;
}

function serverZipLimitBytes() {
  const configured = Number(state.health?.limits?.maxZipBytes);
  if (!Number.isFinite(configured) || configured <= 0) return MAX_ZIP_PART_BYTES;
  return Math.min(MAX_ZIP_PART_BYTES, configured);
}

/** Target size for one ZIP part, before the server's own archive ceiling. */
function zipPartTargetBytes() {
  const presets = { '1gb': 1024 ** 3, '2gb': 2 * 1024 ** 3, '3gb': 3 * 1024 ** 3 };
  let bytes = presets[state.settings.zipPartSize] || presets['2gb'];
  if (state.settings.zipPartSize === 'custom') {
    const value = Number.parseFloat(state.settings.zipCustomSize);
    const unit = ['KB', 'MB', 'GB'].includes(state.settings.zipCustomUnit) ? state.settings.zipCustomUnit : 'MB';
    bytes = Number.isFinite(value) && value > 0 ? value * zipUnitMultiplier(unit) : presets['2gb'];
  }
  return Math.min(MAX_ZIP_PART_BYTES, Math.max(MIN_ZIP_PART_BYTES, Math.round(bytes)));
}

/** Actual part size used by the client, clamped to the server archive limit. */
function effectiveZipPartBytes() {
  return Math.min(zipPartTargetBytes(), serverZipLimitBytes());
}

function loadHistory() {
  try {
    const parsed = JSON.parse(localStorage.getItem(HISTORY_KEY) || '[]');
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((item) => item && typeof item.url === 'string' && typeof item.title === 'string').slice(0, 8);
  } catch {
    return [];
  }
}

function saveHistory() {
  try {
    localStorage.setItem(HISTORY_KEY, JSON.stringify(state.history.slice(0, 8)));
  } catch {}
}

function proxyImage(url) {
  return url ? apiUrl(`/api/image?url=${encodeURIComponent(url)}`) : '';
}

function imageDownload(url, filename) {
  if (!url) return '#';
  const name = String(filename || 'apex-artwork').replace(/[\\/:*?"<>|]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 100);
  return apiUrl(`/api/image?url=${encodeURIComponent(url)}&download=1&filename=${encodeURIComponent(name || 'apex-artwork')}`);
}

function apiUrl(path) {
  const base = String(window.APEX_API_BASE || '').trim().replace(/\/$/, '');
  return base ? new URL(path, `${base}/`).toString() : path;
}

function formatBytes(bytes) {
  const value = Number(bytes);
  if (!Number.isFinite(value) || value < 0) return null;
  if (value < 1024) return `${Math.round(value)} B`;
  const units = ['KB', 'MB', 'GB', 'TB'];
  let amount = value / 1024;
  let index = 0;
  while (amount >= 1024 && index < units.length - 1) {
    amount /= 1024;
    index += 1;
  }
  return `${amount.toFixed(amount >= 10 ? 1 : 2)} ${units[index]}`;
}

const compactNumber = new Intl.NumberFormat(undefined, { notation: 'compact', maximumFractionDigits: 1 });
const fullNumber = new Intl.NumberFormat();
function formatCount(value) {
  const number = Number(value);
  return Number.isFinite(number) && number >= 0 ? compactNumber.format(number) : null;
}

function formatDuration(seconds) {
  const total = Math.round(Number(seconds));
  if (!Number.isFinite(total) || total <= 0) return null;
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const secs = total % 60;
  return hours > 0
    ? `${hours}:${String(minutes).padStart(2, '0')}:${String(secs).padStart(2, '0')}`
    : `${minutes}:${String(secs).padStart(2, '0')}`;
}

function formatDate(isoDate) {
  if (!isoDate) return null;
  const date = new Date(`${String(isoDate).slice(0, 10)}T00:00:00Z`);
  if (Number.isNaN(date.getTime())) return null;
  try {
    return new Intl.DateTimeFormat(undefined, { year: 'numeric', month: 'short', day: 'numeric', timeZone: 'UTC' }).format(date);
  } catch {
    return String(isoDate);
  }
}

const relativeFormatter = new Intl.RelativeTimeFormat(undefined, { numeric: 'auto' });
function formatRelative(timestamp) {
  const then = Number(timestamp);
  if (!Number.isFinite(then)) return '';
  const seconds = Math.round((then - Date.now()) / 1000);
  const ranges = [
    ['year', 31_536_000],
    ['month', 2_592_000],
    ['week', 604_800],
    ['day', 86_400],
    ['hour', 3_600],
    ['minute', 60]
  ];
  for (const [unit, size] of ranges) {
    if (Math.abs(seconds) >= size) return relativeFormatter.format(Math.round(seconds / size), unit);
  }
  return relativeFormatter.format(seconds, 'second');
}

function formatEta(seconds) {
  const value = Math.round(Number(seconds));
  if (!Number.isFinite(value) || value < 0) return null;
  if (value < 60) return `${value}s`;
  return formatDuration(value);
}

function firstInitial(name) {
  return String(name || '?').trim().charAt(0).toUpperCase() || '?';
}

function artworkDimensions(width, height) {
  const w = Number(width);
  const h = Number(height);
  return w > 0 && h > 0 ? `${fullNumber.format(w)} × ${fullNumber.format(h)}px` : 'Original size';
}

function fileBase(text, fallback = 'apex-youtube') {
  return String(text || fallback)
    .replace(/[\u0000-\u001f\u007f]/g, ' ')
    .replace(/[<>:"/\\|?*]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 90) || fallback;
}

function statusLabel(status) {
  return ({
    downloading: 'Downloading',
    merging: 'Merging',
    queued: 'Queued',
    paused: 'Paused',
    completed: 'Completed',
    failed: 'Failed',
    canceled: 'Canceled'
  })[status] || 'Unknown';
}

function statusClass(status) {
  if (status === 'downloading' || status === 'merging') return 'active';
  if (status === 'queued') return 'queued';
  if (status === 'completed') return 'completed';
  if (status === 'failed' || status === 'canceled') return 'failed';
  return 'paused';
}

function setBusy(button, busy, busyLabel) {
  if (!button) return;
  if (!button.dataset.label) button.dataset.label = button.textContent.trim();
  button.disabled = Boolean(busy);
  button.textContent = busy ? (busyLabel || 'Working…') : button.dataset.label;
}

/* ---------- API ---------- */

function accessToken() {
  let token = '';
  try { token = localStorage.getItem(ACCESS_KEY) || ''; } catch {}
  if (/^[A-Za-z0-9_-]{16,128}$/.test(token)) return token;
  const bytes = new Uint8Array(24);
  if (globalThis.crypto?.getRandomValues) {
    globalThis.crypto.getRandomValues(bytes);
  } else {
    for (let index = 0; index < bytes.length; index += 1) bytes[index] = Math.floor(Math.random() * 256);
  }
  token = btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  try { localStorage.setItem(ACCESS_KEY, token); } catch {}
  return token;
}

async function api(path, { method = 'GET', body, signal } = {}) {
  const headers = { 'X-Apex-Access': accessToken() };
  if (body) headers['Content-Type'] = 'application/json';
  const response = await fetch(apiUrl(path), {
    method,
    headers,
    body: body ? JSON.stringify(body) : undefined,
    signal,
    credentials: 'omit'
  });
  const text = await response.text();
  let payload = null;
  if (text) {
    try { payload = JSON.parse(text); } catch {}
  }
  if (!response.ok) {
    const error = new Error((payload && payload.error) || `Request failed with HTTP ${response.status}.`);
    error.status = response.status;
    error.code = payload && payload.code;
    throw error;
  }
  return payload || {};
}

/* ---------- Theme ---------- */

function currentThemeChoice() {
  try {
    const saved = localStorage.getItem(THEME_KEY);
    return saved === 'light' || saved === 'dark' ? saved : 'system';
  } catch {
    return 'system';
  }
}

function effectiveTheme(choice = currentThemeChoice()) {
  if (choice === 'light' || choice === 'dark') return choice;
  return window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
}

function applyTheme(choice, { persist = true } = {}) {
  const theme = effectiveTheme(choice);
  document.documentElement.setAttribute('data-theme', theme);
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute('content', theme === 'dark' ? '#0a0b0f' : '#faf8f5');
  if (persist) {
    try {
      if (choice === 'system') localStorage.removeItem(THEME_KEY);
      else localStorage.setItem(THEME_KEY, choice);
    } catch {}
  }
  syncThemeChoiceUI();
}

function syncThemeChoiceUI() {
  const choice = currentThemeChoice();
  $$('[data-theme-choice]').forEach((button) => {
    const active = button.dataset.themeChoice === choice;
    button.classList.toggle('is-active', active);
    button.setAttribute('aria-checked', active ? 'true' : 'false');
  });
}

function toggleTheme() {
  const current = document.documentElement.getAttribute('data-theme') === 'dark' ? 'dark' : 'light';
  applyTheme(current === 'dark' ? 'light' : 'dark');
  toast(`Switched to ${current === 'dark' ? 'light' : 'dark'} theme.`, { type: 'info', duration: 2200 });
}

/* ---------- Toasts ---------- */

function toast(message, { type = 'info', duration = 4200, action = null } = {}) {
  const region = $('#toast-region');
  if (!region) return null;
  const node = document.createElement('div');
  node.className = `toast is-${type}`;

  const icon = document.createElement('span');
  icon.className = 'toast-icon';
  icon.setAttribute('aria-hidden', 'true');
  icon.textContent = type === 'success' ? '✓' : type === 'error' ? '!' : 'i';

  const text = document.createElement('span');
  text.className = 'toast-message';
  text.textContent = message;

  const close = document.createElement('button');
  close.type = 'button';
  close.className = 'toast-close';
  close.setAttribute('aria-label', 'Dismiss notification');
  close.textContent = '×';

  node.append(icon, text);
  if (action && typeof action.onClick === 'function') {
    const actionButton = document.createElement('button');
    actionButton.type = 'button';
    actionButton.className = 'text-link-btn';
    actionButton.textContent = action.label || 'Open';
    actionButton.addEventListener('click', () => {
      try { action.onClick(); } finally { remove(); }
    });
    node.append(actionButton);
  }
  node.append(close);
  region.append(node);

  let timer = duration > 0 ? setTimeout(remove, duration) : null;
  function remove() {
    if (timer) { clearTimeout(timer); timer = null; }
    if (node.isConnected) node.remove();
  }
  close.addEventListener('click', remove);
  node.addEventListener('mouseenter', () => {
    if (timer) { clearTimeout(timer); timer = null; }
  });
  node.addEventListener('mouseleave', () => {
    if (!timer) timer = setTimeout(remove, 1800);
  });
  return remove;
}

/* ---------- Confirmation dialog ---------- */

let confirmResolver = null;

function confirmAction({ title = 'Confirm action', message = '', acceptLabel = 'Confirm', danger = true } = {}) {
  const dialog = $('#confirm-dialog');
  if (!dialog) return Promise.resolve(false);
  if (confirmResolver) {
    const previous = confirmResolver;
    confirmResolver = null;
    previous(false);
  }

  $('#confirm-title').textContent = title;
  $('#confirm-message').textContent = message;
  const accept = $('#confirm-accept-btn');
  accept.textContent = acceptLabel;
  accept.className = danger ? 'danger-btn' : 'download-btn';
  dialog.showModal();

  return new Promise((resolve) => {
    function finish(value) {
      if (confirmResolver !== finish) return;
      confirmResolver = null;
      accept.onclick = null;
      $('#confirm-cancel-btn').onclick = null;
      $('#confirm-close-btn').onclick = null;
      dialog.removeEventListener('cancel', onCancel);
      if (dialog.open) dialog.close();
      resolve(value);
    }
    function onCancel(event) {
      event.preventDefault();
      finish(false);
    }
    confirmResolver = finish;
    accept.onclick = () => finish(true);
    $('#confirm-cancel-btn').onclick = () => finish(false);
    $('#confirm-close-btn').onclick = () => finish(false);
    dialog.addEventListener('cancel', onCancel);
    dialog.addEventListener('close', () => {
      if (confirmResolver === finish) {
        confirmResolver = null;
        resolve(false);
      }
    }, { once: true });
    accept.focus();
  });
}

/* ---------- Image lightbox ---------- */

function openLightbox({ url, fallbackUrl = '', title = 'Original artwork', dims = '', downloadName = '' }) {
  if (!url) return;
  const dialog = $('#image-lightbox');
  if (!dialog) return;
  const image = $('#lightbox-img');
  state.lightbox = {
    scale: 1,
    fallbackUrl,
    url,
    title,
    naturalWidth: 0,
    naturalHeight: 0
  };
  image.removeAttribute('data-fallback-tried');
  image.src = proxyImage(url);
  image.style.transform = 'scale(1)';
  image.alt = title;
  image.classList.add('is-zoomed');
  $('#lightbox-title').textContent = title;
  $('#lightbox-dims').textContent = dims || 'Reading actual size…';
  $('#zoom-level-label').textContent = '100%';
  const download = $('#lightbox-dl-btn');
  download.href = imageDownload(url, downloadName || fileBase(title, 'apex-artwork'));
  if (!dialog.open) dialog.showModal();
}

function applyZoom(nextScale) {
  const scale = Math.min(4, Math.max(0.5, Math.round(nextScale * 4) / 4));
  state.lightbox.scale = scale;
  const image = $('#lightbox-img');
  image.style.transform = `scale(${scale})`;
  $('#zoom-level-label').textContent = `${Math.round(scale * 100)}%`;
}

function hydrateArtworkSizes(root = document) {
  $$('.media-stage img', root).forEach((image) => {
    const update = () => {
      if (!image.naturalWidth || !image.naturalHeight) return;
      const dims = artworkDimensions(image.naturalWidth, image.naturalHeight);
      const body = image.closest('.result-body') || root;
      const note = $('[data-artwork-note]', body);
      const pill = $('[data-artwork-pill]', body);
      if (note) note.textContent = `Artwork: ${dims} · actual CDN size`;
      if (pill) pill.textContent = dims;
      const button = image.closest('.media-stage-btn');
      if (button) button.dataset.dims = dims;
    };
    if (image.complete && image.naturalWidth) update();
    else image.addEventListener('load', update, { once: true });
  });
}

function attachImageFallbacks(root = document) {
  $$('img[data-fallback-url]', root).forEach((image) => {
    if (image.dataset.fallbackBound === '1') return;
    image.dataset.fallbackBound = '1';
    image.addEventListener('error', () => {
      if (image.dataset.fallbackTried === '1') return;
      image.dataset.fallbackTried = '1';
      const fallback = image.dataset.fallbackUrl;
      if (fallback) image.src = proxyImage(fallback);
    });
  });
}

/* ---------- Validation ---------- */

const YT_HOSTS = new Set([
  'youtube.com', 'www.youtube.com', 'm.youtube.com', 'music.youtube.com',
  'youtube-nocookie.com', 'www.youtube-nocookie.com', 'youtu.be', 'www.youtu.be'
]);

function decodePart(part) {
  try { return decodeURIComponent(part); } catch { return part; }
}

function classifyYouTubeInput(rawValue) {
  let input = String(rawValue ?? '').trim();
  if (!input || input.length > 2048) return null;
  if (/^@/.test(input)) {
    if (!/^@[A-Za-z0-9._-]{2,100}$/.test(input)) return null;
    return { kind: 'channel', channelRoot: `https://www.youtube.com/${input}` };
  }
  if (/^UC[A-Za-z0-9_-]{22}$/.test(input)) {
    return { kind: 'channel', channelRoot: `https://www.youtube.com/channel/${input}` };
  }
  if (!/^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(input)) input = `https://${input}`;
  let url;
  try { url = new URL(input); } catch { return null; }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
  if (url.username || url.password) return null;
  if (url.port && url.port !== '80' && url.port !== '443') return null;
  if (!YT_HOSTS.has(url.hostname.toLowerCase())) return null;

  const isShortHost = url.hostname.toLowerCase().endsWith('youtu.be');
  const segments = url.pathname.split('/').filter(Boolean).map(decodePart);
  const videoPattern = /^[A-Za-z0-9_-]{11}$/;
  const playlistPattern = /^[A-Za-z0-9_-]{10,100}$/;
  const channelPattern = /^UC[A-Za-z0-9_-]{22}$/;

  if (isShortHost) {
    return videoPattern.test(segments[0] || '') ? { kind: 'video', videoId: segments[0] } : null;
  }
  if (segments[0] === 'watch') {
    const videoId = url.searchParams.get('v') || '';
    const list = url.searchParams.get('list') || '';
    const listId = playlistPattern.test(list) ? list : null;
    const isMix = Boolean(listId && /^RD[A-Za-z0-9_-]{5,100}$/.test(listId));
    const seedOk = /^[A-Za-z0-9_-]{1,64}$/.test(videoId);
    if (isMix) {
      return seedOk
        ? { kind: 'playlist', playlistId: listId, seedVideoId: videoId, isMix: true }
        : { kind: 'playlist', playlistId: listId, isMix: true };
    }
    if (videoPattern.test(videoId)) return { kind: 'video', videoId, listId };
    if (listId) return { kind: 'playlist', playlistId: listId, isMix };
    return null;
  }
  if (segments[0] === 'shorts' && videoPattern.test(segments[1] || '')) {
    return { kind: 'shorts', videoId: segments[1] };
  }
  if (['embed', 'live', 'v'].includes(segments[0]) && videoPattern.test(segments[1] || '')) {
    return { kind: 'video', videoId: segments[1] };
  }
  if (segments[0] === 'playlist') {
    const list = url.searchParams.get('list') || '';
    return playlistPattern.test(list) ? { kind: 'playlist', playlistId: list } : null;
  }
  if (segments[0] === 'channel' && channelPattern.test(segments[1] || '')) {
    return { kind: 'channel', channelRoot: `https://www.youtube.com/channel/${segments[1]}` };
  }
  if (segments[0] === 'c' || segments[0] === 'user') {
    const name = segments[1] || '';
    return /^[A-Za-z0-9._-]{2,100}$/.test(name) ? { kind: 'channel', channelRoot: `https://www.youtube.com/${segments[0]}/${name}` } : null;
  }
  if (segments[0]?.startsWith('@')) {
    const handle = segments[0].slice(1);
    return /^[A-Za-z0-9._-]{2,100}$/.test(handle) ? { kind: 'channel', channelRoot: `https://www.youtube.com/@${handle}` } : null;
  }
  return null;
}

const ROUTE_EXPECTATIONS = {
  home: null,
  video: ['video', 'shorts'],
  shorts: ['video', 'shorts'],
  playlist: ['playlist'],
  channel: ['channel']
};

const KIND_NAMES = { video: 'video', shorts: 'Shorts video', playlist: 'playlist', channel: 'channel' };
const ROUTE_FOR_KIND = { video: '/video', shorts: '/shorts', playlist: '/playlist', channel: '/channel' };

function validateInputForRoute(value, route = state.route) {
  const cleaned = String(value ?? '').trim();
  if (!cleaned) return { ok: false, error: 'Paste a public YouTube link, @handle, or channel ID first.' };
  let parsed = classifyYouTubeInput(cleaned);
  if (!parsed) {
    return { ok: false, error: 'Enter a valid public YouTube video, Shorts, playlist, channel, @handle, or youtu.be link.' };
  }
  // Watch URLs that carry both ?v= and ?list= are a single video on the video
  // page, but the playlist section treats them as the playlist they point at.
  if (route === 'playlist' && parsed.kind === 'video' && parsed.listId) {
    parsed = { kind: 'playlist', playlistId: parsed.listId };
    return {
      ok: true,
      parsed,
      value: `https://www.youtube.com/playlist?list=${parsed.playlistId}`,
      normalizedFromVideo: true
    };
  }
  if (route === 'playlist' && parsed.kind === 'playlist' && parsed.isMix && !parsed.seedVideoId) {
    return {
      ok: false,
      parsed,
      error: 'YouTube Mix playlists need the watch URL they were opened from. Copy the full watch link (it has both v= and list=RD…), not just the playlist link.'
    };
  }
  const expected = ROUTE_EXPECTATIONS[route];
  if (expected && !expected.includes(parsed.kind)) {
    const sectionName = route === 'home' ? 'Home' : route.charAt(0).toUpperCase() + route.slice(1);
    const targetRoute = ROUTE_FOR_KIND[parsed.kind] || '/';
    return {
      ok: false,
      error: `The ${sectionName} section expects a ${expected.map((kind) => KIND_NAMES[kind]).join(' or ')} link, but that is a ${KIND_NAMES[parsed.kind]}. Use ${targetRoute === '/' ? 'Home' : targetRoute.slice(1)} instead.`,
      parsed
    };
  }
  return { ok: true, parsed, value: cleaned };
}

/* ---------- Route metadata ---------- */

function routeFromPath(pathname) {
  const clean = String(pathname || '/').replace(/\/+$/, '') || '/';
  if (clean === '/' || clean === '/index.html') return 'home';
  if (clean === '/video') return 'video';
  if (clean === '/shorts') return 'shorts';
  if (clean === '/playlist') return 'playlist';
  if (clean === '/channel') return 'channel';
  if (clean === '/manager') return 'manager';
  if (clean === '/settings') return 'settings';
  return 'home';
}

function navigateTo(path, { replace = false } = {}) {
  const target = path.startsWith('/') ? path : `/${path}`;
  if (target === `${location.pathname}${location.search}`) return;
  if (replace) history.replaceState({}, '', target);
  else history.pushState({}, '', target);
  handleRouteChange();
}

function updateNavActive(route) {
  $$('.site-nav a[data-route]').forEach((link) => {
    const active = link.dataset.route === route;
    link.classList.toggle('is-active', active);
    if (active) link.setAttribute('aria-current', 'page');
    else link.removeAttribute('aria-current');
  });
}

function renderModeTabs() {
  const container = $('#mode-tabs');
  if (!container) return;
  const tabs = [
    ['home', 'Home'],
    ['video', 'Video'],
    ['shorts', 'Shorts'],
    ['playlist', 'Playlist'],
    ['channel', 'Channel']
  ];
  container.innerHTML = tabs.map(([route, label]) => {
    const active = state.route === route;
    return `<a class="mode-tab${active ? ' is-active' : ''}" href="/${route === 'home' ? '' : route}" data-nav data-route="${route}"${active ? ' aria-current="page"' : ''}>${label}</a>`;
  }).join('');
}

function applyPageCopy(route) {
  const config = PAGE_CONFIG[route] || PAGE_CONFIG.home;
  $('#hero-badge').textContent = config.badge;
  $('#hero-tagline').textContent = config.tagline;
  $('#hero-title').innerHTML = config.title;
  $('#hero-subtitle').textContent = config.subtitle;
  $('#field-label').textContent = config.label;
  $('#url-hint').textContent = config.hint;
  const input = $('#url-input');
  input.placeholder = config.placeholder;
  const chips = $('#quick-try-chips');
  chips.innerHTML = config.suggestions.map((suggestion) => (
    `<button type="button" class="chip-btn" data-action="quick-try" data-url="${esc(suggestion.url)}">${esc(suggestion.label)}</button>`
  )).join('');
}

function renderFeatures() {
  const container = $('#features-strip');
  if (!container) return;
  const features = PAGE_CONFIG.home.features || [];
  container.innerHTML = features.map(([kicker, title, body]) => (
    `<article class="feature-card">
      <div class="feature-kicker">${esc(kicker)}</div>
      <h3>${esc(title)}</h3>
      <p>${esc(body)}</p>
    </article>`
  )).join('');
}

function handleRouteChange() {
  const previous = state.route;
  const route = routeFromPath(location.pathname);
  state.route = route;
  updateNavActive(route);
  const isContent = CONTENT_ROUTES.has(route);

  $('#hero-section').hidden = !isContent;
  $('#result-region').hidden = !isContent;
  $('#features-strip').hidden = route !== 'home';
  $('#manager-page').hidden = route !== 'manager';
  $('#settings-page').hidden = route !== 'settings';

  if (isContent) {
    applyPageCopy(route);
    renderModeTabs();
    if (previous !== route) {
      clearResult();
      clearInputError();
    }
  }
  if (route === 'manager') {
    syncManagerFilterUI();
    refreshJobs({ quiet: true });
    updateManagerPolling();
  }
  if (route === 'settings') {
    syncSettingsUI();
    refreshHealth(false);
    refreshAccessStatus();
  }
  renderHistory();
  const config = PAGE_CONFIG[route];
  document.title = config ? config.documentTitle : route === 'manager' ? 'Download Manager — Apex.YouTube' : 'Settings — Apex.YouTube';
  if (previous !== route) window.scrollTo({ top: 0, left: 0, behavior: 'auto' });
  if (isContent) {
    const input = $('#url-input');
    if (input && document.activeElement !== input && !input.value) input.value = '';
  }
}

function clearResult() {
  state.extractToken += 1;
  state.single = null;
  state.playlistData = null;
  state.playlistSelection = new Set();
  state.channel = null;
  const region = $('#result-region');
  if (region) {
    region.innerHTML = '';
    region.setAttribute('aria-busy', 'false');
  }
}

/* ---------- History ---------- */

function addHistoryEntry(result) {
  const data = result && result.data;
  if (!data) return;
  const kind = result.kind || data.kind;
  const url = data.sourceUrl || data.canonicalUrl || data.url;
  if (!url) return;
  let thumbnailUrl = data.thumbnailUrl || '';
  let isVertical = Boolean(data.isVertical);
  if (kind === 'channel') {
    thumbnailUrl = data.avatarUrl || '';
    isVertical = false;
  }
  const item = {
    kind,
    title: data.title || data.channel?.name || 'YouTube result',
    url,
    thumbnailUrl,
    isVertical,
    at: Date.now()
  };
  state.history = [item, ...state.history.filter((entry) => entry.url !== item.url)].slice(0, 8);
  saveHistory();
  renderHistory();
}

function renderHistory() {
  const section = $('#history-section');
  const grid = $('#history-grid');
  if (!section || !grid) return;
  const visible = CONTENT_ROUTES.has(state.route) && state.history.length > 0;
  section.hidden = !visible;
  if (!visible) {
    grid.innerHTML = '';
    return;
  }
  grid.innerHTML = state.history.map((item) => {
    const thumb = item.thumbnailUrl
      ? `<img class="history-thumb${item.isVertical ? ' is-vertical' : ''}" src="${esc(proxyImage(item.thumbnailUrl))}" alt="" loading="lazy">`
      : `<span class="history-thumb${item.isVertical ? ' is-vertical' : ''}" aria-hidden="true"></span>`;
    return `<button type="button" class="history-item" data-action="history-open" data-url="${esc(item.url)}" data-kind="${esc(item.kind)}" title="Extract ${esc(item.title)} again">
      ${thumb}
      <span class="history-meta">
        <strong>${esc(item.title)}</strong>
        <span>${esc(String(item.kind || 'media').toUpperCase())} · ${esc(formatRelative(item.at))}</span>
      </span>
    </button>`;
  }).join('');
}

function clearHistory() {
  state.history = [];
  saveHistory();
  renderHistory();
}

/* ---------- Input feedback ---------- */

function showInputError(message) {
  const error = $('#url-error');
  const text = $('#url-error-text');
  const input = $('#url-input');
  if (text) text.textContent = message;
  if (error) error.classList.add('is-visible');
  if (input) {
    input.classList.add('is-invalid');
    input.classList.remove('is-valid');
    input.setAttribute('aria-invalid', 'true');
  }
}

function clearInputError() {
  const error = $('#url-error');
  const input = $('#url-input');
  if (error) error.classList.remove('is-visible');
  if (input) {
    input.classList.remove('is-invalid');
    input.setAttribute('aria-invalid', 'false');
  }
}

function updateInputAffordances() {
  const input = $('#url-input');
  const clear = $('#clear-btn');
  if (!input || !clear) return;
  clear.hidden = !input.value;
  const info = classifyYouTubeInput(input.value);
  if (info) input.classList.add('is-valid');
  else input.classList.remove('is-valid');
}

/* ---------- Extraction flow ---------- */

function setExtractionBusy(busy) {
  state.extracting = busy;
  const button = $('#fetch-btn');
  if (!button) return;
  button.disabled = busy;
  button.classList.toggle('is-loading', busy);
}

function skeletonMarkup(kind) {
  if (kind === 'playlist') {
    return `<div class="skeleton-card" role="status" aria-label="Reading playlist metadata" style="grid-template-columns:1fr">
      <div class="skel" style="height:150px"></div>
      <div class="skel-lines">
        <div class="skel skel-line short"></div>
        <div class="skel skel-line"></div>
        <div class="skel skel-line tiny"></div>
        <div class="skel skel-tile"></div>
        <div class="skel skel-tile"></div>
      </div>
    </div>`;
  }
  if (kind === 'channel') {
    return `<div class="skeleton-card" role="status" aria-label="Reading channel metadata" style="grid-template-columns:1fr">
      <div class="skel" style="height:170px"></div>
      <div class="skel-lines">
        <div class="skel skel-line short"></div>
        <div class="skel skel-line tiny"></div>
        <div class="skel-grid">
          <div class="skel skel-tile"></div>
          <div class="skel skel-tile"></div>
          <div class="skel skel-tile"></div>
        </div>
      </div>
    </div>`;
  }
  return `<div class="skeleton-card" role="status" aria-label="Reading YouTube metadata">
    <div class="skel skel-media"></div>
    <div class="skel-lines">
      <div class="skel skel-line short"></div>
      <div class="skel skel-line"></div>
      <div class="skel skel-line"></div>
      <div class="skel skel-line tiny"></div>
      <div class="skel skel-line"></div>
      <div class="skel skel-btn"></div>
    </div>
  </div>`;
}

function renderSkeleton(kind) {
  const region = $('#result-region');
  region.hidden = false;
  region.setAttribute('aria-busy', 'true');
  region.innerHTML = skeletonMarkup(kind);
}

function videoPreviewLaunchMarkup(videoId, title, thumbnailUrl = '') {
  const safeId = String(videoId || '');
  if (!/^[A-Za-z0-9_-]{11}$/.test(safeId)) return '';
  const safeTitle = String(title || 'YouTube video');
  return `<div class="youtube-preview" data-preview-root>
    <button type="button" class="youtube-preview-launch" data-action="play-preview"
      data-video-id="${safeId}" data-title="${esc(safeTitle)}" aria-label="Play ${esc(safeTitle)} here">
      ${thumbnailUrl ? `<img src="${esc(thumbnailUrl)}" alt="" loading="lazy">` : ''}
      <span class="youtube-preview-overlay"><span class="youtube-preview-play" aria-hidden="true">▶</span><span>Play video here</span></span>
    </button>
  </div>`;
}

function youtubePlayerMarkup(videoId, title) {
  const safeId = String(videoId || '');
  if (!/^[A-Za-z0-9_-]{11}$/.test(safeId)) return '';
  return `<iframe class="youtube-preview-frame"
    src="https://www.youtube-nocookie.com/embed/${safeId}?autoplay=1&playsinline=1&rel=0"
    title="${esc(title || 'YouTube video')}" loading="eager"
    referrerpolicy="strict-origin-when-cross-origin"
    allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share"
    allowfullscreen></iframe>`;
}

function renderExtractionError(error, attemptedUrl) {
  const region = $('#result-region');
  const parsed = classifyYouTubeInput(attemptedUrl);
  const canPreview = parsed && (parsed.kind === 'video' || parsed.kind === 'shorts') && parsed.videoId;
  const preview = canPreview
    ? `<section class="error-preview" aria-label="Video preview">
        <h3>Watch in Apex</h3>
        <p>Playback uses YouTube’s embedded player. Videos with embedding disabled may not play here.</p>
        ${videoPreviewLaunchMarkup(parsed.videoId, 'YouTube video', proxyImage(`https://i.ytimg.com/vi/${parsed.videoId}/hqdefault.jpg`))}
      </section>`
    : '';
  const statusHint = error.status === 429
    ? 'The server is rate-limiting extraction requests. Wait a moment, then retry.'
    : error.status === 400
      ? 'Check the URL shape and make sure it points at public YouTube content.'
      : 'The server could not complete the extraction. The retry button sends the same link again.';
  region.hidden = false;
  region.setAttribute('aria-busy', 'false');
  region.innerHTML = `<div class="error-card" role="alert">
    <div>
      <strong>Could not extract this link</strong>
      <p>${esc(error.message || 'Unexpected extraction error.')}</p>
      <p class="settings-note" style="margin-top:.4rem">${esc(statusHint)}</p>
    </div>
    <div class="error-card-actions">
      <button type="button" class="secondary-btn" data-action="retry-extract" data-url="${esc(attemptedUrl)}">Try again</button>
      <a class="secondary-btn" href="/manager" data-nav>Download manager</a>
    </div>
    ${preview}
  </div>`;
}

async function performExtraction(rawValue, { source = 'form' } = {}) {
  const validation = validateInputForRoute(rawValue, state.route);
  if (!validation.ok) {
    showInputError(validation.error);
    const input = $('#url-input');
    if (input) input.focus();
    return false;
  }

  if (state.extractAbort) state.extractAbort.abort();
  const controller = new AbortController();
  state.extractAbort = controller;
  const token = ++state.extractToken;

  const input = $('#url-input');
  if (input) input.value = validation.value;
  updateInputAffordances();
  clearInputError();
  setExtractionBusy(true);
  renderSkeleton(validation.parsed.kind);

  try {
    const result = await api('/api/extract', {
      method: 'POST',
      body: { url: validation.value },
      signal: controller.signal
    });
    if (token !== state.extractToken) return false;
    setExtractionBusy(false);
    renderResult(result);
    addHistoryEntry(result);
    if (state.settings.autoDownload) {
      setTimeout(() => {
        if (state.lastExtractionResult === result && state.extractToken === token) {
          autoQueueAfterExtraction(result);
        }
      }, 0);
    }
    return true;
  } catch (error) {
    if (error.name === 'AbortError' || token !== state.extractToken) return false;
    setExtractionBusy(false);
    renderExtractionError(error, validation.value);
    if (error.status && error.status >= 500) toast(error.message, { type: 'error' });
    return false;
  } finally {
    if (state.extractAbort === controller) state.extractAbort = null;
    if (token === state.extractToken) setExtractionBusy(false);
    if (source === 'history' && token !== state.extractToken) return false;
  }
}

function renderResult(result) {
  state.lastExtractionResult = result;
  const region = $('#result-region');
  region.hidden = false;
  region.setAttribute('aria-busy', 'false');
  if (!result || !result.data) {
    renderExtractionError(new Error('The server returned no metadata.'), $('#url-input')?.value || '');
    return;
  }
  if (!result.kind && result.data.kind) result.kind = result.data.kind;
  if (result.kind === 'playlist') {
    state.channel = null;
    renderPlaylist(result.data);
    return;
  }
  if (result.kind === 'channel') {
    state.playlistData = null;
    renderChannelResult(result.data);
    return;
  }
  state.channel = null;
  state.playlistData = null;
  renderSingleMedia(result.data);
}

function openVideoInApp(url) {
  const parsed = classifyYouTubeInput(url);
  if (!parsed) {
    toast('That entry does not contain a usable YouTube video URL.', { type: 'error' });
    return;
  }
  navigateTo(ROUTE_FOR_KIND[parsed.kind] || '/video');
  const input = $('#url-input');
  input.value = url;
  updateInputAffordances();
  performExtraction(url, { source: 'navigation' });
}

function openHistoryEntry(url) {
  const parsed = classifyYouTubeInput(url);
  if (!parsed) {
    toast('This history entry is no longer in a supported URL shape.', { type: 'error' });
    return;
  }
  navigateTo(ROUTE_FOR_KIND[parsed.kind] || '/');
  const input = $('#url-input');
  input.value = url;
  updateInputAffordances();
  performExtraction(url, { source: 'history' });
}

/* ---------- Single video / Shorts ---------- */

function renderSingleMedia(data) {
  state.single = data;
  const hasVideo = Boolean(data.formats && data.formats.video && data.formats.video.length);
  state.singleMode = state.settings.defaultMode === 'audio' || !hasVideo ? 'audio' : 'video';

  const isShorts = data.kind === 'shorts' || Boolean(data.isVertical);
  const artwork = Array.isArray(data.artwork) ? data.artwork[0] : null;
  const primaryArtwork = artwork || {
    url: data.thumbnailUrl,
    width: data.thumbnailWidth,
    height: data.thumbnailHeight,
    label: 'Video artwork'
  };
  const thumbProxy = proxyImage(primaryArtwork.url || data.thumbnailUrl);
  const duration = formatDuration(data.duration);
  const published = formatDate(data.uploadDate);
  const channel = data.channel || {};
  const avatar = channel.avatarUrl
    ? `<img class="author-avatar" src="${esc(proxyImage(channel.avatarUrl))}" alt="" loading="lazy">`
    : `<span class="author-avatar-fallback" aria-hidden="true">${esc(firstInitial(channel.name))}</span>`;

  const metaBits = [
    channel.name ? `<span>${esc(channel.name)}</span>` : '',
    published ? `<span>${esc(published)}</span>` : '',
    Number.isFinite(data.viewCount) ? `<span>${esc(fullNumber.format(data.viewCount))} views</span>` : '',
    Number.isFinite(data.likeCount) ? `<span>${esc(fullNumber.format(data.likeCount))} likes</span>` : ''
  ].filter(Boolean).join('<span aria-hidden="true">·</span>');

  const statChips = [];
  if (Number.isFinite(data.viewCount)) statChips.push(['Views', fullNumber.format(data.viewCount)]);
  if (Number.isFinite(data.likeCount)) statChips.push(['Likes', fullNumber.format(data.likeCount)]);
  if (Number.isFinite(data.commentCount)) statChips.push(['Comments', fullNumber.format(data.commentCount)]);
  statChips.push(['Duration', duration || 'Unknown']);
  if (data.width && data.height) statChips.push(['Source', `${data.width}×${data.height}`]);

  const artworkButtons = primaryArtwork.url ? `<div class="artwork-actions">
    <span class="pill" data-artwork-pill>Artwork</span>
    <button type="button" class="mini-btn" data-action="view-artwork"
      data-url="${esc(primaryArtwork.url)}"
      data-fallback-url="${esc(data.fallbackThumbnailUrl || '')}"
      data-title="${esc(primaryArtwork.label || 'Video artwork')}"
      data-dims=""
      data-download-name="${esc(fileBase(`${data.title} artwork`))}">View full size</button>
    <a class="mini-btn" href="${esc(imageDownload(primaryArtwork.url, `${fileBase(data.title)} artwork`))}">Download artwork</a>
  </div>` : '';

  const description = String(data.description || '').trim();
  const descriptionMarkup = description ? `
    <div class="caption-box" data-caption></div>
    ${description.length > 320 ? `<button type="button" class="caption-toggle" data-action="toggle-caption">Show more</button>` : ''}
  ` : `<p class="settings-note">This video has no public description.</p>`;

  const kindPill = `${isShorts ? 'SHORTS' : 'VIDEO'}${data.isMusic ? ' · MUSIC' : ''}`;
  const titleSuffix = isShorts ? 'Short' : 'video';

  $('#result-region').innerHTML = `<article class="result-card" aria-label="YouTube ${esc(titleSuffix)} result">
    <header class="result-topbar">
      <div class="author-meta">
        ${avatar}
        <div class="author-text">
          <div class="author-name-row">
            <span>${esc(channel.name || 'YouTube')}</span>
            ${channel.verified ? '<span class="verified-badge" title="YouTube-verified channel" aria-label="Verified channel">✓</span>' : ''}
          </div>
          <div class="author-sub">
            ${channel.handle ? esc(channel.handle) : 'Public channel'}
            ${Number.isFinite(channel.subscriberCount) ? ` · ${esc(formatCount(channel.subscriberCount))} subscribers` : ''}
          </div>
        </div>
      </div>
      <div class="telemetry-badges">
        <span class="pill pill-kind">${kindPill}</span>
        ${duration ? `<span class="pill">${esc(duration)}</span>` : ''}
        ${published ? `<span class="pill">${esc(published)}</span>` : ''}
        <span class="pill">${esc((data.formats?.video?.length || 0) + ' video formats')}</span>
      </div>
    </header>
    <div class="result-body">
      <div>
        <div class="media-stage${isShorts ? ' is-vertical' : ''} video-preview-stage" data-preview-root>
          <button type="button" class="media-stage-btn youtube-preview-launch" data-action="play-preview"
            data-video-id="${esc(data.id || '')}" data-title="${esc(data.title)}"
            aria-label="Play ${esc(data.title)} here">
            ${thumbProxy ? `<img src="${esc(thumbProxy)}" alt="${esc(data.title)} thumbnail" loading="eager">` : `<span class="settings-note">Artwork unavailable</span>`}
            <span class="youtube-preview-overlay"><span class="youtube-preview-play" aria-hidden="true">▶</span><span>Play video here</span></span>
          </button>
          <span class="media-kind-badge">${isShorts ? 'SHORTS · 9:16' : 'VIDEO'}</span>
          ${duration ? `<span class="duration-badge">${esc(duration)}</span>` : ''}
        </div>
        <div class="media-note">
          <span data-artwork-note>Artwork · reading actual CDN size…</span>
          <a href="${esc(data.sourceUrl || data.canonicalUrl)}" target="_blank" rel="noopener noreferrer">Open on YouTube ↗</a>
        </div>
      </div>
      <div class="result-details">
        <h2 class="result-title">${esc(data.title)}</h2>
        ${metaBits ? `<div class="meta-line">${metaBits}</div>` : ''}
        <div class="stats-row">
          ${statChips.map(([label, value]) => `<div class="stat-chip"><span>${esc(label)}</span><strong>${esc(value)}</strong></div>`).join('')}
        </div>
        ${artworkButtons}
        ${descriptionMarkup}
        <div class="download-panel">
          <p class="panel-label">Download options</p>
          <div class="segmented" role="group" aria-label="Download mode">
            <button type="button" class="seg-btn${state.singleMode === 'video' ? ' is-active' : ''}" data-action="single-mode" data-mode="video" ${hasVideo ? '' : 'disabled'}>Video + audio</button>
            <button type="button" class="seg-btn${state.singleMode === 'audio' ? ' is-active' : ''}" data-action="single-mode" data-mode="audio">Audio only</button>
          </div>
          <div class="format-row">
            <select id="single-format" class="select-field" aria-label="Choose an actual available format"></select>
            <p class="format-hint" id="single-format-hint"></p>
          </div>
          <div class="action-stack">
            <button type="button" class="download-btn" id="queue-single-btn" data-action="queue-single">Download to queue</button>
            <a class="secondary-btn" href="/manager" data-nav>Open manager</a>
          </div>
          <p class="settings-note">The file is produced by yt-dlp + FFmpeg on this server. Save the finished stream from the Download Manager. Format availability is exactly what YouTube reports.</p>
        </div>
      </div>
    </div>
  </article>`;

  const caption = $('[data-caption]', $('#result-region'));
  if (caption) caption.textContent = description;
  attachImageFallbacks($('#result-region'));
  hydrateArtworkSizes($('#result-region'));
  populateSingleFormats(state.singleMode);
}

function singleFormatOptions(mode) {
  const data = state.single;
  if (!data) return [];
  if (mode === 'audio') {
    return (data.formats.audio || []).map((format, index) => {
      const label = `${String(format.audioFormat || 'audio').toUpperCase()} · ${format.detail || 'available audio'}`;
      const hint = format.audioFormat === 'mp3'
        ? 'FFmpeg converts the best available audio stream to MP3 at V0 variable bitrate. Container: .mp3.'
        : `Original AAC audio stream${format.abr ? ` at about ${format.abr} kbps` : ''}. Container: .m4a; no re-encoding.`;
      return { index, label, hint, format };
    });
  }
  return (data.formats.video || []).map((format, index) => {
    const size = formatBytes(format.estimatedBytes);
    const label = `${format.quality}${format.videoCodec ? ` · ${format.videoCodec}` : ''}${size ? ` · ~${size}` : ''}`;
    const hint = `YouTube format ${format.quality}${format.videoCodec ? ` (${format.videoCodec})` : ''}. The chosen video stream and the best available audio stream are merged into an MP4 with FFmpeg.${size ? ` Estimated final size: ~${size}.` : ''}`;
    return { index, label, hint, format };
  });
}

function populateSingleFormats(mode) {
  const data = state.single;
  const select = $('#single-format');
  const hint = $('#single-format-hint');
  if (!data || !select) return;
  state.singleMode = mode === 'audio' ? 'audio' : 'video';
  $$('.seg-btn[data-action="single-mode"]').forEach((button) => {
    button.classList.toggle('is-active', button.dataset.mode === state.singleMode);
  });

  const options = singleFormatOptions(state.singleMode);
  if (!options.length) {
    select.innerHTML = '<option value="0">No formats reported</option>';
    select.disabled = true;
    if (hint) hint.textContent = 'YouTube returned no downloadable formats for this selection.';
    return;
  }
  select.disabled = false;

  let defaultIndex = 0;
  if (state.singleMode === 'video') {
    const preferred = state.settings.defaultQuality;
    if (preferred !== 'best') {
      const target = Number(preferred);
      const found = options.findIndex((option) => Number(option.format.height) <= target);
      defaultIndex = found >= 0 ? found : options.length - 1;
    }
  } else {
    const audioFormat = state.settings.defaultAudio === 'mp3' ? 'mp3' : 'm4a';
    const found = options.findIndex((option) => option.format.audioFormat === audioFormat);
    defaultIndex = found >= 0 ? found : 0;
  }

  select.innerHTML = options.map((option) => (
    `<option value="${option.index}" data-hint="${esc(option.hint)}"${option.index === defaultIndex ? ' selected' : ''}>${esc(option.label)}</option>`
  )).join('');
  const current = options.find((option) => option.index === defaultIndex) || options[0];
  if (hint) hint.textContent = current.hint;
}

function updateSingleHint() {
  const select = $('#single-format');
  const hint = $('#single-format-hint');
  if (!select || !hint) return;
  const option = select.options[select.selectedIndex];
  hint.textContent = option ? option.dataset.hint || '' : '';
}

async function queueSingle(button, { auto = false } = {}) {
  const data = state.single;
  if (!data) return null;
  const select = $('#single-format');
  const options = singleFormatOptions(state.singleMode);
  const chosen = options.find((option) => String(option.index) === String(select?.value)) || options[0];
  if (!chosen) {
    toast('No downloadable format is selected.', { type: 'error' });
    return null;
  }

  let selection;
  if (state.singleMode === 'audio') {
    selection = { mode: 'audio', audioFormat: chosen.format.audioFormat === 'mp3' ? 'mp3' : 'm4a' };
  } else {
    selection = {
      mode: 'video',
      quality: chosen.format.quality,
      width: chosen.format.width,
      height: chosen.format.height,
      fps: chosen.format.fps,
      formatId: chosen.format.formatId
    };
  }

  if (button) {
    button.dataset.label = button.textContent.trim();
    button.disabled = true;
    button.textContent = 'Queuing…';
  }
  try {
    const result = await api('/api/downloads', {
      method: 'POST',
      body: {
        url: data.sourceUrl || data.canonicalUrl,
        selection
      }
    });
    const jobTitle = result.job?.title || data.title;
    toast(auto ? `Auto-started “${jobTitle}”.` : `Queued “${jobTitle}”. The server is preparing the file.`, {
      type: 'success',
      action: { label: 'Open manager', onClick: () => navigateTo('/manager') }
    });
    await refreshJobs({ quiet: true });
    if (state.settings.autoOpenManager) navigateTo('/manager');
    return result.job || null;
  } catch (error) {
    toast(error.message, { type: 'error', duration: 6000 });
    return null;
  } finally {
    if (button) {
      button.disabled = false;
      button.textContent = button.dataset.label || 'Download to queue';
    }
  }
}

/* ---------- Playlist ---------- */

const PRESET_OPTIONS = [
  ['video:best', 'Video · Best available'],
  ['video:2160', 'Video · Up to 2160p'],
  ['video:1440', 'Video · Up to 1440p'],
  ['video:1080', 'Video · Up to 1080p'],
  ['video:720', 'Video · Up to 720p'],
  ['video:480', 'Video · Up to 480p'],
  ['video:360', 'Video · Up to 360p'],
  ['audio:m4a', 'Audio · M4A original'],
  ['audio:mp3', 'Audio · MP3 V0']
];

function defaultPreset() {
  if (state.settings.defaultMode === 'audio') {
    return `audio:${state.settings.defaultAudio === 'mp3' ? 'mp3' : 'm4a'}`;
  }
  return `video:${state.settings.defaultQuality || 'best'}`;
}

function presetOptionsMarkup(selected) {
  const active = PRESET_OPTIONS.some(([value]) => value === selected) ? selected : defaultPreset();
  return PRESET_OPTIONS.map(([value, label]) => `<option value="${value}"${value === active ? ' selected' : ''}>${label}</option>`).join('');
}

function presetToSelection(preset) {
  const [mode, value] = String(preset || defaultPreset()).split(':');
  if (mode === 'audio') return { mode: 'audio', audioFormat: value === 'mp3' ? 'mp3' : 'm4a' };
  return { mode: 'video', height: value === 'best' ? 0 : Number(value) || 0 };
}

function presetDescription(preset) {
  const selection = presetToSelection(preset);
  if (selection.mode === 'audio') {
    return selection.audioFormat === 'mp3'
      ? 'Audio-only batch: each video is converted to MP3 · V0 VBR by FFmpeg.'
      : 'Audio-only batch: each video keeps its original M4A/AAC stream.';
  }
  return selection.height
    ? `Video batch: each job selects the best real stream at or below ${selection.height}p and merges it to MP4.`
    : 'Video batch: each job selects the best available stream and merges it to MP4.';
}

function findJobForVideo(videoId) {
  if (!videoId) return null;
  return state.jobs.find((job) => job.videoId === videoId) || null;
}

function jobChipMarkup(videoId) {
  const job = findJobForVideo(videoId);
  if (!job) return '';
  return `<a class="job-chip is-${statusClass(job.status)}" href="/manager" data-nav title="${esc(`${statusLabel(job.status)} · ${job.qualityLabel || ''}`)}">${esc(statusLabel(job.status))}</a>`;
}

function playlistRowMarkup(entry) {
  const videoId = entry.id;
  const thumb = entry.thumbnailUrl
    ? `<img src="${esc(proxyImage(entry.thumbnailUrl))}" alt="" loading="lazy">`
    : '';
  const duration = formatDuration(entry.duration);
  const subBits = [];
  if (entry.channel) subBits.push(entry.channel);
  if (Number.isFinite(entry.viewCount)) subBits.push(`${fullNumber.format(entry.viewCount)} views`);
  if (entry.uploadDate) subBits.push(formatDate(entry.uploadDate));
  if (!entry.available) subBits.push('Unavailable on YouTube');
  const title = entry.available
    ? `<a class="row-title" href="${esc(entry.url)}" data-action="open-video" data-url="${esc(entry.url)}">${esc(entry.title)}</a>`
    : `<span class="row-title">${esc(entry.title)}</span>`;
  const rowSub = subBits.length ? `<div class="row-sub">${esc(subBits.join(' · '))}</div>` : '';
  const jobChip = videoId ? jobChipMarkup(videoId) : '';
  const action = entry.available
    ? (jobChip || `<button type="button" class="mini-btn" data-action="queue-playlist-item" data-id="${esc(videoId)}">Queue</button>`)
    : `<span class="job-chip is-failed">Unavailable</span>`;
  return `<div class="playlist-row" data-playlist-row="${esc(videoId || '')}">
    <input type="checkbox" class="row-check play-row-check" data-id="${esc(videoId || '')}" value="${esc(videoId || '')}" aria-label="Select ${esc(entry.title)}" ${entry.available && videoId ? '' : 'disabled'}>
    <span class="row-index">${entry.index}</span>
    <div class="row-thumb">
      ${thumb}
      ${duration ? `<span class="duration-badge">${esc(duration)}</span>` : ''}
    </div>
    <div class="row-info">
      ${title}
      ${rowSub}
    </div>
    <span class="row-meta">${entry.isShorts ? 'SHORTS' : ''}</span>
    <div class="row-action">${action}</div>
  </div>`;
}

function renderPlaylist(data) {
  state.playlistData = data;
  state.playlistSelection = new Set();
  state.channel = null;
  if (!state.playlistPreset || !PRESET_OPTIONS.some(([value]) => value === state.playlistPreset)) {
    state.playlistPreset = defaultPreset();
  }

  const channel = data.channel || {};
  const cover = data.thumbnailUrl
    ? `<img src="${esc(proxyImage(data.thumbnailUrl))}" alt="" loading="eager">`
    : '<span class="settings-note">Cover unavailable</span>';
  const ownerAvatar = channel.avatarUrl
    ? `<img src="${esc(proxyImage(channel.avatarUrl))}" alt="" loading="lazy">`
    : `<span class="owner-fallback" aria-hidden="true">${esc(firstInitial(channel.name))}</span>`;
  const ownerMarkup = channel.url
    ? `<a class="owner-chip" href="${esc(channel.url)}" target="_blank" rel="noopener noreferrer">${ownerAvatar}<span>${esc(channel.name || 'YouTube')}</span></a>`
    : `<span class="owner-chip">${ownerAvatar}<span>${esc(channel.name || 'YouTube')}</span></span>`;
  const total = Number.isFinite(data.totalCount) ? data.totalCount : data.entries.length;
  const durationLabel = data.isMix
    ? `${data.loadedCount} entries in this Mix snapshot`
    : `${data.loadedCount} of ${total} entries loaded`;
  const description = String(data.description || '').trim();
  const limitNote = data.isMix
    ? 'YouTube generates Mixes per session, so this panel can change when you open it again. Apex queued only the entries actually returned just now.'
    : total > data.loadedCount
      ? `YouTube reports ${fullNumber.format(total)} entries. This extraction loaded ${data.loadedCount}; Apex safely caps a single playlist read at 100 entries.`
      : 'All playlist entries reported by YouTube are loaded below.';
  const availableEntries = data.entries.filter((entry) => entry.available && entry.id);
  const allAvailable = availableEntries.length;
  const footer = allAvailable === 0
    ? `<div class="list-more-wrap"><span class="settings-note">No playable entries are available in this playlist.</span></div>`
    : `<div class="list-more-wrap"><span class="settings-note">${allAvailable} playable ${allAvailable === 1 ? 'entry' : 'entries'} loaded · ${esc(limitNote)}</span></div>`;

  const collectionNote = data.isMix
    ? `<div class="collection-note">
        <strong>YouTube Mix reality:</strong>
        <span>Mixes are generated dynamically from the watch page. Apex reads the public panel YouTube returned for this link; it is a real snapshot, not a fixed playlist. Each queued entry is downloaded as its own public video.</span>
      </div>`
    : `<div class="collection-note">
        <strong>ZIP reality:</strong>
        <span>Apex builds playlists as a real server-side queue. The ZIP button appears in the Download Manager and only bundles files whose jobs have actually completed.</span>
      </div>`;

  $('#result-region').innerHTML = `<article class="result-card" aria-label="YouTube playlist result">
    <div class="playlist-hero">
      <div class="playlist-cover">
        ${cover}
        <span class="cover-count">${data.loadedCount} / ${total}</span>
      </div>
      <div class="playlist-head-info">
        <div class="playlist-head-meta">
          <span class="pill pill-kind">${data.isMix ? 'YOUTUBE MIX' : 'PLAYLIST'}</span>
          ${data.isMusic ? '<span class="pill">MUSIC</span>' : ''}
          <span>${esc(durationLabel)}</span>
        </div>
        <h2>${esc(data.title)}</h2>
        <div class="playlist-head-meta">
          ${ownerMarkup}
          ${Number.isFinite(channel.subscriberCount) ? `<span>${esc(formatCount(channel.subscriberCount))} subscribers</span>` : ''}
          ${channel.verified ? '<span class="verified-badge" title="Verified channel" aria-label="Verified">✓</span>' : ''}
        </div>
        ${description ? '<p class="playlist-description" data-playlist-description></p>' : '<p class="playlist-description">No playlist description was published.</p>'}
        <div class="playlist-hero-actions">
          <a class="secondary-btn" href="${esc(data.sourceUrl || data.canonicalUrl)}" target="_blank" rel="noopener noreferrer">Open on YouTube ↗</a>
          ${channel.url ? `<a class="secondary-btn" href="${esc(channel.url)}" target="_blank" rel="noopener noreferrer">Visit channel ↗</a>` : ''}
        </div>
      </div>
    </div>
    ${collectionNote}
    <div class="playlist-toolbar">
      <label class="check-all"><input type="checkbox" id="play-select-all"> Select all visible</label>
      <div class="preset-controls">
        <select id="play-preset" class="select-mini" aria-label="Batch download preset">${presetOptionsMarkup(state.playlistPreset)}</select>
        <span class="selected-count" id="play-selected-count">0 selected</span>
        <button type="button" class="download-btn compact" id="queue-playlist-btn" data-action="queue-playlist-selected" disabled>Queue selected</button>
        <button type="button" class="secondary-btn small" id="queue-playlist-all" data-action="queue-playlist-all" ${allAvailable ? '' : 'disabled'}>Queue all visible</button>
      </div>
      <span class="toolbar-spacer"></span>
      <span class="selected-count" title="${esc(presetDescription(state.playlistPreset))}">${allAvailable} playable</span>
    </div>
    <div class="playlist-list">
      ${data.entries.length ? data.entries.map((entry) => playlistRowMarkup(entry)).join('') : '<div class="channel-empty">No entries were returned for this playlist.</div>'}
    </div>
    ${footer}
  </article>`;

  const descriptionNode = $('[data-playlist-description]', $('#result-region'));
  if (descriptionNode) descriptionNode.textContent = description;
  attachImageFallbacks($('#result-region'));
  updatePlaylistSelectionUI();
}

function updatePlaylistSelectionUI() {
  const checks = $$('#result-region .play-row-check:not(:disabled)');
  const checked = checks.filter((checkbox) => checkbox.checked);
  const count = $('#play-selected-count');
  if (count) count.textContent = `${checked.length} selected`;
  const queue = $('#queue-playlist-btn');
  if (queue) queue.disabled = checked.length === 0;
  const selectAll = $('#play-select-all');
  if (selectAll) {
    selectAll.disabled = checks.length === 0;
    selectAll.checked = checks.length > 0 && checked.length === checks.length;
    selectAll.indeterminate = checked.length > 0 && checked.length < checks.length;
  }
}

function updatePresetHint() {
  const select = $('#play-preset') || $('#channel-preset');
  if (select?.parentElement) select.title = presetDescription(select.value);
}

function batchItemForEntry(entry, preset, channelName) {
  const selection = presetToSelection(preset);
  return {
    url: entry.url,
    title: entry.title,
    channel: channelName || '',
    thumbnailUrl: entry.thumbnailUrl || '',
    duration: entry.duration || null,
    mode: selection.mode,
    height: selection.height || 0,
    audioFormat: selection.audioFormat || null
  };
}

async function submitBatch(entries, preset, group, triggerButton = null, { auto = false } = {}) {
  const items = entries
    .filter((entry) => entry && entry.available !== false && entry.id && entry.url)
    .slice(0, MAX_BATCH)
    .map((entry) => batchItemForEntry(entry, preset, group.channelName || ''));
  if (!items.length) {
    toast('No playable videos are selected.', { type: 'error' });
    return null;
  }
  if (triggerButton) {
    triggerButton.dataset.label = triggerButton.textContent.trim();
    triggerButton.disabled = true;
    triggerButton.textContent = 'Queuing…';
  }
  try {
    const result = await api('/api/downloads/batch', {
      method: 'POST',
      body: {
        items,
        group: { id: group.id, name: group.name }
      }
    });
    const skipped = Array.isArray(result.skipped) ? result.skipped : [];
    const queued = Array.isArray(result.jobs) ? result.jobs.length : items.length;
    toast(`${auto ? 'Auto-queued' : 'Queued'} ${queued} ${queued === 1 ? 'download' : 'downloads'} in “${group.name}”.${skipped.length ? ` ${skipped.length} item${skipped.length === 1 ? '' : 's'} skipped.` : ''}`, {
      type: skipped.length ? 'info' : 'success',
      duration: 5000,
      action: { label: 'Open manager', onClick: () => navigateTo('/manager') }
    });
    if (skipped.length) {
      const reasons = [...new Set(skipped.map((item) => item.reason).filter(Boolean))].join(' · ');
      if (reasons) toast(reasons, { type: 'info', duration: 5000 });
    }
    await refreshJobs({ quiet: true });
    if (auto && queued >= normalizeAutoZipMin(state.settings.autoZipMin)) {
      const armed = armAutoZip(group, queued);
      if (!armed) {
        toast('The batch is downloading individually because auto-ZIP could not be armed.', { type: 'info', duration: 5000 });
      }
    }
    if (state.playlistData) {
      state.playlistSelection = new Set();
      renderPlaylist(state.playlistData);
    }
    if (state.channel) renderChannel();
    if (state.settings.autoOpenManager) navigateTo('/manager');
    return result;
  } catch (error) {
    toast(error.message, { type: 'error', duration: 6000 });
    return null;
  } finally {
    if (triggerButton && triggerButton.isConnected) {
      triggerButton.disabled = false;
      triggerButton.textContent = triggerButton.dataset.label || 'Queue selected';
    }
  }
}

function armAutoZip(group, queuedCount) {
  if (!group?.id || !group?.name || !state.settings.autoDownload) return false;
  state.autoZips = state.autoZips.filter((entry) => entry.groupId !== group.id);
  state.autoZips.push({
    groupId: String(group.id).slice(0, 80),
    name: String(group.name).slice(0, 120) || 'Apex collection',
    createdAt: Date.now()
  });
  saveAutoZips();
  toast(`Auto-ZIP armed: ${queuedCount} queued files will be bundled into ZIP parts when the group finishes.`, {
    type: 'info',
    duration: 6500
  });
  maybeProcessAutoZips();
  return true;
}

function playlistGroupId(data) {
  return `pl_${String(data.id || 'playlist').slice(0, 60)}`;
}

async function queuePlaylistSelection(selectedOnly = true, trigger = null, { auto = false } = {}) {
  const data = state.playlistData;
  if (!data) return null;
  let entries;
  if (selectedOnly) {
    const selectedIds = new Set($$('#result-region .play-row-check:checked').map((checkbox) => checkbox.value));
    entries = data.entries.filter((entry) => selectedIds.has(entry.id));
    if (!entries.length) {
      toast('Select at least one playlist entry first.', { type: 'info' });
      return null;
    }
  } else {
    entries = data.entries.filter((entry) => entry.available && entry.id);
  }
  if (entries.length > MAX_BATCH) {
    if (auto) {
      entries = entries.slice(0, MAX_BATCH);
      toast(`Auto-download queues the first ${MAX_BATCH} playlist entries; the batch limit is ${MAX_BATCH}.`, { type: 'info', duration: 6500 });
    } else {
      toast(`Apex queues at most ${MAX_BATCH} videos per batch. Select fewer entries; the queue stays safe.`, { type: 'error', duration: 6000 });
      return null;
    }
  }
  const preset = $('#play-preset')?.value || state.playlistPreset || defaultPreset();
  state.playlistPreset = preset;
  return submitBatch(entries, preset, {
    id: playlistGroupId(data),
    name: data.title,
    channelName: data.channel?.name || ''
  }, trigger, { auto });
}

/* ---------- Channel ---------- */

const CHANNEL_TABS = [
  ['videos', 'Videos'],
  ['shorts', 'Shorts'],
  ['streams', 'Streams'],
  ['playlists', 'Playlists'],
  ['podcasts', 'Podcasts'],
  ['posts', 'Posts']
];

function renderChannelResult(data) {
  state.channel = {
    data,
    sourceInput: $('#url-input')?.value || data.url || '',
    tab: data.tab || 'videos',
    query: data.query || '',
    sort: 'channel',
    entries: Array.isArray(data.entries) ? [...data.entries] : [],
    hasMore: Boolean(data.hasMore),
    loading: false,
    loadingMore: false,
    loadingAll: false,
    loadMoreClicks: 0,
    loadAllLimit: Number(data.allLimit) || null,
    error: null,
    selection: new Set(),
    preset: defaultPreset(),
    fetchSeq: 0
  };
  renderChannel();
}

function sortChannelEntries(entries, sort) {
  const copy = [...entries];
  const value = (entry, key) => Number(entry && entry[key]) || 0;
  const date = (entry) => {
    const text = entry && entry.uploadDate;
    const parsed = text ? new Date(`${text}T00:00:00Z`).getTime() : 0;
    return Number.isFinite(parsed) ? parsed : 0;
  };
  switch (sort) {
    case 'newest':
      return copy.sort((a, b) => date(b) - date(a));
    case 'oldest':
      return copy.sort((a, b) => {
        const aDate = date(a);
        const bDate = date(b);
        if (!aDate && !bDate) return 0;
        if (!aDate) return 1;
        if (!bDate) return -1;
        return aDate - bDate;
      });
    case 'views':
      return copy.sort((a, b) => value(b, 'viewCount') - value(a, 'viewCount'));
    case 'longest':
      return copy.sort((a, b) => value(b, 'duration') - value(a, 'duration'));
    case 'shortest':
      return copy.sort((a, b) => {
        const aDuration = value(a, 'duration');
        const bDuration = value(b, 'duration');
        if (!aDuration && !bDuration) return 0;
        if (!aDuration) return 1;
        if (!bDuration) return -1;
        return aDuration - bDuration;
      });
    case 'title':
      return copy.sort((a, b) => String(a.title || '').localeCompare(String(b.title || ''), undefined, { sensitivity: 'base' }));
    default:
      return copy;
  }
}

function channelVideoCardMarkup(entry) {
  const checked = state.channel?.selection.has(entry.id);
  const thumb = entry.thumbnailUrl
    ? `<img src="${esc(proxyImage(entry.thumbnailUrl))}" alt="" loading="lazy">`
    : '';
  const duration = formatDuration(entry.duration);
  const subBits = [];
  if (Number.isFinite(entry.viewCount)) subBits.push(`${fullNumber.format(entry.viewCount)} views`);
  if (entry.uploadDate) subBits.push(formatDate(entry.uploadDate));
  const jobChip = entry.id ? jobChipMarkup(entry.id) : '';
  const isVertical = Boolean(entry.isShorts);
  return `<article class="video-card">
    <div class="video-thumb-wrap${isVertical ? ' is-vertical' : ''}">
      ${thumb}
      <span class="video-checkbox"><input type="checkbox" class="chan-row-check" value="${esc(entry.id || '')}" aria-label="Select ${esc(entry.title)}" ${entry.id && entry.available ? '' : 'disabled'} ${checked ? 'checked' : ''}></span>
      ${duration ? `<span class="duration-badge">${esc(duration)}</span>` : ''}
      ${isVertical ? '<span class="media-kind-badge">SHORTS</span>' : ''}
    </div>
    <div class="video-card-body">
      <h3 class="video-card-title">
        ${entry.available && entry.url
          ? `<a href="${esc(entry.url)}" data-action="open-video" data-url="${esc(entry.url)}" style="color:inherit;text-decoration:none">${esc(entry.title)}</a>`
          : esc(entry.title)}
      </h3>
      <div class="video-card-sub">${subBits.length ? esc(subBits.join(' · ')) : 'Public upload'}</div>
      <div class="video-card-actions">
        ${jobChip || (entry.available && entry.url
          ? `<button type="button" class="mini-btn" data-action="queue-channel-item" data-id="${esc(entry.id)}">Queue</button>`
          : '<span class="job-chip is-failed">Unavailable</span>')}
      </div>
    </div>
  </article>`;
}

function channelPlaylistTileMarkup(entry) {
  const thumb = entry.thumbnailUrl
    ? `<img src="${esc(proxyImage(entry.thumbnailUrl))}" alt="" loading="lazy">`
    : '';
  return `<a class="playlist-tile" href="${esc(entry.url)}" data-action="open-playlist" data-url="${esc(entry.url)}">
    <div class="playlist-tile-thumb">${thumb}</div>
    <div class="playlist-tile-body">
      <h3 class="playlist-tile-title">${esc(entry.title)}</h3>
      <div class="playlist-tile-sub">${Number.isFinite(entry.videoCount) ? `${fullNumber.format(entry.videoCount)} videos` : 'Playlist'}</div>
    </div>
  </a>`;
}

/* ---------- Channel posts ---------- */

function postImageMarkup(image, post, index) {
  const label = image.alt || `${post.author?.name || 'Channel'} post image ${index + 1}`;
  const name = `${fileBase(post.author?.name || 'YouTube')} post ${String(post.postId || '').slice(-6)} image ${index + 1}`;
  return `<figure class="post-image">
    <button type="button" class="post-image-open" data-action="view-artwork"
      data-url="${esc(image.url)}" data-title="${esc(label)}" data-dims="${esc(artworkDimensions(image.width, image.height))}"
      data-download-name="${esc(name)}" aria-label="View ${esc(label)}">
      <img src="${esc(proxyImage(image.url))}" alt="${esc(label)}" loading="lazy">
    </button>
    <a class="post-image-save" href="${esc(imageDownload(image.url, name))}" title="Save this image" aria-label="Download ${esc(label)}">↓</a>
  </figure>`;
}

function postVideoMarkup(video, post) {
  const checked = Boolean(video.id && state.channel?.selection.has(video.id));
  const jobChip = video.id ? jobChipMarkup(video.id) : '';
  const subBits = [];
  if (Number.isFinite(video.viewCount)) subBits.push(`${fullNumber.format(video.viewCount)} views`);
  if (video.publishedText) subBits.push(video.publishedText);
  const duration = formatDuration(video.duration);
  const label = `${post.author?.name || 'Channel'} post video`;
  return `<div class="post-video">
    <div class="post-video-thumb-wrap">
      <a class="post-video-thumb" href="${esc(video.url)}" data-action="open-video" data-url="${esc(video.url)}" aria-label="Open ${esc(video.title)} in Apex">
        <img src="${esc(proxyImage(video.thumbnailUrl))}" alt="" loading="lazy">
        ${duration ? `<span class="duration-badge">${esc(duration)}</span>` : ''}
      </a>
      ${video.id
        ? `<span class="video-checkbox post-video-check"><input type="checkbox" class="chan-row-check" value="${esc(video.id)}" aria-label="Select ${esc(video.title)} attached to ${esc(label)}" ${video.available === false ? 'disabled' : ''} ${checked ? 'checked' : ''}></span>`
        : ''}
    </div>
    <div class="post-video-body">
      <a class="post-video-title" href="${esc(video.url)}" data-action="open-video" data-url="${esc(video.url)}">${esc(video.title)}</a>
      <div class="post-video-sub">${subBits.length ? esc(subBits.join(' · ')) : 'Video attached to this post'}</div>
      <div class="post-video-actions">
        ${jobChip || (video.available === false
          ? '<span class="job-chip is-failed">Unavailable</span>'
          : `<button type="button" class="mini-btn" data-action="queue-post-video" data-video-id="${esc(video.id)}">Queue video</button>`)}
      </div>
    </div>
  </div>`;
}

function postCardMarkup(post) {
  const avatarUrl = post.author?.avatarUrl || '';
  const avatar = avatarUrl
    ? `<img class="post-avatar" src="${esc(proxyImage(avatarUrl))}" alt="" loading="lazy">`
    : `<span class="post-avatar post-avatar-fallback" aria-hidden="true">${esc(firstInitial(post.author?.name || 'Y'))}</span>`;
  const meta = [];
  if (post.publishedText) meta.push(post.publishedText);
  if (Number.isFinite(post.likeCount)) meta.push(`${formatCount(post.likeCount)} likes`);
  const text = String(post.text || '');
  const longText = text.length > 480;
  const images = Array.isArray(post.images) ? post.images.filter((image) => image?.url) : [];
  const videos = Array.isArray(post.videos) ? post.videos.filter((video) => video?.id) : [];

  return `<article class="post-card" aria-label="${esc(`Post by ${post.author?.name || 'channel'}`)}">
    <header class="post-head">
      ${avatar}
      <div class="post-author">
        <strong>${esc(post.author?.name || 'YouTube channel')}</strong>
        <span>${meta.length ? esc(meta.join(' · ')) : 'Public YouTube post'}</span>
      </div>
      <a class="mini-btn post-open-link" href="${esc(post.postUrl)}" target="_blank" rel="noopener noreferrer">Open post ↗</a>
    </header>
    ${text ? `<p class="post-text${longText ? ' is-clamped' : ''}">${esc(text)}</p>` : ''}
    ${longText ? '<button type="button" class="text-link-btn post-text-toggle" data-action="toggle-post-text">Show more</button>' : ''}
    ${images.length ? `<div class="post-images count-${Math.min(4, images.length)}">${images.map((image, index) => postImageMarkup(image, post, index)).join('')}</div>` : ''}
    ${post.poll ? `<div class="post-poll">
      <div class="post-poll-head">Poll${Number.isFinite(post.poll.totalVotes) ? ` · ${fullNumber.format(post.poll.totalVotes)} votes` : ''}</div>
      <ul>${(post.poll.choices || []).map((choice) => `<li>${esc(choice)}</li>`).join('')}</ul>
      <p>${esc(post.poll.note || 'YouTube exposes the poll choices but not individual choice counts.')}</p>
    </div>` : ''}
    ${videos.length ? `<div class="post-videos">${videos.map((video) => postVideoMarkup(video, post)).join('')}</div>` : ''}
    ${post.playlist ? `<a class="post-playlist" href="${esc(post.playlist.url)}" data-action="open-playlist" data-url="${esc(post.playlist.url)}">
      <span class="post-playlist-icon" aria-hidden="true">≡</span>
      <span><strong>${esc(post.playlist.title)}</strong><small>${Number.isFinite(post.playlist.videoCount) ? `${fullNumber.format(post.playlist.videoCount)} videos · ` : ''}Playlist attached to this post</small></span>
    </a>` : ''}
    <footer class="post-footer">
      <a class="mini-btn" href="${esc(post.postUrl)}" target="_blank" rel="noopener noreferrer">View on YouTube ↗</a>
      <button type="button" class="mini-btn" data-action="copy-post-link" data-url="${esc(post.postUrl)}">Copy post link</button>
      ${firstPostImageUrl(post) ? `<a class="mini-btn" href="${esc(imageDownload(firstPostImageUrl(post), `${fileBase(post.author?.name || 'YouTube')} post artwork`))}">Download post artwork</a>` : ''}
    </footer>
  </article>`;
}

function firstPostImageUrl(post) {
  return Array.isArray(post.images) && post.images[0]?.url ? post.images[0].url : '';
}

function postsGridMarkup(entries) {
  return `<div class="posts-grid">${entries.map((post) => postCardMarkup(post)).join('')}</div>`;
}

/** Posts can carry one or more attached videos; queue actions operate on those. */
function collectPostVideos(entries) {
  const videos = [];
  const seen = new Set();
  for (const entry of entries || []) {
    for (const video of Array.isArray(entry?.videos) ? entry.videos : []) {
      if (!video?.id || !video.url || video.available === false || seen.has(video.id)) continue;
      seen.add(video.id);
      videos.push(video);
    }
  }
  return videos;
}

function renderChannel() {
  const channel = state.channel;
  if (!channel) return;
  const data = channel.data;
  const isPosts = channel.tab === 'posts';
  const isPlaylists = channel.tab === 'playlists' || channel.tab === 'podcasts';
  const isPodcasts = channel.tab === 'podcasts';
  const sortedEntries = sortChannelEntries(channel.entries, channel.sort);
  const hasSelectionControls = !isPlaylists;
  const queryNotice = channel.query
    ? `<span class="pill pill-warn">Search: ${esc(channel.query)}</span>`
    : '';
  const stats = [
    Number.isFinite(data.subscriberCount) ? `<span><strong>${esc(formatCount(data.subscriberCount))}</strong> subscribers</span>` : '',
    Number.isFinite(data.videoCount) ? `<span><strong>${fullNumber.format(data.videoCount)}</strong> videos</span>` : '',
    Number.isFinite(data.playlistsCount) ? `<span><strong>${fullNumber.format(data.playlistsCount)}</strong> playlists</span>` : '',
    Number.isFinite(data.totalViews) ? `<span><strong>${esc(formatCount(data.totalViews))}</strong> total views</span>` : ''
  ].filter(Boolean).join('');

  const bannerUrl = data.bannerUrl || '';
  const banner = bannerUrl
    ? `<img src="${esc(proxyImage(bannerUrl))}" alt="${esc(data.title)} banner" loading="eager"
        data-action="view-artwork" data-url="${esc(data.bannerOriginalUrl || bannerUrl)}"
        data-title="${esc(`${data.title} banner`)}"
        data-dims="${esc(artworkDimensions(data.bannerWidth, data.bannerHeight))}"
        data-download-name="${esc(`${fileBase(data.title)} banner`)}"
        role="button" tabindex="0">`
    : '';
  const avatarUrl = data.avatarUrl || '';
  const avatar = avatarUrl
    ? `<img class="channel-avatar" src="${esc(proxyImage(avatarUrl))}" alt="${esc(data.title)} avatar" loading="eager"
        data-action="view-artwork" data-url="${esc(data.avatarOriginalUrl || avatarUrl)}"
        data-title="${esc(`${data.title} avatar`)}"
        data-dims="${esc(artworkDimensions(data.avatarWidth, data.avatarHeight))}"
        data-download-name="${esc(`${fileBase(data.title)} avatar`)}"
        role="button" tabindex="0">`
    : `<span class="channel-avatar-fallback" aria-hidden="true">${esc(firstInitial(data.title))}</span>`;

  const desc = String(data.description || '').trim();
  const artworkActions = [];
  if (avatarUrl) {
    artworkActions.push(`<a class="mini-btn" href="${esc(imageDownload(data.avatarOriginalUrl || avatarUrl, `${fileBase(data.title)} avatar`))}">Download logo (original)</a>`);
  }
  if (bannerUrl) {
    artworkActions.push(`<a class="mini-btn" href="${esc(imageDownload(data.bannerOriginalUrl || bannerUrl, `${fileBase(data.title)} banner`))}">Download banner (original)</a>`);
  }

  const content = channel.loading && !channel.entries.length
    ? `<div class="skel-grid" aria-label="Loading channel content">
        <div class="skel skel-tile"></div>
        <div class="skel skel-tile"></div>
        <div class="skel skel-tile"></div>
        <div class="skel skel-tile"></div>
      </div>`
    : channel.error
      ? `<div class="channel-empty">
          <strong>Could not load this channel view</strong>
          <p>${esc(channel.error)}</p>
          <button type="button" class="secondary-btn" data-action="channel-retry" style="margin-top:.8rem">Retry this view</button>
        </div>`
      : isPosts
        ? (sortedEntries.length
          ? postsGridMarkup(sortedEntries)
          : `<div class="channel-empty"><strong>No public posts loaded</strong><p>YouTube returned no public posts for this channel, or this channel does not use the Posts tab. ${channel.hasMore ? 'Try “Load more from YouTube”.' : ''}</p></div>`)
        : isPlaylists
          ? (sortedEntries.length
            ? `<div class="playlist-grid">${sortedEntries.map((entry) => channelPlaylistTileMarkup(entry)).join('')}</div>`
            : `<div class="channel-empty"><strong>No ${isPodcasts ? 'podcasts' : 'playlists'} loaded</strong><p>YouTube returned no public ${isPodcasts ? 'podcasts' : 'playlists'} for this channel view.</p></div>`)
          : (sortedEntries.length
            ? `<div class="video-grid">${sortedEntries.map((entry) => channelVideoCardMarkup(entry)).join('')}</div>`
            : `<div class="channel-empty"><strong>Nothing loaded here</strong><p>${channel.query ? 'The channel search returned no matching public uploads.' : `YouTube returned no public ${esc(channel.tab)} for this channel.`}</p></div>`);

  const loadAllCapReached = Boolean(channel.loadAllLimit && channel.entries.length >= channel.loadAllLimit && channel.hasMore);
  const loadMore = (channel.hasMore || channel.loadingMore || channel.loadingAll) && !isPlaylists
    ? `<div class="list-more-wrap channel-load-more">
        <button type="button" class="secondary-btn" data-action="load-channel-more" ${channel.loading || channel.loadingMore || channel.loadingAll ? 'disabled' : ''}>
          ${channel.loadingMore ? 'Loading more…' : 'Load more from YouTube'}
        </button>
        ${(channel.loadMoreClicks >= 1 || channel.loadingAll) && (channel.hasMore || channel.loadingAll) && !loadAllCapReached
          ? `<button type="button" class="secondary-btn" data-action="load-channel-all" ${channel.loading || channel.loadingMore || channel.loadingAll ? 'disabled' : ''}>
              ${channel.loadingAll ? 'Loading all from YouTube…' : 'Load all from YouTube'}
            </button>`
          : ''}
      </div>`
    : '';

  const toolbar = hasSelectionControls ? `<div class="channel-toolbar">
    <label class="check-all"><input type="checkbox" id="channel-select-all" ${sortedEntries.length && !channel.loadingAll ? '' : 'disabled'}> Select loaded</label>
    <div class="preset-controls">
      <select id="channel-preset" class="select-mini" aria-label="Channel batch preset" ${channel.loadingAll ? 'disabled' : ''}>${presetOptionsMarkup(channel.preset)}</select>
      <span class="selected-count" id="channel-selected-count">0 selected</span>
      <button type="button" class="download-btn compact" id="queue-channel-btn" data-action="queue-channel-selected" disabled>Queue selected</button>
      <button type="button" class="secondary-btn small" data-action="queue-channel-all" ${sortedEntries.length && !channel.loadingAll ? '' : 'disabled'}>Queue loaded</button>
    </div>
    <span class="toolbar-spacer"></span>
    <span class="selected-count">${isPosts ? 'Queue actions apply only to videos attached to loaded posts' : 'Sorting applies to loaded results only'}</span>
  </div>` : `<div class="channel-toolbar">
    <span class="selected-count">${isPodcasts ? 'Podcast playlists are opened individually. Batch video queues apply to uploads, Shorts, and streams.' : 'Playlists are opened individually. Batch video queues apply to uploads, Shorts, and streams.'}</span>
  </div>`;

  $('#result-region').innerHTML = `<article class="result-card channel-card" aria-label="YouTube channel result">
    <div class="channel-banner">${banner}</div>
    <div class="channel-head">
      <div class="channel-avatar-wrap">${avatar}</div>
      <div class="channel-info">
        <div class="channel-name-row">
          <h2 class="channel-name">${esc(data.title)}</h2>
          ${data.verified ? '<span class="verified-badge" title="Verified channel" aria-label="Verified">✓</span>' : ''}
          <span class="pill pill-kind">CHANNEL</span>
        </div>
        <div class="channel-handle">${esc(data.handle || data.url || 'Public channel')}</div>
        <div class="channel-stats">${stats || '<span>Public counts were not reported by YouTube for this view.</span>'}</div>
        ${desc ? '<p class="channel-description" data-channel-description></p>' : '<p class="channel-description">No public channel description.</p>'}
        <div class="channel-actions">
          <a class="mini-btn" href="${esc(data.url || data.canonicalUrl)}" target="_blank" rel="noopener noreferrer">Open on YouTube ↗</a>
          ${artworkActions.join('')}
          ${avatarUrl ? `<button type="button" class="mini-btn" data-action="view-artwork" data-url="${esc(data.avatarOriginalUrl || avatarUrl)}" data-title="${esc(`${data.title} avatar`)}" data-dims="${esc(artworkDimensions(data.avatarWidth, data.avatarHeight))}" data-download-name="${esc(`${fileBase(data.title)} avatar`)}">View logo</button>` : ''}
        </div>
      </div>
    </div>
    <div class="channel-tabs" role="tablist" aria-label="Channel content">
      ${CHANNEL_TABS.map(([tab, label]) => `<button type="button" class="channel-tab${channel.tab === tab ? ' is-active' : ''}" role="tab" aria-selected="${channel.tab === tab}" data-action="channel-tab" data-tab="${tab}" ${channel.loading || channel.loadingAll ? 'disabled' : ''}>${label}</button>`).join('')}
    </div>
    <div class="channel-controls">
      ${isPosts
        ? '<span class="settings-note channel-view-note">Posts are read from YouTube’s public Posts page. “Load more” follows YouTube’s continuation tokens.</span>'
        : isPlaylists
          ? '<span class="settings-note channel-view-note">This tab lists playlists directly. Use the channel’s Videos, Shorts, or Streams tab to search individual uploads.</span>'
          : `<form class="channel-search-form" id="channel-search-form" role="search">
        <input type="search" class="search-mini" id="channel-search-input" value="${esc(channel.query)}" placeholder="Search this channel" aria-label="Search this channel" ${channel.loadingAll ? 'disabled' : ''}>
        <button type="submit" class="mini-btn" ${channel.loadingAll ? 'disabled' : ''}>Search</button>
        ${channel.query ? '<button type="button" class="mini-btn" data-action="clear-channel-search">Clear</button>' : ''}
      </form>`}
      <select id="channel-sort" class="select-mini" aria-label="Sort loaded channel results" ${channel.loadingAll ? 'disabled' : ''}>
        <option value="channel"${channel.sort === 'channel' ? ' selected' : ''}>Channel order</option>
        <option value="newest"${channel.sort === 'newest' ? ' selected' : ''}>Newest loaded</option>
        <option value="oldest"${channel.sort === 'oldest' ? ' selected' : ''}>Oldest loaded</option>
        <option value="views"${channel.sort === 'views' ? ' selected' : ''}>Most viewed</option>
        <option value="longest"${channel.sort === 'longest' ? ' selected' : ''}>Longest</option>
        <option value="shortest"${channel.sort === 'shortest' ? ' selected' : ''}>Shortest</option>
        <option value="title"${channel.sort === 'title' ? ' selected' : ''}>Title A–Z</option>
      </select>
      ${queryNotice}
    </div>
    ${toolbar}
    ${content}
    ${loadMore}
    <div class="list-more-wrap">
      <span class="settings-note">${channel.entries.length} ${isPosts ? 'posts' : isPlaylists ? (isPodcasts ? 'podcasts' : 'playlists') : 'public entries'} loaded${channel.query ? ` for “${esc(channel.query)}”` : ` from the ${esc(channel.tab)} tab`}. ${loadAllCapReached ? `The server safety cap of ${fullNumber.format(channel.loadAllLimit)} entries was reached; use “Load more” for additional pages or raise CHANNEL_ALL_MAX_ENTRIES.` : isPosts ? 'Posts are newest-first in YouTube order; likes and attached videos are shown only when YouTube publishes them.' : 'Newest/oldest sorting uses upload dates only when YouTube provides them.'}</span>
    </div>
  </article>`;

  const description = $('[data-channel-description]', $('#result-region'));
  if (description) description.textContent = desc;
  attachImageFallbacks($('#result-region'));
  updateChannelSelectionUI();
}

function updateChannelSelectionUI() {
  const checks = $$('#result-region .chan-row-check:not(:disabled)');
  const checked = checks.filter((checkbox) => checkbox.checked);
  const count = $('#channel-selected-count');
  if (count) count.textContent = `${checked.length} selected`;
  const queue = $('#queue-channel-btn');
  if (queue) queue.disabled = checked.length === 0;
  const selectAll = $('#channel-select-all');
  if (selectAll) {
    selectAll.checked = checks.length > 0 && checked.length === checks.length;
    selectAll.indeterminate = checked.length > 0 && checked.length < checks.length;
    selectAll.disabled = checks.length === 0;
  }
}

async function loadChannelPage({ append = false, all = false, tab = state.channel?.tab, query = state.channel?.query } = {}) {
  const channel = state.channel;
  if (!channel) return;
  if (channel.loading || channel.loadingMore || channel.loadingAll) return;
  const seq = ++channel.fetchSeq;
  if (!append) {
    const previousTab = channel.tab;
    channel.loading = true;
    channel.loadingMore = false;
    channel.loadingAll = false;
    channel.error = null;
    channel.entries = [];
    channel.hasMore = false;
    channel.loadMoreClicks = 0;
    channel.selection = new Set();
    channel.tab = tab;
    channel.query = query;
    if (tab !== previousTab) channel.sort = 'channel';
    renderChannel();
  } else if (all) {
    channel.loadingAll = true;
    channel.error = null;
    renderChannel();
  } else {
    channel.loadingMore = true;
    channel.error = null;
    renderChannel();
  }

  try {
    const source = classifyYouTubeInput(channel.sourceInput) ? channel.sourceInput : channel.data.url;
    const body = {
      url: source,
      tab,
      query,
      offset: append ? channel.entries.length : 0,
      limit: 24
    };
    if (all) body.all = true;
    const result = await api('/api/extract', { method: 'POST', body });
    if (seq !== channel.fetchSeq) return;
    const next = result.data;
    const incoming = Array.isArray(next.entries) ? next.entries : [];
    if (append) {
      const seen = new Set(channel.entries.map((entry) => entry.id).filter(Boolean));
      const merged = [...channel.entries];
      for (const entry of incoming) {
        if (entry.id && seen.has(entry.id)) continue;
        if (entry.id) seen.add(entry.id);
        merged.push(entry);
      }
      channel.entries = merged;
      channel.hasMore = Boolean(next.hasMore) && incoming.length > 0;
      channel.data = { ...channel.data, ...next, entries: undefined };
    } else {
      channel.data = { ...next, entries: undefined };
      channel.entries = incoming;
      channel.hasMore = Boolean(next.hasMore);
      channel.tab = next.tab || tab;
      channel.query = next.query || query;
    }
    if (Number(next.allLimit)) channel.loadAllLimit = Number(next.allLimit);
    channel.loading = false;
    channel.loadingMore = false;
    channel.loadingAll = false;
    channel.error = null;
    if (append && !all) channel.loadMoreClicks += 1;
    renderChannel();
    if (all) {
      const total = channel.entries.length;
      const capNote = channel.hasMore && channel.loadAllLimit && total >= channel.loadAllLimit
        ? ` The server safety cap of ${fullNumber.format(channel.loadAllLimit)} entries was reached.`
        : '';
      toast(`Loaded ${total} channel ${channel.tab === 'playlists' ? 'playlists' : 'entries'} from YouTube.${capNote}`, {
        type: channel.hasMore ? 'info' : 'success',
        duration: 7000
      });
    }
  } catch (error) {
    if (seq !== channel.fetchSeq) return;
    channel.loading = false;
    channel.loadingMore = false;
    channel.loadingAll = false;
    if (append) {
      channel.error = null;
      renderChannel();
    } else {
      channel.error = error.message;
      renderChannel();
    }
    toast(error.message, { type: 'error', duration: 6000 });
  }
}

async function queueChannelEntries(entries, trigger = null, { all = false, auto = false } = {}) {
  const channel = state.channel;
  if (!channel) return null;
  const preset = $('#channel-preset')?.value || channel.preset || defaultPreset();
  channel.preset = preset;
  const unique = [];
  const seen = new Set();
  for (const entry of entries) {
    if (!entry || !entry.id || !entry.url || entry.available === false || seen.has(entry.id)) continue;
    seen.add(entry.id);
    unique.push(entry);
  }
  if (!unique.length) {
    toast('No playable videos are selected.', { type: 'error' });
    return null;
  }
  if (unique.length > MAX_BATCH) {
    toast(`Apex queues at most ${MAX_BATCH} videos per batch. Select fewer loaded entries.`, { type: 'error', duration: 6000 });
    return null;
  }
  const groupId = `ch_${String(channel.data.id || channel.data.handle || 'channel').slice(0, 60)}`;
  const result = await submitBatch(unique, preset, {
    id: groupId,
    name: channel.tab === 'posts' ? `${channel.data.title || 'Channel'} posts` : (channel.data.title || 'Channel uploads'),
    channelName: channel.data.title || ''
  }, trigger, { auto });
  if (result) {
    channel.selection = new Set();
    if (state.channel) renderChannel();
  }
  return result;
}

async function autoQueueAfterExtraction(result) {
  if (!state.settings.autoDownload || state.autoQueueRunning || !result) return;
  state.autoQueueRunning = true;
  try {
    const kind = result.kind || result.data?.kind;
    if (kind === 'video' || kind === 'shorts') {
      if (state.single) await queueSingle(null, { auto: true });
      return;
    }
    if (kind === 'playlist') {
      if (state.playlistData) await queuePlaylistSelection(false, null, { auto: true });
      return;
    }
    if (kind === 'channel') {
      const channel = state.channel;
      if (!channel) return;
      let entries = channel.entries.filter((entry) => entry.available !== false && entry.id && entry.url);
      if (entries.length > MAX_BATCH) {
        toast(`Auto-download queues the first ${MAX_BATCH} loaded channel entries; the queue batch limit is ${MAX_BATCH}.`, {
          type: 'info',
          duration: 6500
        });
        entries = entries.slice(0, MAX_BATCH);
      }
      if (entries.length) await queueChannelEntries(entries, null, { auto: true });
    }
  } catch (error) {
    toast(error.message, { type: 'error', duration: 6000 });
  } finally {
    state.autoQueueRunning = false;
  }
}

async function maybeProcessAutoZips() {
  if (state.autoZipChecking || !Array.isArray(state.autoZips) || state.autoZips.length === 0) return;
  state.autoZipChecking = true;
  try {
    const remaining = [];
    const ready = [];
    for (const entry of state.autoZips) {
      const groupJobs = state.jobs.filter((job) => job.groupId === entry.groupId);
      if (!groupJobs.length) {
        // Keep a freshly armed group briefly in case the jobs list is still
        // settling; drop stale bookkeeping that no longer has any jobs.
        if (Date.now() - entry.createdAt < 15 * 60_000) remaining.push(entry);
        continue;
      }
      const unfinished = groupJobs.some((job) => ['queued', 'downloading', 'merging', 'paused'].includes(job.status));
      if (unfinished) {
        remaining.push(entry);
        continue;
      }
      ready.push({ entry, groupJobs });
    }

    if (ready.length === 0 && remaining.length === state.autoZips.length) return;
    state.autoZips = remaining;
    saveAutoZips();

    for (const { entry, groupJobs } of ready) {
      const completed = groupJobs.filter((job) => job.status === 'completed' && job.fileReady);
      const stopped = groupJobs.length - completed.length;
      if (!completed.length) {
        toast(`Auto-ZIP skipped “${entry.name}”: none of its ${groupJobs.length} jobs produced a completed file.`, {
          type: 'error',
          duration: 8000
        });
        continue;
      }
      toast(`Auto-ZIP: “${entry.name}” finished. Preparing ${completed.length} file${completed.length === 1 ? '' : 's'}${stopped ? `; ${stopped} job${stopped === 1 ? '' : 's'} failed or was canceled` : ''}.`, {
        type: 'info',
        duration: 6500
      });
      downloadJobsZip(completed, entry.name, { automatic: true });
    }
  } finally {
    state.autoZipChecking = false;
  }
}

/* ---------- Download manager ---------- */

function updateManagerPolling() {
  if (state.managerTimer) return;
  state.managerTimer = setInterval(() => {
    if (document.visibilityState === 'visible') refreshJobs({ quiet: true });
  }, 2500);
}

function jobFilterCounts() {
  const counts = { all: 0, active: 0, queued: 0, paused: 0, completed: 0, failed: 0 };
  for (const job of state.jobs) {
    counts.all += 1;
    if (job.status === 'downloading' || job.status === 'merging') counts.active += 1;
    else if (job.status === 'queued') counts.queued += 1;
    else if (job.status === 'paused') counts.paused += 1;
    else if (job.status === 'completed') counts.completed += 1;
    else if (job.status === 'failed' || job.status === 'canceled') counts.failed += 1;
  }
  return counts;
}

function pruneJobSelection() {
  const known = new Set(state.jobs.map((job) => job.id));
  for (const id of [...state.jobSelection]) {
    if (!known.has(id)) state.jobSelection.delete(id);
  }
}

function updateNavQueueCount() {
  const badge = $('#nav-queue-count');
  if (!badge) return;
  const active = state.jobs.filter((job) => ['queued', 'downloading', 'merging'].includes(job.status)).length;
  badge.hidden = active === 0;
  badge.textContent = active > 99 ? '99+' : String(active);
}

function updateManagerStats() {
  const counts = jobFilterCounts();
  const map = {
    'stat-active': counts.active,
    'stat-queued': counts.queued,
    'stat-paused': counts.paused,
    'stat-completed': counts.completed,
    'stat-failed': counts.failed
  };
  for (const [id, value] of Object.entries(map)) {
    const node = document.getElementById(id);
    if (node) node.textContent = String(value);
  }
  $$('#job-filters [data-count]').forEach((node) => {
    const key = node.dataset.count;
    node.textContent = String(counts[key] ?? 0);
  });
  updateZipButton();

  const selected = selectedJobs();
  const bulkbar = $('#manager-bulkbar');
  if (bulkbar) {
    bulkbar.hidden = selected.length === 0;
    const count = $('#manager-selection-count');
    if (count) count.textContent = `${selected.length} selected`;
    const canCancel = selected.some((job) => ['queued', 'downloading', 'merging', 'paused'].includes(job.status));
    const canRetry = selected.some((job) => ['failed', 'canceled'].includes(job.status));
    const cancel = $('#cancel-selected-btn');
    const retry = $('#retry-selected-btn');
    const remove = $('#remove-selected-btn');
    if (cancel) cancel.disabled = !canCancel;
    if (retry) retry.disabled = !canRetry;
    if (remove) remove.disabled = false;
  }
  const selectCompleted = $('#select-completed-btn');
  if (selectCompleted) selectCompleted.disabled = counts.completed === 0;
  const selectVisible = $('#select-visible-btn');
  if (selectVisible) selectVisible.disabled = state.jobs.length === 0;
  const cancelAll = $('#cancel-all-btn');
  if (cancelAll) cancelAll.disabled = !['active', 'queued', 'paused'].some((key) => (counts[key] || 0) > 0);
  const retryAll = $('#retry-all-btn');
  if (retryAll) retryAll.disabled = counts.failed === 0;
}

function syncManagerFilterUI() {
  $$('#job-filters .filter-tab').forEach((button) => {
    const active = button.dataset.filter === state.jobFilter;
    button.classList.toggle('is-active', active);
    button.setAttribute('aria-selected', active ? 'true' : 'false');
  });
}

async function refreshJobs({ quiet = false } = {}) {
  if (state.jobFetching) return;
  state.jobFetching = true;
  try {
    const payload = await api('/api/downloads');
    if (!Array.isArray(payload.jobs)) return;
    state.jobs = payload.jobs;
    state.jobsStats = payload.stats || null;
    pruneJobSelection();
    const hash = JSON.stringify(state.jobs.map((job) => [job.id, job.status, job.progress, job.updatedAt, job.error, job.fileSize]));
    const changed = hash !== state.jobsHash;
    state.jobsHash = hash;
    updateNavQueueCount();
    updateManagerStats();
    if (state.route === 'manager' && (changed || !quiet)) renderJobs();
    if (changed && state.autoZips.length) maybeProcessAutoZips();
  } catch (error) {
    if (!quiet && state.route === 'manager') toast(error.message, { type: 'error' });
  } finally {
    state.jobFetching = false;
  }
}

function filteredJobs() {
  const query = state.jobQuery.trim().toLowerCase();
  return state.jobs.filter((job) => {
    if (state.jobFilter === 'active' && !['downloading', 'merging'].includes(job.status)) return false;
    if (state.jobFilter === 'queued' && job.status !== 'queued') return false;
    if (state.jobFilter === 'paused' && job.status !== 'paused') return false;
    if (state.jobFilter === 'completed' && job.status !== 'completed') return false;
    if (state.jobFilter === 'failed' && !['failed', 'canceled'].includes(job.status)) return false;
    if (query) {
      const haystack = `${job.title} ${job.channel} ${job.qualityLabel} ${job.groupName}`.toLowerCase();
      if (!haystack.includes(query)) return false;
    }
    return true;
  });
}

function jobActionButton(action, label, job, kind = 'secondary') {
  const className = kind === 'primary' ? 'mini-btn is-ready' : 'mini-btn';
  return `<button type="button" class="${className}" data-action="${action}" data-id="${esc(job.id)}">${esc(label)}</button>`;
}

function jobCardMarkup(job) {
  const isCompleted = job.status === 'completed';
  const selected = state.jobSelection.has(job.id);
  const thumb = job.thumbnailUrl
    ? `<img src="${esc(proxyImage(job.thumbnailUrl))}" alt="" loading="lazy">`
    : '';
  const vertical = Number(job.height) > Number(job.width) && job.height;
  const duration = formatDuration(job.duration);
  const percent = Math.min(100, Math.max(0, Number(job.progress) || (isCompleted ? 100 : 0)));
  const progressClass = job.status === 'paused' ? ' is-paused' : (job.status === 'failed' || job.status === 'canceled') ? ' is-failed' : '';
  const telemetry = [];
  if (['downloading', 'merging'].includes(job.status)) {
    if (job.speedBps) telemetry.push(`${job.speedLabel || formatBytes(job.speedBps)}/s`);
    if (Number.isFinite(job.etaSeconds)) telemetry.push(`ETA ${formatEta(job.etaSeconds) || '—'}`);
    if (job.totalBytes) telemetry.push(formatBytes(job.totalBytes));
    else if (job.sizeLabel) telemetry.push(job.sizeLabel);
    if (job.downloadedBytes) telemetry.push(`${formatBytes(job.downloadedBytes)} received`);
  } else if (isCompleted) {
    if (job.sizeLabel) telemetry.push(job.sizeLabel);
    telemetry.push(`finished ${formatRelative(job.finishedAt || job.updatedAt)}`);
  } else {
    if (job.sizeLabel) telemetry.push(job.sizeLabel);
    telemetry.push(`created ${formatRelative(job.createdAt)}`);
  }
  if (job.attempts > 1) telemetry.push(`attempt ${job.attempts}`);

  const sub = [
    job.channel,
    job.mode === 'audio' ? `AUDIO · ${String(job.audioFormat || 'm4a').toUpperCase()}` : `VIDEO · ${job.qualityLabel || 'MP4'}`,
    job.width && job.height ? `${job.width}×${job.height}` : '',
    job.groupName ? `Batch · ${job.groupName}` : ''
  ].filter(Boolean);

  const actions = [];
  if (isCompleted) {
    actions.push(`<a class="mini-btn is-ready" href="${esc(apiUrl(job.downloadUrl || `/api/downloads/${job.id}/file`))}">Save file</a>`);
  }
  if (job.canPause) actions.push(jobActionButton('job-pause', 'Pause', job));
  if (job.canResume) actions.push(jobActionButton('job-resume', 'Resume', job));
  if (job.canRetry) actions.push(jobActionButton('job-retry', 'Retry', job));
  if (job.canCancel || job.status === 'merging') actions.push(jobActionButton('job-cancel', 'Cancel', job));
  if (job.canRemove) actions.push(jobActionButton('job-remove', 'Remove', job));

  return `<article class="job-card" data-job-id="${esc(job.id)}">
    <label class="job-check">
      <input type="checkbox" class="job-select" value="${esc(job.id)}" aria-label="Select ${esc(job.title)}" ${selected ? 'checked' : ''}>
    </label>
    <div class="job-thumb${vertical ? ' is-vertical' : ''}">
      ${thumb}
      ${duration ? `<span class="duration-badge">${esc(duration)}</span>` : ''}
    </div>
    <div class="job-main">
      <div class="job-top">
        <div>
          <h3 class="job-title">${esc(job.title)}</h3>
          <div class="job-sub">${sub.map((part) => `<span>${esc(part)}</span>`).join('<span aria-hidden="true">·</span>')}</div>
        </div>
        <span class="status-tag is-${esc(job.status)}" title="${esc(job.phase || '')}">${esc(statusLabel(job.status))}</span>
      </div>
      <div class="job-progress">
        <div class="progress-track"><div class="progress-fill${progressClass}" style="width:${percent}%"></div></div>
        <span class="progress-value">${isCompleted ? '100%' : `${percent.toFixed(percent < 10 && percent > 0 ? 1 : 0)}%`}</span>
      </div>
      <div class="job-telemetry">
        <span>${esc(job.phase || statusLabel(job.status))}</span>
        ${telemetry.map((part) => `<span>${esc(part)}</span>`).join('')}
        <span title="${esc(job.id)}">ID ${esc(job.id.slice(0, 8))}</span>
      </div>
      ${job.error ? `<div class="job-error">${esc(job.error)}</div>` : ''}
      ${actions.length ? `<div class="job-actions">${actions.join('')}</div>` : ''}
    </div>
  </article>`;
}

function renderJobs() {
  const container = $('#jobs-list');
  if (!container) return;
  updateManagerStats();
  syncManagerFilterUI();
  const jobs = filteredJobs();
  if (!jobs.length) {
    const hasAny = state.jobs.length > 0;
    container.innerHTML = `<div class="manager-empty">
      <strong>${hasAny ? 'No downloads match this view' : 'The queue is empty'}</strong>
      <p>${hasAny ? 'Change the filter or search, or clear the search field.' : 'Extract a video, Shorts, playlist, or channel selection and queue a real format.'}</p>
      ${hasAny ? '' : '<a class="secondary-btn" href="/video" data-nav>Extract a video</a>'}
    </div>`;
    return;
  }
  container.innerHTML = jobs.map((job) => jobCardMarkup(job)).join('');
  attachImageFallbacks(container);
}

function updateZipButton() {
  const button = $('#zip-selected-btn');
  if (!button) return;
  const count = selectedZipJobs().length;
  button.disabled = count === 0;
  button.textContent = count ? `ZIP selected (${count})` : 'ZIP selected';
  button.title = state.settings.splitZip
    ? `Completed selected files are grouped into ZIP parts up to ${formatBytes(effectiveZipPartBytes()) || 'the server limit'} each. Only completed jobs are included. Change this in Settings.`
    : 'One ZIP archive from completed selected jobs. Large selections may exceed the server archive ceiling.';
}

function selectedJobs() {
  return [...state.jobSelection]
    .map((id) => state.jobs.find((job) => job.id === id))
    .filter(Boolean);
}

function selectedZipJobs() {
  return selectedJobs()
    .filter((job) => job.status === 'completed' && job.fileReady)
    .slice(0, MAX_ZIP_SELECTION);
}

async function runJobAction(action, id, button) {
  const job = state.jobs.find((item) => item.id === id);
  if (!job) return;
  if (action === 'job-cancel') {
    const confirmed = await confirmAction({
      title: 'Cancel this download?',
      message: `Cancel “${job.title}”? Partial bytes for this job are deleted. You can retry the job afterward.`,
      acceptLabel: 'Cancel download'
    });
    if (!confirmed) return;
  }
  if (action === 'job-remove') {
    const confirmed = await confirmAction({
      title: 'Remove this download?',
      message: `Remove “${job.title}” from the manager and delete its server files? This cannot be undone.`,
      acceptLabel: 'Remove download'
    });
    if (!confirmed) return;
  }

  if (button) {
    button.dataset.label = button.textContent.trim();
    button.disabled = true;
    button.textContent = 'Working…';
  }
  try {
    if (action === 'job-remove') {
      await api(`/api/downloads/${encodeURIComponent(id)}`, { method: 'DELETE' });
      toast('Download removed from the server.', { type: 'success' });
    } else {
      const route = action.replace('job-', '');
      await api(`/api/downloads/${encodeURIComponent(id)}/${route}`, { method: 'POST' });
      toast(`${route.charAt(0).toUpperCase() + route.slice(1)} request accepted.`, { type: 'success', duration: 2600 });
    }
    await refreshJobs({ quiet: true });
  } catch (error) {
    toast(error.message, { type: 'error', duration: 6000 });
    if (button?.isConnected) {
      button.disabled = false;
      button.textContent = button.dataset.label || 'Retry';
    }
  }
}

function toggleJobSelection(id, checked) {
  if (!state.jobs.some((job) => job.id === id)) return false;
  if (checked) {
    if (!state.jobSelection.has(id) && state.jobSelection.size >= MAX_JOB_SELECTION) {
      toast(`You can select at most ${MAX_JOB_SELECTION} jobs at once.`, { type: 'info' });
      return false;
    }
    state.jobSelection.add(id);
  } else {
    state.jobSelection.delete(id);
  }
  updateManagerStats();
  return true;
}

function selectVisibleJobs() {
  const visible = filteredJobs();
  if (!visible.length) {
    toast('No jobs match the current filter.', { type: 'info' });
    return;
  }
  const allSelected = visible.every((job) => state.jobSelection.has(job.id));
  if (allSelected) {
    visible.forEach((job) => state.jobSelection.delete(job.id));
    toast('Cleared the selection for visible jobs.', { type: 'info', duration: 2200 });
  } else {
    let capped = false;
    visible.forEach((job) => {
      if (state.jobSelection.size >= MAX_JOB_SELECTION) {
        capped = true;
        return;
      }
      state.jobSelection.add(job.id);
    });
    if (capped) toast(`Selected up to ${MAX_JOB_SELECTION} jobs.`, { type: 'info', duration: 4500 });
    else toast(`Selected ${visible.length} visible job${visible.length === 1 ? '' : 's'}.`, { type: 'success', duration: 2400 });
  }
  renderJobs();
}

function selectCompletedJobs() {
  const completed = state.jobs.filter((job) => job.status === 'completed');
  if (!completed.length) {
    toast('There are no completed jobs to select yet.', { type: 'info' });
    return;
  }
  const allSelected = completed.every((job) => state.jobSelection.has(job.id));
  if (allSelected) {
    completed.forEach((job) => state.jobSelection.delete(job.id));
    toast('Cleared the completed-job selection.', { type: 'info', duration: 2200 });
  } else {
    completed.slice(0, MAX_JOB_SELECTION).forEach((job) => state.jobSelection.add(job.id));
    const note = completed.length > MAX_JOB_SELECTION
      ? `Selected the first ${MAX_JOB_SELECTION} completed jobs.`
      : `Selected ${completed.length} completed job${completed.length === 1 ? '' : 's'}.`;
    toast(note, { type: 'success', duration: 2800 });
  }
  renderJobs();
}

const BULK_ACTIONS = {
  cancel: {
    eligible: (job) => ['queued', 'downloading', 'merging', 'paused'].includes(job.status),
    title: 'Cancel selected downloads?',
    allTitle: 'Cancel every active and queued download?',
    message: (count) => `Cancel ${count} selected job${count === 1 ? '' : 's'}? Active bytes are stopped and partial files are deleted. You can retry afterward.`,
    allMessage: (count) => `Cancel all ${count} active, queued, and paused job${count === 1 ? '' : 's'}? Partial files are deleted; failed and completed jobs are untouched.`,
    acceptLabel: 'Cancel downloads',
    success: 'canceled'
  },
  retry: {
    eligible: (job) => ['failed', 'canceled'].includes(job.status),
    title: 'Retry selected jobs?',
    allTitle: 'Retry every failed or canceled download?',
    message: (count) => `Requeue ${count} selected failed or canceled job${count === 1 ? '' : 's'} with the same quality settings.`,
    allMessage: (count) => `Requeue all ${count} failed and canceled job${count === 1 ? '' : 's'} with their original settings?`,
    acceptLabel: 'Retry jobs',
    success: 'requeued'
  },
  remove: {
    eligible: () => true,
    title: 'Remove selected jobs?',
    allTitle: 'Remove selected jobs?',
    message: (count) => `Remove ${count} selected job${count === 1 ? '' : 's'} and delete their server files? This cannot be undone. Active downloads are stopped first.`,
    allMessage: (count) => `Remove ${count} selected job${count === 1 ? '' : 's'} and delete their server files? This cannot be undone.`,
    acceptLabel: 'Remove jobs',
    success: 'removed'
  }
};

async function runBulkAction(action, { all = false } = {}) {
  const definition = BULK_ACTIONS[action];
  if (!definition) return;
  const source = all ? state.jobs : selectedJobs();
  const eligible = source.filter(definition.eligible);
  if (!eligible.length) {
    const what = action === 'cancel' ? 'active or queued' : action === 'retry' ? 'failed or canceled' : 'selected';
    toast(`There are no ${what} jobs to ${action}.`, { type: 'info' });
    return;
  }
  const confirmed = await confirmAction({
    title: all ? definition.allTitle : definition.title,
    message: all ? definition.allMessage(eligible.length) : definition.message(eligible.length),
    acceptLabel: definition.acceptLabel
  });
  if (!confirmed) return;

  try {
    const result = await api('/api/downloads/bulk', {
      method: 'POST',
      body: { action, ids: all ? [] : eligible.map((job) => job.id), all }
    });
    const affected = Number(result.affected) || 0;
    const failed = Number(result.failed) || 0;
    if (result.action === 'remove' || !all) {
      eligible.forEach((job) => state.jobSelection.delete(job.id));
    }
    toast(
      `${affected} job${affected === 1 ? '' : 's'} ${definition.success}${failed ? `; ${failed} failed` : ''}.`,
      { type: failed ? 'error' : 'success', duration: failed ? 7000 : 3500 }
    );
    await refreshJobs({ quiet: true });
    if (state.route === 'manager') renderJobs();
  } catch (error) {
    toast(error.message, { type: 'error', duration: 6000 });
  }
}

function planZipParts(jobs, targetBytes) {
  const parts = [];
  let current = [];
  let currentBytes = 0;
  for (const job of jobs) {
    const size = Math.max(0, Number(job.fileSize) || Number(job.estimatedBytes) || 0);
    if (current.length && currentBytes + size > targetBytes) {
      parts.push(current);
      current = [];
      currentBytes = 0;
    }
    current.push(job);
    currentBytes += size;
  }
  if (current.length) parts.push(current);
  return parts;
}

function triggerZipArchive(jobs, baseName, index = 0, total = 1) {
  const suffix = total > 1 ? ` - part ${index + 1} of ${total}` : '';
  const archiveName = `${fileBase(baseName, 'apex-youtube-downloads')}${suffix}`;
  const ids = jobs.map((job) => job.id).join(',');
  const link = document.createElement('a');
  link.href = apiUrl(`/api/downloads/zip?ids=${encodeURIComponent(ids)}&name=${encodeURIComponent(archiveName)}`);
  link.style.display = 'none';
  document.body.append(link);
  link.click();
  link.remove();
}

function downloadSelectedZip() {
  const jobs = selectedZipJobs();
  if (!jobs.length) {
    toast('Select at least one completed file first.', { type: 'info' });
    return;
  }
  const sameGroup = jobs.every((job) => job.groupName && job.groupName === jobs[0].groupName);
  const name = sameGroup ? fileBase(jobs[0].groupName) : 'apex-youtube-downloads';
  downloadJobsZip(jobs, name);
}

function downloadJobsZip(jobs, baseName, { automatic = false } = {}) {
  const completed = (Array.isArray(jobs) ? jobs : []).filter((job) => job.status === 'completed' && job.fileReady);
  if (!completed.length) {
    if (!automatic) toast('Select at least one completed file first.', { type: 'info' });
    return;
  }
  const name = fileBase(baseName, 'apex-youtube-downloads');
  const totalBytes = completed.reduce((sum, job) => sum + (Number(job.fileSize) || 0), 0);
  const serverLimit = serverZipLimitBytes();
  const oversized = completed.filter((job) => (Number(job.fileSize) || 0) > serverLimit);
  if (oversized.length) {
    toast(
      `“${oversized[0].title}” is ${formatBytes(Number(oversized[0].fileSize)) || 'larger than the server limit'} and cannot fit in one server ZIP (ceiling ${formatBytes(serverLimit) || 'unknown'}). Download it directly from its job card.`,
      { type: 'error', duration: 9000 }
    );
    return;
  }

  if (!state.settings.splitZip) {
    if (totalBytes > serverLimit) {
      toast(
        `This selection is ${formatBytes(totalBytes)}; one ZIP is capped at ${formatBytes(serverLimit)}. Enable “Split large ZIP downloads” in Settings, or download files individually.`,
        { type: 'error', duration: 9000, action: { label: 'Open settings', onClick: () => navigateTo('/settings') } }
      );
      return;
    }
    triggerZipArchive(completed, name);
    toast(`${automatic ? 'Auto-ZIP: ' : ''}Building a ZIP from ${completed.length} completed file${completed.length === 1 ? '' : 's'}…`, { type: 'info', duration: 4000 });
    return;
  }

  const target = effectiveZipPartBytes();
  const parts = planZipParts(completed, target);
  if (parts.length <= 1) {
    triggerZipArchive(completed, name);
    toast(`${automatic ? 'Auto-ZIP: ' : ''}Building a ZIP from ${completed.length} completed file${completed.length === 1 ? '' : 's'}…`, { type: 'info', duration: 4000 });
    return;
  }

  const tooLarge = parts.find((part) => part.reduce((sum, job) => sum + (Number(job.fileSize) || 0), 0) > serverLimit);
  if (tooLarge) {
    toast(
      `One ZIP part would exceed the server ceiling of ${formatBytes(serverLimit)}. Download the largest file directly from its job card instead.`,
      { type: 'error', duration: 9000 }
    );
    return;
  }

  parts.forEach((part, index) => {
    setTimeout(() => triggerZipArchive(part, name, index, parts.length), index * 1100);
  });
  toast(
    `${automatic ? 'Auto-ZIP: downloading' : 'Downloading'} ${parts.length} ZIP parts, each targeting ${formatBytes(target)}. Your browser may ask permission for multiple downloads.`,
    { type: 'info', duration: 8000 }
  );
}

async function clearFinishedJobs() {
  const finished = state.jobs.filter((job) => ['completed', 'failed', 'canceled'].includes(job.status));
  if (!finished.length) {
    toast('There are no finished downloads to clear.', { type: 'info' });
    return;
  }
  const confirmed = await confirmAction({
    title: 'Clear finished downloads?',
    message: `Remove ${finished.length} finished job${finished.length === 1 ? '' : 's'} and delete their server-side files. Active, queued, and paused jobs are left alone.`,
    acceptLabel: 'Clear finished'
  });
  if (!confirmed) return;
  const results = await Promise.allSettled(finished.map((job) => api(`/api/downloads/${encodeURIComponent(job.id)}`, { method: 'DELETE' })));
  const failed = results.filter((result) => result.status === 'rejected').length;
  toast(failed ? `Cleared ${finished.length - failed} jobs; ${failed} could not be removed.` : `Cleared ${finished.length} finished jobs.`, {
    type: failed ? 'error' : 'success'
  });
  state.jobSelection.clear();
  await refreshJobs({ quiet: true });
  renderJobs();
}

/* ---------- Settings and engine status ---------- */

function syncSettingsUI() {
  const mode = $('#setting-default-mode');
  const quality = $('#setting-default-quality');
  const audio = $('#setting-default-audio');
  const autoOpen = $('#setting-auto-open');
  const autoFetch = $('#setting-auto-fetch');
  if (mode) mode.value = state.settings.defaultMode;
  if (quality) quality.value = state.settings.defaultQuality;
  if (audio) audio.value = state.settings.defaultAudio;
  if (autoOpen) autoOpen.checked = Boolean(state.settings.autoOpenManager);
  if (autoFetch) autoFetch.checked = Boolean(state.settings.autoFetchPaste);
  syncAutoDownloadUI();
  syncZipSettingsUI();
  syncThemeChoiceUI();
  renderAccessStatus();
}

function syncAutoDownloadUI() {
  const auto = $('#setting-auto-download');
  const min = $('#setting-auto-zip-min');
  const note = $('#auto-download-note');
  const enabled = Boolean(state.settings.autoDownload);
  const minimum = normalizeAutoZipMin(state.settings.autoZipMin);
  if (auto) auto.checked = enabled;
  if (min) {
    min.value = String(minimum);
    min.disabled = !enabled;
  }
  if (note) {
    note.textContent = enabled
      ? `On. Each fresh extraction queues everything playable using your default ${state.settings.defaultMode === 'audio' ? 'audio' : 'video'} preset. When at least ${minimum} videos are queued, completed files are bundled into ZIP parts automatically using the ZIP size settings.`
      : 'Auto-download is off. Extraction only reads metadata until you queue a format.';
  }
}

function syncZipSettingsUI() {
  const split = $('#setting-zip-split');
  const partSize = $('#setting-zip-part-size');
  const customRow = $('#zip-custom-row');
  const customSize = $('#setting-zip-custom-size');
  const customUnit = $('#setting-zip-custom-unit');
  const note = $('#zip-split-note');
  const enabled = Boolean(state.settings.splitZip);

  if (split) split.checked = enabled;
  if (partSize) {
    partSize.value = ['1gb', '2gb', '3gb', 'custom'].includes(state.settings.zipPartSize)
      ? state.settings.zipPartSize
      : '2gb';
    partSize.disabled = !enabled;
  }
  if (customSize) customSize.value = String(state.settings.zipCustomSize ?? '');
  if (customUnit) customUnit.value = ['KB', 'MB', 'GB'].includes(state.settings.zipCustomUnit)
    ? state.settings.zipCustomUnit
    : 'MB';
  const customActive = enabled && state.settings.zipPartSize === 'custom';
  if (customRow) customRow.hidden = !customActive;
  if (customSize) customSize.disabled = !customActive;
  if (customUnit) customUnit.disabled = !customActive;

  if (note) {
    if (!enabled) {
      note.textContent = 'One ZIP archive per click. If a selection exceeds the server archive ceiling, Apex asks you to enable splitting or download files individually.';
    } else {
      const target = formatBytes(effectiveZipPartBytes()) || '—';
      const ceiling = formatBytes(serverZipLimitBytes()) || '—';
      note.textContent = `Parts target ${target} each; the server archive ceiling is ${ceiling}. A single file larger than a part gets its own archive.`;
    }
  }
  updateZipButton();
}

function setEngineRow(id, text, ok) {
  const node = document.getElementById(id);
  if (!node) return;
  node.textContent = text;
  node.classList.toggle('is-ok', Boolean(ok));
  node.classList.toggle('is-err', ok === false);
}

/* ---------- YouTube account access ---------- */

function accessIsConnected() {
  return Boolean(state.access.status?.connected);
}

function accessExpiryLabel(expiresAt) {
  const time = Number(expiresAt);
  if (!Number.isFinite(time) || time <= 0) return 'until the server restarts';
  const remaining = Math.max(0, time - Date.now());
  if (remaining <= 0) return 'expired';
  const minutes = Math.ceil(remaining / 60_000);
  if (minutes < 90) return `for about ${minutes} min`;
  return `for about ${Math.round(minutes / 60)} h`;
}

function renderAccessStatus() {
  const status = state.access.status;
  const badge = $('#access-badge');
  const box = $('#access-status');
  const note = $('#access-note');
  const connect = $('#access-connect-btn');
  const test = $('#access-test-btn');
  const disconnect = $('#access-disconnect-btn');
  const enabled = status ? status.enabled !== false : true;
  const connected = Boolean(status?.connected);
  const known = Boolean(status) && !status.error;

  if (badge) {
    badge.textContent = !enabled ? 'DISABLED' : connected ? 'CONNECTED' : known ? 'NOT CONNECTED' : 'CHECKING';
    badge.classList.toggle('is-connected', connected);
    badge.classList.toggle('is-disabled', !enabled);
  }
  if (box) {
    if (!known) {
      box.innerHTML = `<span class="access-dot" aria-hidden="true"></span><span>${status?.error ? `Could not read access status: ${esc(status.error)}` : 'Checking access status…'}</span>`;
    } else if (!enabled) {
      box.innerHTML = '<span class="access-dot" aria-hidden="true"></span><span><strong>Server-side cookies are disabled.</strong> This server has set <code>ALLOW_COOKIE_ACCESS=0</code>, so only anonymous extraction is available.</span>';
    } else if (connected) {
      const proof = status.signInLikely
        ? 'Sign-in companion cookies detected.'
        : 'A session cookie was detected, but the usual companion cookies were not.';
      box.innerHTML = `<span class="access-dot is-connected" aria-hidden="true"></span><span><strong>Connected</strong> · ${fullNumber.format(Number(status.cookieCount) || 0)} usable YouTube/Google cookie${Number(status.cookieCount) === 1 ? '' : 's'} · ${esc(proof)} Cookies are held ${esc(accessExpiryLabel(status.expiresAt))}.</span>`;
    } else {
      box.innerHTML = '<span class="access-dot" aria-hidden="true"></span><span><strong>Anonymous access.</strong> YouTube may ask this server to verify some requests. Connecting your own signed-in cookies can reduce that.</span>';
    }
  }
  if (note) {
    if (!known) {
      note.textContent = 'Status appears here after the API server answers. Cookies never leave the server once connected.';
    } else if (!enabled) {
      note.textContent = 'An administrator disabled cookie access for this deployment.';
    } else if (connected) {
      const warning = status.warning ? ` ${status.warning}` : '';
      note.textContent = `Cookies are kept in API memory and used only for this browser access token. They are not written to jobs.json or returned by the API. Expires ${accessExpiryLabel(status.expiresAt)} after the last request.${warning}`;
    } else {
      note.textContent = 'No account cookies are connected. Apex will use anonymous server access. Connect cookies only if you own the YouTube account.';
    }
  }
  if (connect) connect.disabled = !enabled || state.access.loading;
  if (test) test.disabled = !enabled || !connected || state.access.verifying;
  if (disconnect) disconnect.disabled = !connected || state.access.loading;
  setEngineRow('engine-access', !enabled ? 'Disabled' : connected ? 'Cookies connected' : known ? 'Anonymous' : 'Unknown', enabled && connected ? true : null);
}

async function refreshAccessStatus({ announce = false } = {}) {
  if (state.access.loading) return state.access.status;
  state.access.loading = true;
  renderAccessStatus();
  try {
    const payload = await api('/api/access');
    state.access.status = payload.access || { enabled: true, connected: false };
    return state.access.status;
  } catch (error) {
    state.access.status = { enabled: true, connected: false, error: error.message };
    if (announce) toast(`Could not read YouTube access status: ${error.message}`, { type: 'error', duration: 6000 });
    return state.access.status;
  } finally {
    state.access.loading = false;
    renderAccessStatus();
  }
}

function clearAccessInputs() {
  const cookies = $('#access-cookie-input');
  const session = $('#access-session-id');
  const file = $('#access-cookie-file');
  if (cookies) cookies.value = '';
  if (session) session.value = '';
  if (file) file.value = '';
}

function accessPayloadFromForm() {
  const raw = $('#access-cookie-input')?.value.trim() || '';
  if (raw) return raw;
  const session = $('#access-session-id')?.value.trim() || '';
  if (!session) return '';
  const name = $('#access-session-name')?.value || 'SID';
  return `${name}=${session}`;
}

async function connectAccess(button = null) {
  const payload = accessPayloadFromForm();
  if (!payload) {
    toast('Paste a cookies.txt export, a Cookie header, or one session cookie value first.', { type: 'error' });
    return null;
  }
  if (button) {
    button.dataset.label = button.textContent.trim();
    button.disabled = true;
    button.textContent = 'Connecting…';
  }
  try {
    const result = await api('/api/access', { method: 'POST', body: { cookies: payload } });
    state.access.status = result.access || null;
    clearAccessInputs();
    renderAccessStatus();
    const status = state.access.status || {};
    const warning = status.warning ? ' ' + status.warning : '';
    toast(`YouTube cookies connected (${status.cookieCount || 0} usable cookies).${warning}`, {
      type: status.signInLikely ? 'success' : 'info',
      duration: warning ? 8000 : 5000
    });
    return status;
  } catch (error) {
    toast(error.message, { type: 'error', duration: 7000 });
    return null;
  } finally {
    if (button && button.isConnected) {
      button.disabled = false;
      button.textContent = button.dataset.label || 'Connect cookies';
    }
    state.access.loading = false;
    renderAccessStatus();
  }
}

async function testAccess(button = null) {
  if (!accessIsConnected()) {
    toast('Connect YouTube cookies before testing.', { type: 'error' });
    return;
  }
  state.access.verifying = true;
  if (button) {
    button.dataset.label = button.textContent.trim();
    button.disabled = true;
    button.textContent = 'Testing…';
  }
  try {
    const result = await api('/api/access/verify', { method: 'POST' });
    toast(`YouTube answered as ${result.signedInLikely ? 'a signed-in session' : 'a cookie-enabled session'}: “${result.title}”. Request took ${(Number(result.elapsedMs) / 1000).toFixed(1)} s.`, {
      type: 'success',
      duration: 7000
    });
  } catch (error) {
    toast(`The cookie test failed: ${error.message}`, { type: 'error', duration: 8000 });
  } finally {
    state.access.verifying = false;
    if (button && button.isConnected) {
      button.disabled = false;
      button.textContent = button.dataset.label || 'Test request';
    }
    renderAccessStatus();
  }
}

async function disconnectAccess() {
  const confirmed = await confirmAction({
    title: 'Disconnect YouTube cookies?',
    message: 'Remove this browser’s cookie profile from server memory? Existing queued jobs cannot use the cookies after they are removed.',
    acceptLabel: 'Disconnect'
  });
  if (!confirmed) return;
  try {
    const result = await api('/api/access', { method: 'DELETE' });
    state.access.status = result.access || null;
    clearAccessInputs();
    renderAccessStatus();
    toast('YouTube cookies disconnected and removed from server memory.', { type: 'success' });
  } catch (error) {
    toast(error.message, { type: 'error', duration: 6000 });
  }
}

async function loadAccessCookieFile(file) {
  if (!file) return;
  if (file.size > 256 * 1024) {
    toast('That file is larger than the 256 KB cookie limit. Export only youtube.com/google.com cookies.', { type: 'error' });
    return;
  }
  try {
    const text = await file.text();
    if (!text.trim()) {
      toast('That cookie file is empty.', { type: 'error' });
      return;
    }
    const input = $('#access-cookie-input');
    input.value = text;
    input.focus();
    toast(`Loaded ${file.name}. Review it, then choose Connect cookies.`, { type: 'info', duration: 5000 });
  } catch (error) {
    toast(`Could not read that file: ${error.message}`, { type: 'error' });
  }
}


function setTopbarEngine(status) {
  const pill = $('#engine-status');
  const label = $('#engine-label');
  const dot = $('#engine-dot');
  if (!pill || !label) return;
  pill.classList.toggle('is-error', status.kind === 'error');
  pill.classList.toggle('is-warn', status.kind === 'warn');
  if (dot) dot.hidden = false;
  label.textContent = status.label;
  pill.title = status.title || status.label;
}

async function refreshHealth(force = false) {
  if (state.healthFetching) return state.health;
  state.healthFetching = true;
  try {
    const payload = await api(`/api/health${force ? '?refresh=1' : ''}`);
    state.health = payload;
    const engines = payload.engines || {};
    const ytdlp = engines.ytDlp || {};
    const ffmpeg = engines.ffmpeg || {};
    const ready = Boolean(ytdlp.available && ffmpeg.available);

    if (ready) {
      setTopbarEngine({
        kind: 'ok',
        label: 'Engines ready',
        title: `yt-dlp ${ytdlp.version || 'available'} · FFmpeg ${ffmpeg.version || 'available'}`
      });
    } else if (!ytdlp.available) {
      setTopbarEngine({
        kind: 'error',
        label: 'yt-dlp missing',
        title: 'The server cannot find yt-dlp. Set YTDLP_PATH or reinstall dependencies.'
      });
    } else {
      setTopbarEngine({
        kind: 'warn',
        label: 'FFmpeg missing',
        title: 'The server cannot find FFmpeg. Set FFMPEG_PATH or reinstall dependencies.'
      });
    }

    setEngineRow('engine-ytdlp', ytdlp.version ? `v${ytdlp.version}` : 'Unavailable', Boolean(ytdlp.available));
    setEngineRow('engine-ffmpeg', ffmpeg.version || 'Unavailable', Boolean(ffmpeg.available));
    setEngineRow('engine-node', payload.node || 'Unknown', true);
    setEngineRow('engine-retention', `${payload.limits?.retentionMinutes ?? '—'} min`, true);
    syncZipSettingsUI();
    return payload;
  } catch (error) {
    setTopbarEngine({
      kind: 'error',
      label: 'Server offline',
      title: error.message
    });
    setEngineRow('engine-ytdlp', 'Unknown', false);
    setEngineRow('engine-ffmpeg', 'Unknown', false);
    setEngineRow('engine-node', 'Unknown', false);
    setEngineRow('engine-retention', 'Unknown', false);
    return null;
  } finally {
    state.healthFetching = false;
  }
}

async function clearMetadataCache(button) {
  if (button) {
    button.dataset.label = button.textContent.trim();
    button.disabled = true;
    button.textContent = 'Clearing…';
  }
  try {
    await api('/api/maintenance/cache', { method: 'POST' });
    toast('Metadata cache cleared. The next extraction will ask YouTube again.', { type: 'success' });
  } catch (error) {
    toast(error.message, { type: 'error' });
  } finally {
    if (button && button.isConnected) {
      button.disabled = false;
      button.textContent = button.dataset.label || 'Clear metadata cache';
    }
  }
}

async function clearLocalHistoryFromSettings() {
  if (!state.history.length) {
    toast('The local extraction history is already empty.', { type: 'info' });
    return;
  }
  const confirmed = await confirmAction({
    title: 'Clear extraction history?',
    message: `Remove ${state.history.length} recent extraction shortcut${state.history.length === 1 ? '' : 's'} from this browser? Server downloads are not affected.`,
    acceptLabel: 'Clear history'
  });
  if (!confirmed) return;
  clearHistory();
  toast('Local extraction history cleared.', { type: 'success' });
}

async function deleteFinishedFilesFromSettings() {
  await refreshJobs({ quiet: true });
  const finished = state.jobs.filter((job) => job.status === 'completed');
  if (!finished.length) {
    toast('There are no completed server files to delete.', { type: 'info' });
    return;
  }
  const confirmed = await confirmAction({
    title: 'Delete finished server files?',
    message: `Permanently delete ${finished.length} completed file${finished.length === 1 ? '' : 's'} from the server? Jobs and files will disappear from the Download Manager.`,
    acceptLabel: 'Delete files'
  });
  if (!confirmed) return;
  const results = await Promise.allSettled(finished.map((job) => api(`/api/downloads/${encodeURIComponent(job.id)}`, { method: 'DELETE' })));
  const failed = results.filter((result) => result.status === 'rejected').length;
  toast(failed ? `Deleted ${finished.length - failed} files; ${failed} failed.` : `Deleted ${finished.length} finished server files.`, {
    type: failed ? 'error' : 'success'
  });
  state.jobSelection.clear();
  await refreshJobs({ quiet: true });
}

/* ---------- Dynamic actions ---------- */

const SPA_PATHS = new Set(['/', '/video', '/shorts', '/playlist', '/channel', '/manager', '/settings']);

function handleActionElement(element, event) {
  const action = element.dataset.action;
  const prevent = () => event.preventDefault();
  switch (action) {
    case 'quick-try': {
      prevent();
      const input = $('#url-input');
      input.value = element.dataset.url || '';
      updateInputAffordances();
      clearInputError();
      performExtraction(input.value);
      break;
    }
    case 'retry-extract': {
      prevent();
      performExtraction(element.dataset.url || $('#url-input').value);
      break;
    }
    case 'play-preview': {
      prevent();
      const videoId = element.dataset.videoId || '';
      const previewRoot = element.closest('[data-preview-root]');
      if (!previewRoot || !/^[A-Za-z0-9_-]{11}$/.test(videoId)) break;
      previewRoot.classList.add('is-playing');
      previewRoot.innerHTML = youtubePlayerMarkup(videoId, element.dataset.title || 'YouTube video');
      break;
    }
    case 'history-open': {
      prevent();
      openHistoryEntry(element.dataset.url || '');
      break;
    }
    case 'view-artwork': {
      prevent();
      openLightbox({
        url: element.dataset.url || '',
        fallbackUrl: element.dataset.fallbackUrl || '',
        title: element.dataset.title || 'Original artwork',
        dims: '',
        downloadName: element.dataset.downloadName || ''
      });
      break;
    }
    case 'toggle-caption': {
      prevent();
      const caption = $('[data-caption]', $('#result-region'));
      if (!caption) break;
      const expanded = caption.classList.toggle('is-expanded');
      element.textContent = expanded ? 'Show less' : 'Show more';
      break;
    }
    case 'toggle-post-text': {
      prevent();
      const postText = $('.post-text', element.closest('.post-card'));
      if (!postText) break;
      const expanded = postText.classList.toggle('is-expanded');
      element.textContent = expanded ? 'Show less' : 'Show more';
      break;
    }
    case 'copy-post-link': {
      prevent();
      const url = element.dataset.url || '';
      if (!url) break;
      if (!navigator.clipboard?.writeText) {
        toast('Clipboard access is not available in this browser.', { type: 'error' });
        break;
      }
      navigator.clipboard.writeText(url).then(
        () => toast('Post link copied.', { type: 'success', duration: 2400 }),
        () => toast('Clipboard access was blocked by the browser.', { type: 'error' })
      );
      break;
    }
    case 'single-mode': {
      prevent();
      if (state.single && !element.disabled) populateSingleFormats(element.dataset.mode);
      break;
    }
    case 'queue-single': {
      prevent();
      queueSingle(element);
      break;
    }
    case 'open-video': {
      prevent();
      openVideoInApp(element.dataset.url || '');
      break;
    }
    case 'open-playlist': {
      prevent();
      const url = element.dataset.url || '';
      const parsed = classifyYouTubeInput(url);
      if (!parsed || parsed.kind !== 'playlist') {
        toast('That channel playlist does not have a usable playlist URL.', { type: 'error' });
        break;
      }
      navigateTo('/playlist');
      const input = $('#url-input');
      input.value = url;
      updateInputAffordances();
      performExtraction(url, { source: 'navigation' });
      break;
    }
    case 'queue-playlist-selected': {
      prevent();
      queuePlaylistSelection(true, element);
      break;
    }
    case 'queue-playlist-all': {
      prevent();
      queuePlaylistSelection(false, element);
      break;
    }
    case 'queue-playlist-item': {
      prevent();
      const data = state.playlistData;
      const entry = data?.entries.find((item) => item.id === element.dataset.id);
      if (!entry || !data) break;
      const preset = $('#play-preset')?.value || state.playlistPreset;
      state.playlistPreset = preset;
      submitBatch([entry], preset, {
        id: playlistGroupId(data),
        name: data.title,
        channelName: data.channel?.name || ''
      }, element);
      break;
    }
    case 'channel-tab': {
      prevent();
      const tab = element.dataset.tab || 'videos';
      const channel = state.channel;
      if (!channel) break;
      if (tab === channel.tab && !channel.query && !channel.error) break;
      loadChannelPage({ append: false, tab, query: '' });
      break;
    }
    case 'clear-channel-search': {
      prevent();
      loadChannelPage({ append: false, tab: state.channel?.tab || 'videos', query: '' });
      break;
    }
    case 'channel-retry': {
      prevent();
      loadChannelPage({ append: false, tab: state.channel?.tab || 'videos', query: state.channel?.query || '' });
      break;
    }
    case 'load-channel-more': {
      prevent();
      loadChannelPage({ append: true });
      break;
    }
    case 'load-channel-all': {
      prevent();
      loadChannelPage({ append: true, all: true });
      break;
    }
    case 'queue-channel-selected': {
      prevent();
      const channel = state.channel;
      if (!channel) break;
      const checked = new Set($$('#result-region .chan-row-check:checked').map((checkbox) => checkbox.value));
      const entries = channel.tab === 'posts'
        ? collectPostVideos(channel.entries).filter((video) => checked.has(video.id))
        : channel.entries.filter((entry) => checked.has(entry.id));
      queueChannelEntries(entries, element);
      break;
    }
    case 'queue-channel-all': {
      prevent();
      const channel = state.channel;
      const entries = channel?.tab === 'posts'
        ? collectPostVideos(channel.entries)
        : (channel?.entries.filter((entry) => entry.available !== false && entry.id) || []);
      queueChannelEntries(entries, element, { all: true });
      break;
    }
    case 'queue-channel-item': {
      prevent();
      const channel = state.channel;
      const entry = channel?.entries.find((item) => item.id === element.dataset.id);
      if (!entry || !channel) break;
      const preset = $('#channel-preset')?.value || channel.preset;
      channel.preset = preset;
      submitBatch([entry], preset, {
        id: `ch_${String(channel.data.id || channel.data.handle || 'channel').slice(0, 60)}`,
        name: channel.data.title || 'Channel uploads',
        channelName: channel.data.title || ''
      }, element);
      break;
    }
    case 'queue-post-video': {
      prevent();
      const channel = state.channel;
      const videoId = element.dataset.videoId || '';
      if (!channel || !videoId) break;
      let video = null;
      for (const post of channel.entries) {
        video = (post.videos || []).find((item) => item.id === videoId) || null;
        if (video) break;
      }
      if (!video) {
        toast('That attached video is no longer in the loaded posts. Load the tab again.', { type: 'error' });
        break;
      }
      const preset = $('#channel-preset')?.value || channel.preset || defaultPreset();
      channel.preset = preset;
      submitBatch([video], preset, {
        id: `ch_${String(channel.data.id || channel.data.handle || 'channel').slice(0, 60)}`,
        name: `${channel.data.title || 'Channel'} posts`,
        channelName: channel.data.title || ''
      }, element);
      break;
    }
    case 'job-pause':
    case 'job-resume':
    case 'job-cancel':
    case 'job-retry':
    case 'job-remove': {
      prevent();
      runJobAction(action, element.dataset.id || '', element);
      break;
    }
    default:
      break;
  }
}

function handleDocumentClick(event) {
  if (event.defaultPrevented) return;
  const actionElement = event.target.closest('[data-action]');
  if (actionElement) {
    handleActionElement(actionElement, event);
    if (event.defaultPrevented) return;
  }
  if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
  const anchor = event.target.closest('a[href]');
  if (!anchor || !anchor.hasAttribute('data-nav') || anchor.target === '_blank') return;
  let url;
  try { url = new URL(anchor.getAttribute('href'), location.href); } catch { return; }
  if (url.origin !== location.origin) return;
  const cleanPath = url.pathname.replace(/\/+$/, '') || '/';
  if (!SPA_PATHS.has(cleanPath)) return;
  event.preventDefault();
  navigateTo(cleanPath);
}

function handleDocumentKeydown(event) {
  const target = event.target;
  const dialogOpen = Boolean(document.querySelector('dialog[open]'));
  const roleButton = target instanceof Element ? target.closest('[role="button"][data-action]') : null;
  if (roleButton && (event.key === 'Enter' || event.key === ' ')) {
    event.preventDefault();
    roleButton.click();
    return;
  }
  if (dialogOpen) return;
  const typing = target instanceof Element && (target.matches('input, textarea, select') || target.isContentEditable);
  if (event.key === '/' && !typing) {
    event.preventDefault();
    const input = $('#url-input');
    if (input && !$('#hero-section').hidden) input.focus();
    return;
  }
  if (event.key === 'Escape' && target === $('#url-input')) {
    if (target.value) {
      target.value = '';
      clearInputError();
      updateInputAffordances();
    }
  }
}

function handleDocumentSubmit(event) {
  if (event.target.id === 'fetch-form') {
    event.preventDefault();
    performExtraction($('#url-input').value);
    return;
  }
  if (event.target.id === 'channel-search-form') {
    event.preventDefault();
    const query = $('#channel-search-input')?.value.trim() || '';
    loadChannelPage({ append: false, tab: state.channel?.tab || 'videos', query });
  }
}

function handleDocumentInput(event) {
  const target = event.target;
  if (target.id === 'url-input') {
    clearInputError();
    updateInputAffordances();
    return;
  }
  if (target.id === 'job-search') {
    state.jobQuery = target.value;
    renderJobs();
    return;
  }
  if (target.id === 'setting-zip-custom-size') {
    state.settings.zipCustomSize = target.value;
    saveSettings();
    syncZipSettingsUI();
  }
}

function handleDocumentChange(event) {
  const target = event.target;
  if (target.id === 'single-format') {
    updateSingleHint();
    return;
  }
  if (target.id === 'play-preset') {
    state.playlistPreset = target.value;
    updatePresetHint();
    return;
  }
  if (target.id === 'channel-preset') {
    if (state.channel) state.channel.preset = target.value;
    updatePresetHint();
    return;
  }
  if (target.id === 'channel-sort') {
    if (state.channel) {
      state.channel.sort = target.value;
      renderChannel();
    }
    return;
  }
  if (target.id === 'play-select-all') {
    $$('#result-region .play-row-check:not(:disabled)').forEach((checkbox) => {
      checkbox.checked = target.checked;
    });
    updatePlaylistSelectionUI();
    return;
  }
  if (target.classList.contains('play-row-check')) {
    updatePlaylistSelectionUI();
    return;
  }
  if (target.id === 'channel-select-all') {
    if (state.channel) {
      state.channel.selection = new Set();
      $$('#result-region .chan-row-check:not(:disabled)').forEach((checkbox) => {
        checkbox.checked = target.checked;
        if (target.checked && checkbox.value) state.channel.selection.add(checkbox.value);
      });
    }
    updateChannelSelectionUI();
    return;
  }
  if (target.classList.contains('chan-row-check')) {
    if (state.channel) {
      if (target.checked && target.value) state.channel.selection.add(target.value);
      else state.channel.selection.delete(target.value);
    }
    updateChannelSelectionUI();
    return;
  }
  if (target.classList.contains('job-select')) {
    const accepted = toggleJobSelection(target.value, target.checked);
    if (!accepted) target.checked = false;
    else updateManagerStats();
    return;
  }
  if (target.id === 'setting-auto-download') {
    state.settings.autoDownload = target.checked;
    if (!state.settings.autoDownload) {
      state.autoZips = [];
      saveAutoZips();
    }
    saveSettings();
    syncAutoDownloadUI();
    return;
  }
  if (target.id === 'setting-auto-zip-min') {
    state.settings.autoZipMin = normalizeAutoZipMin(target.value);
    saveSettings();
    syncAutoDownloadUI();
    return;
  }
  if (target.id === 'setting-default-mode') {
    state.settings.defaultMode = target.value;
    saveSettings();
    return;
  }
  if (target.id === 'setting-default-quality') {
    state.settings.defaultQuality = target.value;
    saveSettings();
    return;
  }
  if (target.id === 'setting-default-audio') {
    state.settings.defaultAudio = target.value;
    saveSettings();
    return;
  }
  if (target.id === 'setting-auto-open') {
    state.settings.autoOpenManager = target.checked;
    saveSettings();
    return;
  }
  if (target.id === 'setting-auto-fetch') {
    state.settings.autoFetchPaste = target.checked;
    saveSettings();
    return;
  }
  if (target.id === 'setting-zip-split') {
    state.settings.splitZip = target.checked;
    saveSettings();
    syncZipSettingsUI();
    return;
  }
  if (target.id === 'setting-zip-part-size') {
    state.settings.zipPartSize = ['1gb', '2gb', '3gb', 'custom'].includes(target.value) ? target.value : '2gb';
    saveSettings();
    syncZipSettingsUI();
    return;
  }
  if (target.id === 'setting-zip-custom-unit') {
    state.settings.zipCustomUnit = ['KB', 'MB', 'GB'].includes(target.value) ? target.value : 'MB';
    saveSettings();
    syncZipSettingsUI();
    return;
  }
  if (target.id === 'setting-zip-custom-size') {
    state.settings.zipCustomSize = target.value;
    saveSettings();
    syncZipSettingsUI();
  }
}

async function pasteFromClipboard() {
  const input = $('#url-input');
  try {
    const text = await navigator.clipboard.readText();
    const value = String(text || '').trim();
    if (!value) {
      toast('The clipboard is empty.', { type: 'info' });
      return;
    }
    input.value = value;
    updateInputAffordances();
    clearInputError();
    input.focus();
    if (state.settings.autoFetchPaste) {
      const validation = validateInputForRoute(value, state.route);
      if (validation.ok) {
        performExtraction(value);
      } else {
        showInputError(validation.error);
      }
    }
  } catch {
    toast('Clipboard access was blocked by the browser. Paste manually with Ctrl+V.', { type: 'error', duration: 5000 });
    input.focus();
  }
}

function handlePasteIntoInput() {
  setTimeout(() => {
    updateInputAffordances();
    if (!state.settings.autoFetchPaste) return;
    const value = $('#url-input').value.trim();
    if (!value) return;
    const validation = validateInputForRoute(value, state.route);
    if (validation.ok) performExtraction(value);
  }, 0);
}

/* ---------- Drag and drop ---------- */

function dragHasText(event) {
  const types = Array.from(event.dataTransfer?.types || []);
  return types.includes('text/uri-list') || types.includes('text/plain');
}

function showDropOverlay(visible) {
  const overlay = $('#drop-overlay');
  if (overlay) overlay.hidden = !visible;
}

function extractDroppedUrl(event) {
  const transfer = event.dataTransfer;
  if (!transfer) return '';
  const uriList = transfer.getData('text/uri-list');
  if (uriList) {
    const first = uriList.split(/\r?\n/).map((line) => line.trim()).find((line) => line && !line.startsWith('#'));
    if (first) return first;
  }
  return String(transfer.getData('text/plain') || '').trim().split(/\r?\n/)[0].trim();
}

function bindDragAndDrop() {
  document.addEventListener('dragenter', (event) => {
    if (!dragHasText(event)) return;
    event.preventDefault();
    state.dragDepth += 1;
    showDropOverlay(true);
  });
  document.addEventListener('dragover', (event) => {
    if (!dragHasText(event)) return;
    event.preventDefault();
    if (event.dataTransfer) event.dataTransfer.dropEffect = 'copy';
    showDropOverlay(true);
  });
  document.addEventListener('dragleave', (event) => {
    if (!dragHasText(event)) return;
    state.dragDepth = Math.max(0, state.dragDepth - 1);
    if (state.dragDepth === 0) showDropOverlay(false);
  });
  document.addEventListener('drop', (event) => {
    const text = extractDroppedUrl(event);
    state.dragDepth = 0;
    showDropOverlay(false);
    if (!text) return;
    event.preventDefault();
    const parsed = classifyYouTubeInput(text);
    if (!parsed) {
      toast('Drop a valid public YouTube link or @handle.', { type: 'error' });
      return;
    }
    navigateTo(ROUTE_FOR_KIND[parsed.kind] || '/');
    const input = $('#url-input');
    input.value = text;
    updateInputAffordances();
    performExtraction(text, { source: 'drop' });
  });
}

/* ---------- Static event wiring ---------- */

function bindLightbox() {
  const dialog = $('#image-lightbox');
  const image = $('#lightbox-img');
  if (!dialog || !image) return;
  $('#close-lightbox-btn')?.addEventListener('click', () => dialog.close());
  $('#zoom-in-btn')?.addEventListener('click', () => applyZoom(state.lightbox.scale + 0.25));
  $('#zoom-out-btn')?.addEventListener('click', () => applyZoom(state.lightbox.scale - 0.25));
  image.addEventListener('click', () => applyZoom(state.lightbox.scale > 1 ? 1 : 2));
  image.addEventListener('load', () => {
    if (!image.naturalWidth || !image.naturalHeight) return;
    state.lightbox.naturalWidth = image.naturalWidth;
    state.lightbox.naturalHeight = image.naturalHeight;
    const dims = $('#lightbox-dims');
    if (dims) dims.textContent = artworkDimensions(image.naturalWidth, image.naturalHeight);
  });
  image.addEventListener('error', () => {
    const fallback = state.lightbox.fallbackUrl;
    if (fallback && image.dataset.fallbackTried !== '1') {
      image.dataset.fallbackTried = '1';
      image.src = proxyImage(fallback);
    }
  });
  dialog.addEventListener('click', (event) => {
    if (event.target === dialog) dialog.close();
  });
}

function bindFetchControls() {
  $('#clear-btn')?.addEventListener('click', () => {
    const input = $('#url-input');
    input.value = '';
    clearInputError();
    updateInputAffordances();
    input.focus();
  });
  $('#paste-btn')?.addEventListener('click', pasteFromClipboard);
  $('#url-input')?.addEventListener('paste', handlePasteIntoInput);
  $('#clear-history-btn')?.addEventListener('click', async () => {
    if (!state.history.length) return;
    const confirmed = await confirmAction({
      title: 'Clear extraction history?',
      message: 'Remove all recent extraction shortcuts from this browser? Server downloads are not affected.',
      acceptLabel: 'Clear history'
    });
    if (!confirmed) return;
    clearHistory();
    toast('Local extraction history cleared.', { type: 'success' });
  });
}

function bindManagerControls() {
  $('#job-filters')?.addEventListener('click', (event) => {
    const tab = event.target.closest('.filter-tab');
    if (!tab) return;
    state.jobFilter = tab.dataset.filter || 'all';
    syncManagerFilterUI();
    renderJobs();
  });
  $('#refresh-jobs-btn')?.addEventListener('click', async (event) => {
    const button = event.currentTarget;
    button.disabled = true;
    button.textContent = 'Refreshing…';
    await refreshJobs({ quiet: false });
    button.disabled = false;
    button.textContent = 'Refresh';
  });
  $('#select-completed-btn')?.addEventListener('click', selectCompletedJobs);
  $('#select-visible-btn')?.addEventListener('click', selectVisibleJobs);
  $('#zip-selected-btn')?.addEventListener('click', downloadSelectedZip);
  $('#clear-finished-btn')?.addEventListener('click', clearFinishedJobs);
  $('#cancel-all-btn')?.addEventListener('click', () => runBulkAction('cancel', { all: true }));
  $('#retry-all-btn')?.addEventListener('click', () => runBulkAction('retry', { all: true }));
  $('#cancel-selected-btn')?.addEventListener('click', () => runBulkAction('cancel'));
  $('#retry-selected-btn')?.addEventListener('click', () => runBulkAction('retry'));
  $('#remove-selected-btn')?.addEventListener('click', () => runBulkAction('remove'));
  $('#clear-selection-btn')?.addEventListener('click', () => {
    state.jobSelection.clear();
    renderJobs();
  });
}

function bindSettingsControls() {
  $('#theme-toggle')?.addEventListener('click', toggleTheme);
  $$('[data-theme-choice]').forEach((button) => {
    button.addEventListener('click', () => {
      const choice = button.dataset.themeChoice === 'light' || button.dataset.themeChoice === 'dark'
        ? button.dataset.themeChoice
        : 'system';
      applyTheme(choice);
      syncThemeChoiceUI();
    });
  });
  $('#settings-refresh-btn')?.addEventListener('click', async (event) => {
    const button = event.currentTarget;
    button.disabled = true;
    button.textContent = 'Checking…';
    const health = await refreshHealth(true);
    button.disabled = false;
    button.textContent = 'Re-check engines';
    if (health) {
      const ytdlp = health.engines?.ytDlp;
      const ffmpeg = health.engines?.ffmpeg;
      toast(`yt-dlp ${ytdlp?.available ? 'ready' : 'unavailable'} · FFmpeg ${ffmpeg?.available ? 'ready' : 'unavailable'}.`, {
        type: ytdlp?.available && ffmpeg?.available ? 'success' : 'error'
      });
    } else {
      toast('Could not reach the health endpoint.', { type: 'error' });
    }
  });
  $('#clear-cache-btn')?.addEventListener('click', (event) => clearMetadataCache(event.currentTarget));
  $('#clear-history-settings-btn')?.addEventListener('click', clearLocalHistoryFromSettings);
  $('#clear-finished-settings-btn')?.addEventListener('click', deleteFinishedFilesFromSettings);
  $('#access-connect-btn')?.addEventListener('click', (event) => connectAccess(event.currentTarget));
  $('#access-test-btn')?.addEventListener('click', (event) => testAccess(event.currentTarget));
  $('#access-disconnect-btn')?.addEventListener('click', () => disconnectAccess());
  $('#access-cookie-file')?.addEventListener('change', (event) => loadAccessCookieFile(event.target.files?.[0]));
}

function bindThemeMedia() {
  const media = window.matchMedia ? window.matchMedia('(prefers-color-scheme: dark)') : null;
  if (!media) return;
  const onChange = () => {
    if (currentThemeChoice() === 'system') applyTheme('system', { persist: false });
  };
  if (typeof media.addEventListener === 'function') media.addEventListener('change', onChange);
  else if (typeof media.addListener === 'function') media.addListener(onChange);
}

function bindStaticEvents() {
  document.addEventListener('click', handleDocumentClick);
  document.addEventListener('keydown', handleDocumentKeydown);
  document.addEventListener('submit', handleDocumentSubmit);
  document.addEventListener('input', handleDocumentInput);
  document.addEventListener('change', handleDocumentChange);
  window.addEventListener('popstate', () => handleRouteChange());
  bindFetchControls();
  bindManagerControls();
  bindSettingsControls();
  bindLightbox();
  bindDragAndDrop();
  bindThemeMedia();
}

function initApp() {
  bindStaticEvents();
  renderFeatures();
  applyTheme(currentThemeChoice(), { persist: false });
  syncSettingsUI();
  updateInputAffordances();
  handleRouteChange();
  refreshHealth(false);
  refreshAccessStatus();
  refreshJobs({ quiet: true });
  updateManagerPolling();
}

initApp();

