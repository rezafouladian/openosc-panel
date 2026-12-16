// Plumbing shared by the network simulators (vb-fake.mts, tek-fake.mts) and their checks: a simulator's listening
// server, and a local bridge (vb-bridge.mjs) on a free port.
import { createServer as httpServer, type Server as HttpServer } from 'node:http';
import type { Server, Socket } from 'node:net';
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

// The bridge on 127.0.0.1 and a free port: its address (host:port), and the server to close.
// `rpcbindPort`: the simulator's portmapper (VXI-11), when it has one.
export async function localBridge(rpcbindPort?: number): Promise<{ http: HttpServer; bridge: string }> {
  const http = httpServer((_q, r) => r.end());
  attachBridge(http, { rpcbindPort });
  await new Promise<void>((ok) => http.listen(0, '127.0.0.1', ok));
  return { http, bridge: `127.0.0.1:${(http.address() as { port: number }).port}` };
}
