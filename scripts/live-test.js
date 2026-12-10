#!/usr/bin/env node
/**
 * Live checks against real YouTube. Requires network access and may fail when
 * YouTube changes its pages or when a fixture video is removed.
 *
 *   npm run test:live
 *   npm run test:live -- --download
 *
 * Without --download the script only extracts metadata. With --download it also
 * queues two short audio jobs, checks a Range file response and a ZIP archive,
 * then removes the test jobs.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { once } from 'node:events';

const RUN_DOWNLOAD = process.argv.includes('--download');

// Isolate queue state and test files from the real ./data directory.
const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'apex-live-test-'));
process.env.DATA_DIR = dataDir;

const { createAppServer } = await import('../src/server.js');

const FIXTURES = {
  video: 'https://www.youtube.com/watch?v=Lbnb_HZP9io',
  shorts: 'https://www.youtube.com/shorts/k5Z7sFwFF7Q',
  playlist: 'https://www.youtube.com/playlist?list=PL2aBZuCeDwlRaF6AIey7ulmW1X0SHI1mQ',
  channel: 'https://www.youtube.com/@NASA',
  mix: 'https://www.youtube.com/watch?v=-ZwgCqyp6reY&list=RDuWoYIOcOpwU&index=10'
};

const { server, downloads } = await createAppServer({ isDev: false });
server.listen(0, '127.0.0.1');
await once(server, 'listening');
const baseUrl = `http://127.0.0.1:${server.address().port}`;

const results = [];
let createdIds = [];

function line(label, detail = '') {
  console.log(`  ${label}${detail ? ` — ${detail}` : ''}`);
}

async function getJson(url, options = {}) {
  const response = await fetch(`${baseUrl}${url}`, {
    ...options,
    signal: AbortSignal.timeout(120_000)
  });
  const text = await response.text();
  let parsed;
  try {
    parsed = text ? JSON.parse(text) : {};
  } catch {
    parsed = { raw: text.slice(0, 400) };
  }
  if (!response.ok) {
    throw new Error(`HTTP ${response.status}: ${parsed.error || response.statusText}`);
  }
  return parsed;
}

async function postJson(url, body) {
  return getJson(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body)
  });
}

async function extract(url, extra = {}) {
  return postJson('/api/extract', { url, ...extra });
}

async function check(name, callback) {
  console.log(`\n▶ ${name}`);
  try {
    const detail = await callback();
    results.push({ name, ok: true });
    console.log(`  PASS${detail ? ` — ${detail}` : ''}`);
  } catch (error) {
    results.push({ name, ok: false, error });
    console.log(`  FAIL — ${error.message}`);
  }
}

async function waitForJobs(ids, timeoutMs = 240_000) {
  const deadline = Date.now() + timeoutMs;
  let last = [];
  while (Date.now() < deadline) {
    const payload = await getJson('/api/downloads');
    last = payload.jobs.filter((job) => ids.includes(job.id));
    if (
      last.length === ids.length
      && last.every((job) => ['completed', 'failed', 'canceled'].includes(job.status))
    ) {
      return last;
    }
    await new Promise((resolve) => setTimeout(resolve, 2000));
  }
  const states = last.map((job) => `${job.id}:${job.status}:${job.progress}%`).join(', ');
  throw new Error(`Timed out waiting for downloads (${states || 'no jobs seen'}).`);
}

try {
  console.log(`Apex.YouTubeDownloaderPro live checks at ${baseUrl}`);
  console.log(RUN_DOWNLOAD ? 'Download checks: ON' : 'Download checks: OFF (pass --download to enable)');

  await check('Engine health', async () => {
    const health = await getJson('/api/health?refresh=1');
    assert.equal(health.ok, true);
    assert.ok(health.engines.ytDlp.available, 'yt-dlp is unavailable');
    assert.ok(health.engines.ffmpeg.available, 'FFmpeg is unavailable');
    assert.ok(health.limits.maxZipBytes > 3 * 1024 ** 3, 'ZIP ceiling should be near 4 GB');
    return `yt-dlp ${health.engines.ytDlp.version || 'unknown'}, FFmpeg ${health.engines.ffmpeg.version || 'unknown'}, max ZIP ${(health.limits.maxZipBytes / 1024 ** 3).toFixed(2)} GB`;
  });

  await check('Video metadata and real formats', async () => {
    const payload = await extract(FIXTURES.video);
    assert.equal(payload.kind, 'video');
    const video = payload.data;
    assert.equal(video.id, 'Lbnb_HZP9io');
    assert.ok(video.title.length > 0, 'missing title');
    assert.ok(video.channel.name.length > 0, 'missing channel');
    assert.ok(video.formats.video.length > 0, 'no video formats');
    assert.ok(video.formats.audio.length > 0, 'no audio formats');
    assert.match(video.thumbnailUrl, /^https:\/\/i\.ytimg\.com\//);
    assert.ok(Number(video.formats.maxHeight) >= 360, 'no real video height');
    return `“${video.title}” by ${video.channel.name}, up to ${video.formats.maxQuality}`;
  });

  await check('Shorts metadata and vertical artwork', async () => {
    const payload = await extract(FIXTURES.shorts);
    assert.equal(payload.kind, 'shorts');
    const short = payload.data;
    assert.equal(short.id, 'k5Z7sFwFF7Q');
    assert.equal(short.isVertical, true);
    assert.match(short.thumbnailUrl, /oar2\.jpg|\/shorts\//);
    assert.ok(short.formats.video.length > 0, 'no Shorts formats');
    return `“${short.title}”, ${short.thumbnailWidth}×${short.thumbnailHeight} cover`;
  });

  await check('Playlist entries and owner', async () => {
    const payload = await extract(FIXTURES.playlist);
    assert.equal(payload.kind, 'playlist');
    const playlist = payload.data;
    assert.ok(playlist.entries.length > 0, 'no playlist entries');
    assert.ok(playlist.title.length > 0, 'missing title');
    assert.ok(playlist.channel.name.length > 0, 'missing owner');
    assert.ok(playlist.entries.every((entry) => entry.id || entry.available === false));
    return `“${playlist.title}”, ${playlist.entries.length} entries by ${playlist.channel.name}`;
  });

  await check('Channel videos, avatar, and counters', async () => {
    const payload = await extract(FIXTURES.channel, { tab: 'videos' });
    assert.equal(payload.kind, 'channel');
    const channel = payload.data;
    assert.ok(channel.title.length > 0, 'missing title');
    assert.ok(channel.entries.length > 0, 'no channel videos');
    assert.match(channel.url, /^https:\/\/www\.youtube\.com\//);
    return `“${channel.title}”, ${channel.entries.length} recent videos, avatar ${channel.avatarUrl ? 'yes' : 'unavailable'}`;
  });

  await check('Auto-generated YouTube Mix (RD…) panel', async () => {
    const payload = await extract(FIXTURES.mix);
    assert.equal(payload.kind, 'playlist');
    const mix = payload.data;
    assert.equal(mix.isMix, true);
    assert.ok(mix.entries.length >= 5, `only ${mix.entries.length} mix entries`);
    assert.ok(mix.entries.every((entry) => entry.id), 'mix entry missing an id');
    assert.match(mix.sourceUrl, /watch\?v=.+&list=RD/);
    return `“${mix.title}”, ${mix.entries.length} entries (seed v=${new URL(mix.sourceUrl).searchParams.get('v')})`;
  });

  if (RUN_DOWNLOAD) {
    await check('Queue, download, Range, and ZIP', async () => {
      const first = await postJson('/api/downloads', {
        url: FIXTURES.shorts,
        selection: { mode: 'audio', audioFormat: 'm4a' },
        group: { name: 'Apex live test' }
      });
      const second = await postJson('/api/downloads', {
        url: FIXTURES.shorts,
        selection: { mode: 'audio', audioFormat: 'mp3' },
        group: { name: 'Apex live test' }
      });
      createdIds = [first.job.id, second.job.id];
      line('Queued', createdIds.join(', '));

      const jobs = await waitForJobs(createdIds, 300_000);
      for (const job of jobs) {
        assert.equal(job.status, 'completed', `${job.id} ended as ${job.status}: ${job.error || job.phase}`);
        assert.ok(job.fileReady, `${job.id} has no file`);
        assert.ok(Number(job.fileSize) > 0, `${job.id} has no size`);
      }

      const fileResponse = await fetch(`${baseUrl}/api/downloads/${createdIds[0]}/file`, {
        headers: { Range: 'bytes=0-1023' },
        signal: AbortSignal.timeout(60_000)
      });
      assert.equal(fileResponse.status, 206, 'Range request was not honored');
      assert.match(fileResponse.headers.get('content-range') || '', /^bytes 0-1023\//);
      const rangeBytes = Buffer.from(await fileResponse.arrayBuffer());
      assert.equal(rangeBytes.length, 1024);

      const zipResponse = await fetch(
        `${baseUrl}/api/downloads/zip?ids=${encodeURIComponent(createdIds.join(','))}&name=Apex%20live%20test`,
        { signal: AbortSignal.timeout(120_000) }
      );
      assert.equal(zipResponse.status, 200);
      assert.match(zipResponse.headers.get('content-type') || '', /^application\/zip/);
      const zipBytes = Buffer.from(await zipResponse.arrayBuffer());
      assert.equal(zipBytes.subarray(0, 2).toString(), 'PK');

      return `${jobs.length} completed files, Range 206, ZIP ${(zipBytes.length / 1024 / 1024).toFixed(2)} MB`;
    });
  }
} finally {
  for (const id of createdIds) {
    await fetch(`${baseUrl}/api/downloads/${id}`, { method: 'DELETE' }).catch(() => {});
  }
  const closed = once(server, 'close');
  server.closeAllConnections?.();
  server.close();
  await closed;
  await downloads.shutdown().catch(() => {});
  await fs.rm(dataDir, { recursive: true, force: true }).catch(() => {});
}

console.log('\n──────── Live summary ────────');
for (const result of results) {
  console.log(`${result.ok ? 'PASS' : 'FAIL'}  ${result.name}`);
}
const failures = results.filter((result) => !result.ok);
if (failures.length) {
  console.error(`\n${failures.length} live check(s) failed.`);
  for (const failure of failures) {
    console.error(`\n${failure.name}:\n${failure.error?.stack || failure.error}`);
  }
  process.exitCode = 1;
} else {
  console.log(`\nAll ${results.length} live checks passed${RUN_DOWNLOAD ? ' (including real downloads)' : ''}.`);
}
