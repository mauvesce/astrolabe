import http from 'node:http';
import { embeddedAssets } from './embedded-assets.js';

if (!process.env.BODY_SIZE_LIMIT) {
  process.env.BODY_SIZE_LIMIT = 'Infinity';
}

const { handler } = await import('./build/handler.js');

const host = process.env.HOST || '127.0.0.1';
const port = Number(process.env.PORT || 0);

const MIME_TYPES = {
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.ico': 'image/x-icon'
};

const server = http.createServer(async (req, res) => {
  const urlPath = decodeURIComponent((req.url || '/').split('?')[0]);
  const embeddedPath = embeddedAssets.get(urlPath);

  if (embeddedPath) {
    const file = Bun.file(embeddedPath);
    const bytes = Buffer.from(await file.arrayBuffer());
    const dotIdx = urlPath.lastIndexOf('.');
    const ext = dotIdx !== -1 ? urlPath.slice(dotIdx).toLowerCase() : '';

    res.writeHead(200, {
      'Content-Type': MIME_TYPES[ext] || 'application/octet-stream',
      'Content-Length': bytes.length,
      'Cache-Control': 'public, max-age=31536000, immutable'
    });
    res.end(bytes);
    return;
  }

  handler(req, res);
});

server.listen(port, host, () => {
  const address = server.address();
  const actualPort = typeof address === 'object' && address ? address.port : port;
  console.log(`READY:${actualPort}`);
});

function shutdown() {
  const timer = setTimeout(() => process.exit(0), 1500);
  timer.unref?.();
  server.closeAllConnections?.();
  server.close(() => process.exit(0));
}

process.stdin.resume();
process.stdin.once('end', shutdown);
process.once('SIGTERM', shutdown);
process.once('SIGINT', shutdown);