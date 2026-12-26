// The bridge: a browser cannot open a TCP socket, so this serves the panel and relays a WebSocket byte for byte to a
// device's port: /vb to a VirtualBench's LCI port (TCP 9090; the panel speaks Thrift itself: src/vb), /tek to a
// Tektronix scope's socket server (TCP 4000; SCPI: src/tek), /vxi11 to its VXI-11 core channel (the port its
// portmapper, TCP 111, gives for VXI-11; the panel speaks ONC RPC itself: src/tek/io/vxi11.ts). No dependencies.
//
//   npm run build && node scripts/vb-bridge.mjs            → http://localhost:8090/
//   node scripts/vb-bridge.mjs --port 8090 --dir dist --listen 127.0.0.1 --allow-origin https://example.org
//   node scripts/vb-bridge.mjs --app https://rezafouladian.github.io/openosc-panel/   → the published panel at
//     http://localhost:8090/ (nothing to build; `dist` only if the site cannot be reached), its origin allowed too
//   node scripts/vb-bridge.mjs --only vb    → relays to VirtualBenches only (--only tek: Tektronix scopes only)
//
// Why --app: a page from https may not open a ws:// socket (mixed content). Chrome and Firefox let it reach loopback,
// Safari does not, so the https site cannot use a bridge here in Safari. Served through the bridge, the page and its
// socket share http://localhost, which every browser treats as a secure context (WebHID, WebUSB still work).
//
// `npm run dev` has the same bridge built in (vite.config.ts). Safety: only ports 9090, 4000, 111 (the portmapper, asked
// for VXI-11's port and nothing else) and the port it names are ever dialled, only pages
// from this bridge's own origin (or one passed with --allow-origin) may use it, and it listens on loopback unless told
// otherwise, so other websites and other machines cannot use it to reach your network.
import { createHash } from 'node:crypto';
import { createReadStream, statSync } from 'node:fs';
import { createServer } from 'node:http';
import { connect } from 'node:net';
import { extname, join, normalize, resolve, sep } from 'node:path';
import { pathToFileURL } from 'node:url';

// The paths it relays, and the port each dials (VXI-11: the one the portmapper names).
const ROUTES = {
  '/vb': { port: 9090, what: 'VirtualBench' }, '/tek': { port: 4000, what: 'Tektronix scope' }, '/vxi11': { port: 'vxi11', what: 'Tektronix scope (VXI-11)' },
  '/sdm': { port: 5025, what: 'Siglent multimeter' }, '/sds': { port: 5025, what: 'Siglent scope' },
  '/spd': { port: 5025, what: 'Siglent power supply' },
};
const VXI11_CORE = 395183, RPCBIND_PORT = 111;
// --only: the instrument families a bridge relays to, and their paths.
const FAMILIES = { vb: ['/vb'], tek: ['/tek', '/vxi11'], sdm: ['/sdm'], sds: ['/sds'], spd: ['/spd'] };
const pathsOf = (only) => (only ?? Object.keys(FAMILIES)).flatMap((f) => FAMILIES[f]);

// The VXI-11 core channel's TCP port, from the portmapper at host:`at` (ONC RPC GETPORT over TCP: a record-marked
// call to program 100000 version 2, procedure 3). 0 when it has none.
function vxi11Port(host, at) {
  return new Promise((ok, fail) => {
    const tcp = connect({ host, port: at, timeout: DIAL_MS });
    const call = Buffer.alloc(4 + 56);
    [0x80000000 | 56, 0x7a11, 0, 2, 100000, 2, 3, 0, 0, 0, 0, VXI11_CORE, 1, 6, 0].forEach((v, i) => call.writeUInt32BE(v >>> 0, 4 * i));
    let got = Buffer.alloc(0);
    tcp.on('connect', () => tcp.write(call));
    tcp.on('data', (d) => {
      got = Buffer.concat([got, d]);
      if (got.length < 4 || got.length < 4 + (got.readUInt32BE(0) & 0x7fffffff)) return;
      tcp.destroy();
      // xid, REPLY, MSG_ACCEPTED, verifier (flavour, length, body), SUCCESS, the port
      const vlen = got.readUInt32BE(20), at = 24 + ((vlen + 3) & ~3);
      if (got.readUInt32BE(8) !== 1 || got.readUInt32BE(12) !== 0 || got.length < at + 8 || got.readUInt32BE(at) !== 0) return fail(new Error('the portmapper refused'));
      ok(got.readUInt32BE(at + 4));
    });
    tcp.on('timeout', () => tcp.destroy(new Error('no answer')));
    tcp.on('error', (e) => fail(e));
    tcp.on('close', () => fail(new Error('the portmapper closed the connection')));
  });
}
const VB_PORT = ROUTES['/vb'].port;
const GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';
const DIAL_MS = 5000;

// Origin of the page against the Host it asked for: a page this server (or the dev server) served.
function originOk(req, allow) {
  const origin = req.headers.origin;
  if (!origin) return false;
  if (allow.includes(origin)) return true;
  try { return new URL(origin).host === req.headers.host; } catch { return false; }
}

// ---- RFC 6455, the parts a binary relay needs: the server never masks, the browser always does
function frame(opcode, payload = Buffer.alloc(0)) {
  const n = payload.length;
  const head = n < 126 ? Buffer.from([0x80 | opcode, n]) : n < 65536 ? Buffer.alloc(4) : Buffer.alloc(10);
  if (n >= 126) {
    head[0] = 0x80 | opcode;
    if (n < 65536) { head[1] = 126; head.writeUInt16BE(n, 2); } else { head[1] = 127; head.writeBigUInt64BE(BigInt(n), 2); }
  }
  return Buffer.concat([head, payload]);
}

const closeFrame = (code, reason) => {
  const r = Buffer.from(reason.slice(0, 120));
  const p = Buffer.alloc(2 + r.length);
  p.writeUInt16BE(code, 0);
  r.copy(p, 2);
  return frame(0x8, p);
};

// Whole frames from `buf`, and what is left over.
function frames(buf) {
  const out = [];
  let at = 0;
  for (;;) {
    if (buf.length - at < 2) break;
    const b0 = buf[at], b1 = buf[at + 1];
    let n = b1 & 0x7f, p = at + 2;
    if (n === 126) { if (buf.length - p < 2) break; n = buf.readUInt16BE(p); p += 2; }
    else if (n === 127) { if (buf.length - p < 8) break; n = Number(buf.readBigUInt64BE(p)); p += 8; }
    const masked = b1 & 0x80;
    if (buf.length - p < (masked ? 4 : 0) + n) break;
    const mask = masked ? buf.subarray(p, p + 4) : null;
    if (mask) p += 4;
    const data = Buffer.from(buf.subarray(p, p + n));
    if (mask) for (let i = 0; i < n; i++) data[i] ^= mask[i & 3];
    out.push({ fin: !!(b0 & 0x80), opcode: b0 & 0x0f, data });
    at = p + n;
  }
  return { out, rest: buf.subarray(at) };
}

// One WebSocket ⇄ one TCP connection to the device. The handshake completes either way, so a failure reaches the
// page as a close with its reason (a refused upgrade shows the browser nothing).
function relay(req, socket, head, log, { port: wanted, what }, rpcbindPort) {
  const url = new URL(req.url, 'http://x');
  const host = (url.searchParams.get('host') ?? '').trim();
  const key = req.headers['sec-websocket-key'];
  const accept = createHash('sha1').update(key + GUID).digest('base64');
  socket.setNoDelay(true);
  socket.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`);
  const refuse = (reason) => { socket.end(closeFrame(4000, reason)); log(`refused: ${reason}`); };
  if (!/^[\w.:%[\]-]+$/.test(host)) return refuse(`no ${what} address given`);
  const addr = host.replace(/^\[|\]$/g, '');

  // The page's messages before the device's connection is up wait for it.
  let tcp = null, up = false, gone = false, pending = Buffer.alloc(0), partial = [];
  const early = [];
  const dial = (port) => {
    if (gone) return;
    tcp = connect({ host: addr, port, timeout: DIAL_MS });
    tcp.setNoDelay(true);
    tcp.on('connect', () => { up = true; tcp.setTimeout(0); log(`${host}:${port} connected`); for (const m of early.splice(0)) tcp.write(m); });
    tcp.on('timeout', () => tcp.destroy(new Error(`no answer from ${host}:${port}`)));
    tcp.on('data', (d) => socket.write(frame(0x2, d)));
    tcp.on('error', (e) => { if (!up) refuse(`cannot reach ${host}:${port} (${e.code ?? e.message})`); else socket.destroy(); });
    tcp.on('close', () => { if (up) socket.end(closeFrame(1000, 'device closed the connection')); });
  };
  if (wanted !== 'vxi11') dial(wanted);
  else vxi11Port(addr, rpcbindPort).then(
    (port) => (port ? dial(port) : refuse(`${host} has no VXI-11 server`)),
    (e) => refuse(`no VXI-11 at ${host} (portmapper: ${e.code ?? e.message})`));

  const onData = (d) => {
    const { out, rest } = frames(Buffer.concat([pending, d]));
    pending = Buffer.from(rest);
    for (const f of out) {
      if (f.opcode === 0x8) { gone = true; socket.end(frame(0x8)); tcp?.end(); return; } // tcp: null while the portmapper is asked
      if (f.opcode === 0x9) { socket.write(frame(0xa, f.data)); continue; }
      if (f.opcode === 0xa) continue;
      partial.push(f.data); // binary, text (not used by the panel) or a continuation
      if (!f.fin) continue;
      const msg = Buffer.concat(partial);
      partial = [];
      if (up) tcp.write(msg); else early.push(msg);
    }
  };
  if (head?.length) onData(head);
  socket.on('data', onData);
  const end = () => { gone = true; tcp?.destroy(); };
  socket.on('close', end);
  socket.on('error', end);
}

// Handles WebSocket upgrades to /vb, /tek and /vxi11 on `server` (and leaves every other upgrade, such as Vite's, alone).
// `rpcbindPort`: where the portmapper is asked (111; the checks' simulator listens elsewhere). `only`: the families
// relayed (FAMILIES' keys; all when not given): another family's path is refused. `ports`: a device port other than the
// real one, per path (the checks run in parallel, each simulator on its own port).
export function attachBridge(server, { allowOrigins = [], log = () => {}, rpcbindPort = RPCBIND_PORT, only, ports = {} } = {}) {
  const paths = pathsOf(only);
  server.on('upgrade', (req, socket, head) => {
    const path = (req.url ?? '').split('?')[0], route = ROUTES[path];
    if (!route) return;
    if (!paths.includes(path)) {
      socket.end('HTTP/1.1 404 Not Found\r\n\r\n');
      log(`refused ${path}: this bridge relays to ${only.join(', ')} only`);
      return;
    }
    if (!originOk(req, allowOrigins) || (req.headers.upgrade ?? '').toLowerCase() !== 'websocket') {
      socket.end('HTTP/1.1 403 Forbidden\r\n\r\n');
      log(`refused origin ${req.headers.origin ?? '(none)'}`);
      return;
    }
    relay(req, socket, head, log, { ...route, port: ports[path] ?? route.port }, rpcbindPort);
  });
}

// GET /vb/hello: lets the panel see that a bridge serves it, and which families it relays to (`vb`; `tek` the scopes'
// socket port). Version 3 had no `vb` and relayed to both.
export function hello(only) {
  const has = (f) => !only || only.includes(f);
  return JSON.stringify({
    bridge: 'virtualbench', version: 4, vb: has('vb'), port: VB_PORT,
    ...(has('tek') ? { tek: ROUTES['/tek'].port, vxi11: true } : {}),
    ...(has('sdm') ? { sdm: ROUTES['/sdm'].port } : {}), ...(has('sds') ? { sds: ROUTES['/sds'].port } : {}),
    ...(has('spd') ? { spd: ROUTES['/spd'].port } : {}),
  });
}
export const HELLO = hello();

// ---------------------------------------------------------------- the standalone server
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml',
  '.png': 'image/png', '.woff2': 'font/woff2', '.webmanifest': 'application/manifest+json', '.ico': 'image/x-icon', '.txt': 'text/plain' };

export function serveStatic(root, req, res, helloJson = HELLO) {
  if (req.url === '/vb/hello') { res.writeHead(200, { 'Content-Type': 'application/json' }); return res.end(helloJson); }
  if (!root) { res.writeHead(502, { 'Content-Type': 'text/plain' }); return res.end('the panel\'s site cannot be reached, and no local build was found'); }
  let path = decodeURIComponent(new URL(req.url, 'http://x').pathname);
  if (path.endsWith('/')) path += 'index.html';
  const file = normalize(join(root, path));
  if (file !== root && !file.startsWith(root + sep)) { res.writeHead(403); return res.end(); }
  let stat;
  try { stat = statSync(file); } catch { res.writeHead(404); return res.end('not found'); }
  if (!stat.isFile()) { res.writeHead(404); return res.end('not found'); }
  res.writeHead(200, { 'Content-Type': TYPES[extname(file)] ?? 'application/octet-stream', 'Content-Length': stat.size, 'Cache-Control': 'no-cache' });
  createReadStream(file).pipe(res);
}

// The panel from `app` (a web address ending in /), fetched per request so it is always the published version, the
// last copy of each file kept for when the site cannot be reached, then `root` (a local build, or null).
export function appServer(app, root, log = () => {}, helloJson = HELLO) {
  const base = new URL(app.endsWith('/') ? app : `${app}/`);
  const kept = new Map();
  const send = (res, { status, type, body }) => {
    res.writeHead(status, { 'Content-Type': type, 'Content-Length': body.length, 'Cache-Control': 'no-cache' });
    res.end(body);
  };
  return async (req, res) => {
    if (req.url === '/vb/hello' || (req.method !== 'GET' && req.method !== 'HEAD')) return serveStatic(root, req, res, helloJson);
    const asked = new URL(req.url, 'http://x'); // resolves ./ and ../ within the path
    const url = new URL(asked.pathname.slice(1) + asked.search, base);
    if (url.origin !== base.origin || !url.pathname.startsWith(base.pathname)) { res.writeHead(403); return res.end(); }
    try {
      const r = await fetch(url, { signal: AbortSignal.timeout(DIAL_MS * 2) });
      // fetch has undone any Content-Encoding: the body goes out as it is, with its type only.
      const got = { status: r.status, type: r.headers.get('content-type') ?? 'application/octet-stream', body: Buffer.from(await r.arrayBuffer()) };
      if (r.ok) kept.set(url.href, got);
      if (r.ok || !root) return send(res, got);
    } catch (e) {
      const copy = kept.get(url.href);
      log(`${url.href}: ${e.cause?.code ?? e.message}${copy ? ' (last copy served)' : root ? ' (local build served)' : ''}`);
      if (copy) return send(res, copy);
    }
    serveStatic(root, req, res, helloJson);
  };
}

function main(argv) {
  const opt = (name, fallback) => { const i = argv.indexOf(`--${name}`); return i >= 0 ? argv[i + 1] : fallback; };
  const port = +opt('port', 8090), listen = opt('listen', '127.0.0.1'), app = opt('app');
  let root = resolve(opt('dir', 'dist'));
  const allowOrigins = argv.flatMap((a, i) => (a === '--allow-origin' ? [argv[i + 1]] : []));
  const onlyArg = opt('only'), only = onlyArg ? onlyArg.split(',').map((f) => f.trim().toLowerCase()) : undefined;
  if (only && (!only.length || only.some((f) => !FAMILIES[f]))) { console.error(`--only: ${Object.keys(FAMILIES).join(' or ')} (comma-separated), not ${onlyArg}`); process.exit(1); }
  const helloJson = hello(only);
  const log = (m) => console.log(`[bridge] ${m}`);
  try { statSync(join(root, 'index.html')); } catch {
    if (!app) { console.error(`No panel in ${root}: run \`npm run build\` first (or pass --dir, or --app <address>).`); process.exit(1); }
    root = null;
  }
  if (app) {
    try { allowOrigins.push(new URL(app).origin); } catch { console.error(`--app: not a web address: ${app}`); process.exit(1); }
  }
  const server = createServer(app ? appServer(app, root, log, helloJson) : (req, res) => serveStatic(root, req, res, helloJson));
  attachBridge(server, { allowOrigins, log, only });
  if (app) log(`serving the panel from ${app}${root ? ` (${root} when it cannot be reached)` : ''}; pages there may use this bridge too`);
  const to = [
    ...(!only || only.includes('vb') ? [`VirtualBench TCP ${VB_PORT}`] : []),
    ...(!only || only.includes('tek') ? [`Tektronix TCP ${ROUTES['/tek'].port} and VXI-11`] : []),
    ...(!only || only.includes('sdm') ? [`SDM TCP ${ROUTES['/sdm'].port}`] : []),
    ...(!only || only.includes('sds') ? [`SDS TCP ${ROUTES['/sds'].port}`] : []),
    ...(!only || only.includes('spd') ? [`SPD TCP ${ROUTES['/spd'].port}`] : []),
  ];
  server.listen(port, listen, () => console.log(`Instrument bridge: open http://${listen === '0.0.0.0' ? 'localhost' : listen}:${port}/ (relays to ${to.join(', ')})`));
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) main(process.argv.slice(2));
