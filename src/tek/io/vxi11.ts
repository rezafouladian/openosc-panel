// The Tektronix scope over VXI-11 (the VXI-11 spec, rev 1.0: ONC RPC over TCP, XDR), through the bridge's /vxi11
// route (scripts/vb-bridge.mjs asks the scope's portmapper for the core channel's port and relays to it). The core
// channel only: create_link, device_write (a message, END on its last part), device_read (until END), device_clear,
// destroy_link. Calls go in order (TekConn sends everything in turn) and replies come in order; a write's reply is not
// waited for before the read goes out (one round trip a query, not two: 19.8 → frames/s as the socket server's).
// Against the socket server: an answer's end is marked (no scanning of blocks for '\n'), a query that gets no answer
// ends in the scope's own timeout and a device clear (the link goes on; the socket server's stays out of step), and
// the scope's socket server need not be on. Measured on the MDO3104: the same speed (1 M points 148 ms against 138).
import { bridgeInbox, bridgeOpened, Inbox } from '../../inbox';
import { NoAnswer, type TekLink } from './conn';

const CORE = 395183, CORE_VERSION = 1;
const CREATE_LINK = 10, DEVICE_WRITE = 11, DEVICE_READ = 12, DEVICE_CLEAR = 15, DESTROY_LINK = 23;
const END = 0x08, REASON_END = 0x04;
const WRITE_MS = 30_000; // the scope takes nothing in while it works out a narrow RBW's spectrum (~9 s at 30 Hz)
const ERR_TIMEOUT = 15;
const READ_SIZE = 1 << 22; // asked for per device_read (an answer longer than that comes in more reads)
const LAST = 0x80000000;

// Where the first RPC record (record marking: fragments, each a 4-byte length with the last one's top bit set) ends.
export function rpcCut(b: Uint8Array) {
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
  for (let at = 0; at + 4 <= b.length;) {
    const h = v.getUint32(at), end = at + 4 + (h & 0x7fffffff);
    if (end > b.length) return -1;
    if (h & LAST) return end;
    at = end;
  }
  return -1;
}

// A record's fragments joined, without their headers.
function unfragment(rec: Uint8Array) {
  const v = new DataView(rec.buffer, rec.byteOffset, rec.byteLength), parts: Uint8Array[] = [];
  for (let at = 0; at < rec.length;) {
    const n = v.getUint32(at) & 0x7fffffff;
    parts.push(rec.subarray(at + 4, at + 4 + n));
    at += 4 + n;
  }
  return parts.length === 1 ? parts[0] : concat(parts);
}

function concat(parts: Uint8Array[]) {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) { out.set(p, at); at += p.length; }
  return out;
}

// XDR: big-endian 32-bit words; opaque data as its length, the bytes, padding to 4.
function xdr(words: number[], data?: Uint8Array) {
  const pad = data ? -data.length & 3 : 0;
  const out = new Uint8Array(4 * words.length + (data ? 4 + data.length + pad : 0));
  const v = new DataView(out.buffer);
  words.forEach((w, i) => v.setUint32(4 * i, w >>> 0));
  if (data) { v.setUint32(4 * words.length, data.length); out.set(data, 4 * words.length + 4); }
  return out;
}

// A call: record mark, xid, CALL, RPC version 2, program, version, procedure, AUTH_NULL credentials and verifier, args.
export function rpcCall(xid: number, proc: number, args: Uint8Array) {
  const head = xdr([0, xid, 0, 2, CORE, CORE_VERSION, proc, 0, 0, 0, 0]);
  new DataView(head.buffer).setUint32(0, (LAST | (head.length - 4 + args.length)) >>> 0);
  return concat([head, args]);
}

// A reply's results (after xid, REPLY, MSG_ACCEPTED, the verifier, SUCCESS).
export function rpcResults(rec: Uint8Array, xid: number) {
  const m = unfragment(rec), v = new DataView(m.buffer, m.byteOffset, m.byteLength);
  if (v.getUint32(0) !== xid || v.getUint32(4) !== 1) throw new Error('VXI-11: a reply out of step');
  if (v.getUint32(8) !== 0) throw new Error('VXI-11: the call was refused');
  const at = 20 + ((v.getUint32(16) + 3) & ~3);
  if (v.getUint32(at) !== 0) throw new Error(`VXI-11: the call failed (${v.getUint32(at)})`);
  return new DataView(m.buffer, m.byteOffset + at + 4, m.byteLength - at - 4);
}

const vxiError = (call: string, e: number) => (e === ERR_TIMEOUT ? new NoAnswer(`${call}: no answer in time`) : new Error(`VXI-11 ${call}: error ${e}`));

// `url`: e.g. ws://localhost:8090/vxi11?host=10.0.0.5
export async function vxi11Link(url: string): Promise<TekLink> {
  const ws = new WebSocket(url);
  const inbox = new Inbox(rpcCut, false, 'Tektronix link closed');
  let xid = (Math.random() * 0x40000000) | 0, lid = 0, maxSend = 4096;
  // A call's reply: the next record the inbox delivers after those of the calls before it.
  const call = (proc: number, args: Uint8Array) => {
    if (ws.readyState !== WebSocket.OPEN) return Promise.reject(new Error('Tektronix link closed'));
    const id = ++xid >>> 0;
    ws.send(rpcCall(id, proc, args));
    return inbox.next().then((rec) => rpcResults(rec, id));
  };
  // The last write's replies, checked before the next call's (a write is not waited for: its read follows at once).
  let written: Promise<void> = Promise.resolve();
  const settled = () => { const w = written; written = Promise.resolve(); return w; };
  const link: TekLink = {
    via: 'net',
    name: 'VXI-11',
    async send(lines) {
      await settled();
      const data = new TextEncoder().encode(lines.join('\n') + '\n'), replies: Promise<DataView>[] = [];
      for (let at = 0; at < data.length; at += maxSend) {
        const part = data.subarray(at, at + maxSend), last = at + maxSend >= data.length;
        replies.push(call(DEVICE_WRITE, xdr([lid, WRITE_MS, 0, last ? END : 0], part)));
      }
      written = Promise.all(replies).then((rs) => { for (const r of rs) if (r.getInt32(0)) throw vxiError('device_write', r.getInt32(0)); });
      written.catch(() => {}); // seen by the next call
    },
    async recv(ms) {
      const parts: Uint8Array[] = [];
      for (let first = true; ; first = false) {
        const read = call(DEVICE_READ, xdr([lid, READ_SIZE, Math.max(1, Math.round(ms)), 0, 0, 0]));
        if (first) await settled().catch((e) => { read.catch(() => {}); throw e; });
        const r = await read;
        if (r.getInt32(0)) throw vxiError('device_read', r.getInt32(0));
        const n = r.getUint32(8);
        parts.push(new Uint8Array(r.buffer, r.byteOffset + 12, n).slice());
        if (r.getUint32(4) & REASON_END) return concat(parts);
      }
    },
    // The scope's input and output dropped (an answer it is still making, or one that was never read).
    async clear() {
      await settled().catch(() => {});
      const r = await call(DEVICE_CLEAR, xdr([lid, 0, 0, 2000]));
      if (r.getInt32(0)) throw vxiError('device_clear', r.getInt32(0));
    },
    close() {
      if (inbox.closed) return;
      // destroy_link, then the socket (the scope drops the link with the connection anyway)
      if (ws.readyState === WebSocket.OPEN) ws.send(rpcCall(++xid >>> 0, DESTROY_LINK, xdr([lid])));
      inbox.end('Tektronix link closed');
      setTimeout(() => ws.close(), 200);
    },
    onClose: null,
  };
  bridgeInbox(ws, inbox, (why) => link.onClose?.(why));
  await bridgeOpened(ws);
  // create_link: a client id, no lock, the device "inst0"; the answer: error, link id, abort port, the largest write.
  try {
    const r = await call(CREATE_LINK, xdr([(Math.random() * 0x40000000) | 0, 0, 0], new TextEncoder().encode('inst0')));
    if (r.getInt32(0)) throw vxiError('create_link', r.getInt32(0));
    lid = r.getInt32(4);
    maxSend = Math.max(64, Math.min(r.getUint32(12) || 4096, 1 << 20));
  } catch (e) {
    ws.close();
    throw e;
  }
  return link;
}
