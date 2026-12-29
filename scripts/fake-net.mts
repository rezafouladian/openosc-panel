// Plumbing shared by the network simulators (vb-fake.mts, tek-fake.mts) and their checks: a simulator's listening
// server, and a local bridge (vb-bridge.mjs) on a free port.
import { createServer as httpServer, type Server as HttpServer } from 'node:http';
import { createServer, type Server, type Socket } from 'node:net';
import { attachBridge } from './vb-bridge.mjs';

// Listens; close() drops every connection (tracked in `sockets`), runs `stop`, then closes the server. `port` 0: any
// free one, given back.
export function listening(server: Server, sockets: Set<Socket>, port: number, host: string, stop = () => {}): Promise<{ close: () => Promise<void>; port: number }> {
  return new Promise((ok, fail) => {
    server.once('error', fail);
    server.listen(port, host, () => ok({
      port: (server.address() as { port: number }).port,
      close: () => new Promise((done) => { stop(); for (const s of sockets) s.destroy(); server.close(() => done()); }),
    }));
  });
}

// A simulator's server on 127.0.0.1:`port` (0: any free port), each client given to `onSocket`.
// A client may go with a reset (a program closed on Windows): its socket ends, the simulator goes on.
export async function serveOn(port: number, onSocket: (s: Socket) => void) {
  const sockets = new Set<Socket>();
  const server = createServer((s) => { sockets.add(s); s.on('close', () => sockets.delete(s)); s.on('error', () => {}); onSocket(s); });
  return listening(server, sockets, port, '127.0.0.1');
}

// A simulator's line loop: each '\n'-ended line of a client is answered in order by `answer` (after `wait` ms), its
// text as it is (latin1: binary bytes go as they are).
export function serveLines(socket: Socket, answer: (cmd: string) => string, wait: (cmd: string) => number = () => 0) {
  let pending = '';
  let queue = Promise.resolve();
  socket.on('data', (d) => {
    pending += d.toString('latin1');
    for (let i = pending.indexOf('\n'); i >= 0; i = pending.indexOf('\n')) {
      const cmd = pending.slice(0, i);
      pending = pending.slice(i + 1);
      queue = queue.then(() => new Promise<void>((done) => {
        setTimeout(() => {
          const a = answer(cmd);
          if (a && !socket.destroyed) socket.write(a, 'latin1');
          done();
        }, wait(cmd));
      }));
    }
  });
}

// The browser's WebSocket as a page the bridge served would have it: its own origin (Node's sends none unless told).
const Plain = globalThis.WebSocket; // Node's own, however many simulators a check connects to in turn
export function pageSocket(bridge: string) {
  return class extends Plain {
    constructor(url: string | URL, origin = `http://${bridge}`) { super(url, { headers: { origin } } as never); }
  } as typeof WebSocket;
}

// The bridge on 127.0.0.1 and a free port: its address (host:port), and the server to close.
// `rpcbindPort`: the simulator's portmapper (VXI-11), when it has one. `ports`: a path's device port, when not the real one.
// A simulator behind a bridge of its own on `path`, for a panel that connects to { via: 'net' }; close() ends both.
export async function bridgedLan(path: string, device: { port: number; close: () => Promise<void> }) {
  const { http, bridge } = await localBridge(undefined, { [path]: device.port });
  globalThis.WebSocket = pageSocket(bridge);
  const close = async () => { await device.close(); await new Promise<void>((ok) => http.close(() => ok())); };
  return { bridge, to: { via: 'net', host: '127.0.0.1', bridge } as const, close };
}

export async function localBridge(rpcbindPort?: number, ports?: Record<string, number>): Promise<{ http: HttpServer; bridge: string }> {
  const http = httpServer((_q, r) => r.end());
  attachBridge(http, { rpcbindPort, ports });
  await new Promise<void>((ok) => http.listen(0, '127.0.0.1', ok));
  return { http, bridge: `127.0.0.1:${(http.address() as { port: number }).port}` };
}
