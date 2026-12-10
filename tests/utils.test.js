import test from 'node:test';
import assert from 'node:assert/strict';

import {
  clampText,
  contentDisposition,
  formatBytes,
  friendlyYtDlpError,
  mimeForFilename,
  parseByteSize,
  randomId,
  sanitizeFilename
} from '../src/lib/utils.js';

test('sanitizeFilename removes paths, control characters, and reserved names', () => {
  assert.equal(sanitizeFilename('My: Video / Part 1?.mp4'), 'My Video Part 1 .mp4');
  assert.equal(sanitizeFilename('../../etc/passwd'), 'etc passwd');
  assert.equal(sanitizeFilename('CON'), 'CON file');
  assert.equal(sanitizeFilename('con.txt'), 'con.txt file');
  assert.equal(sanitizeFilename('   '), 'apex-youtube');
  assert.equal(sanitizeFilename('...'), 'apex-youtube');
  assert.equal(sanitizeFilename('name...'), 'name');
  assert.equal(sanitizeFilename('video', 'fallback', 'mp4'), 'video.mp4');
  assert.equal(sanitizeFilename('video', 'fallback', '.MP4'), 'video.MP4');
  assert.equal(sanitizeFilename('a'.repeat(300), 'fallback').length, 110);
  assert.equal(sanitizeFilename('bad\u0000\u001fname'), 'bad name');
});

test('contentDisposition provides an ASCII fallback and RFC 5987 filename', () => {
  const header = contentDisposition('attachment', 'Café ☕.mp4');
  assert.match(header, /^attachment; filename="Caf_ _\.mp4"; filename\*=UTF-8''Caf%C3%A9%20%E2%98%95\.mp4$/);
  assert.match(contentDisposition('inline', 'plain.zip'), /^inline; filename="plain.zip"/);
});

test('parseByteSize understands yt-dlp size strings', () => {
  assert.equal(parseByteSize('10.00MiB'), 10485760);
  assert.equal(parseByteSize('~ 1.5GiB'), Math.round(1.5 * 1024 ** 3));
  assert.equal(parseByteSize('512KiB'), 524288);
  assert.equal(parseByteSize('900 B'), 900);
  assert.equal(parseByteSize('unknown'), null);
  assert.equal(parseByteSize(''), null);
});

test('formatBytes renders human sizes', () => {
  assert.equal(formatBytes(0), '0 B');
  assert.equal(formatBytes(1023), '1023 B');
  assert.equal(formatBytes(1024), '1.00 KB');
  assert.equal(formatBytes(10 * 1024), '10.0 KB');
  assert.equal(formatBytes(1024 ** 3), '1.00 GB');
  assert.equal(formatBytes(-1), null);
  assert.equal(formatBytes(undefined), null);
});

test('mimeForFilename covers download types', () => {
  assert.equal(mimeForFilename('clip.MP4'), 'video/mp4');
  assert.equal(mimeForFilename('song.m4a'), 'audio/mp4');
  assert.equal(mimeForFilename('song.mp3'), 'audio/mpeg');
  assert.equal(mimeForFilename('bundle.zip'), 'application/zip');
  assert.equal(mimeForFilename('x.unknown'), 'application/octet-stream');
  assert.equal(mimeForFilename(''), 'application/octet-stream');
});

test('friendlyYtDlpError maps common failures to plain language', () => {
  assert.match(
    friendlyYtDlpError('ERROR: Private video. Sign in if you have been granted access'),
    /private, members-only, or requires a signed-in account/
  );
  assert.match(friendlyYtDlpError('ERROR: This video is age-restricted'), /does not bypass age gates/);
  assert.match(friendlyYtDlpError('ERROR: Video unavailable'), /unavailable, removed, or region-blocked/);
  assert.match(friendlyYtDlpError('ERROR: HTTP Error 403: Forbidden'), /HTTP 403/);
  assert.match(friendlyYtDlpError('ERROR: No space left on device'), /out of disk space/);
  assert.equal(friendlyYtDlpError('', 'fallback message'), 'fallback message');
  assert.match(friendlyYtDlpError('ERROR: something unexpected happened'), /something unexpected happened/);
});

test('clampText trims without leaving a dangling surrogate', () => {
  assert.equal(clampText('hello', 10), 'hello');
  assert.equal(clampText('hello world', 5), 'hello…');
  assert.equal(clampText('😀😀😀', 1), '…');
  assert.equal(clampText(null), '');
  assert.equal(clampText(42), '');
});

test('randomId returns the requested number of hex bytes', () => {
  const id = randomId(8);
  assert.match(id, /^[a-f0-9]{16}$/);
  assert.notEqual(randomId(8), randomId(8));
});
