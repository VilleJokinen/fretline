// M0 spike: tiny static server for the listen page. node serve.mjs, then open http://localhost:5178
import { createServer } from 'node:http';
import { readFile, readdir } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';

const ROOT = new URL('.', import.meta.url).pathname.replace(/^\/([A-Z]:)/, '$1');
const TYPES = {
  '.html': 'text/html', '.mjs': 'text/javascript', '.js': 'text/javascript', '.json': 'application/json',
  '.atex': 'text/plain; charset=utf-8', '.sf2': 'application/octet-stream', '.sf3': 'application/octet-stream',
  '.woff2': 'font/woff2', '.woff': 'font/woff', '.otf': 'font/otf', '.svg': 'image/svg+xml',
};

createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  try {
    if (url.pathname === '/songs.json') {
      const files = (await readdir(join(ROOT, 'out'))).filter((f) => f.endsWith('.atex')).sort();
      res.writeHead(200, { 'content-type': 'application/json' });
      return res.end(JSON.stringify(files));
    }
    const rel = normalize(decodeURIComponent(url.pathname === '/' ? '/listen.html' : url.pathname)).replace(/^[\\/]+/, '');
    if (rel.startsWith('..')) throw new Error('bad path');
    const body = await readFile(join(ROOT, rel));
    res.writeHead(200, { 'content-type': TYPES[extname(rel)] ?? 'application/octet-stream', 'cache-control': 'no-store' });
    res.end(body);
  } catch {
    res.writeHead(404).end('not found');
  }
}).listen(5178, '127.0.0.1', () => console.log('http://localhost:5178'));
