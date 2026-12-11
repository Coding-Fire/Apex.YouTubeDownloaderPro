/**
 * Strict YouTube URL parsing and allow-listing.
 *
 * Only public youtube.com / youtu.be / music.youtube.com / youtube-nocookie.com
 * URLs are accepted. The parser returns canonical URLs and never returns a
 * caller-controlled host, which keeps the yt-dlp wrapper free of SSRF paths.
 */

const YOUTUBE_HOSTS = new Set([
  'youtube.com',
  'm.youtube.com',
  'music.youtube.com',
  'www.youtube.com',
  'youtube-nocookie.com',
  'www.youtube-nocookie.com',
  'youtu.be',
  'www.youtu.be'
]);

const VIDEO_ID_RE = /^[A-Za-z0-9_-]{11}$/;
const PLAYLIST_ID_RE = /^[A-Za-z0-9_-]{10,100}$/;
const MIX_ID_RE = /^RD[A-Za-z0-9_-]{5,100}$/;
const CHANNEL_ID_RE = /^UC[A-Za-z0-9_-]{22}$/;
const HANDLE_RE = /^[A-Za-z0-9._-]{2,100}$/;

/** True for YouTube's dynamically generated Mix playlist IDs (RD…). */
export function isMixPlaylistId(value) {
  return MIX_ID_RE.test(String(value || ''));
}

export const CHANNEL_TABS = new Set(['videos', 'shorts', 'streams', 'playlists', 'podcasts', 'posts', 'featured']);

/** Image hosts YouTube actually serves thumbnails and channel art from. */
const IMAGE_HOST_SUFFIXES = ['.ytimg.com', '.googleusercontent.com', '.ggpht.com'];
const IMAGE_HOSTS = new Set([
  'i.ytimg.com',
  'img.youtube.com',
  'yt3.googleusercontent.com',
  'yt3.ggpht.com',
  'lh3.googleusercontent.com'
]);

function normalizeHost(hostname) {
  return String(hostname || '').toLowerCase().replace(/^www\./, 'www.'); // keep www explicit
}

function cleanHandle(value) {
  const handle = String(value || '').trim().replace(/^@/, '');
  if (!HANDLE_RE.test(handle)) return null;
  return handle;
}

function makeChannelResult({ root, handle = null, channelId = null, tab = 'videos', inputUrl }) {
  return {
    kind: 'channel',
    channelRoot: root,
    handle,
    channelId,
    tab: CHANNEL_TABS.has(tab) ? tab : 'videos',
    canonicalUrl: root,
    extractionUrl: buildChannelUrl({ channelRoot: root }, tab),
    inputUrl
  };
}

/**
 * Builds a channel tab URL, or a channel search URL when `query` is set.
 * @param {{ channelRoot: string }} info
 * @param {string} [tab]
 * @param {string} [query]
 */
export function buildChannelUrl(info, tab = 'videos', query = '') {
  const root = String(info.channelRoot || '').replace(/\/+$/, '');
  if (!root) return '';
  const q = String(query || '').trim();
  if (q) {
    return `${root}/search?query=${encodeURIComponent(q.slice(0, 120))}`;
  }
  const safeTab = CHANNEL_TABS.has(tab) && tab !== 'featured' ? tab : 'videos';
  return `${root}/${safeTab}`;
}

/**
 * Parses a pasted URL, handle, or channel ID.
 * @param {string} rawInput
 * @returns {null | {
 *   kind: 'video'|'shorts'|'playlist'|'channel',
 *   videoId?: string,
 *   playlistId?: string,
 *   canonicalUrl: string,
 *   extractionUrl: string,
 *   isMusic?: boolean,
 *   isEmbed?: boolean,
 *   channelRoot?: string,
 *   handle?: string|null,
 *   channelId?: string|null,
 *   tab?: string,
 *   inputUrl: string
 * }}
 */
export function parseYouTubeInput(rawInput) {
  let input = String(rawInput ?? '').trim();
  if (!input || input.length > 2048) return null;

  // Bare @handle or UC... channel ID
  if (/^@/.test(input)) {
    const handle = cleanHandle(input);
    if (!handle) return null;
    const root = `https://www.youtube.com/@${handle}`;
    return makeChannelResult({ root, handle, inputUrl: input });
  }
  if (CHANNEL_ID_RE.test(input)) {
    const root = `https://www.youtube.com/channel/${input}`;
    return makeChannelResult({ root, channelId: input, inputUrl: input });
  }

  // Require http(s) after adding a scheme if needed. Reject other schemes early.
  if (!/^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(input)) {
    input = `https://${input}`;
  }

  let url;
  try {
    url = new URL(input);
  } catch {
    return null;
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
  if (url.username || url.password) return null;
  if (url.port && url.port !== '80' && url.port !== '443') return null;

  const host = url.hostname.toLowerCase();
  if (!YOUTUBE_HOSTS.has(host)) return null;

  const isMusic = host === 'music.youtube.com';
  const isNocookie = host === 'youtube-nocookie.com' || host === 'www.youtube-nocookie.com';
  const isShortHost = host === 'youtu.be' || host === 'www.youtu.be';
  const segments = url.pathname.split('/').filter(Boolean).map((s) => decodeURIComponentSafe(s));

  if (isShortHost) {
    const id = segments[0];
    if (!VIDEO_ID_RE.test(id || '')) return null;
    return makeVideoResult(id, { isMusic: false, inputUrl: input, sourceUrl: `https://youtu.be/${id}` });
  }

  // Watch / embed / live / shorts
  if (segments[0] === 'watch') {
    const videoId = url.searchParams.get('v') || '';
    const list = url.searchParams.get('list') || '';
    // Auto-generated Mixes only render on a watch page, but their v= token is
    // not always a normal 11-character video ID (YouTube sometimes emits a
    // longer unavailable seed while still serving the mix panel). Accept any
    // URL-safe seed for RD lists, but never interpolate caller text unchecked.
    if (isMixPlaylistId(list)) {
      if (/^[A-Za-z0-9_-]{1,64}$/.test(videoId)) {
        return makeMixResult(videoId, list, { isMusic, inputUrl: input });
      }
      return makePlaylistResult(list, { isMusic, inputUrl: input });
    }
    if (VIDEO_ID_RE.test(videoId)) {
      return makeVideoResult(videoId, { isMusic, inputUrl: input });
    }
    if (PLAYLIST_ID_RE.test(list)) {
      return makePlaylistResult(list, { isMusic, inputUrl: input });
    }
    return null;
  }

  if (segments[0] === 'shorts' && VIDEO_ID_RE.test(segments[1] || '')) {
    return makeShortsResult(segments[1], { isMusic, inputUrl: input });
  }

  if ((segments[0] === 'embed' || segments[0] === 'live' || segments[0] === 'v') && VIDEO_ID_RE.test(segments[1] || '')) {
    return makeVideoResult(segments[1], {
      isMusic,
      isEmbed: segments[0] === 'embed' || isNocookie,
      inputUrl: input
    });
  }

  if (segments[0] === 'playlist') {
    const list = url.searchParams.get('list') || '';
    if (PLAYLIST_ID_RE.test(list)) {
      return makePlaylistResult(list, { isMusic, inputUrl: input });
    }
    return null;
  }

  if (segments[0] === 'channel' && CHANNEL_ID_RE.test(segments[1] || '')) {
    const root = `https://www.youtube.com/channel/${segments[1]}`;
    return makeChannelResult({
      root,
      channelId: segments[1],
      tab: segments[2] || 'videos',
      inputUrl: input
    });
  }

  if (segments[0] === 'c' || segments[0] === 'user') {
    const name = segments[1] || '';
    if (!/^[A-Za-z0-9._-]{2,100}$/.test(name)) return null;
    const root = `https://www.youtube.com/${segments[0]}/${name}`;
    return makeChannelResult({
      root,
      tab: segments[2] || 'videos',
      inputUrl: input
    });
  }

  if (segments[0]?.startsWith('@')) {
    const handle = cleanHandle(segments[0]);
    if (!handle) return null;
    const root = `https://www.youtube.com/@${handle}`;
    return makeChannelResult({
      root,
      handle,
      tab: segments[1] || 'videos',
      inputUrl: input
    });
  }

  return null;
}

function makeVideoResult(videoId, { isMusic = false, isEmbed = false, inputUrl, sourceUrl = '' }) {
  const canonicalUrl = `https://www.youtube.com/watch?v=${videoId}`;
  return {
    kind: 'video',
    videoId,
    canonicalUrl,
    extractionUrl: isMusic
      ? `https://music.youtube.com/watch?v=${videoId}`
      : (sourceUrl || canonicalUrl),
    sourceUrl: sourceUrl || canonicalUrl,
    isMusic,
    isEmbed,
    inputUrl
  };
}

function makeShortsResult(videoId, { isMusic = false, inputUrl }) {
  const sourceUrl = `https://www.youtube.com/shorts/${videoId}`;
  return {
    kind: 'shorts',
    videoId,
    canonicalUrl: sourceUrl,
    extractionUrl: sourceUrl,
    sourceUrl,
    isMusic,
    inputUrl
  };
}

function makeMixResult(videoId, playlistId, { isMusic = false, inputUrl }) {
  const sourceUrl = `https://www.youtube.com/watch?v=${videoId}&list=${playlistId}`;
  return {
    kind: 'playlist',
    playlistId,
    seedVideoId: videoId,
    isMix: true,
    canonicalUrl: sourceUrl,
    extractionUrl: sourceUrl,
    sourceUrl,
    isMusic,
    inputUrl
  };
}

function makePlaylistResult(playlistId, { isMusic = false, inputUrl }) {
  const canonicalUrl = `https://www.youtube.com/playlist?list=${playlistId}`;
  return {
    kind: 'playlist',
    playlistId,
    isMix: isMixPlaylistId(playlistId),
    canonicalUrl,
    extractionUrl: canonicalUrl,
    sourceUrl: canonicalUrl,
    isMusic,
    inputUrl
  };
}

function decodeURIComponentSafe(value) {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

/**
 * True for URLs that point at a single downloadable YouTube video.
 * @param {string} value
 */
export function isYouTubeVideoUrl(value) {
  const parsed = parseYouTubeInput(value);
  return Boolean(parsed && (parsed.kind === 'video' || parsed.kind === 'shorts'));
}

/**
 * Allows only https images from YouTube's image CDNs. Used by the image proxy.
 * @param {string} value
 * @returns {URL|null}
 */
export function parseAllowedImageUrl(value) {
  let url;
  try {
    url = new URL(String(value || ''));
  } catch {
    return null;
  }
  if (url.protocol !== 'https:') return null;
  if (url.username || url.password) return null;
  if (url.port && url.port !== '443') return null;
  const host = url.hostname.toLowerCase();
  const allowed = IMAGE_HOSTS.has(host) || IMAGE_HOST_SUFFIXES.some((suffix) => host.endsWith(suffix));
  if (!allowed) return null;
  // Refuse IP literals and malformed hosts outright.
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(host) || host.includes(':')) return null;
  return url;
}

/**
 * Allows only https YouTube page URLs used for best-effort avatar lookups.
 * @param {string} value
 */
export function parseAllowedYouTubePageUrl(value) {
  let url;
  try {
    url = new URL(String(value || ''));
  } catch {
    return null;
  }
  if (url.protocol !== 'https:') return null;
  if (!YOUTUBE_HOSTS.has(url.hostname.toLowerCase())) return null;
  return url;
}

/** Formats a yt-dlp upload_date (YYYYMMDD) as an ISO date, or null. */
export function uploadDateToIso(value) {
  const text = String(value || '');
  if (!/^\d{8}$/.test(text)) return null;
  const iso = `${text.slice(0, 4)}-${text.slice(4, 6)}-${text.slice(6, 8)}`;
  const d = new Date(`${iso}T00:00:00Z`);
  return Number.isNaN(d.getTime()) ? null : iso;
}
