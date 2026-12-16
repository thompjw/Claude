// JARVIS-style "point & possess" relay server.
// Zero dependencies: serves the static app and relays messages between the
// controller (webcam + hand tracking) and every display (TVs, monitors) on the
// LAN using Server-Sent Events (downstream) and POST (upstream).

const http = require('http');
const fs = require('fs');
const path = require('path');
const os = require('os');

const PORT = Number(process.env.PORT) || 8080;
const ROOT = path.join(__dirname, 'public');
const MP_DIR = path.join(__dirname, 'node_modules', '@mediapipe', 'tasks-vision');
const MODEL = path.join(__dirname, 'models', 'hand_landmarker.task');
const MAX_BODY = 6 * 1024 * 1024; // images are sent as data URLs

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json',
  '.wasm': 'application/wasm',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.task': 'application/octet-stream',
};

/** room name -> Set of SSE responses */
const rooms = new Map();

function lanAddresses() {
  const out = [];
  for (const list of Object.values(os.networkInterfaces())) {
    for (const a of list || []) if (a.family === 'IPv4' && !a.internal) out.push(a.address);
  }
  return out;
}

function sendFile(res, file) {
  fs.stat(file, (err, st) => {
    if (err || !st.isFile()) {
      res.writeHead(404, { 'Content-Type': 'text/plain' });
      return res.end('Not found');
    }
    res.writeHead(200, {
      'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream',
      'Content-Length': st.size,
      'Cache-Control': 'no-cache',
    });
    fs.createReadStream(file).pipe(res);
  });
}

function safeJoin(base, rel) {
  const p = path.normalize(path.join(base, rel));
  return p.startsWith(base) ? p : null;
}

function broadcast(room, raw) {
  const clients = rooms.get(room);
  if (!clients) return 0;
  const frame = `data: ${raw}\n\n`;
  for (const res of clients) res.write(frame);
  return clients.size;
}

const server = http.createServer((req, res) => {
  const url = new URL(req.url, 'http://x');
  const room = (url.searchParams.get('room') || 'stark').slice(0, 64);

  if (url.pathname === '/api/ping') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({ ok: true }));
  }

  if (url.pathname === '/api/info') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({
      port: PORT,
      addresses: lanAddresses(),
      localModel: fs.existsSync(MODEL),
      localMediapipe: fs.existsSync(MP_DIR),
    }));
  }

  if (url.pathname === '/api/events' && req.method === 'GET') {
    res.writeHead(200, {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no',
    });
    res.write('retry: 1000\n\n');
    if (!rooms.has(room)) rooms.set(room, new Set());
    rooms.get(room).add(res);
    const keepAlive = setInterval(() => res.write(': ka\n\n'), 15000);
    req.on('close', () => {
      clearInterval(keepAlive);
      rooms.get(room)?.delete(res);
    });
    return;
  }

  if (url.pathname === '/api/send' && req.method === 'POST') {
    let size = 0;
    const chunks = [];
    req.on('data', (c) => {
      size += c.length;
      if (size > MAX_BODY) { res.writeHead(413); res.end(); req.destroy(); return; }
      chunks.push(c);
    });
    req.on('end', () => {
      if (res.writableEnded) return;
      const raw = Buffer.concat(chunks).toString('utf8');
      try { JSON.parse(raw); } catch { res.writeHead(400); return res.end(); }
      const n = broadcast(room, raw.replace(/\n/g, ' '));
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ delivered: n }));
    });
    return;
  }

  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.writeHead(405);
    return res.end();
  }

  // MediaPipe served locally when installed, so the LAN can run offline.
  if (url.pathname.startsWith('/vendor/mediapipe/')) {
    const f = safeJoin(MP_DIR, url.pathname.slice('/vendor/mediapipe/'.length));
    return f ? sendFile(res, f) : (res.writeHead(400), res.end());
  }
  if (url.pathname === '/vendor/hand_landmarker.task') return sendFile(res, MODEL);

  let rel = decodeURIComponent(url.pathname);
  if (rel === '/') rel = '/index.html';
  if (!path.extname(rel)) rel += '.html';
  const f = safeJoin(ROOT, rel);
  return f ? sendFile(res, f) : (res.writeHead(400), res.end());
});

server.listen(PORT, '0.0.0.0', () => {
  console.log('\n  ◢◤  STARK DISPLAY LINK online\n');
  console.log(`  Controller : http://localhost:${PORT}/controller`);
  for (const ip of lanAddresses()) {
    console.log(`  Display    : http://${ip}:${PORT}/display?name=Living%20Room%20TV`);
  }
  console.log('\n  Open the display URL on every TV / monitor, then open the controller');
  console.log('  on the machine with the webcam.\n');
});
