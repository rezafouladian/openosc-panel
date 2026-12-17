// Message pipes to a VirtualBench: each carries whole Thrift messages, one connection to the daemon (its instrument
// sessions live and die with it).
//  * Network: a WebSocket to the panel's bridge (scripts/vb-bridge.mjs, or `npm run dev`), which relays raw bytes to
//    TCP 9090. Thrift framed transport: every message is preceded by its length (u32 big-endian).
//  * USB: WebHID, one HID interface per connection (the device has four). Every report is 512 bytes: id 0xD5, u16 LE
//    length (0xFFFF keep-alive, 0xFFFE close), up to 509 bytes of the unframed message stream. The device drops the
//    connection's sessions after a few quiet seconds, so a keep-alive goes out every second.
import type { VbVia } from '../model';
import { bridgeInbox, bridgeOpened, Inbox } from '../../inbox';
import { messageEnd } from '../thrift';
import { hostOs } from '../../platform';

export type MsgPipe = {
  via: VbVia;
  send(msg: Uint8Array): Promise<void>;
  // The next whole message; rejects once the pipe is closed.
  recv(): Promise<Uint8Array>;
  // `why`: the panel gave up on the link (a call went unanswered): reported through onClose as a loss. Without it, a
  // deliberate close, reported to no one.
  close(why?: string): void;
  // The link went down (by itself, or close(why)), and why.
  onClose: ((reason: string) => void) | null;
};

// The framed transport's cut: 4 + length once it has all arrived.
export function framedCut(b: Uint8Array) {
  if (b.length < 4) return -1;
  const n = ((b[0] << 24) | (b[1] << 16) | (b[2] << 8) | b[3]) >>> 0;
  return b.length >= 4 + n ? 4 + n : -1;
}

export function framed(msg: Uint8Array) {
  const out = new Uint8Array(4 + msg.length);
  new DataView(out.buffer).setUint32(0, msg.length);
  out.set(msg, 4);
  return out;
}

// ---------------------------------------------------------------- network, through the bridge
// `url`: the bridge's socket with the device's address, e.g. ws://localhost:8090/vb?host=10.0.0.5
export async function wsPipe(url: string): Promise<MsgPipe> {
  const ws = new WebSocket(url);
  const inbox = new Inbox(framedCut, true);
  const pipe: MsgPipe = {
    via: 'net',
    async send(msg) {
      if (ws.readyState !== WebSocket.OPEN) throw new Error('VirtualBench link closed');
      ws.send(framed(msg));
    },
    recv: () => inbox.next(),
    close: (why) => {
      const was = inbox.closed;
      ws.close();
      inbox.end(why);
      if (why && !was) pipe.onClose?.(why);
    },
    onClose: null,
  };
  bridgeInbox(ws, inbox, (why) => pipe.onClose?.(why));
  await bridgeOpened(ws);
  return pipe;
}

// ---------------------------------------------------------------- USB HID
// NI's vendor ID; the product ID is the protocol's LCI_Product: VB-8012 / 8034 / 8054, then Digilent's Analog
// Discovery Pro ADP5250 / 5470 / 5490 (WaveForms's driver lists them so; only the VB-8034 tried).
const VB_VID = 0x3923;
const VB_PIDS = [0x76f6, 0x77de, 0x78b4, 0x7ab9, 0x7aba, 0x7abb];
const REPORT_ID = 0xd5;
const REPORT = 511; // bytes after the report id
const PAYLOAD = 509;
const KEEPALIVE = 0xffff, CLOSE = 0xfffe;
const KEEPALIVE_MS = 1000;

// The minimal WebHID surface used here (lib.dom has no WebHID types).
type HidDevice = {
  opened: boolean;
  open(): Promise<void>;
  close(): Promise<void>;
  sendReport(id: number, data: BufferSource): Promise<void>;
  addEventListener(type: 'inputreport', fn: (e: { reportId: number; data: DataView }) => void): void;
  removeEventListener(type: 'inputreport', fn: (e: { reportId: number; data: DataView }) => void): void;
  productName: string;
  collections?: { usagePage: number; usage: number }[];
};
type Hid = {
  requestDevice(o: { filters: { vendorId: number; productId: number }[] }): Promise<HidDevice[]>;
  getDevices(): Promise<HidDevice[]>;
};
export const hid = (): Hid | undefined => (navigator as unknown as { hid?: Hid }).hid;

// The VirtualBench's vendor-page interfaces (usage page 0xFF00), one per possible connection. A user gesture is
// needed the first time; afterwards getDevices() returns them without one.
export async function pickHid(): Promise<HidDevice[]> {
  const h = hid();
  if (!h) throw new Error('this browser has no WebHID: use Chrome, Edge or Opera on a desktop');
  const granted = (await h.getDevices()).filter(isVb);
  const list = granted.length ? granted : await h.requestDevice({ filters: VB_PIDS.map((productId) => ({ vendorId: VB_VID, productId })) });
  return list.filter(isVb);
}
const isVb = (d: HidDevice) => !d.collections?.length || d.collections.some((c) => c.usagePage === 0xff00);

function report(length: number, payload?: Uint8Array) {
  const r = new Uint8Array(REPORT);
  r[0] = length & 0xff;
  r[1] = length >> 8;
  if (payload) r.set(payload, 2);
  return r;
}

export async function hidPipe(device: HidDevice): Promise<MsgPipe> {
  if (!device.opened) {
    await device.open().catch((e: unknown) => {
      // Linux: without a udev rule the hidraw nodes are root's ("Failed to open the device"; Ubuntu 22.04).
      if (hostOs() !== 'linux') throw e;
      throw new Error(`${(e as { message?: string })?.message ?? String(e)} (on Linux the VirtualBench needs the panel's udev rules: see the note on the connect screen)`);
    });
  }
  const inbox = new Inbox(messageEnd);
  let chain = Promise.resolve();
  const write = (r: Uint8Array<ArrayBuffer>) => (chain = chain.then(() => device.sendReport(REPORT_ID, r)));
  const onReport = (e: { reportId: number; data: DataView }) => {
    if (e.reportId !== REPORT_ID) return;
    const d = new Uint8Array(e.data.buffer, e.data.byteOffset, e.data.byteLength);
    const n = d[0] | (d[1] << 8);
    if (n === KEEPALIVE) return;
    if (n === CLOSE) return shut('the VirtualBench closed the USB connection');
    inbox.push(d.slice(2, 2 + Math.min(n, PAYLOAD, d.length - 2)));
  };
  const timer = setInterval(() => void write(report(KEEPALIVE)).catch(() => shut('the USB device is gone')), KEEPALIVE_MS);
  // lost: why the link went down by itself; undefined for close().
  const shut = (lost?: string) => {
    if (inbox.closed) return;
    clearInterval(timer);
    device.removeEventListener('inputreport', onReport);
    inbox.end(lost);
    if (lost) pipe.onClose?.(lost);
  };
  device.addEventListener('inputreport', onReport);
  const pipe: MsgPipe = {
    via: 'usb',
    async send(msg) {
      for (let i = 0; i < msg.length; i += PAYLOAD) {
        const piece = msg.subarray(i, i + PAYLOAD);
        await write(report(piece.length, piece));
      }
    },
    recv: () => inbox.next(),
    close(why) {
      void write(report(CLOSE)).catch(() => {}).finally(() => device.close().catch(() => {}));
      shut(why);
    },
    onClose: null,
  };
  return pipe;
}
