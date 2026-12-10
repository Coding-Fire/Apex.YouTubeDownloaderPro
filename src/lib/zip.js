import fs from 'node:fs';
import path from 'node:path';
import { contentDisposition, sanitizeFilename } from './utils.js';

const MAX_ZIP32_BYTES = 0xffffffff;

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[n] = c >>> 0;
  }
  return table;
})();

/**
 * @param {Buffer} buffer
 * @param {number} [seed]
 */
export function crc32(buffer, seed = 0) {
  let crc = (seed ^ 0xffffffff) >>> 0;
  for (let i = 0; i < buffer.length; i += 1) {
    crc = CRC_TABLE[(crc ^ buffer[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function dosDateTime(date = new Date()) {
  const year = Math.max(1980, date.getFullYear());
  const dosTime = ((date.getHours() & 0x1f) << 11) | ((date.getMinutes() & 0x3f) << 5) | ((Math.floor(date.getSeconds() / 2)) & 0x1f);
  const dosDate = (((year - 1980) & 0x7f) << 9) | (((date.getMonth() + 1) & 0x0f) << 5) | (date.getDate() & 0x1f);
  return { dosTime, dosDate };
}

function uniqueName(name, used) {
  let candidate = sanitizeFilename(name, 'download');
  if (!used.has(candidate.toLowerCase())) {
    used.add(candidate.toLowerCase());
    return candidate;
  }
  const ext = path.extname(candidate);
  const stem = candidate.slice(0, candidate.length - ext.length);
  let index = 2;
  while (used.has(`${stem} (${index})${ext}`.toLowerCase())) index += 1;
  candidate = `${stem} (${index})${ext}`;
  used.add(candidate.toLowerCase());
  return candidate;
}

/**
 * Streams a stored (uncompressed) ZIP archive to an HTTP response. Video and
 * audio files are already compressed, so storing avoids burning CPU.
 *
 * All files must exist before this is called. Uses data descriptors so each
 * file can be read only once.
 *
 * @param {import('node:http').ServerResponse} res
 * @param {Array<{ path: string, name: string }>} files
 * @param {{ archiveName?: string }} [options]
 */
export async function streamZipFiles(res, files, { archiveName = 'apex-downloads.zip' } = {}) {
  const used = new Set();
  const now = new Date();
  const { dosTime, dosDate } = dosDateTime(now);

  const archiveBase = sanitizeFilename(archiveName, 'apex-downloads.zip');
  const finalArchiveName = /\.zip$/i.test(archiveBase) ? archiveBase : `${archiveBase}.zip`;

  // Validate every entry before sending headers so a missing file produces a
  // clean JSON error instead of a truncated archive with a 200 status.
  const prepared = [];
  let estimatedBytes = 22;
  for (const file of files) {
    const name = uniqueName(file.name || path.basename(file.path), used);
    const nameBuffer = Buffer.from(name, 'utf8');
    const stat = await fs.promises.stat(file.path);
    if (!stat.isFile()) throw new Error(`ZIP entry is not a file: ${name}`);
    if (stat.size > MAX_ZIP32_BYTES) throw new Error(`File is too large for a ZIP archive: ${name}`);
    estimatedBytes += 30 + nameBuffer.length + stat.size + 16 + 46 + nameBuffer.length;
    prepared.push({ path: file.path, name, nameBuffer, size: stat.size });
  }
  if (estimatedBytes > MAX_ZIP32_BYTES) throw new Error('ZIP archive exceeded 4 GB.');

  let offset = 0;
  const entries = [];

  res.writeHead(200, {
    'Content-Type': 'application/zip',
    'Content-Disposition': contentDisposition('attachment', finalArchiveName),
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    'X-Accel-Buffering': 'no'
  });

  let clientGone = false;
  res.on('close', () => {
    if (!res.writableEnded) clientGone = true;
  });

  for (const file of prepared) {
    if (clientGone) throw Object.assign(new Error('Client disconnected during ZIP streaming.'), { code: 'ZIP_CLIENT_GONE' });
    const { name, nameBuffer, size } = file;

    const localOffset = offset;
    const header = Buffer.alloc(30);
    header.writeUInt32LE(0x04034b50, 0);
    header.writeUInt16LE(20, 4);
    header.writeUInt16LE(0x0808, 6); // data descriptor + UTF-8
    header.writeUInt16LE(0, 8); // stored
    header.writeUInt16LE(dosTime, 10);
    header.writeUInt16LE(dosDate, 12);
    header.writeUInt32LE(0, 14);
    header.writeUInt32LE(0, 18);
    header.writeUInt32LE(0, 22);
    header.writeUInt16LE(nameBuffer.length, 26);
    header.writeUInt16LE(0, 28);

    res.write(header);
    res.write(nameBuffer);
    offset += header.length + nameBuffer.length;

    let crc = 0;
    let bytes = 0;
    await new Promise((resolve, reject) => {
      const stream = fs.createReadStream(file.path);
      let settled = false;
      const done = (error) => {
        if (settled) return;
        settled = true;
        if (error) reject(error);
        else resolve();
      };
      stream.on('data', (chunk) => {
        if (clientGone) {
          stream.destroy();
          done(Object.assign(new Error('Client disconnected during ZIP streaming.'), { code: 'ZIP_CLIENT_GONE' }));
          return;
        }
        crc = crc32(chunk, crc);
        bytes += chunk.length;
        if (bytes > size) {
          stream.destroy();
          done(new Error(`ZIP entry changed while streaming: ${name}`));
          return;
        }
        if (!res.write(chunk)) {
          stream.pause();
          res.once('drain', () => {
            if (!clientGone) stream.resume();
          });
        }
      });
      stream.on('error', (error) => done(error));
      stream.on('end', () => {
        if (bytes !== size) {
          done(new Error(`ZIP entry changed while streaming: ${name}`));
          return;
        }
        done();
      });
      res.once('close', () => {
        if (!res.writableEnded) {
          stream.destroy();
          done(Object.assign(new Error('Client disconnected during ZIP streaming.'), { code: 'ZIP_CLIENT_GONE' }));
        }
      });
    }).catch((error) => {
      throw error;
    });

    offset += bytes;
    if (offset > MAX_ZIP32_BYTES) throw new Error('ZIP archive exceeded 4 GB.');

    const descriptor = Buffer.alloc(16);
    descriptor.writeUInt32LE(0x08074b50, 0);
    descriptor.writeUInt32LE(crc >>> 0, 4);
    descriptor.writeUInt32LE(bytes, 8);
    descriptor.writeUInt32LE(bytes, 12);
    res.write(descriptor);
    offset += descriptor.length;

    entries.push({
      nameBuffer,
      crc: crc >>> 0,
      bytes,
      localOffset,
      dosTime,
      dosDate
    });
  }

  const centralStart = offset;
  for (const entry of entries) {
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0x0808, 8);
    central.writeUInt16LE(0, 10);
    central.writeUInt16LE(entry.dosTime, 12);
    central.writeUInt16LE(entry.dosDate, 14);
    central.writeUInt32LE(entry.crc, 16);
    central.writeUInt32LE(entry.bytes, 20);
    central.writeUInt32LE(entry.bytes, 24);
    central.writeUInt16LE(entry.nameBuffer.length, 28);
    central.writeUInt16LE(0, 30);
    central.writeUInt16LE(0, 32);
    central.writeUInt16LE(0, 34);
    central.writeUInt16LE(0, 36);
    central.writeUInt32LE(0, 38);
    central.writeUInt32LE(entry.localOffset, 42);
    res.write(central);
    res.write(entry.nameBuffer);
    offset += central.length + entry.nameBuffer.length;
  }

  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(0, 4);
  end.writeUInt16LE(0, 6);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(offset - centralStart, 12);
  end.writeUInt32LE(centralStart, 16);
  end.writeUInt16LE(0, 20);
  res.end(end);
}

/** Suggested archive base name for a job group. */
export function cleanArchiveName(value, fallback = 'apex-downloads') {
  const safe = sanitizeFilename(value, fallback).replace(/\.zip$/i, '');
  return `${safe}.zip`;
}
