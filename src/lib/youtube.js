import config from '../config.js';
import { FastMediaCache } from './cache.js';
import {
  fetchYtDlpJson,
  fetchChannelAvatarFromPage,
  fetchChannelPageStats,
  fetchYouTubePage,
  parseCompactCount,
  postYouTubeInnertube
} from './ytdlp.js';
import {
  buildChannelUrl,
  isMixPlaylistId,
  parseAllowedImageUrl,
  uploadDateToIso
} from './urlParser.js';
import { clampText } from './utils.js';

const videoCache = new FastMediaCache({ maxEntries: 300, ttlMs: 10 * 60_000 });
const playlistCache = new FastMediaCache({ maxEntries: 120, ttlMs: 5 * 60_000 });
const channelCache = new FastMediaCache({ maxEntries: 160, ttlMs: 5 * 60_000 });

/** @type {Map<string, {value: string|null, expiresAt: number}>} */
const avatarCache = new Map();
/** @type {Map<string, {value: any, expiresAt: number}>} */
const channelStatsCache = new Map();

export class YouTubeError extends Error {
  constructor(message, { statusCode = 502, code = 'YOUTUBE_ERROR' } = {}) {
    super(message);
    this.name = 'YouTubeError';
    this.statusCode = statusCode;
    this.code = code;
  }
}

function assertPlayable(info) {
  if (!info || typeof info !== 'object') {
    throw new YouTubeError('YouTube returned no metadata for this link.', { statusCode: 502, code: 'NO_METADATA' });
  }
  if (info._has_drm) {
    throw new YouTubeError('This video is DRM-protected and cannot be downloaded.', { statusCode: 422, code: 'DRM' });
  }
  if (info.is_live === true || info.live_status === 'is_live') {
    throw new YouTubeError('Live streams cannot be downloaded while they are live. Try again after the stream ends.', { statusCode: 422, code: 'LIVE' });
  }
  if (info.live_status === 'is_upcoming' || info.is_upcoming === true) {
    throw new YouTubeError('This is an upcoming stream. Its finished video will be available after the premiere.', { statusCode: 422, code: 'UPCOMING' });
  }
  if (info.availability === 'private' || info.availability === 'premium_only' || info.availability === 'subscriber_only') {
    throw new YouTubeError('This video is private or members-only. Apex downloads public videos only.', { statusCode: 422, code: 'RESTRICTED' });
  }
  if (info.age_limit && Number(info.age_limit) >= 18) {
    throw new YouTubeError('YouTube marks this video as age-restricted. Apex does not bypass age gates.', { statusCode: 422, code: 'AGE_RESTRICTED' });
  }
}

/**
 * Extracts a single video or Short. Cached for ten minutes; repeat views are
 * served from memory and concurrent duplicate requests are coalesced.
 * @param {ReturnType<import('./urlParser.js').parseYouTubeInput>} parsed
 */
export async function extractVideo(parsed) {
  if (!parsed || (parsed.kind !== 'video' && parsed.kind !== 'shorts')) {
    throw new YouTubeError('That link is not a single YouTube video.', { statusCode: 400, code: 'NOT_VIDEO' });
  }
  const key = `video:${parsed.videoId}:${parsed.isMusic ? 'music' : 'video'}`;
  const result = await videoCache.getOrCompute(key, async () => {
    const info = await fetchYtDlpJson(parsed.extractionUrl, {});
    assertPlayable(info);
    const data = normalizeVideo(info, parsed);
    await enrichWithChannelAvatar(data);
    return data;
  });
  return result;
}

/**
 * Extracts a public playlist (flat, first 100 entries by default).
 * @param {ReturnType<import('./urlParser.js').parseYouTubeInput>} parsed
 * @param {{ limit?: number }} [options]
 */
export async function extractPlaylist(parsed, { limit = config.maxPlaylistItems } = {}) {
  if (!parsed || parsed.kind !== 'playlist') {
    throw new YouTubeError('That link is not a YouTube playlist.', { statusCode: 400, code: 'NOT_PLAYLIST' });
  }
  // Auto-generated YouTube Mixes (RD…) are not viewable through yt-dlp's tab
  // extractor, so read the public mix panel from the owning watch page instead.
  if (parsed.isMix || isMixPlaylistId(parsed.playlistId)) {
    return extractMix(parsed);
  }
  return extractStandardPlaylist(parsed, { limit });
}

/**
 * Reads the public entries of a dynamically generated YouTube Mix. The mix
 * panel is embedded in the watch page that owns it, so a seed video is needed.
 * @param {ReturnType<import('./urlParser.js').parseYouTubeInput>} parsed
 */
export async function extractMix(parsed) {
  if (!parsed || parsed.kind !== 'playlist') {
    throw new YouTubeError('That link is not a YouTube playlist.', { statusCode: 400, code: 'NOT_PLAYLIST' });
  }
  if (!parsed.seedVideoId) {
    throw new YouTubeError(
      'YouTube Mix links need the watch URL they were opened from. Open the mix on YouTube, then paste the full watch link that contains both v= and list=RD… .',
      { statusCode: 400, code: 'MIX_NEEDS_SEED' }
    );
  }
  const key = `mix:${parsed.playlistId}:${parsed.seedVideoId}`;
  return playlistCache.getOrCompute(key, async () => {
    const html = await fetchYouTubePage(parsed.extractionUrl, { timeoutMs: 15_000 });
    if (!html) {
      throw new YouTubeError(
        'YouTube did not return the watch page for this Mix. Open the video itself, or try the mix again in a moment.',
        { statusCode: 502, code: 'MIX_PAGE_UNAVAILABLE' }
      );
    }
    const initialData = parseYouTubeInitialData(html);
    const playlist = findMixPlaylist(initialData, parsed.playlistId);
    if (!playlist) {
      throw new YouTubeError(
        'YouTube did not expose this Mix panel on the public watch page. Mixes can be region- or session-limited; open the current video instead.',
        { statusCode: 422, code: 'MIX_NOT_EXPOSED' }
      );
    }
    const data = normalizeMix(playlist, parsed);
    addCurrentVideoFromPage(data, html);
    if (!data.entries.length) {
      throw new YouTubeError('YouTube returned an empty Mix panel for this video.', { statusCode: 422, code: 'MIX_EMPTY' });
    }
    return data;
  });
}

async function extractStandardPlaylist(parsed, { limit = config.maxPlaylistItems } = {}) {
  const safeLimit = Math.min(config.maxPlaylistItems, Math.max(1, Number(limit) || config.maxPlaylistItems));
  const key = `playlist:${parsed.playlistId}:${safeLimit}`;
  return playlistCache.getOrCompute(key, async () => {
    const info = await fetchYtDlpJson(parsed.extractionUrl, { flat: true, start: 1, end: safeLimit });
    const data = normalizePlaylist(info, parsed, safeLimit);
    await enrichWithChannelAvatar(data);
    return data;
  });
}

/**
 * Extracts one page of a channel tab, or channel search results.
 *
 * `all` performs one larger flat read for the "Load all from YouTube" action.
 * It remains bounded by CHANNEL_ALL_MAX_ENTRIES and a longer timeout so a
 * channel with thousands of uploads cannot exhaust the server or the browser.
 * @param {ReturnType<import('./urlParser.js').parseYouTubeInput>} parsed
 * @param {{ tab?: string, query?: string, offset?: number, limit?: number, all?: boolean }} [options]
 */
export async function extractChannel(parsed, {
  tab = 'videos',
  query = '',
  offset = 0,
  limit = config.channelPageSize,
  all = false
} = {}) {
  if (!parsed || parsed.kind !== 'channel') {
    throw new YouTubeError('That link is not a YouTube channel.', { statusCode: 400, code: 'NOT_CHANNEL' });
  }
  const safeTab = ['videos', 'shorts', 'streams', 'playlists', 'podcasts', 'posts'].includes(tab) ? tab : 'videos';
  const safeQuery = String(query || '').trim().slice(0, 120);
  const safeOffset = Math.min(10_000, Math.max(0, Number(offset) || 0));
  const fullLoad = Boolean(all);
  if (safeTab === 'posts') {
    return extractChannelPosts(parsed, {
      offset: safeOffset,
      limit: Math.min(48, Math.max(1, Number(limit) || config.channelPageSize)),
      all: fullLoad
    });
  }
  const remaining = Math.max(0, config.channelAllMaxEntries - safeOffset);
  const safeLimit = fullLoad
    ? Math.max(1, Math.min(config.channelAllMaxEntries, remaining))
    : Math.min(48, Math.max(1, Number(limit) || config.channelPageSize));
  const sourceUrl = buildChannelUrl(parsed, safeTab, safeQuery);
  const key = `channel:${parsed.channelRoot}:${safeTab}:${safeQuery}:${safeOffset}:${safeLimit}:${fullLoad ? 'all' : 'page'}`;

  return channelCache.getOrCompute(key, async () => {
    let info;
    try {
      info = await fetchYtDlpJson(sourceUrl, {
        flat: true,
        start: safeOffset + 1,
        end: safeOffset + safeLimit,
        timeoutMs: fullLoad ? config.channelAllTimeoutMs : config.metadataTimeoutMs
      });
    } catch (error) {
      if (error.code === 'YTDLP_ERROR' && /does not have a (?:videos|shorts|streams|playlists|podcasts) tab|does not exist|404/i.test(error.message)) {
        throw new YouTubeError('This channel or tab is not available.', { statusCode: 404, code: 'CHANNEL_TAB_MISSING' });
      }
      throw error;
    }
    const data = normalizeChannel(info, parsed, { tab: safeTab, query: safeQuery, offset: safeOffset, limit: safeLimit });
    data.isFullLoad = fullLoad;
    data.allLimit = config.channelAllMaxEntries;
    await enrichChannelStats(data);
    return data;
  });
}

/* ---------- Channel Posts (public ytInitialData) ---------- */

const POSTS_ALL_LIMIT = 120;
const POSTS_MAX_CONTINUATION_CALLS = 14;

/**
 * Posts are not exposed by yt-dlp's channel tab extractor, so Apex reads the
 * public Posts page and follows its YouTube Innertube continuations. The
 * parser is deliberately defensive: malformed renderers are skipped rather
 * than inventing metadata.
 */
async function extractChannelPosts(parsed, { offset = 0, limit = 24, all = false } = {}) {
  const safeOffset = Math.min(500, Math.max(0, Number(offset) || 0));
  const target = all
    ? Math.min(POSTS_ALL_LIMIT, config.channelAllMaxEntries)
    : Math.min(48, Math.max(1, Number(limit) || 24));
  const key = `channel-posts:${parsed.channelRoot}:${safeOffset}:${target}:${all ? 'all' : 'page'}`;

  return channelCache.getOrCompute(key, async () => {
    const pageUrl = buildChannelUrl(parsed, 'posts');
    const html = await fetchYouTubePage(pageUrl, { timeoutMs: 15_000 });
    if (!html) {
      throw new YouTubeError(
        'YouTube did not return the channel Posts page. The channel may have no public posts, or YouTube is limiting this server.',
        { statusCode: 502, code: 'POSTS_PAGE_UNAVAILABLE' }
      );
    }
    const initialData = parseYouTubeInitialData(html);
    if (!initialData) {
      throw new YouTubeError('YouTube returned the Posts page without readable data. Try again in a moment.', {
        statusCode: 502,
        code: 'POSTS_DATA_UNAVAILABLE'
      });
    }

    const channel = channelMetaFromPublicPage(initialData, parsed);
    const seen = new Set();
    const renderers = [];
    for (const post of collectPostRenderers(initialData)) {
      if (!post.postId || seen.has(post.postId)) continue;
      seen.add(post.postId);
      renderers.push(post);
    }

    let token = findPostContinuationToken(initialData);
    const seenTokens = new Set();
    let calls = 0;
    const innertube = extractInnertubeConfig(html, pageUrl);
    while (renderers.length < safeOffset + target && token && innertube && calls < POSTS_MAX_CONTINUATION_CALLS) {
      if (seenTokens.has(token)) break;
      seenTokens.add(token);
      calls += 1;
      const response = await postYouTubeInnertube(innertube.endpoint, {
        body: { context: { client: innertube.client }, continuation: token },
        timeoutMs: 15_000
      });
      if (!response) break;
      let added = 0;
      for (const post of collectPostRenderers(response)) {
        if (!post.postId || seen.has(post.postId)) continue;
        seen.add(post.postId);
        renderers.push(post);
        added += 1;
      }
      const next = findPostContinuationToken(response, seenTokens);
      if (!next || added === 0) {
        token = null;
        break;
      }
      token = next;
    }

    const page = renderers
      .slice(safeOffset, safeOffset + target)
      .map((renderer, index) => normalizePost(renderer, channel, safeOffset + index));

    return {
      kind: 'channel',
      id: channel.id,
      title: channel.title,
      handle: channel.handle,
      description: channel.description,
      verified: channel.verified,
      url: channel.url,
      tab: 'posts',
      query: '',
      offset: safeOffset,
      limit: target,
      loadedCount: page.length,
      hasMore: Boolean(token) || renderers.length > safeOffset + page.length,
      subscriberCount: channel.subscriberCount,
      videoCount: channel.videoCount,
      playlistsCount: null,
      totalViews: null,
      avatarUrl: channel.avatarUrl,
      avatarWidth: channel.avatarWidth,
      avatarHeight: channel.avatarHeight,
      avatarOriginalUrl: channel.avatarOriginalUrl,
      bannerUrl: channel.bannerUrl,
      bannerWidth: channel.bannerWidth,
      bannerHeight: channel.bannerHeight,
      bannerOriginalUrl: channel.bannerOriginalUrl,
      entries: page,
      isPlaylists: false,
      isPosts: true,
      isFullLoad: Boolean(all),
      allLimit: all ? POSTS_ALL_LIMIT : null,
      canonicalUrl: channel.url
    };
  });
}

export function collectPostRenderers(root) {
  const posts = [];
  const stack = [root];
  while (stack.length) {
    const node = stack.pop();
    if (!node || typeof node !== 'object') continue;
    if (Array.isArray(node)) {
      for (const item of node) stack.push(item);
      continue;
    }
    if (node.backstagePostRenderer) {
      posts.push(node.backstagePostRenderer);
      continue;
    }
    for (const value of Object.values(node)) {
      if (value && typeof value === 'object') stack.push(value);
    }
  }
  return posts;
}

function excludeTokenSet(excluded) {
  if (!excluded) return null;
  if (excluded instanceof Set) return excluded;
  if (Array.isArray(excluded)) return new Set(excluded);
  return new Set([excluded]);
}

function findContinuationToken(root, excluded = null) {
  const skip = excludeTokenSet(excluded);
  const stack = [root];
  while (stack.length) {
    const node = stack.pop();
    if (!node || typeof node !== 'object') continue;
    if (Array.isArray(node)) {
      for (const item of node) stack.push(item);
      continue;
    }
    const token = node.continuationCommand?.token;
    if (typeof token === 'string' && token.length <= 4096 && !skip?.has(token)) {
      return token;
    }
    for (const value of Object.values(node)) {
      if (value && typeof value === 'object') stack.push(value);
    }
  }
  return null;
}

function containsPostRenderer(root) {
  const stack = [root];
  while (stack.length) {
    const node = stack.pop();
    if (!node || typeof node !== 'object') continue;
    if (Array.isArray(node)) {
      for (const item of node) stack.push(item);
      continue;
    }
    if (node.backstagePostRenderer) return true;
    for (const value of Object.values(node)) {
      if (value && typeof value === 'object') stack.push(value);
    }
  }
  return false;
}

/**
 * The Posts page carries more than one continuation token (tab shelves also
 * expose their own). Only the section that actually contains posts can be
 * followed as the next Posts page, so prefer those tokens over unrelated
 * continuations.
 */
export function findPostContinuationToken(root, excluded = null) {
  const skip = excludeTokenSet(excluded);
  const stack = [root];
  let fallback = null;
  while (stack.length) {
    const node = stack.pop();
    if (!node || typeof node !== 'object') continue;
    if (Array.isArray(node)) {
      for (const item of node) stack.push(item);
      continue;
    }
    const itemLists = [
      node.itemSectionRenderer?.contents,
      node.appendContinuationItemsAction?.continuationItems
    ];
    for (const list of itemLists) {
      if (!Array.isArray(list) || !list.some((item) => containsPostRenderer(item))) continue;
      const token = findContinuationToken(list, skip);
      if (token) return token;
    }
    if (!fallback) {
      const token = node.continuationCommand?.token;
      if (typeof token === 'string' && token.length <= 4096 && !skip?.has(token)) fallback = token;
    }
    for (const value of Object.values(node)) {
      if (value && typeof value === 'object') stack.push(value);
    }
  }
  return fallback;
}

function extractInnertubeConfig(html, pageUrl) {
  const text = String(html || '');
  const key = text.match(/"INNERTUBE_API_KEY":"([A-Za-z0-9_-]{20,120})"/)?.[1] || '';
  if (!key) return null;

  let sourceClient = {};
  const contextMatch = /"INNERTUBE_CONTEXT":\s*(\{)/.exec(text);
  if (contextMatch) {
    const raw = extractBalancedJson(text, contextMatch.index + contextMatch[0].lastIndexOf('{'));
    if (raw) {
      try {
        sourceClient = JSON.parse(raw)?.client || {};
      } catch {}
    }
  }

  const clientVersion = sourceClient.clientVersion
    || text.match(/"INNERTUBE_CLIENT_VERSION":"([^"]{5,40})"/)?.[1]
    || '2.20261209.09.00';
  return {
    endpoint: `https://www.youtube.com/youtubei/v1/browse?key=${encodeURIComponent(key)}&prettyPrint=false`,
    client: {
      hl: sourceClient.hl || 'en',
      gl: sourceClient.gl || 'US',
      clientName: sourceClient.clientName || 'WEB',
      clientVersion,
      userAgent: sourceClient.userAgent || 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
      originalUrl: pageUrl
    }
  };
}

function channelMetaFromPublicPage(data, parsed) {
  const meta = data?.metadata?.channelMetadataRenderer || {};
  const header = data?.header?.pageHeaderRenderer?.content?.pageHeaderViewModel || {};
  const headerAvatar = header?.image?.decoratedAvatarViewModel?.avatar?.avatarViewModel?.image?.sources || [];
  const avatar = pickAvatar([...(meta.avatar?.thumbnails || []), ...headerAvatar]);
  const bannerThumbs = findBannerThumbnails(data?.header);
  const banner = pickBanner(bannerThumbs);
  const canonical = meta.channelUrl
    || data?.microformat?.microformatDataRenderer?.urlCanonical
    || parsed.channelRoot;
  const handle = extractHandle(meta.vanityChannelUrl || meta.ownerUrls?.[0] || canonical, meta.vanityChannelUrl || parsed.handle);
  const title = clampText(
    meta.title || header?.title?.dynamicTextViewModel?.text?.content || parsed.handle || 'YouTube channel',
    200
  );
  const headerText = collectStringValues(header).join(' ');
  const subsText = headerText.match(/([\d.,]+\s*(?:thousand|million|billion|[KMB])?)\s+subscribers?/i)?.[1] || '';
  const videosText = headerText.match(/([\d.,]+\s*(?:thousand|million|billion|[KMB])?)\s+videos?/i)?.[1] || '';
  const verifiedLabel = header?.title?.dynamicTextViewModel?.text?.rendererContext?.accessibilityContext?.label
    || header?.title?.dynamicTextViewModel?.text?.accessibility?.accessibilityData?.label
    || '';
  return {
    id: meta.externalId || parsed.channelId || null,
    title,
    handle,
    description: clampText(meta.description || '', 4000),
    verified: /,\s*Verified\b/i.test(verifiedLabel),
    url: canonical,
    subscriberCount: parseCompactCount(subsText),
    videoCount: parseCompactCount(videosText),
    avatarUrl: avatar.url,
    avatarWidth: avatar.width,
    avatarHeight: avatar.height,
    avatarOriginalUrl: avatar.originalUrl || avatar.url,
    bannerUrl: banner.url,
    bannerWidth: banner.width,
    bannerHeight: banner.height,
    bannerOriginalUrl: banner.originalUrl || banner.url
  };
}

function findBannerThumbnails(root) {
  const stack = [root];
  while (stack.length) {
    const node = stack.pop();
    if (!node || typeof node !== 'object') continue;
    if (Array.isArray(node)) {
      for (const item of node) stack.push(item);
      continue;
    }
    if (Array.isArray(node.banner?.thumbnails) && node.banner.thumbnails.length) {
      return node.banner.thumbnails;
    }
    for (const value of Object.values(node)) {
      if (value && typeof value === 'object') stack.push(value);
    }
  }
  return [];
}

function collectStringValues(root) {
  const values = [];
  const stack = [root];
  while (stack.length && values.length < 4000) {
    const node = stack.pop();
    if (!node) continue;
    if (typeof node === 'string') {
      values.push(node);
      continue;
    }
    if (typeof node !== 'object') continue;
    for (const value of Object.values(node)) stack.push(value);
  }
  return values;
}

export function normalizePost(renderer, channel, index) {
  const postId = String(renderer?.postId || '');
  const postUrl = `https://www.youtube.com/post/${postId}`;
  const text = clampText(mixText(renderer?.contentText), 6000);
  const publishedText = clampText(mixText(renderer?.publishedTimeText), 60);
  const likeCount = parseCompactCount(mixText(renderer?.voteCount));
  const attachment = renderer?.backstageAttachment || {};
  const videos = [];
  const images = [];

  if (attachment.videoRenderer) {
    const video = normalizePostVideo(attachment.videoRenderer);
    if (video) videos.push(video);
  }
  if (attachment.backstageImageRenderer) {
    const image = normalizePostImage(attachment.backstageImageRenderer, images.length + 1);
    if (image) images.push(image);
  }
  if (Array.isArray(attachment.postMultiImageRenderer?.images)) {
    for (const item of attachment.postMultiImageRenderer.images) {
      const imageRenderer = item?.backstageImageRenderer;
      if (!imageRenderer) continue;
      const image = normalizePostImage(imageRenderer, images.length + 1);
      if (image) images.push(image);
    }
  }

  const poll = normalizePostPoll(attachment.pollRenderer);
  const playlist = normalizePostPlaylist(attachment.playlistRenderer);
  const primary = videos[0] || null;
  const firstImage = images[0] || null;
  const fallbackTitle = text.split(/\r?\n/).find((line) => line.trim())?.slice(0, 160) || 'YouTube post';
  const authorName = mixText(renderer?.authorText) || channel.title;
  const authorThumbs = renderer?.authorThumbnail?.thumbnails || [];
  const authorAvatar = pickThumbnail(authorThumbs, { preferVertical: false });

  return {
    index: index + 1,
    postId,
    postUrl,
    id: postId,
    url: primary?.url || postUrl,
    title: clampText(primary?.title || fallbackTitle, 300),
    text,
    publishedText,
    likeCount,
    author: {
      name: clampText(authorName, 160),
      avatarUrl: authorAvatar.url || channel.avatarUrl || ''
    },
    videos,
    images,
    poll,
    playlist,
    thumbnailUrl: primary?.thumbnailUrl || firstImage?.url || '',
    thumbnailWidth: primary?.thumbnailWidth || firstImage?.width || null,
    thumbnailHeight: primary?.thumbnailHeight || firstImage?.height || null,
    duration: primary?.duration || null,
    viewCount: primary?.viewCount || null,
    uploadDate: null,
    available: Boolean(primary),
    hasVideo: videos.length > 0,
    isPost: true,
    isShorts: false
  };
}

function normalizePostVideo(renderer) {
  const videoId = String(renderer?.videoId || '');
  if (!/^[A-Za-z0-9_-]{11}$/.test(videoId)) return null;
  const thumbnail = pickThumbnail(renderer?.thumbnail?.thumbnails || [], { fallbackId: videoId });
  const viewsText = mixText(renderer?.viewCountText);
  const viewMatch = viewsText.match(/([\d.,]+\s*(?:thousand|million|billion|[KMB])?)\s+views?/i)?.[1] || '';
  return {
    id: videoId,
    title: clampText(mixText(renderer?.title) || 'YouTube video', 300),
    url: `https://www.youtube.com/watch?v=${videoId}`,
    thumbnailUrl: thumbnail.url,
    thumbnailWidth: thumbnail.width,
    thumbnailHeight: thumbnail.height,
    duration: durationTextToSeconds(mixText(renderer?.lengthText)),
    viewCount: parseCompactCount(viewMatch),
    publishedText: clampText(mixText(renderer?.publishedTimeText), 60),
    available: true,
    isPostVideo: true
  };
}

function normalizePostImage(renderer, index) {
  const thumbnails = Array.isArray(renderer?.image?.thumbnails) ? renderer.image.thumbnails : [];
  const image = pickThumbnail(thumbnails, { preferVertical: false });
  if (!image.url) return null;
  return {
    index,
    url: image.url,
    width: image.width,
    height: image.height,
    alt: clampText(renderer?.image?.accessibility?.accessibilityData?.label || '', 200)
  };
}

function normalizePostPoll(renderer) {
  if (!renderer) return null;
  const choices = (Array.isArray(renderer.choices) ? renderer.choices : [])
    .map((choice) => clampText(mixText(choice?.text), 160))
    .filter(Boolean);
  if (!choices.length) return null;
  return {
    choices,
    totalVotes: parseCompactCount(mixText(renderer.totalVotes)),
    note: 'YouTube only exposes poll choices here; individual vote counts are not public.'
  };
}

function normalizePostPlaylist(renderer) {
  if (!renderer) return null;
  const id = String(renderer.playlistId || '');
  if (!id) return null;
  return {
    id,
    title: clampText(mixText(renderer.title) || 'YouTube playlist', 300),
    url: `https://www.youtube.com/playlist?list=${encodeURIComponent(id)}`,
    videoCount: Number(renderer.videoCount) || null
  };
}

function normalizeVideo(info, parsed) {
  const useOar = parsed.kind === 'shorts' || /\/shorts\//i.test(parsed.sourceUrl || parsed.extractionUrl || '');
  const isShorts = useOar || (Number(info.height) > Number(info.width) && Number(info.duration) <= 180);
  const thumbnail = pickVideoThumbnail(info, { useOar });
  const formats = normalizeFormats(info);
  const channelUrl = info.channel_url || info.uploader_url || (info.channel_id ? `https://www.youtube.com/channel/${info.channel_id}` : '');

  return {
    kind: isShorts ? 'shorts' : 'video',
    id: info.id,
    title: clampText(info.title || 'Untitled video', 300),
    description: clampText(info.description || '', 6000),
    channel: {
      name: info.channel || info.uploader || 'YouTube',
      id: info.channel_id || null,
      url: channelUrl || null,
      handle: extractHandle(channelUrl, info.uploader_id),
      verified: Boolean(info.channel_is_verified),
      avatarUrl: null,
      subscriberCount: Number.isFinite(info.channel_follower_count) ? info.channel_follower_count : null
    },
    duration: Number(info.duration) || null,
    uploadDate: uploadDateToIso(info.upload_date) || timestampToIso(info.timestamp),
    timestamp: Number(info.timestamp) || null,
    viewCount: finiteOrNull(info.view_count),
    likeCount: finiteOrNull(info.like_count),
    commentCount: finiteOrNull(info.comment_count),
    thumbnailUrl: thumbnail.url,
    thumbnailWidth: thumbnail.width,
    thumbnailHeight: thumbnail.height,
    fallbackThumbnailUrl: thumbnail.fallbackUrl || null,
    isVertical: isShorts || (Number(info.height) > Number(info.width)),
    width: Number(info.width) || null,
    height: Number(info.height) || null,
    formats,
    isMusic: Boolean(parsed.isMusic),
    sourceUrl: isShorts ? `https://www.youtube.com/shorts/${info.id}` : `https://www.youtube.com/watch?v=${info.id}`,
    canonicalUrl: `https://www.youtube.com/watch?v=${info.id}`,
    artwork: buildVideoArtwork(info, thumbnail, useOar),
    category: Array.isArray(info.categories) ? info.categories[0] || null : null,
    wasLive: Boolean(info.was_live)
  };
}

async function enrichVideoChannel(data, channelUrl) {
  if (!channelUrl) return data;
  const avatarUrl = await getChannelAvatar(channelUrl);
  if (avatarUrl) data.channel.avatarUrl = avatarUrl;
  return data;
}

function normalizeFormats(info) {
  const duration = Number(info.duration) || 0;
  const all = Array.isArray(info.formats) ? info.formats : [];
  const audioOnly = all.filter((f) => audioCodec(f) && !videoCodec(f));
  const bestAudio = pickBestAudio(audioOnly);
  const audioBytes = estimateFormatBytes(bestAudio, duration);

  const groups = new Map();
  for (const format of all) {
    if (!videoCodec(format) || !format.width || !format.height) continue;
    const width = Number(format.width);
    const height = Number(format.height);
    if (!width || !height || width < 100 || height < 100) continue;

    const note = String(format.format_note || '');
    const noteMatch = note.match(/(\d{3,4})p/i);
    const shortSide = Math.min(width, height);
    const qualityNumber = noteMatch ? Number(noteMatch[1]) : shortSide;
    if (!qualityNumber) continue;
    const fps = Number(format.fps) || 30;
    const isHighFps = fps >= 50;
    const key = `${qualityNumber}:${isHighFps ? 'hfr' : 'std'}`;
    const score = codecPreference(format.vcodec) * 1_000_000 + (Number(format.tbr) || 0) * 100 + fps;

    const existing = groups.get(key);
    if (!existing || score > existing.score) {
      groups.set(key, { format, score, qualityNumber, fps, isHighFps, note });
    }
  }

  const video = [...groups.values()]
    .sort((a, b) => b.qualityNumber - a.qualityNumber || b.fps - a.fps)
    .map(({ format, qualityNumber, fps }) => {
      const width = Number(format.width);
      const height = Number(format.height);
      const bytes = estimateFormatBytes(format, duration) ?? null;
      const estimatedBytes = bytes != null && audioBytes != null ? bytes + audioBytes : bytes;
      return {
        mode: 'video',
        quality: `${qualityNumber}p${fps >= 50 ? Math.round(fps) : ''}`,
        label: `${qualityNumber}p${fps >= 50 ? Math.round(fps) : ''}`,
        width,
        height,
        fps,
        formatId: /^[A-Za-z0-9_-]+$/.test(String(format.format_id)) ? String(format.format_id) : null,
        videoCodec: shortCodec(format.vcodec),
        container: 'mp4',
        estimatedBytes
      };
    });

  const audio = [];
  const m4a = audioOnly.filter((f) => formatExt(f) === 'm4a' || /^mp4a/i.test(String(f.acodec || '')));
  const bestM4a = pickBestAudio(m4a.length ? m4a : audioOnly);
  if (bestM4a) {    audio.push({
      mode: 'audio',
      audioFormat: 'm4a',
      label: 'M4A',
      detail: `${Math.round(Number(bestM4a.abr) || 0) || '—'} kbps${formatExt(bestM4a) === 'm4a' ? '' : ' source'}`,
      abr: Number(bestM4a.abr) || null,
      formatId: /^[A-Za-z0-9_-]+$/.test(String(bestM4a.format_id)) ? String(bestM4a.format_id) : null,
      estimatedBytes: estimateFormatBytes(bestM4a, duration)
    });
  }
  audio.push({
    mode: 'audio',
    audioFormat: 'mp3',
    label: 'MP3',
    detail: 'converted · V0 VBR',
    abr: null,
    formatId: null,
    estimatedBytes: audioBytes != null ? Math.round(audioBytes * 1.12) : null
  });

  return {
    video,
    audio,
    bestAudioFormatId: bestM4a && /^[A-Za-z0-9_-]+$/.test(String(bestM4a.format_id)) ? String(bestM4a.format_id) : null,
    maxHeight: video.length ? Math.max(...video.map((v) => v.height)) : null,
    maxQuality: video.length ? video[0].quality : null,
    hasVideo: video.length > 0
  };
}

function normalizeFlatEntry(entry, fallbackIndex = 0) {
  const rawId = String(entry?.id || '');
  const videoId = /^[A-Za-z0-9_-]{11}$/.test(rawId) ? rawId : null;
  const thumbnail = pickThumbnail(entry?.thumbnails || [], { fallbackId: videoId, preferVertical: false });
  const title = clampText(entry?.title || 'Untitled video', 300);
  const unavailable = !videoId || /^\[(private|deleted|unavailable) video\]$/i.test(title.trim());
  const sourceUrl = entry?.url || (videoId ? `https://www.youtube.com/watch?v=${videoId}` : '');
  const isShorts = /\/shorts\//i.test(sourceUrl) || (thumbnail.height && thumbnail.width && thumbnail.height > thumbnail.width);
  return {
    index: fallbackIndex + 1,
    id: videoId,
    title,
    url: videoId ? `https://www.youtube.com/watch?v=${videoId}` : '',
    sourceUrl,
    isShorts,
    thumbnailUrl: thumbnail.url,
    thumbnailWidth: thumbnail.width,
    thumbnailHeight: thumbnail.height,
    duration: Number(entry?.duration) || null,
    viewCount: finiteOrNull(entry?.view_count),
    uploadDate: timestampToIso(entry?.timestamp),
    available: !unavailable
  };
}

function normalizePlaylist(info, parsed, limit) {
  const rawEntries = Array.isArray(info.entries) ? info.entries : [];
  const entries = rawEntries.slice(0, limit).map((entry, idx) => normalizeFlatEntry(entry, idx));
  const totalCount = Number(info.playlist_count) || (Array.isArray(info.entries) ? info.entries.length : entries.length);
  const thumbnail = pickThumbnail(info.thumbnails || [], {
    fallbackId: entries.find((e) => e.id)?.id,
    fallbackUrl: entries[0]?.thumbnailUrl
  });
  const channelUrl = info.channel_url || info.uploader_url || '';

  return {
    kind: 'playlist',
    id: info.id || parsed.playlistId,
    title: clampText(info.title || 'YouTube playlist', 300),
    description: clampText(info.description || '', 4000),
    channel: {
      name: info.channel || info.uploader || 'YouTube',
      id: info.channel_id || null,
      url: channelUrl || null,
      handle: extractHandle(channelUrl, info.uploader_id),
      verified: Boolean(info.channel_is_verified),
      avatarUrl: null,
      subscriberCount: Number.isFinite(info.channel_follower_count) ? info.channel_follower_count : null
    },
    totalCount,
    loadedCount: entries.length,
    hasMore: entries.length < totalCount,
    thumbnailUrl: thumbnail.url,
    thumbnailWidth: thumbnail.width,
    thumbnailHeight: thumbnail.height,
    entries,
    isMusic: Boolean(parsed.isMusic),
    sourceUrl: `https://www.youtube.com/playlist?list=${info.id || parsed.playlistId}`,
    canonicalUrl: `https://www.youtube.com/playlist?list=${info.id || parsed.playlistId}`
  };
}

/* ---------- YouTube Mix page parsing ---------- */

/** Reads the first balanced JSON object starting at `startAt` (string-aware). */
function extractBalancedJson(text, startAt) {
  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let index = startAt; index < text.length; index += 1) {
    const character = text[index];
    if (inString) {
      if (escaped) escaped = false;
      else if (character === '\\') escaped = true;
      else if (character === '"') inString = false;
      continue;
    }
    if (character === '"') {
      inString = true;
    } else if (character === '{') {
      depth += 1;
    } else if (character === '}') {
      depth -= 1;
      if (depth === 0) return text.slice(startAt, index + 1);
    }
  }
  return null;
}

function parseAssignedYouTubeJson(html, variableName) {
  const match = new RegExp(`(?:var\\s+)?${variableName}\\s*=\\s*\\{`).exec(html);
  if (!match) return null;
  const braceIndex = html.indexOf('{', match.index);
  if (braceIndex < 0) return null;
  const raw = extractBalancedJson(html, braceIndex);
  if (!raw) return null;
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

/**
 * Reads ytInitialData from both the modern JSON script tag and the classic
 * `var ytInitialData = {…};` assignment used by some responses.
 * @param {string} html
 */
export function parseYouTubeInitialData(html) {
  const text = String(html || '');
  const scriptMatch = text.match(/<script[^>]*\bid=["']yt-initial-data["'][^>]*>([\s\S]*?)<\/script>/i);
  if (scriptMatch?.[1]) {
    try {
      return JSON.parse(scriptMatch[1].trim());
    } catch {
      // Fall through to the assignment form.
    }
  }
  return parseAssignedYouTubeJson(text, 'ytInitialData');
}

/** Locates the playlist panel object inside a watch page's ytInitialData. */
export function findMixPlaylist(root, expectedId = '') {
  const direct = root?.contents?.twoColumnWatchNextResults?.playlist?.playlist;
  if (direct && Array.isArray(direct.contents) && direct.contents.length) return direct;

  const stack = [root];
  while (stack.length) {
    const node = stack.pop();
    if (!node || typeof node !== 'object') continue;
    if (
      Array.isArray(node.contents)
      && node.contents.some((item) => item && item.playlistPanelVideoRenderer)
      && (!expectedId || !node.playlistId || node.playlistId === expectedId)
    ) {
      return node;
    }
    for (const value of Object.values(node)) {
      if (value && typeof value === 'object') stack.push(value);
    }
  }
  return null;
}

function mixText(value) {
  if (!value) return '';
  if (typeof value === 'string') return value;
  if (typeof value.simpleText === 'string') return value.simpleText;
  if (Array.isArray(value.runs)) return value.runs.map((run) => run?.text || '').join('');
  return '';
}

function durationTextToSeconds(value) {
  const text = String(value || '').trim();
  if (!/^\d{1,2}(?::\d{1,2}){1,2}$/.test(text)) return null;
  const parts = text.split(':').map((part) => Number.parseInt(part, 10));
  if (parts.some((part) => !Number.isFinite(part))) return null;
  return parts.reduce((total, part) => total * 60 + part, 0);
}

function normalizeMixEntry(renderer, index) {
  const rawId = String(renderer?.videoId || '');
  const videoId = /^[A-Za-z0-9_-]{11}$/.test(rawId) ? rawId : null;
  const title = clampText(mixText(renderer?.title) || 'Untitled video', 300);
  const thumbnail = pickThumbnail(renderer?.thumbnail?.thumbnails || [], { fallbackId: videoId });
  const url = videoId ? `https://www.youtube.com/watch?v=${videoId}` : '';
  return {
    index: index + 1,
    id: videoId,
    title,
    channel: clampText(mixText(renderer?.shortBylineText) || mixText(renderer?.longBylineText), 160),
    url,
    sourceUrl: url,
    isShorts: false,
    thumbnailUrl: thumbnail.url,
    thumbnailWidth: thumbnail.width,
    thumbnailHeight: thumbnail.height,
    duration: durationTextToSeconds(mixText(renderer?.lengthText)),
    viewCount: null,
    uploadDate: null,
    available: Boolean(videoId && !/^\[(private|deleted|unavailable) video\]$/i.test(title))
  };
}

export function normalizeMix(playlist, parsed) {
  const seen = new Set();
  const entries = [];
  for (const item of Array.isArray(playlist?.contents) ? playlist.contents : []) {
    const renderer = item?.playlistPanelVideoRenderer;
    if (!renderer) continue;
    const entry = normalizeMixEntry(renderer, entries.length);
    if (entry.id && seen.has(entry.id)) continue;
    if (entry.id) seen.add(entry.id);
    entries.push(entry);
  }

  const firstId = entries.find((entry) => entry.id)?.id || parsed.seedVideoId;
  const sourceUrl = `https://www.youtube.com/watch?v=${parsed.seedVideoId}&list=${parsed.playlistId}`;
  return {
    kind: 'playlist',
    id: parsed.playlistId,
    title: clampText(mixText(playlist?.title) || 'YouTube Mix', 300),
    description: 'YouTube generates this Mix dynamically from the video it was opened on. Apex read the public mix panel attached to this watch page; the exact tracks can change between sessions.',
    channel: {
      name: clampText(mixText(playlist?.ownerName) || mixText(playlist?.shortBylineText) || 'YouTube', 160),
      id: null,
      url: null,
      handle: null,
      verified: false,
      avatarUrl: null,
      subscriberCount: null
    },
    totalCount: entries.length,
    loadedCount: entries.length,
    hasMore: false,
    thumbnailUrl: firstId ? `https://i.ytimg.com/vi/${firstId}/hqdefault.jpg` : '',
    thumbnailWidth: 480,
    thumbnailHeight: 360,
    entries,
    isMix: true,
    isMusic: Boolean(parsed.isMusic),
    sourceUrl,
    canonicalUrl: sourceUrl
  };
}

/**
 * The mix panel can omit the video currently playing; add it from the watch
 * page player response so the list always contains the video that owns it.
 */
function addCurrentVideoFromPage(data, html) {
  const player = parseAssignedYouTubeJson(String(html || ''), 'ytInitialPlayerResponse');
  const details = player?.videoDetails;
  const videoId = String(details?.videoId || '');
  if (!/^[A-Za-z0-9_-]{11}$/.test(videoId)) return;
  if (data.entries.some((entry) => entry.id === videoId)) return;

  const thumbnail = pickThumbnail(details.thumbnail?.thumbnails || [], { fallbackId: videoId });
  data.entries.unshift({
    index: 1,
    id: videoId,
    title: clampText(details.title || 'Current Mix video', 300),
    channel: clampText(details.author || '', 160),
    url: `https://www.youtube.com/watch?v=${videoId}`,
    sourceUrl: `https://www.youtube.com/watch?v=${videoId}`,
    isShorts: false,
    thumbnailUrl: thumbnail.url,
    thumbnailWidth: thumbnail.width,
    thumbnailHeight: thumbnail.height,
    duration: Number(details.lengthSeconds) || null,
    viewCount: Number(details.viewCount) || null,
    uploadDate: null,
    available: true,
    isCurrent: true
  });
  data.entries.forEach((entry, index) => { entry.index = index + 1; });
  data.totalCount = data.entries.length;
  data.loadedCount = data.entries.length;
  data.thumbnailUrl = `https://i.ytimg.com/vi/${data.entries[0].id}/hqdefault.jpg`;
  data.thumbnailWidth = 480;
  data.thumbnailHeight = 360;
}

function normalizeChannel(info, parsed, { tab, query, offset, limit }) {
  const rawEntries = Array.isArray(info.entries) ? info.entries : [];
  const isPlaylists = tab === 'playlists' || tab === 'podcasts';
  const entries = isPlaylists
    ? rawEntries.map((entry, idx) => normalizePlaylistEntry(entry, idx)).filter(Boolean)
    : rawEntries.map((entry, idx) => normalizeFlatEntry(entry, idx));

  const thumbs = Array.isArray(info.thumbnails) ? info.thumbnails : [];
  const avatar = pickAvatar(thumbs);
  const banner = pickBanner(thumbs);
  const channelUrl = info.channel_url || info.uploader_url || parsed.channelRoot;
  const handle = extractHandle(channelUrl, info.uploader_id) || parsed.handle;

  return {
    kind: 'channel',
    id: info.channel_id || info.id || parsed.channelId || null,
    title: clampText(info.channel || info.uploader || info.title || 'YouTube channel', 200),
    handle,
    description: clampText(info.description || '', 4000),
    verified: Boolean(info.channel_is_verified),
    url: channelUrl,
    tab,
    query,
    offset,
    limit,
    loadedCount: entries.length,
    hasMore: entries.length >= limit,
    subscriberCount: Number.isFinite(info.channel_follower_count) ? info.channel_follower_count : null,
    videoCount: null,
    playlistsCount: Number.isFinite(info.playlist_count) ? info.playlist_count : null,
    totalViews: finiteOrNull(info.view_count),
    avatarUrl: avatar.url,
    avatarWidth: avatar.width,
    avatarHeight: avatar.height,
    avatarOriginalUrl: avatar.originalUrl || avatar.url,
    bannerUrl: banner.url,
    bannerWidth: banner.width,
    bannerHeight: banner.height,
    bannerOriginalUrl: banner.originalUrl || banner.url,
    entries,
    isPlaylists,
    isPodcasts: tab === 'podcasts',
    canonicalUrl: channelUrl
  };
}

function normalizePlaylistEntry(entry, idx) {
  const url = String(entry?.url || '');
  const idMatch = url.match(/[?&]list=([A-Za-z0-9_-]{10,100})/);
  const id = idMatch?.[1] || (/^[A-Za-z0-9_-]{10,100}$/.test(String(entry?.id || '')) ? String(entry.id) : null);
  if (!id) return null;
  const thumbnail = pickThumbnail(entry?.thumbnails || [], { fallbackId: null });
  return {
    index: idx + 1,
    id,
    title: clampText(entry?.title || 'Untitled playlist', 300),
    url: `https://www.youtube.com/playlist?list=${id}`,
    thumbnailUrl: thumbnail.url,
    thumbnailWidth: thumbnail.width,
    thumbnailHeight: thumbnail.height,
    videoCount: finiteOrNull(entry?.playlist_count)
  };
}

function pickVideoThumbnail(info, { useOar }) {
  const id = String(info.id || '');
  const thumbs = Array.isArray(info.thumbnails) ? info.thumbnails : [];
  const best = pickThumbnail(thumbs, { fallbackId: id, fallbackUrl: parseAllowedImageUrl(info.thumbnail) ? info.thumbnail : null });
  if (useOar && id) {
    return {
      url: `https://i.ytimg.com/vi/${id}/oar2.jpg`,
      width: 1080,
      height: 1920,
      fallbackUrl: best.url || null
    };
  }
  return {
    url: best.url,
    width: best.width,
    height: best.height,
    fallbackUrl: parseAllowedImageUrl(info.thumbnail) && info.thumbnail !== best.url ? info.thumbnail : null
  };
}

function buildVideoArtwork(info, thumbnail, useOar) {
  const id = String(info.id || '');
  const items = [];
  if (useOar && id) {
    items.push({
      label: 'Vertical cover (9:16)',
      url: `https://i.ytimg.com/vi/${id}/oar2.jpg`,
      width: 1080,
      height: 1920
    });
  }
  if (thumbnail.url) {
    items.push({
      label: 'Video thumbnail (highest available)',
      url: thumbnail.url,
      width: thumbnail.width,
      height: thumbnail.height
    });
  }
  if (thumbnail.fallbackUrl && thumbnail.fallbackUrl !== thumbnail.url) {
    items.push({
      label: 'Video thumbnail (fallback)',
      url: thumbnail.fallbackUrl,
      width: null,
      height: null
    });
  }
  const seen = new Set();
  return items.filter((item) => {
    if (!item.url || seen.has(item.url)) return false;
    seen.add(item.url);
    return true;
  });
}

/**
 * @param {Array<any>} thumbs
 * @returns {{ url: string, width: number|null, height: number|null }}
 */
export function pickThumbnail(thumbs, { fallbackId = null, preferVertical = false, fallbackUrl = null } = {}) {
  const valid = (Array.isArray(thumbs) ? thumbs : [])
    .filter((t) => t && parseAllowedImageUrl(t.url))
    .map((t) => ({
      url: String(t.url),
      width: Number(t.width) || null,
      height: Number(t.height) || null,
      area: (Number(t.width) || 0) * (Number(t.height) || 0),
      preference: Number(t.preference) || 0
    }));

  let pool = valid;
  if (preferVertical) {
    const vertical = valid.filter((t) => t.width && t.height && t.height > t.width);
    if (vertical.length) pool = vertical;
  }
  pool = [...pool].sort((a, b) => b.area - a.area || b.preference - a.preference);
  if (pool[0]) {
    return { url: pool[0].url, width: pool[0].width, height: pool[0].height };
  }
  if (fallbackUrl) return { url: fallbackUrl, width: null, height: null };
  if (fallbackId) {
    return { url: `https://i.ytimg.com/vi/${fallbackId}/hqdefault.jpg`, width: 480, height: 360 };
  }
  return { url: '', width: null, height: null };
}

function pickAvatar(thumbs) {
  const avatars = (Array.isArray(thumbs) ? thumbs : []).filter((t) => t && parseAllowedImageUrl(t.url));
  const original = avatars.find((t) => String(t.id) === 'avatar_uncropped');
  const sized = avatars
    .filter((t) => String(t.id) !== 'avatar_uncropped' && String(t.id) !== 'banner_uncropped' && (Number(t.height) === Number(t.width) || !t.width))
    .sort((a, b) => (Number(b.width) || 0) - (Number(a.width) || 0));
  const chosen = sized[0] || original || null;
  return {
    url: chosen?.url || '',
    width: Number(chosen?.width) || null,
    height: Number(chosen?.height) || null,
    originalUrl: original?.url || chosen?.url || ''
  };
}

function pickBanner(thumbs) {
  const banners = (Array.isArray(thumbs) ? thumbs : [])
    .filter((t) => t && parseAllowedImageUrl(t.url) && Number(t.height) > 100 && Number(t.width) > Number(t.height) * 2)
    .sort((a, b) => (Number(b.width) || 0) - (Number(a.width) || 0));
  const original = (Array.isArray(thumbs) ? thumbs : []).find((t) => String(t.id) === 'banner_uncropped');
  const chosen = banners[0] || null;
  return {
    url: chosen?.url || '',
    width: Number(chosen?.width) || null,
    height: Number(chosen?.height) || null,
    originalUrl: original?.url || chosen?.url || ''
  };
}

async function getChannelAvatar(channelUrl) {
  const key = String(channelUrl || '');
  if (!key) return null;
  const cached = avatarCache.get(key);
  if (cached && Date.now() < cached.expiresAt) return cached.value;

  const value = await fetchChannelAvatarFromPage(key).catch(() => null);
  avatarCache.set(key, {
    value,
    expiresAt: Date.now() + (value ? 12 * 60 * 60_000 : 5 * 60_000)
  });
  if (avatarCache.size > 500) {
    const oldest = avatarCache.keys().next().value;
    if (oldest) avatarCache.delete(oldest);
  }
  return value;
}

/**
 * Adds cached public subscriber/video counts to first-page channel data.
 * @param {any} data
 */
export async function enrichChannelStats(data) {
  if (!data || data.kind !== 'channel' || data.offset !== 0) return data;
  const key = data.url;
  if (!key) return data;
  let cached = channelStatsCache.get(key);
  if (!cached || Date.now() >= cached.expiresAt) {
    const value = await fetchChannelPageStats(key).catch(() => null);
    cached = { value, expiresAt: Date.now() + (value ? 3 * 60 * 60_000 : 10 * 60_000) };
    channelStatsCache.set(key, cached);
  }
  if (cached.value) {
    if (data.subscriberCount == null) data.subscriberCount = cached.value.subscriberCount;
    if (data.videoCount == null) data.videoCount = cached.value.videoCount;
  }
  return data;
}

/** Adds the channel avatar to a video/playlist payload (best-effort). */
export async function enrichWithChannelAvatar(data) {
  if (!data?.channel?.url || data.channel.avatarUrl) return data;
  const avatarUrl = await getChannelAvatar(data.channel.url);
  if (avatarUrl) data.channel.avatarUrl = avatarUrl;
  return data;
}

function videoCodec(format) {
  return format?.vcodec && format.vcodec !== 'none' ? String(format.vcodec) : null;
}

function audioCodec(format) {
  return format?.acodec && format.acodec !== 'none' ? String(format.acodec) : null;
}

function formatExt(format) {
  return String(format?.ext || '').toLowerCase();
}

function codecPreference(vcodec) {
  const codec = String(vcodec || '').toLowerCase();
  if (codec.startsWith('avc1')) return 3; // best MP4 player compatibility
  if (codec.startsWith('av01')) return 2;
  if (codec.startsWith('vp9') || codec.startsWith('vp09')) return 1;
  return 0;
}

function shortCodec(vcodec) {
  const codec = String(vcodec || '').toLowerCase();
  if (codec.startsWith('avc1')) return 'H.264';
  if (codec.startsWith('av01')) return 'AV1';
  if (codec.startsWith('vp9') || codec.startsWith('vp09')) return 'VP9';
  return null;
}

function pickBestAudio(audioFormats) {
  if (!Array.isArray(audioFormats) || !audioFormats.length) return null;
  return [...audioFormats].sort((a, b) => {
    const aScore = (Number(a.abr) || Number(a.tbr) || 0) + (formatExt(a) === 'm4a' ? 0.01 : 0);
    const bScore = (Number(b.abr) || Number(b.tbr) || 0) + (formatExt(b) === 'm4a' ? 0.01 : 0);
    return bScore - aScore;
  })[0];
}

function estimateFormatBytes(format, duration) {
  if (!format) return null;
  if (Number.isFinite(format.filesize) && format.filesize > 0) return Number(format.filesize);
  if (Number.isFinite(format.filesize_approx) && format.filesize_approx > 0) return Number(format.filesize_approx);
  const bitrate = Number(format.tbr) || Number(format.abr) || 0;
  if (bitrate > 0 && duration > 0) return Math.round((bitrate * 1000 / 8) * duration);
  return null;
}

function extractHandle(channelUrl, uploaderId = '') {
  const fromId = String(uploaderId || '');
  if (fromId.startsWith('@')) return fromId;
  const match = String(channelUrl || '').match(/youtube\.com\/@([A-Za-z0-9._-]+)/i);
  return match ? `@${match[1]}` : null;
}

function finiteOrNull(value) {
  return Number.isFinite(value) ? value : null;
}

function timestampToIso(value) {
  const seconds = Number(value);
  if (!Number.isFinite(seconds) || seconds <= 0) return null;
  const date = new Date(seconds * 1000);
  if (Number.isNaN(date.getTime())) return null;
  return date.toISOString().slice(0, 10);
}

export { videoCache, playlistCache, channelCache };
