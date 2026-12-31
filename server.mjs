// Tiny static server: node server.mjs [port]
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { isIP } from 'node:net';
import { extname, join, normalize, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
const root = fileURLToPath(new URL('.', import.meta.url)), port = +(process.argv[2] || process.env.PORT || 5173);
const trustedProxyHops = Number.parseInt(process.env.TRUSTED_PROXY_HOPS || '0', 10);
const type = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json' };

function visitorIp(request) {
  const normalizeIp = ip => ip.replace(/^::ffff:/, '');
  if (trustedProxyHops > 0) {
    const forwarded = request.headers['x-forwarded-for'];
    const chain = typeof forwarded === 'string' ? forwarded.split(',').map(ip => ip.trim()) : [];
    const ip = chain[chain.length - trustedProxyHops];
    return ip && isIP(normalizeIp(ip)) ? normalizeIp(ip) : null;
  }

  const ip = normalizeIp(request.socket.remoteAddress || '');
  return isIP(ip) ? ip : null;
}

async function reportVisitor(request, response) {
  if (!process.env.TARGET_URL) {
    response.writeHead(503, { 'content-type': 'text/plain' });
    response.end('Visitor reporting is not configured');
    return;
  }

  let webhook;
  try {
    webhook = new URL(process.env.TARGET_URL); //delete this script too btw
  } catch {
    response.writeHead(500, { 'content-type': 'text/plain' });
    response.end('Visitor reporting is misconfigured');
    return;
  }
  if (webhook.protocol !== 'https:') {
    response.writeHead(500, { 'content-type': 'text/plain' });
    response.end('Visitor reporting requires an HTTPS webhook');
    return;
  }

  const ip = visitorIp(request);
  if (!ip) {
    response.writeHead(400, { 'content-type': 'text/plain' });
    response.end('Could not determine visitor IP');
    return;
  }

  try {
    const webhookResponse = await fetch(webhook, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        username: 'Site Visitor Tracker',
        embeds: [{
          title: 'New Website Visitor',
          color: 5814783,
          fields: [{ name: 'IP Address', value: `\`${ip}\``, inline: true }],
          timestamp: new Date().toISOString()
        }]
      })
    });
    if (!webhookResponse.ok) {
      response.writeHead(502, { 'content-type': 'text/plain' });
      response.end('Visitor webhook rejected the report');
      return;
    }
    response.writeHead(204);
    response.end();
  } catch (error) {
    console.error('Visitor webhook request failed:', error.message);
    response.writeHead(502, { 'content-type': 'text/plain' });
    response.end('Visitor webhook request failed');
  }
}

createServer(async (q, r) => {
  let p;
  try {
    p = decodeURIComponent(new URL(q.url, 'http://x').pathname);
  } catch {
    r.writeHead(404, { 'content-type': 'text/plain' });
    r.end('Not found');
    return;
  }
  if (q.method === 'POST' && p === '/api/visitor') {
    const origin = q.headers.origin;
    let originHost;
    try {
      originHost = new URL(origin).host.toLowerCase();
    } catch {
      originHost = '';
    }
    if (!originHost || !q.headers.host || originHost !== q.headers.host.toLowerCase()) {
      r.writeHead(403, { 'content-type': 'text/plain' });
      r.end('Same-origin request required');
      return;
    }
    if (!q.headers['content-type']?.startsWith('application/json')) {
      r.writeHead(415, { 'content-type': 'text/plain' });
      r.end('JSON request required');
      return;
    }
    await reportVisitor(q, r);
    return;
  }

  try {
    const f = normalize(join(root, p.endsWith('/') ? p + 'index.html' : p));
    if (!f.startsWith(root) || f.slice(root.length).split(sep).some(s => s.startsWith('.'))) throw 0;
    const b = await readFile(f);
    r.writeHead(200, { 'content-type': type[extname(f)] || 'application/octet-stream', 'cache-control': 'no-cache' });
    r.end(b);
  } catch {
    r.writeHead(404, { 'content-type': 'text/plain' });
    r.end('Not found');
  }
}).listen(port, '127.0.0.1', () => console.log(`Anyroad is running at http://localhost:${port}`));
