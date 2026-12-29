// Tiny static server: node server.mjs [port]
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
const root = fileURLToPath(new URL('.', import.meta.url)), port = +(process.argv[2] || process.env.PORT || 5173);
const type = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json' };
createServer(async (q, r) => {
  try { const p = decodeURIComponent(new URL(q.url, 'http://x').pathname), f = normalize(join(root, p.endsWith('/') ? p + 'index.html' : p)); if (!f.startsWith(root) || f.slice(root.length).split(sep).some(s => s.startsWith('.'))) throw 0; const b = await readFile(f); r.writeHead(200, { 'content-type': type[extname(f)] || 'application/octet-stream', 'cache-control': 'no-cache' }); r.end(b); }
  catch { r.writeHead(404, { 'content-type': 'text/plain' }); r.end('Not found'); }
}).listen(port, '127.0.0.1', () => console.log(`Anyroad is running at http://localhost:${port}`));
