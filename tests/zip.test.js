import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { once } from 'node:events';

import { cleanArchiveName, crc32, streamZipFiles } from '../src/lib/zip.js';

function readZipEntries(buffer) {
  const eocdSignature = Buffer.from([0x50, 0x4b, 0x05, 0x06]);
  const eocd = buffer.lastIndexOf(eocdSignature);
  assert.notEqual(eocd, -1, 'missing end of central directory');
  assert.equal(buffer.readUInt16LE(eocd + 4), 0, 'multi-disk ZIPs are unsupported');
  const count = buffer.readUInt16LE(eocd + 10);
  const centralSize = buffer.readUInt32LE(eocd + 12);
  const centralOffset = buffer.readUInt32LE(eocd + 16);
  assert.ok(centralOffset + centralSize <= eocd);

  const entries = [];
  let pointer = centralOffset;
  for (let index = 0; index < count; index += 1) {
    assert.equal(buffer.readUInt32LE(pointer), 0x02014b50, 'bad central directory signature');
    const flags = buffer.readUInt16LE(pointer + 8);
    const method = buffer.readUInt16LE(pointer + 10);
    const crc = buffer.readUInt32LE(pointer + 16);
    const compressedSize = buffer.readUInt32LE(pointer + 20);
    const size = buffer.readUInt32LE(pointer + 24);
    const nameLength = buffer.readUInt16LE(pointer + 28);
    const extraLength = buffer.readUInt16LE(pointer + 30);
    const commentLength = buffer.readUInt16LE(pointer + 32);
    const localOffset = buffer.readUInt32LE(pointer + 42);
    const name = buffer.subarray(pointer + 46, pointer + 46 + nameLength).toString('utf8');

    assert.equal(buffer.readUInt32LE(localOffset), 0x04034b50, 'bad local header signature');
    assert.equal(method, 0, 'archives are stored, not compressed');
    assert.equal(compressedSize, size);
    assert.ok(flags & 0x0800, 'names must be flagged UTF-8');

    const localNameLength = buffer.readUInt16LE(localOffset + 26);
    const localExtraLength = buffer.readUInt16LE(localOffset + 28);
    const dataStart = localOffset + 30 + localNameLength + localExtraLength;
    const data = buffer.subarray(dataStart, dataStart + size);
    assert.equal(crc32(data), crc, `CRC mismatch for ${name}`);

    entries.push({ name, data: data.toString('utf8') });
    pointer += 46 + nameLength + extraLength + commentLength;
  }
  assert.equal(pointer, centralOffset + centralSize);
  return entries;
}

async function startZipServer(files, archiveName) {
  const server = http.createServer(async (_req, res) => {
    try {
      await streamZipFiles(res, files, { archiveName });
    } catch {
      if (!res.headersSent) res.writeHead(500);
      if (!res.writableEnded) res.end();
    }
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  return {
    server,
    baseUrl: `http://127.0.0.1:${server.address().port}`,
    async close() {
      const closed = once(server, 'close');
      server.closeAllConnections?.();
      server.close();
      await closed;
    }
  };
}

test('crc32 matches known vectors', () => {
  assert.equal(crc32(Buffer.from('')), 0);
  assert.equal(crc32(Buffer.from('123456789')), 0xcbf43926);
  assert.equal(crc32(Buffer.from('hello world')), 0x0d4a1185);
});

test('cleanArchiveName strips existing zip suffixes and sanitizes', () => {
  assert.equal(cleanArchiveName('My Playlist.zip'), 'My Playlist.zip');
  assert.equal(cleanArchiveName('a/b:c'), 'a b c.zip');
  assert.equal(cleanArchiveName(''), 'apex-downloads.zip');
});

test('streamZipFiles produces a valid stored ZIP with unique names', async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'apex-zip-test-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const first = path.join(dir, 'first.txt');
  const second = path.join(dir, 'second.txt');
  await fs.writeFile(first, 'alpha');
  await fs.writeFile(second, 'beta');

  const zip = await startZipServer([
    { path: first, name: 'Same Name.txt' },
    { path: second, name: 'Same Name.txt' }
  ], 'Test Archive');
  t.after(() => zip.close());

  const response = await fetch(`${zip.baseUrl}/archive.zip`);
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('content-type'), 'application/zip');
  assert.match(response.headers.get('content-disposition'), /^attachment; filename="Test Archive\.zip"/);

  const buffer = Buffer.from(await response.arrayBuffer());
  const entries = readZipEntries(buffer);
  assert.deepEqual(entries, [
    { name: 'Same Name.txt', data: 'alpha' },
    { name: 'Same Name (2).txt', data: 'beta' }
  ]);
});

test('streamZipFiles also writes a valid empty archive', async (t) => {
  const zip = await startZipServer([], 'Empty');
  t.after(() => zip.close());

  const response = await fetch(`${zip.baseUrl}/empty.zip`);
  assert.equal(response.status, 200);
  const buffer = Buffer.from(await response.arrayBuffer());
  assert.equal(buffer.length, 22);
  assert.deepEqual(readZipEntries(buffer), []);
});

test('streamZipFiles reports a missing source file instead of writing a broken entry', async (t) => {
  const zip = await startZipServer([
    { path: path.join(os.tmpdir(), 'apex-file-that-does-not-exist.txt'), name: 'missing.txt' }
  ], 'Broken');
  t.after(() => zip.close());

  const response = await fetch(`${zip.baseUrl}/broken.zip`);
  assert.equal(response.status, 500);
  assert.equal((await response.text()).length, 0);
});
