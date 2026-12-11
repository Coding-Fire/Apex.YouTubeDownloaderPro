import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { once } from 'node:events';

// Point the app at an isolated data directory before its modules load.
const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'apex-server-test-'));
process.env.DATA_DIR = dataDir;
const { createAppServer } = await import('../src/server.js');

const { server, downloads } = await createAppServer({ isDev: false });
server.listen(0, '127.0.0.1');
await once(server, 'listening');
const baseUrl = `http://127.0.0.1:${server.address().port}`;

after(async () => {
  const closed = once(server, 'close');
  server.closeAllConnections?.();
  server.close();
  await closed;
  await downloads.shutdown();
  await fs.rm(dataDir, { recursive: true, force: true });
});

test('health reports engines, queue, and ZIP limits', async () => {
  const response = await fetch(`${baseUrl}/api/health`);
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.equal(body.ok, true);
  assert.equal(body.app, 'Apex.YouTubeDownloaderPro');
  assert.match(body.node, /^v\d+\./);
  assert.ok(Number.isFinite(body.limits.maxZipBytes));
  assert.ok(body.limits.maxZipBytes > 3 * 1024 ** 3);
  assert.equal(body.limits.maxZipItems, 100);
  assert.ok(body.limits.channelAllMaxEntries >= 48);
  assert.ok(body.engines.ytDlp);
  assert.ok(body.engines.ffmpeg);
  assert.ok(body.queue);
  assert.ok(body.cache.video);
});

test('access endpoints isolate cookie profiles by browser token', async () => {
  const token = 'test_access_token_0123456789abcdef';
  const otherToken = 'test_access_token_other_0123456789';
  const headers = { 'X-Apex-Access': token };

  const initial = await fetch(`${baseUrl}/api/access`, { headers });
  assert.equal(initial.status, 200);
  const initialBody = await initial.json();
  assert.equal(initialBody.access.connected, false);

  const verifyWithoutProfile = await fetch(`${baseUrl}/api/access/verify`, {
    method: 'POST',
    headers
  });
  assert.equal(verifyWithoutProfile.status, 400);
  assert.equal((await verifyWithoutProfile.json()).code, 'NO_ACCESS_PROFILE');

  const missingToken = await fetch(`${baseUrl}/api/access`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ cookies: 'SID=abc' })
  });
  assert.equal(missingToken.status, 400);
  assert.equal((await missingToken.json()).code, 'MISSING_ACCESS_ID');

  const incomplete = await fetch(`${baseUrl}/api/access`, {
    method: 'POST',
    headers: { ...headers, 'Content-Type': 'application/json' },
    body: JSON.stringify({ cookies: 'not-a-cookie-pair' })
  });
  assert.equal(incomplete.status, 400);
  assert.equal((await incomplete.json()).code, 'BAD_COOKIE_HEADER');

  const connected = await fetch(`${baseUrl}/api/access`, {
    method: 'POST',
    headers: { ...headers, 'Content-Type': 'application/json' },
    body: JSON.stringify({ cookies: 'SID=abc; HSID=def; SSID=ghi; APISID=jkl; SAPISID=mno' })
  });
  assert.equal(connected.status, 200);
  const connectedBody = await connected.json();
  assert.equal(connectedBody.access.connected, true);
  assert.equal(connectedBody.access.cookieCount, 5);
  assert.equal(connectedBody.access.signInLikely, true);

  const isolated = await fetch(`${baseUrl}/api/access`, { headers: { 'X-Apex-Access': otherToken } });
  assert.equal(isolated.status, 200);
  assert.equal((await isolated.json()).access.connected, false);

  const disconnected = await fetch(`${baseUrl}/api/access`, { method: 'DELETE', headers });
  assert.equal(disconnected.status, 200);
  assert.equal((await disconnected.json()).access.connected, false);
});

test('access preflight allows the browser token header', async () => {
  const response = await fetch(`${baseUrl}/api/access`, {
    method: 'OPTIONS',
    headers: {
      Origin: 'https://apex-youtubedownloaderpro.vercel.app',
      'Access-Control-Request-Method': 'POST',
      'Access-Control-Request-Headers': 'content-type,x-apex-access'
    }
  });
  assert.equal(response.status, 204);
  assert.match(response.headers.get('access-control-allow-headers') || '', /X-Apex-Access/i);
});

test('serves the SPA shell with security headers', async () => {  const response = await fetch(`${baseUrl}/playlist`);
  assert.equal(response.status, 200);
  assert.match(response.headers.get('content-type'), /^text\/html/);
  assert.equal(response.headers.get('x-frame-options'), 'DENY');
  const csp = response.headers.get('content-security-policy');
  assert.match(csp, /default-src 'self'/);
  assert.match(csp, /script-src 'self'/);
  assert.match(csp, /object-src 'none'/);
  assert.match(csp, /frame-ancestors 'none'/);

  const html = await response.text();
  assert.match(html, /<!DOCTYPE html>/i);
  assert.match(html, /Apex\.YouTube/);
});

test('serves static assets with cache validators', async () => {
  const response = await fetch(`${baseUrl}/app.js`);
  assert.equal(response.status, 200);
  assert.match(response.headers.get('content-type'), /^application\/javascript/);
  assert.match(response.headers.get('cache-control'), /max-age=3600/);
  assert.ok(response.headers.get('etag'));
  const body = await response.text();
  assert.match(body, /apex_yt_settings_v1/);

  const cached = await fetch(`${baseUrl}/app.js`, {
    headers: { 'If-None-Match': response.headers.get('etag') }
  });
  assert.equal(cached.status, 304);
});

test('rejects invalid extraction URLs without calling yt-dlp', async () => {
  const response = await fetch(`${baseUrl}/api/extract`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ url: 'https://evil.example/watch?v=Lbnb_HZP9io' })
  });
  assert.equal(response.status, 400);
  const body = await response.json();
  assert.equal(body.code, 'INVALID_URL');
  assert.match(body.error, /valid YouTube/);
});

test('rejects bare RD mixes that have no seed watch page', async () => {
  const response = await fetch(`${baseUrl}/api/extract`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ url: 'https://www.youtube.com/playlist?list=RDuWoYIOcOpwU' })
  });
  assert.equal(response.status, 400);
  const body = await response.json();
  assert.equal(body.code, 'MIX_NEEDS_SEED');
  assert.match(body.error, /watch URL/);
});

test('rejects malformed JSON bodies', async () => {
  const response = await fetch(`${baseUrl}/api/extract`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: '{not json'
  });
  assert.equal(response.status, 400);
  const body = await response.json();
  assert.equal(body.code, 'BAD_JSON');
});

test('image proxy refuses non-YouTube hosts', async () => {
  const response = await fetch(`${baseUrl}/api/image?url=${encodeURIComponent('https://evil.example/a.jpg')}`);
  assert.equal(response.status, 400);
  assert.match(await response.text(), /Invalid or disallowed image URL/);
});

test('download endpoints reject empty or unknown ZIP selections', async () => {
  const empty = await fetch(`${baseUrl}/api/downloads/zip`);
  assert.equal(empty.status, 400);
  const emptyBody = await empty.json();
  assert.equal(emptyBody.code, 'DOWNLOAD_ERROR');
  assert.match(emptyBody.error, /at least one completed download/);

  const unknown = await fetch(`${baseUrl}/api/downloads/zip?ids=${'a'.repeat(20)}`);
  assert.equal(unknown.status, 404);
  const unknownBody = await unknown.json();
  assert.match(unknownBody.error, /was not found/);
});

test('serves brand logo, favicons, and the web manifest', async () => {
  const logo = await fetch(`${baseUrl}/${encodeURIComponent('Apex.YouTubeDownloaderPro Logo.jpeg')}`);
  assert.equal(logo.status, 200);
  assert.equal(logo.headers.get('content-type'), 'image/jpeg');
  assert.ok((await logo.arrayBuffer()).byteLength > 1024);

  const icon = await fetch(`${baseUrl}/favicon.ico`);
  assert.equal(icon.status, 200);
  assert.match(icon.headers.get('content-type'), /^image\/(x-icon|vnd\.microsoft\.icon)$/);
  assert.ok((await icon.arrayBuffer()).byteLength > 0);

  const manifest = await fetch(`${baseUrl}/favicon_io/site.webmanifest`);
  assert.equal(manifest.status, 200);
  assert.match(manifest.headers.get('content-type'), /^application\/manifest\+json/);
  const manifestBody = await manifest.json();
  assert.equal(manifestBody.short_name, 'Apex.YouTube');
  assert.match(manifestBody.icons[0].src, /^\/favicon_io\//);
});

test('download manager starts empty and exposes job state', async () => {
  const response = await fetch(`${baseUrl}/api/downloads`);
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.equal(body.ok, true);
  assert.deepEqual(body.jobs, []);
  assert.equal(body.stats.counts.all, 0);
  assert.equal(body.stats.counts.completed, 0);
});

test('bulk download actions validate input and report empty queues honestly', async () => {
  const badAction = await fetch(`${baseUrl}/api/downloads/bulk`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action: 'explode', all: true })
  });
  assert.equal(badAction.status, 400);
  assert.equal((await badAction.json()).code, 'BAD_BULK_ACTION');

  const none = await fetch(`${baseUrl}/api/downloads/bulk`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action: 'cancel' })
  });
  assert.equal(none.status, 400);
  assert.equal((await none.json()).code, 'NO_JOBS_SELECTED');

  const emptyAll = await fetch(`${baseUrl}/api/downloads/bulk`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action: 'cancel', all: true })
  });
  assert.equal(emptyAll.status, 200);
  const result = await emptyAll.json();
  assert.equal(result.ok, true);
  assert.equal(result.affected, 0);
  assert.equal(result.failed, 0);
});

test('unknown jobs and API routes return honest 404s', async () => {
  const job = await fetch(`${baseUrl}/api/downloads/${'b'.repeat(20)}`);
  assert.equal(job.status, 404);
  assert.equal((await job.json()).code, 'JOB_NOT_FOUND');

  const api = await fetch(`${baseUrl}/api/does-not-exist`);
  assert.equal(api.status, 404);
  assert.match((await api.json()).error, /API endpoint not found/);

  const page = await fetch(`${baseUrl}/does-not-exist`);
  assert.equal(page.status, 404);
  assert.match((await page.json()).error, /Page not found/);
});

test('non-GET requests to the SPA are refused', async () => {
  const response = await fetch(`${baseUrl}/manager`, { method: 'POST' });
  assert.equal(response.status, 405);
  assert.match((await response.json()).error, /Method not allowed/);
});

test('cache maintenance clears all extraction caches', async () => {
  const response = await fetch(`${baseUrl}/api/maintenance/cache`, { method: 'POST' });
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { ok: true, cleared: true });
});
