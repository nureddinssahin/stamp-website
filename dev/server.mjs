// Yerel önizleme: site + sahte Supabase (veri bellekte, kapanınca silinir). Yayında kullanılmaz.
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocketServer } from 'ws';
import { openDb } from './db.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const { rpc } = await openDb();
const TYPES = {
  '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css',
  '.png': 'image/png', '.svg': 'image/svg+xml', '.webp': 'image/webp', '.webmanifest': 'application/manifest+json', '.woff2': 'font/woff2',
};

const server = createServer(async (req, res) => {
  let path = new URL(req.url, 'http://x').pathname;
  if (path === '/app') path = '/app.html'; // yayında vercel.json ve GitHub Pages böyle açar
  if (path.startsWith('/rest/v1/rpc/')) {
    let body = '';
    for await (const chunk of req) body += chunk;
    let status = 200, out;
    try { out = await rpc(path.slice(13), JSON.parse(body)); }
    catch (e) { status = 400; out = { message: e.message }; }
    return res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(out));
  }
  if (path === '/config.js')
    return res.writeHead(200, { 'content-type': TYPES['.js'] }).end(`window.SU_CONFIG={url:location.origin,key:'dev'}`);
  try {
    const file = await readFile(join(root, normalize(path === '/' ? '/index.html' : path)));
    res.writeHead(200, { 'content-type': TYPES[extname(path)] ?? 'text/html' }).end(file);
  } catch { res.writeHead(404).end(); }
});

// supabase-js yayınları ikili yollar: 7 baytlık başlık (tür, 5 uzunluk, kodlama), metinler, JSON gövde
function decodeBroadcast(raw) {
  let at = 7;
  const [joinRef, ref, topic, event] = [...raw.subarray(1, 6)].map((n) => raw.toString('utf8', at, (at += n)));
  return [joinRef, ref, topic, 'broadcast', { type: 'broadcast', event, payload: JSON.parse(raw.subarray(at)) }];
}

const wss = new WebSocketServer({ server });
wss.on('connection', (ws) => {
  ws.topics = new Set();
  ws.on('message', (raw, binary) => {
    const [joinRef, ref, topic, event, payload] = binary ? decodeBroadcast(raw) : JSON.parse(raw);
    if (event === 'phx_join') ws.topics.add(topic);
    if (event === 'phx_leave') ws.topics.delete(topic);
    if (event === 'broadcast') {
      for (const c of wss.clients)
        if (c !== ws && c.topics.has(topic)) c.send(JSON.stringify([null, null, topic, event, payload]));
    } else if (ref) {
      ws.send(JSON.stringify([joinRef, ref, topic, 'phx_reply', { status: 'ok', response: { postgres_changes: [] } }]));
    }
  });
});
const port = process.env.PORT ?? 5173;
server.listen(port, '127.0.0.1', () => console.log('http://localhost:' + port));
