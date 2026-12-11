import fs from 'node:fs/promises';
import fsSync from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import config from '../config.js';
import { runYtDlp, killProcessTree, getEngineStatus } from './ytdlp.js';
import { accessStore, withAccess } from './access.js';
import { extractVideo } from './youtube.js';
import { parseYouTubeInput, parseAllowedImageUrl } from './urlParser.js';
import {
  sanitizeFilename,
  clampText,
  parseByteSize,
  formatBytes,
  randomId,
  friendlyYtDlpError
} from './utils.js';

const VIDEO_HEIGHTS = [144, 240, 360, 480, 720, 1080, 1440, 2160, 4320];
const FINAL_STATUSES = new Set(['completed', 'failed', 'canceled']);
const ACTIVE_STATUSES = new Set(['downloading', 'merging']);

export class DownloadError extends Error {
  constructor(message, { statusCode = 400, code = 'DOWNLOAD_ERROR' } = {}) {
    super(message);
    this.name = 'DownloadError';
    this.statusCode = statusCode;
    this.code = code;
  }
}

export class DownloadManager {
  constructor() {
    /** @type {Map<string, any>} */
    this.jobs = new Map();
    this.active = 0;
    this.initialized = false;
    this.pumping = false;
    this.shuttingDown = false;
    this.persistTimer = null;
    this.cleanupTimer = null;
  }

  async init() {
    if (this.initialized) return this;
    await fs.mkdir(config.downloadsDir, { recursive: true });
    await fs.mkdir(path.dirname(config.jobsFile), { recursive: true });
    await this.#load();
    await this.#cleanupExpired();
    this.cleanupTimer = setInterval(() => {
      this.#cleanupExpired().catch(() => {});
    }, 10 * 60_000);
    this.cleanupTimer.unref?.();
    this.initialized = true;
    this.pump();
    return this;
  }

  async #load() {
    try {
      const raw = await fs.readFile(config.jobsFile, 'utf8');
      const payload = JSON.parse(raw);
      const stored = Array.isArray(payload?.jobs) ? payload.jobs : [];
      for (const item of stored) {
        if (!item || typeof item.id !== 'string' || !/^[a-f0-9]{16,32}$/i.test(item.id)) continue;
        const job = this.#hydrateStoredJob(item);
        if (job) this.jobs.set(job.id, job);
      }
    } catch (error) {
      if (error.code !== 'ENOENT') console.error('Could not read jobs.json:', error.message);
    }

    // Jobs interrupted by a restart are recoverable: keep partial files so
    // yt-dlp can resume them, but never leave phantom "downloading" entries.
    for (const job of this.jobs.values()) {
      if (job.status === 'downloading' || job.status === 'merging' || job.status === 'queued') {
        job.status = 'paused';
        job.phase = 'Paused after server restart';
        job.error = 'The server restarted. Resume to continue from the partial file.';
        job.speedBps = null;
        job.etaSeconds = null;
        job.startedAt = null;
      }
      if (job.status === 'completed') {
        if (!job.filePath || !fsSync.existsSync(job.filePath)) {
          job.status = 'failed';
          job.error = 'The downloaded file is no longer on disk. Retry to download it again.';
          job.filePath = null;
          job.fileSize = null;
          job.fileName = null;
          job.progress = 0;
        } else {
          job.fileSize = fsSync.statSync(job.filePath).size;
        }
      }
    }
  }

  #hydrateStoredJob(item) {
    const status = ['queued', 'downloading', 'merging', 'paused', 'completed', 'failed', 'canceled'].includes(item.status)
      ? item.status
      : 'failed';
    const tempDir = path.join(config.downloadsDir, item.id);
    const storedFilePath = typeof item.filePath === 'string' ? path.resolve(item.filePath) : null;
    const fileInsideRoot = storedFilePath && storedFilePath.startsWith(path.resolve(config.downloadsDir) + path.sep);
    return {
      id: item.id,
      videoId: typeof item.videoId === 'string' ? item.videoId : null,
      url: typeof item.url === 'string' ? item.url : '',
      title: clampText(item.title || 'YouTube download', 300),
      channel: clampText(item.channel || '', 200),
      thumbnailUrl: parseAllowedImageUrl(item.thumbnailUrl) ? item.thumbnailUrl : null,
      duration: Number(item.duration) || null,
      mode: item.mode === 'audio' ? 'audio' : 'video',
      qualityLabel: clampText(item.qualityLabel || 'Best available', 80),
      width: Number(item.width) || null,
      height: Number(item.height) || null,
      fps: Number(item.fps) || null,
      container: item.mode === 'audio' ? null : 'mp4',
      audioFormat: item.mode === 'audio' ? (item.audioFormat === 'mp3' ? 'mp3' : 'm4a') : null,
      formatId: typeof item.formatId === 'string' && /^[A-Za-z0-9_-]+$/.test(item.formatId) ? item.formatId : null,
      audioFormatId: typeof item.audioFormatId === 'string' && /^[A-Za-z0-9_-]+$/.test(item.audioFormatId) ? item.audioFormatId : null,
      hasAudio: Boolean(item.hasAudio),
      genericHeight: Number(item.genericHeight) || 0,
      groupId: typeof item.groupId === 'string' ? item.groupId : null,
      groupName: clampText(item.groupName || '', 120),
      status,
      phase: clampText(item.phase || (status === 'completed' ? 'Finished' : ''), 120),
      progress: Math.min(100, Math.max(0, Number(item.progress) || 0)),
      speedBps: null,
      etaSeconds: null,
      downloadedBytes: null,
      totalBytes: null,
      estimatedBytes: Number(item.estimatedBytes) || null,
      fileSize: Number(item.fileSize) || null,
      fileName: item.fileName ? sanitizeFilename(item.fileName, 'apex-youtube') : null,
      filePath: fileInsideRoot ? storedFilePath : null,
      tempDir,
      error: item.error ? clampText(item.error, 500) : null,
      attempts: Number(item.attempts) || 0,
      createdAt: Number(item.createdAt) || Date.now(),
      startedAt: null,
      finishedAt: Number(item.finishedAt) || null,
      updatedAt: Number(item.updatedAt) || Date.now(),
      filePathHint: null,
      pauseRequested: false,
      cancelRequested: false,
      abortController: null,
      running: false
    };
  }

  get count() {
    return this.jobs.size;
  }

  counts() {
    const counts = {
      all: this.jobs.size,
      queued: 0,
      active: 0,
      completed: 0,
      failed: 0,
      paused: 0,
      canceled: 0
    };
    for (const job of this.jobs.values()) {
      if (job.status === 'downloading' || job.status === 'merging') counts.active += 1;
      else if (counts[job.status] != null) counts[job.status] += 1;
    }
    return counts;
  }

  list() {
    return [...this.jobs.values()]
      .sort((a, b) => b.createdAt - a.createdAt)
      .map((job) => this.publicJob(job));
  }

  get(id) {
    const job = this.jobs.get(String(id || ''));
    return job ? this.publicJob(job) : null;
  }

  has(id) {
    return this.jobs.has(String(id || ''));
  }

  publicJob(job) {
    return {
      id: job.id,
      videoId: job.videoId,
      url: job.url,
      title: job.title,
      channel: job.channel,
      thumbnailUrl: job.thumbnailUrl,
      duration: job.duration,
      mode: job.mode,
      qualityLabel: job.qualityLabel,
      width: job.width,
      height: job.height,
      fps: job.fps,
      container: job.container,
      audioFormat: job.audioFormat,
      groupId: job.groupId,
      groupName: job.groupName,
      status: job.status,
      phase: job.phase,
      progress: Math.round(job.progress * 10) / 10,
      speedBps: job.speedBps,
      speedLabel: formatBytes(job.speedBps),
      etaSeconds: job.etaSeconds,
      downloadedBytes: job.downloadedBytes,
      totalBytes: job.totalBytes,
      sizeLabel: job.fileSize ? formatBytes(job.fileSize) : (job.estimatedBytes ? `~${formatBytes(job.estimatedBytes)}` : null),
      estimatedBytes: job.estimatedBytes,
      fileSize: job.fileSize,
      fileName: job.fileName,
      error: job.error,
      attempts: job.attempts,
      createdAt: job.createdAt,
      startedAt: job.startedAt,
      finishedAt: job.finishedAt,
      updatedAt: job.updatedAt,
      fileReady: Boolean(job.status === 'completed' && job.filePath),
      downloadUrl: job.status === 'completed' ? `/api/downloads/${job.id}/file` : null,
      canPause: job.status === 'queued' || job.status === 'downloading',
      canResume: job.status === 'paused',
      canCancel: job.status === 'queued' || job.status === 'downloading' || job.status === 'merging' || job.status === 'paused',
      canRetry: job.status === 'failed' || job.status === 'canceled',
      canRemove: ['completed', 'failed', 'canceled'].includes(job.status) || (job.status === 'paused' && !job.running),
      isBatch: Boolean(job.groupId)
    };
  }

  /**
   * Creates a fully validated single-video job using fresh/cached metadata.
   * @param {{ url: string, selection?: any, group?: {id?: string, name?: string}, accessId?: string }} input
   */
  async createVideoJob({ url, selection = {}, group = {}, accessId = '' }) {
    const parsed = parseYouTubeInput(url);
    if (!parsed || (parsed.kind !== 'video' && parsed.kind !== 'shorts')) {
      throw new DownloadError('Only single public YouTube video or Shorts links can be queued here.', { statusCode: 400 });
    }
    const cookieText = accessStore.getCookies(accessId);
    const { data } = await withAccess(cookieText, () => extractVideo(parsed));
    const mode = selection?.mode === 'audio' ? 'audio' : 'video';
    let selectionData;

    if (mode === 'audio') {
      const audioFormat = selection?.audioFormat === 'mp3' ? 'mp3' : 'm4a';
      const option = (data.formats.audio || []).find((item) => item.audioFormat === audioFormat) || null;
      selectionData = {
        mode: 'audio',
        audioFormat,
        formatId: option?.formatId || null,
        qualityLabel: audioFormat === 'mp3' ? 'MP3 · V0 VBR' : (option?.detail ? `M4A · ${option.detail}` : 'M4A audio'),
        estimatedBytes: option?.estimatedBytes || null
      };
    } else {
      const options = data.formats.video || [];
      let option = null;
      if (selection?.quality) {
        option = options.find((item) => item.quality === selection.quality) || null;
      }
      if (!option && selection?.width && selection?.height) {
        option = options.find((item) => item.width === Number(selection.width) && item.height === Number(selection.height)) || null;
      }
      if (!option && selection?.formatId) {
        option = options.find((item) => item.formatId === selection.formatId) || null;
      }
      if (!option) option = options[0] || null;
      if (!option) {
        throw new DownloadError('This video has no downloadable video formats.', { statusCode: 422 });
      }
      selectionData = {
        mode: 'video',
        width: option.width,
        height: option.height,
        fps: option.fps,
        formatId: option.formatId,
        audioFormatId: data.formats.bestAudioFormatId,
        hasAudio: Boolean(option.hasAudio),
        qualityLabel: `${option.quality} · MP4`,
        estimatedBytes: option.estimatedBytes
      };
    }

    this.#assertCapacity();
    const job = this.#makeJob({
      url: `https://www.youtube.com/watch?v=${data.id}`,
      videoId: data.id,
      title: data.title,
      channel: data.channel?.name || '',
      thumbnailUrl: parseAllowedImageUrl(data.thumbnailUrl) ? data.thumbnailUrl : null,
      duration: data.duration,
      group,
      accessId,
      ...selectionData
    });
    this.#enqueue(job);
    return this.publicJob(job);
  }

  /**
   * Queues lightweight batch jobs without re-extracting every video.
   * @param {{ items: Array<any>, group?: {id?: string, name?: string}, accessId?: string }} input
   */
  createBatchJobs({ items = [], group = {}, accessId = '' } = {}) {
    if (!Array.isArray(items) || items.length === 0) {
      throw new DownloadError('No videos were selected.', { statusCode: 400 });
    }
    if (items.length > config.maxBatchItems) {
      throw new DownloadError(`A maximum of ${config.maxBatchItems} videos can be queued at once.`, { statusCode: 413 });
    }

    const prepared = [];
    const skipped = [];
    const seen = new Set();
    for (const item of items) {
      const parsed = parseYouTubeInput(item?.url);
      if (!parsed || (parsed.kind !== 'video' && parsed.kind !== 'shorts') || !parsed.videoId) {
        skipped.push({ title: clampText(item?.title || 'Unknown item', 100), reason: 'Not a single YouTube video URL' });
        continue;
      }
      if (seen.has(parsed.videoId)) {
        skipped.push({ title: clampText(item?.title || parsed.videoId, 100), reason: 'Duplicate in batch' });
        continue;
      }
      seen.add(parsed.videoId);

      const mode = item?.mode === 'audio' ? 'audio' : 'video';
      const audioFormat = item?.audioFormat === 'mp3' ? 'mp3' : 'm4a';
      const height = Number(item?.height) || 0;
      if (mode === 'video' && height && !VIDEO_HEIGHTS.includes(height)) {
        skipped.push({ title: clampText(item?.title || parsed.videoId, 100), reason: 'Unsupported quality preset' });
        continue;
      }
      if (this.#activeQueueCount() + prepared.length >= config.maxQueueSize) break;

      prepared.push({
        url: `https://www.youtube.com/watch?v=${parsed.videoId}`,
        videoId: parsed.videoId,
        title: clampText(item?.title || 'YouTube video', 300),
        channel: clampText(item?.channel || '', 200),
        thumbnailUrl: parseAllowedImageUrl(item?.thumbnailUrl) ? item.thumbnailUrl : null,
        duration: Number(item?.duration) || null,
        mode,
        audioFormat: mode === 'audio' ? audioFormat : null,
        genericHeight: mode === 'video' ? height : 0,
        qualityLabel: mode === 'audio'
          ? (audioFormat === 'mp3' ? 'MP3 · V0 VBR' : 'M4A audio')
          : (height ? `Up to ${height}p · MP4` : 'Best available · MP4'),
        width: null,
        height: mode === 'video' ? (height || null) : null,
        fps: null,
        formatId: null,
        audioFormatId: null,
        hasAudio: false,
        estimatedBytes: null,
        group,
        accessId
      });
    }

    if (prepared.length === 0) {
      throw new DownloadError(skipped[0]?.reason || 'No valid videos were selected.', { statusCode: 400 });
    }

    this.#assertCapacity(prepared.length);
    const jobs = prepared.map((item) => this.#makeJob(item));
    for (const job of jobs) this.#enqueue(job, { persist: false });
    this.#persistSoon();
    return {
      jobs: jobs.map((job) => this.publicJob(job)),
      skipped
    };
  }

  #makeJob(input) {
    const id = randomId(12);
    const now = Date.now();
    return {
      id,
      videoId: input.videoId || null,
      url: input.url,
      title: clampText(input.title || 'YouTube video', 300),
      channel: clampText(input.channel || '', 200),
      thumbnailUrl: input.thumbnailUrl || null,
      duration: Number(input.duration) || null,
      mode: input.mode === 'audio' ? 'audio' : 'video',
      qualityLabel: clampText(input.qualityLabel || 'Best available', 80),
      width: Number(input.width) || null,
      height: Number(input.height) || null,
      fps: Number(input.fps) || null,
      container: input.mode === 'audio' ? null : 'mp4',
      audioFormat: input.mode === 'audio' ? (input.audioFormat === 'mp3' ? 'mp3' : 'm4a') : null,
      formatId: input.formatId || null,
      audioFormatId: input.audioFormatId || null,
      hasAudio: Boolean(input.hasAudio),
      genericHeight: Number(input.genericHeight) || 0,
      groupId: input.group?.id ? String(input.group.id).slice(0, 80) : null,
      groupName: clampText(input.group?.name || '', 120),
      status: 'queued',
      phase: 'Queued',
      progress: 0,
      speedBps: null,
      etaSeconds: null,
      downloadedBytes: null,
      totalBytes: null,
      estimatedBytes: Number(input.estimatedBytes) || null,
      fileSize: null,
      fileName: null,
      filePath: null,
      tempDir: path.join(config.downloadsDir, id),
      error: null,
      attempts: 0,
      createdAt: now,
      startedAt: null,
      finishedAt: null,
      updatedAt: now,
      filePathHint: null,
      accessId: typeof input.accessId === 'string' && input.accessId.length <= 128 ? input.accessId : null,
      pauseRequested: false,
      cancelRequested: false,
      abortController: null,
      running: false
    };
  }

  #assertCapacity(extra = 1) {
    if (this.#activeQueueCount() + extra > config.maxQueueSize) {
      throw new DownloadError('The download queue is full. Wait for existing jobs to finish.', { statusCode: 503 });
    }
  }

  #activeQueueCount() {
    let count = 0;
    for (const job of this.jobs.values()) {
      if (!FINAL_STATUSES.has(job.status)) count += 1;
    }
    return count;
  }

  #enqueue(job, { persist = true } = {}) {
    this.jobs.set(job.id, job);
    if (persist) this.#persistSoon();
    this.pump();
  }

  pump() {
    if (!this.initialized || this.pumping || this.shuttingDown) return;
    this.pumping = true;
    try {
      while (this.active < config.maxConcurrentDownloads) {
        const next = [...this.jobs.values()]
          .filter((job) => job.status === 'queued' && !job.running)
          .sort((a, b) => a.createdAt - b.createdAt)[0];
        if (!next) break;
        next.running = true;
        this.active += 1;
        next.status = 'downloading';
        next.phase = 'Starting engine';
        next.startedAt = Date.now();
        next.updatedAt = Date.now();
        this.#persistSoon();
        this.#runJob(next)
          .catch((error) => {
            next.error = error.message;
          })
          .finally(() => {
            next.running = false;
            this.active = Math.max(0, this.active - 1);
            this.#persistSoon();
            this.pump();
          });
      }
    } finally {
      this.pumping = false;
    }
  }

  async #runJob(job) {
    const controller = new AbortController();
    job.abortController = controller;
    job.cancelRequested = false;
    job.pauseRequested = false;
    job.error = null;
    job.attempts += 1;
    job.progress = 0;
    job.downloadedBytes = null;
    job.totalBytes = null;
    job.speedBps = null;
    job.etaSeconds = null;
    job.updatedAt = Date.now();

    try {
      const engines = await getEngineStatus();
      if (!engines.ytDlp.available) {
        throw new DownloadError('yt-dlp is not available on the server. Check YTDLP_PATH or reinstall dependencies.', { statusCode: 503 });
      }
      if (job.mode === 'audio' && !engines.ffmpeg.available) {
        throw new DownloadError('FFmpeg is required for audio extraction but was not found. Check FFMPEG_PATH.', { statusCode: 503 });
      }
      await this.#ensureFreeSpace();
      await fs.mkdir(job.tempDir, { recursive: true });
      if (job.status === 'paused' || job.status === 'canceled') return;

      const args = this.#buildArgs(job);
      let destinationCount = 0;

      const { stdout } = await runYtDlp(args, {
        timeoutMs: config.downloadTimeoutMs,
        signal: controller.signal,
        cookies: job.accessId ? accessStore.getCookies(job.accessId) : '',
        onLine: (line) => this.#handleLine(job, line, () => { destinationCount += 1; return destinationCount; })
      });

      if (job.status === 'paused' || job.cancelRequested || controller.signal.aborted) return;

      const finalPath = await this.#resolveOutputFile(job);
      if (!finalPath) {
        throw new DownloadError('The download finished but no output file was found. Retry the job.', { statusCode: 502 });
      }
      const stat = await fs.stat(finalPath);
      if (!stat.isFile() || stat.size === 0) {
        throw new DownloadError('The downloaded file is empty. Retry the job.', { statusCode: 502 });
      }

      const ext = path.extname(finalPath).replace(/^\./, '') || (job.mode === 'audio' ? (job.audioFormat || 'm4a') : 'mp4');
      const suffix = job.videoId ? ` [${job.videoId}]` : '';
      job.filePath = finalPath;
      job.fileSize = stat.size;
      job.fileName = sanitizeFilename(`${job.title}${suffix}`, 'apex-youtube', ext);
      job.progress = 100;
      job.status = 'completed';
      job.phase = 'Finished';
      job.speedBps = null;
      job.etaSeconds = null;
      job.downloadedBytes = stat.size;
      job.totalBytes = stat.size;
      job.finishedAt = Date.now();
      job.updatedAt = Date.now();
      await this.#removeTempLeftovers(job);
      this.#persistSoon(true);
    } catch (error) {
      const aborted = error.code === 'ABORTED' || controller.signal.aborted;
      if (job.cancelRequested) {
        job.status = 'canceled';
        job.phase = 'Canceled';
        job.error = 'Canceled by request.';
        job.progress = 0;
        job.finishedAt = Date.now();
        await fs.rm(job.tempDir, { recursive: true, force: true }).catch(() => {});
      } else if (job.pauseRequested || (aborted && !this.shuttingDown)) {
        job.status = 'paused';
        job.phase = 'Paused';
        job.error = null;
        job.speedBps = null;
        job.etaSeconds = null;
        job.finishedAt = null;
      } else if (aborted && this.shuttingDown) {
        job.status = 'paused';
        job.phase = 'Paused during shutdown';
        job.error = 'The server stopped. Resume to continue.';
      } else {
        job.status = 'failed';
        job.phase = 'Failed';
        job.error = friendlyYtDlpError(error.stderr || '', error.message || 'Download failed.');
        job.finishedAt = Date.now();
      }
      job.updatedAt = Date.now();
      this.#persistSoon(true);
    } finally {
      job.abortController = null;
      job.speedBps = null;
      job.etaSeconds = null;
    }
  }

  #handleLine(job, line, bumpDestination) {
    if (line.startsWith('APEX_FILE:')) {
      const hinted = line.slice('APEX_FILE:'.length).trim();
      if (hinted) {
        const resolved = path.resolve(hinted);
        if (resolved.startsWith(path.resolve(job.tempDir) + path.sep)) {
          job.filePathHint = resolved;
        }
      }
      return;
    }
    if (job.status === 'paused' || job.cancelRequested) return;

    if (/^\[download\]\s+Destination:/i.test(line)) {
      const count = bumpDestination();
      job.phase = count > 1 ? 'Downloading audio' : 'Downloading media';
      job.progress = 0;
      job.updatedAt = Date.now();
      return;
    }

    if (/^\[(Merger|ExtractAudio|VideoConvertor|FixupM4a|Metadata)\]/i.test(line) || /Merging formats|Extracting audio|Converting/i.test(line)) {
      job.status = 'merging';
      job.phase = /Merging/i.test(line) ? 'Merging streams' : 'Processing audio';
      job.progress = Math.max(job.progress, 99);
      job.speedBps = null;
      job.etaSeconds = null;
      job.updatedAt = Date.now();
      return;
    }

    if (!line.startsWith('[download]')) return;
    const progressMatch = line.match(/(\d+(?:\.\d+)?)%/);
    if (!progressMatch) return;
    const progress = Number.parseFloat(progressMatch[1]);
    if (!Number.isFinite(progress)) return;

    job.status = 'downloading';
    job.progress = Math.max(0, Math.min(99.5, progress));
    job.phase = job.progress >= 100 ? 'Finalizing' : (job.phase === 'Starting engine' ? 'Downloading media' : job.phase);

    const totalMatch = line.match(/\bof\s+~?\s*([\d.]+\s*[KMGT]iB)/i);
    if (totalMatch) job.totalBytes = parseByteSize(totalMatch[1]);
    const speedMatch = line.match(/\bat\s+([\d.]+\s*[KMGT]iB\/s)/i);
    if (speedMatch) job.speedBps = parseByteSize(speedMatch[1]);
    const etaMatch = line.match(/\bETA\s+(\d+(?::\d+){1,2})/i);
    if (etaMatch) job.etaSeconds = parseEta(etaMatch[1]);
    const downloadedMatch = line.match(/^\s*\[download\]\s+([\d.]+\s*[KMGT]iB)\s+of/i);
    if (downloadedMatch) job.downloadedBytes = parseByteSize(downloadedMatch[1]);
    job.updatedAt = Date.now();
  }

  #buildArgs(job) {
    const args = [
      '--no-playlist',
      '--newline',
      '--no-colors',
      '--no-warnings',
      '--progress',
      '--continue',
      '--socket-timeout', '20',
      '--retries', '5',
      '--fragment-retries', '5',
      '--concurrent-fragments', '4',
      '--ffmpeg-location', config.ffmpegPath,
      '--cache-dir', path.join(config.dataDir, 'yt-dlp-cache'),
      '--output', path.join(job.tempDir, `${job.id}.%(ext)s`),
      '--print', 'after_move:APEX_FILE:%(filepath)s'
    ];

    if (job.mode === 'audio') {
      args.push('-f', job.formatId ? `${job.formatId}/ba/b` : 'ba[ext=m4a]/ba/b');
      if (job.audioFormat === 'mp3') {
        args.push('-x', '--audio-format', 'mp3', '--audio-quality', '0');
      } else {
        args.push('-x', '--audio-format', 'm4a', '--audio-quality', '0');
      }
    } else {
      let selector;
      if (job.formatId) {
        selector = `${job.formatId}+${job.audioFormatId || 'ba'}/${job.formatId}/bv*+ba/b`;
      } else if (job.genericHeight) {
        const height = Math.min(4320, Math.max(144, Number(job.genericHeight) || 1080));
        selector = `bv*[height<=${height}]+ba/b`;
      } else {
        selector = 'bv*+ba/b';
      }
      args.push('-f', selector, '--merge-output-format', 'mp4');
    }

    args.push('--', job.url);
    return args;
  }

  async #resolveOutputFile(job) {
    if (job.filePathHint) {
      try {
        const stat = await fs.stat(job.filePathHint);
        if (stat.isFile()) return job.filePathHint;
      } catch {}
    }
    try {
      const entries = await fs.readdir(job.tempDir);
      const candidates = [];
      for (const name of entries) {
        if (!name.startsWith(job.id)) continue;
        if (/\.(part|ytdl|temp)$/i.test(name)) continue;
        const full = path.join(job.tempDir, name);
        try {
          const stat = await fs.stat(full);
          if (stat.isFile()) candidates.push({ full, size: stat.size });
        } catch {}
      }
      candidates.sort((a, b) => b.size - a.size);
      return candidates[0]?.full || null;
    } catch {
      return null;
    }
  }

  async #removeTempLeftovers(job) {
    try {
      const entries = await fs.readdir(job.tempDir);
      for (const name of entries) {
        const full = path.join(job.tempDir, name);
        if (full === job.filePath) continue;
        if (/\.(part|ytdl|temp)$/i.test(name) || /^\./.test(name)) {
          await fs.rm(full, { force: true }).catch(() => {});
        }
      }
    } catch {}
  }

  async #ensureFreeSpace() {
    if (config.minFreeDiskMb <= 0) return;
    try {
      const stat = await fs.statfs(config.downloadsDir);
      const freeMb = (stat.bavail * stat.bsize) / (1024 * 1024);
      if (Number.isFinite(freeMb) && freeMb < config.minFreeDiskMb) {
        throw new DownloadError(`The server has less than ${config.minFreeDiskMb} MB of free disk space.`, { statusCode: 507 });
      }
    } catch (error) {
      if (error instanceof DownloadError) throw error;
    }
  }

  pause(id) {
    const job = this.jobs.get(String(id || ''));
    if (!job) throw new DownloadError('Download not found.', { statusCode: 404 });
    if (job.status === 'queued') {
      job.status = 'paused';
      job.phase = 'Paused';
      job.pauseRequested = true;
      job.updatedAt = Date.now();
      this.#persistSoon(true);
      return this.publicJob(job);
    }
    if (job.status === 'downloading') {
      job.pauseRequested = true;
      job.phase = 'Pausing…';
      job.abortController?.abort();
      job.updatedAt = Date.now();
      return this.publicJob(job);
    }
    if (job.status === 'merging') {
      throw new DownloadError('Merging cannot be paused. Let it finish, or cancel the job.', { statusCode: 409 });
    }
    throw new DownloadError('Only queued or downloading jobs can be paused.', { statusCode: 409 });
  }

  resume(id) {
    const job = this.jobs.get(String(id || ''));
    if (!job) throw new DownloadError('Download not found.', { statusCode: 404 });
    if (job.status !== 'paused') {
      throw new DownloadError('This job is not paused.', { statusCode: 409 });
    }
    this.#assertCapacity(0);
    job.status = 'queued';
    job.phase = 'Queued';
    job.error = null;
    job.pauseRequested = false;
    job.cancelRequested = false;
    job.progress = Math.min(job.progress, 99);
    job.updatedAt = Date.now();
    this.#persistSoon(true);
    this.pump();
    return this.publicJob(job);
  }

  async cancel(id) {
    const job = this.jobs.get(String(id || ''));
    if (!job) throw new DownloadError('Download not found.', { statusCode: 404 });
    if (job.status === 'completed') {
      throw new DownloadError('Completed files can be removed, not canceled.', { statusCode: 409 });
    }
    if (job.status === 'failed' || job.status === 'canceled') {
      throw new DownloadError('This job is already stopped.', { statusCode: 409 });
    }
    job.cancelRequested = true;
    job.pauseRequested = false;
    if (job.abortController) {
      job.phase = 'Canceling…';
      job.abortController.abort();
    } else {
      job.status = 'canceled';
      job.phase = 'Canceled';
      job.error = 'Canceled by request.';
      job.finishedAt = Date.now();
      await fs.rm(job.tempDir, { recursive: true, force: true }).catch(() => {});
    }
    job.updatedAt = Date.now();
    this.#persistSoon(true);
    return this.publicJob(job);
  }

  retry(id) {
    const job = this.jobs.get(String(id || ''));
    if (!job) throw new DownloadError('Download not found.', { statusCode: 404 });
    if (job.status !== 'failed' && job.status !== 'canceled') {
      throw new DownloadError('Only failed or canceled jobs can be retried.', { statusCode: 409 });
    }
    this.#assertCapacity(0);
    if (job.status === 'canceled') {
      job.tempDir = path.join(config.downloadsDir, job.id);
    }
    job.status = 'queued';
    job.phase = 'Queued for retry';
    job.error = null;
    job.progress = 0;
    job.speedBps = null;
    job.etaSeconds = null;
    job.estimatedBytes = job.fileSize || job.estimatedBytes;
    job.filePath = null;
    job.fileSize = null;
    job.fileName = null;
    job.finishedAt = null;
    job.pauseRequested = false;
    job.cancelRequested = false;
    job.updatedAt = Date.now();
    this.#persistSoon(true);
    this.pump();
    return this.publicJob(job);
  }

  async remove(id) {
    const job = this.jobs.get(String(id || ''));
    if (!job) throw new DownloadError('Download not found.', { statusCode: 404 });
    if (job.status === 'downloading' || job.status === 'merging') {
      job.cancelRequested = true;
      job.abortController?.abort();
    }
    await fs.rm(job.tempDir, { recursive: true, force: true }).catch(() => {});
    this.jobs.delete(job.id);
    this.#persistSoon(true);
    return { removed: true, id: job.id };
  }

  /**
   * Applies cancel/retry/remove to several jobs. `all` targets every eligible
   * job; otherwise only the supplied IDs are considered. Individual failures
   * are reported instead of aborting the whole operation.
   *
   * @param {{ action?: string, ids?: string[], all?: boolean }} input
   */
  async bulkAction({ action = '', ids = [], all = false } = {}) {
    const validActions = new Set(['cancel', 'retry', 'remove']);
    if (!validActions.has(action)) {
      throw new DownloadError('Unsupported bulk action.', { statusCode: 400, code: 'BAD_BULK_ACTION' });
    }
    const requestedIds = [...new Set(
      (Array.isArray(ids) ? ids : [])
        .map((id) => String(id || '').trim())
        .filter((id) => /^[a-f0-9]{16,32}$/i.test(id))
    )].slice(0, 500);
    if (!all && requestedIds.length === 0) {
      throw new DownloadError('Select at least one download.', { statusCode: 400, code: 'NO_JOBS_SELECTED' });
    }

    const eligible = (job) => {
      if (action === 'cancel') {
        return job.status === 'queued' || job.status === 'downloading' || job.status === 'merging' || job.status === 'paused';
      }
      if (action === 'retry') return job.status === 'failed' || job.status === 'canceled';
      return true;
    };

    const targets = (all ? [...this.jobs.values()] : requestedIds.map((id) => this.jobs.get(id)).filter(Boolean))
      .filter(Boolean)
      .filter(eligible);
    const skipped = (all ? [] : requestedIds)
      .filter((id) => {
        const job = this.jobs.get(id);
        return !job || !eligible(job);
      });
    const failures = [];
    const affected = [];

    for (const job of targets) {
      try {
        if (action === 'cancel') {
          await this.cancel(job.id);
        } else if (action === 'retry') {
          this.retry(job.id);
        } else {
          await this.remove(job.id);
        }
        affected.push(job.id);
      } catch (error) {
        failures.push({ id: job.id, error: error.message || 'Action failed.' });
      }
    }

    return {
      action,
      requested: all ? targets.length + skipped.length : requestedIds.length,
      affected: affected.length,
      skipped: skipped.length,
      failed: failures.length,
      failures,
      jobs: affected.map((id) => {
        const job = this.jobs.get(id);
        return job ? this.publicJob(job) : null;
      }).filter(Boolean)
    };
  }

  getJobFile(id) {
    const job = this.jobs.get(String(id || ''));
    if (!job || job.status !== 'completed' || !job.filePath) return null;
    if (!fsSync.existsSync(job.filePath)) return null;
    return {
      job,
      path: job.filePath,
      fileName: job.fileName || path.basename(job.filePath),
      size: fsSync.statSync(job.filePath).size,
      contentType: job.mode === 'audio' ? 'audio/mpeg' : 'video/mp4'
    };
  }

  getZipFiles(ids = []) {
    const unique = [...new Set((Array.isArray(ids) ? ids : []).map(String))].slice(0, config.maxZipItems);
    if (unique.length === 0) throw new DownloadError('Select at least one completed download.', { statusCode: 400 });
    const files = [];
    let bytes = 0;
    for (const id of unique) {
      const job = this.jobs.get(id);
      if (!job) throw new DownloadError(`Download ${id} was not found.`, { statusCode: 404 });
      if (job.status !== 'completed' || !job.filePath) {
        throw new DownloadError(`“${job.title}” is not finished yet.`, { statusCode: 409 });
      }
      if (!fsSync.existsSync(job.filePath)) {
        throw new DownloadError(`“${job.title}” is no longer on disk.`, { statusCode: 410 });
      }
      const stat = fsSync.statSync(job.filePath);
      bytes += stat.size;
      if (bytes > config.maxZipBytes) {
        throw new DownloadError('The selected files exceed the ZIP size limit. Choose fewer downloads.', { statusCode: 413 });
      }
      files.push({ path: job.filePath, name: job.fileName || path.basename(job.filePath), job });
    }
    return files;
  }

  async #cleanupExpired() {
    const now = Date.now();
    let changed = false;
    for (const job of [...this.jobs.values()]) {
      if (job.status === 'downloading' || job.status === 'merging') continue;
      const reference = job.finishedAt || job.createdAt;
      if (now - reference <= config.retentionMs) continue;
      this.jobs.delete(job.id);
      await fs.rm(job.tempDir, { recursive: true, force: true }).catch(() => {});
      changed = true;
    }

    // Remove orphan directories left by jobs whose metadata vanished.
    try {
      const dirs = await fs.readdir(config.downloadsDir, { withFileTypes: true });
      for (const entry of dirs) {
        if (!entry.isDirectory()) continue;
        if (this.jobs.has(entry.name)) continue;
        const full = path.join(config.downloadsDir, entry.name);
        const stat = await fs.stat(full).catch(() => null);
        if (stat && now - stat.mtimeMs > config.retentionMs) {
          await fs.rm(full, { recursive: true, force: true }).catch(() => {});
        }
      }
    } catch {}

    if (changed) await this.#persistSoon(true);
  }

  #persistSoon(immediate = false) {
    if (this.persistTimer) return;
    if (immediate) {
      this.#persist().catch(() => {});
      return;
    }
    this.persistTimer = setTimeout(() => {
      this.persistTimer = null;
      this.#persist().catch(() => {});
    }, 400);
    this.persistTimer.unref?.();
  }

  async #persist() {
    if (!this.initialized && this.jobs.size === 0) return;
    const payload = {
      version: 1,
      savedAt: Date.now(),
      jobs: [...this.jobs.values()].map((job) => ({
        id: job.id,
        videoId: job.videoId,
        url: job.url,
        title: job.title,
        channel: job.channel,
        thumbnailUrl: job.thumbnailUrl,
        duration: job.duration,
        mode: job.mode,
        qualityLabel: job.qualityLabel,
        width: job.width,
        height: job.height,
        fps: job.fps,
        formatId: job.formatId,
        audioFormatId: job.audioFormatId,
        hasAudio: job.hasAudio,
        genericHeight: job.genericHeight,
        audioFormat: job.audioFormat,
        groupId: job.groupId,
        groupName: job.groupName,
        status: job.status,
        phase: job.phase,
        progress: job.progress,
        estimatedBytes: job.estimatedBytes,
        fileSize: job.fileSize,
        fileName: job.fileName,
        filePath: job.filePath,
        error: job.error,
        attempts: job.attempts,
        createdAt: job.createdAt,
        finishedAt: job.finishedAt,
        updatedAt: job.updatedAt
      }))
    };
    const tmp = `${config.jobsFile}.tmp`;
    await fs.writeFile(tmp, JSON.stringify(payload), 'utf8');
    try {
      await fs.rename(tmp, config.jobsFile);
    } catch {
      await fs.rm(config.jobsFile, { force: true }).catch(() => {});
      await fs.rename(tmp, config.jobsFile).catch(() => {});
    }
  }

  async shutdown() {
    this.shuttingDown = true;
    if (this.cleanupTimer) clearInterval(this.cleanupTimer);
    if (this.persistTimer) clearTimeout(this.persistTimer);
    for (const job of this.jobs.values()) {
      if (job.abortController) {
        job.pauseRequested = true;
        job.abortController.abort();
      }
    }
    await new Promise((resolve) => setTimeout(resolve, 250));
    await this.#persist().catch(() => {});
  }

  stats() {
    return {
      counts: this.counts(),
      active: this.active,
      maxConcurrent: config.maxConcurrentDownloads,
      maxQueue: config.maxQueueSize,
      retentionMinutes: Math.round(config.retentionMs / 60_000)
    };
  }
}

function parseEta(text) {
  const parts = String(text || '').split(':').map(Number).filter(Number.isFinite);
  if (!parts.length) return null;
  if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2];
  if (parts.length === 2) return parts[0] * 60 + parts[1];
  return parts[0];
}
