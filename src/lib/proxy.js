import { Readable } from 'node:stream';
import { parseAllowedImageUrl } from './urlParser.js';
import { contentDisposition, sanitizeFilename } from './utils.js';

const MAX_IMAGE_BYTES = 30 * 1024 * 1024;
const IMAGE_TIMEOUT_MS = 20_000;

const EXT_BY_MIME = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'image/gif': 'gif',
  'image/avif': 'avif'
};

/**
 * Streams an allow-listed YouTube image through this server. Used so the
 * browser never needs direct access to Google image CDNs and downloads get a
 * clean attachment filename.
 *
 * @param {import('node:http').IncomingMessage} req
 * @param {import('node:http').ServerResponse} res
 * @param {{ url?: string, download?: boolean, filename?: string }} options
 */
export async function streamImage(req, res, { url, download = false, filename = '' } = {}) {
  const safeUrl = parseAllowedImageUrl(url);
  if (!safeUrl) {
    res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' });
    res.end('Invalid or disallowed image URL.');
    return;
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), IMAGE_TIMEOUT_MS);
  const onClientClose = () => {
    if (!res.writableEnded) controller.abort();
  };
  req.once('close', onClientClose);

  try {
    const upstream = await fetch(safeUrl, {
      signal: controller.signal,
      redirect: 'follow',
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
        'Accept': 'image/avif,image/webp,image/jpeg,image/png,image/*;q=0.8',
        'Accept-Language': 'en-US,en;q=0.9',
        'Referer': 'https://www.youtube.com/'
      }
    });

    if (!upstream.ok) {
      res.writeHead(upstream.status === 404 ? 404 : 502, {
        'Content-Type': 'text/plain; charset=utf-8',
        'Cache-Control': 'no-store'
      });
      res.end('Image unavailable.');
      return;
    }

    if (!parseAllowedImageUrl(upstream.url)) {
      res.writeHead(502, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' });
      res.end('Image redirected to a disallowed host.');
      return;
    }

    const contentType = String(upstream.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
    if (!contentType.startsWith('image/')) {
      res.writeHead(502, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' });
      res.end('The upstream resource is not an image.');
      return;
    }

    const declaredLength = Number(upstream.headers.get('content-length'));
    if (Number.isFinite(declaredLength) && declaredLength > MAX_IMAGE_BYTES) {
      res.writeHead(413, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' });
      res.end('Image is too large.');
      return;
    }

    const headers = {
      'Content-Type': contentType,
      'X-Content-Type-Options': 'nosniff',
      'Cache-Control': download ? 'private, no-store' : 'public, max-age=21600',
      'Referrer-Policy': 'no-referrer'
    };
    if (declaredLength > 0) headers['Content-Length'] = String(declaredLength);

    if (download) {
      const requested = String(filename || '').trim();
      const ext = EXT_BY_MIME[contentType] || 'jpg';
      const base = requested
        ? (/\.[a-z0-9]{2,5}$/i.test(requested) ? requested : `${requested}.${ext}`)
        : `apex-artwork.${ext}`;
      headers['Content-Disposition'] = contentDisposition('attachment', sanitizeFilename(base, `apex-artwork.${ext}`));
      headers['Cache-Control'] = 'private, no-store';
    }

    res.writeHead(200, headers);
    if (!upstream.body) {
      res.end();
      return;
    }

    const stream = Readable.fromWeb(upstream.body);
    let sent = 0;
    stream.on('data', (chunk) => {
      sent += chunk.length;
      if (sent > MAX_IMAGE_BYTES) {
        controller.abort();
        stream.destroy();
        if (!res.destroyed) res.destroy();
      }
    });
    stream.on('error', () => {
      if (!res.destroyed) res.destroy();
    });
    stream.pipe(res);
  } catch (error) {
    if (!res.headersSent) {
      res.writeHead(error.name === 'AbortError' ? 504 : 502, {
        'Content-Type': 'text/plain; charset=utf-8',
        'Cache-Control': 'no-store'
      });
      res.end(error.name === 'AbortError' ? 'Image request timed out.' : 'Could not load image.');
    } else if (!res.destroyed) {
      res.destroy();
    }
  } finally {
    clearTimeout(timeout);
    req.off('close', onClientClose);
  }
}
