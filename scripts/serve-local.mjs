import { createServer } from 'node:http';
import { readFileSync, existsSync, statSync } from 'node:fs';
import { dirname, extname, resolve, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const FRONTEND = resolve(ROOT, 'frontend');
const DOMAIN = resolve(ROOT, 'domain');
const PORT = Number(process.env.PORT || 4173);

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml'
};

const server = createServer((req, res) => {
  const reqPath = (req.url || '/').split('?')[0];
  let baseDir = FRONTEND;
  let relPath = reqPath === '/' ? 'index.html' : reqPath.replace(/^\/+/, '');

  if (relPath.startsWith('domain/')) {
    baseDir = DOMAIN;
    relPath = relPath.slice('domain/'.length);
  }

  const target = normalize(resolve(baseDir, relPath));

  if (!target.startsWith(baseDir) || !existsSync(target) || statSync(target).isDirectory()) {
    res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' });
    res.end('Not found');
    return;
  }

  const ext = extname(target);
  res.writeHead(200, { 'content-type': MIME[ext] || 'application/octet-stream' });
  res.end(readFileSync(target));
});

server.listen(PORT, '127.0.0.1', () => {
  console.log(`Server pratinjau lokal aktif di http://127.0.0.1:${PORT}`);
});
