// The Tektronix scope over USB: USBTMC (USB488 subclass) through WebUSB. The same SCPI as the socket server, framed
// in USBTMC bulk messages (USBTMC 1.0, §3.2–3.3): a 12-byte header [MsgID, bTag, ~bTag, 0, TransferSize u32 LE,
// attributes, 3 reserved], the data, padding to 4 bytes. A query's answer is asked for (REQUEST_DEV_DEP_MSG_IN, up to
// a size) and read from bulk IN until a transfer has EOM set.
// The MDO3104 (VID 0x0699, PID 0x0408): interface 0, class 0xFE/3/1, bulk OUT 2, bulk IN 1 (interrupt IN 3 unused).
// macOS gives no driver to it, so the browser can claim it; on Windows a VISA's USBTMC driver keeps it from the browser
// (WinUSB must be its driver), on Linux the kernel's usbtmc driver may.
import type { TekLink } from './conn';
import { hostOs } from '../../platform';

// The part of WebUSB the link uses (no DOM types for it in this project).
type UsbEndpoint = { endpointNumber: number; direction: 'in' | 'out'; type: 'bulk' | 'interrupt' | 'isochronous' };
type UsbInterface = { interfaceNumber: number; alternate: { interfaceClass: number; interfaceSubclass: number; endpoints: UsbEndpoint[] } };
type Setup = { requestType: 'class'; recipient: 'interface'; request: number; value: number; index: number };
type InResult = { status: 'ok' | 'stall' | 'babble'; data?: DataView };
type UsbDev = {
  vendorId: number;
  productName?: string;
  configuration: { interfaces: UsbInterface[] } | null;
  open(): Promise<void>;
  close(): Promise<void>;
  selectConfiguration(n: number): Promise<void>;
  claimInterface(n: number): Promise<void>;
  controlTransferIn(setup: Setup, length: number): Promise<InResult>;
  transferOut(ep: number, data: Uint8Array): Promise<{ status: string }>;
  transferIn(ep: number, length: number): Promise<InResult>;
  clearHalt(direction: 'in' | 'out', ep: number): Promise<void>;
};
type Usb = {
  getDevices(): Promise<UsbDev[]>;
  requestDevice(o: { filters: { vendorId: number; classCode?: number; subclassCode?: number }[] }): Promise<UsbDev>;
  addEventListener(type: 'disconnect', fn: (e: { device: UsbDev }) => void): void;
  removeEventListener(type: 'disconnect', fn: (e: { device: UsbDev }) => void): void;
};
export const webUsb = (): Usb | undefined => (typeof navigator === 'undefined' ? undefined : (navigator as unknown as { usb?: Usb }).usb);

const TEK_VID = 0x0699;
const TMC = { interfaceClass: 0xfe, interfaceSubclass: 3 };
const DEV_DEP_MSG_OUT = 1, REQUEST_DEV_DEP_MSG_IN = 2, INITIATE_CLEAR = 5, CHECK_CLEAR_STATUS = 6;
const EOM = 1;
const CHUNK = 1 << 22; // asked for per answer part (the MDO3104 sends at most 161 792 bytes a part whatever is asked)
const sleep = (ms: number) => new Promise<null>((r) => setTimeout(() => r(null), ms));
// A transfer, or null when it has not ended in `ms` (WebUSB transfers have no timeout; the late one stays pending until
// the device is closed). A failed transfer counts as one that did not end.
const within = <T>(p: Promise<T>, ms: number) => Promise.race([p.catch(() => null), sleep(ms)]);

// A Tektronix USBTMC device the page may use: one granted before (no chooser), else the browser's chooser, which
// needs a click on the page.
export async function pickUsb(): Promise<UsbDev> {
  const usb = webUsb();
  if (!usb) throw new Error('this browser has no WebUSB: use Chrome, Edge or Opera on a desktop, from https or localhost');
  const granted = (await usb.getDevices()).filter((d) => d.vendorId === TEK_VID);
  if (granted.length) return granted[0];
  try {
    return await usb.requestDevice({ filters: [{ vendorId: TEK_VID, classCode: TMC.interfaceClass, subclassCode: TMC.interfaceSubclass }] });
  } catch (e) {
    throw new Error(e instanceof Error && e.name === 'NotFoundError' ? 'no scope was picked' : String(e));
  }
}

// The USBTMC interface and its bulk endpoints.
function tmcOf(dev: UsbDev) {
  for (const i of dev.configuration?.interfaces ?? []) {
    const a = i.alternate;
    if (a.interfaceClass !== TMC.interfaceClass || a.interfaceSubclass !== TMC.interfaceSubclass) continue;
    const bulk = (dir: 'in' | 'out') => a.endpoints.find((e) => e.type === 'bulk' && e.direction === dir)?.endpointNumber;
    const out = bulk('out'), inp = bulk('in');
    if (out !== undefined && inp !== undefined) return { iface: i.interfaceNumber, out, in: inp };
  }
  throw new Error(`${dev.productName ?? 'this device'} has no USBTMC interface`);
}

function header(msgId: number, tag: number, size: number, attr: number) {
  const h = new Uint8Array(12);
  const v = new DataView(h.buffer);
  h.set([msgId, tag, ~tag & 0xff]);
  v.setUint32(4, size, true);
  h[8] = attr;
  return h;
}

// What to do about a driver that keeps the scope from the browser, on this system.
function driverHint(what: string) {
  const os = hostOs();
  if (os === 'windows') return `${what}: on Windows the scope needs the WinUSB driver (Zadig: see the note on the connect screen)`;
  if (os === 'linux') return `${what}: on Linux install the panel's udev rules (see the note on the connect screen)`;
  return what;
}

async function openTmc(dev: UsbDev) {
  await dev.open().catch((e: unknown) => {
    // Windows: another driver than WinUSB holds the scope (NI-VISA's IVI USBTMC driver); Linux: no udev rule gives the
    // user the device (both "Access denied", checked 2026-12-16).
    const { name, message } = (e ?? {}) as { name?: string; message?: string };
    if (name === 'SecurityError' || /access denied/i.test(message ?? '')) throw new Error(driverHint('the browser may not open the scope over USB (access denied)'));
    throw e;
  });
  if (!dev.configuration) await dev.selectConfiguration(1);
  const ep = tmcOf(dev);
  await dev.claimInterface(ep.iface).catch((e: unknown) => {
    // Linux: the kernel's usbtmc driver holds the interface (checked 2026-12-16, Ubuntu 22.04); the rules release it.
    if (hostOs() !== 'linux') throw e;
    throw new Error(driverHint(`${(e as { message?: string })?.message ?? String(e)} (the kernel's usbtmc driver holds it)`));
  });
  return ep;
}

// What an earlier session left on bulk IN: the rest of an answer part (a tab closed or reloaded, or a query given up,
// in the middle of one). Until it is read the MDO3104 answers no control request, so no device clear either. Read and
// dropped until a read waits 150 ms; closing the device then cancels that read.
async function drain(dev: UsbDev, ep: number) {
  let n = 0;
  for (let r = await within(dev.transferIn(ep, 1 << 20), 150); r?.data; r = await within(dev.transferIn(ep, 1 << 20), 150)) n += r.data.byteLength;
  await dev.close().catch(() => {});
  return n;
}

// A device clear (USBTMC INITIATE_CLEAR, CHECK_CLEAR_STATUS until done, then the bulk OUT halt cleared): drops an
// answer a session left unread (seen on the MDO3104: the next query gets its own answer). Settings are untouched.
async function deviceClear(dev: UsbDev, iface: number, out: number) {
  const ctl = async (request: number, length: number) => {
    const r = await within(dev.controlTransferIn({ requestType: 'class', recipient: 'interface', request, value: 0, index: iface }, length), 1000);
    if (!r) throw new Error('the scope\'s USB interface does not answer: unplug the scope and plug it in again');
    return r.data?.getUint8(0);
  };
  if ((await ctl(INITIATE_CLEAR, 1)) !== 1) return; // nothing to clear
  for (let i = 0; i < 100 && (await ctl(CHECK_CLEAR_STATUS, 2)) === 2; i++) await sleep(10); // 2: still clearing
  await dev.clearHalt('out', out);
}

export async function usbLink(dev: UsbDev): Promise<TekLink> {
  await drain(dev, (await openTmc(dev)).in);
  const ep = await openTmc(dev);
  await deviceClear(dev, ep.iface, ep.out);
  const usb = webUsb();
  let tag = 0, closed = false;
  const nextTag = () => (tag = (tag % 255) + 1);
  const shut = () => {
    closed = true;
    usb?.removeEventListener('disconnect', unplugged);
    void dev.close().catch(() => {}); // cancels a read under way
  };
  const unplugged = (e: { device: UsbDev }) => {
    if (e.device !== dev || closed) return;
    shut();
    link.onClose?.('the scope was unplugged');
  };
  usb?.addEventListener('disconnect', unplugged);

  const out = async (bytes: Uint8Array) => {
    if (closed) throw new Error('Tektronix link closed');
    const r = await dev.transferOut(ep.out, bytes);
    if (r.status !== 'ok') throw new Error(`USB write: ${r.status}`);
  };
  const read = async (length: number) => {
    const r = await dev.transferIn(ep.in, length);
    if (r.status !== 'ok' || !r.data) throw new Error(`USB read: ${r.status}`);
    return new Uint8Array(r.data.buffer, r.data.byteOffset, r.data.byteLength);
  };
  // One answer part: asked for, then read (one transfer, or more if it comes short of its size).
  const part = async () => {
    const t = nextTag();
    await out(header(REQUEST_DEV_DEP_MSG_IN, t, CHUNK, 0));
    const first = await read(CHUNK + 512);
    if (first.length < 12 || first[0] !== REQUEST_DEV_DEP_MSG_IN || first[1] !== t) throw new Error('USB read: an answer out of step');
    const size = new DataView(first.buffer, first.byteOffset).getUint32(4, true);
    const chunks = [first.subarray(12)];
    for (let got = first.length - 12; got < size; got += chunks[chunks.length - 1].length) chunks.push(await read(size - got + 3));
    return { data: join(chunks).subarray(0, size), eom: (first[8] & EOM) !== 0 };
  };

  const link: TekLink = {
    via: 'usb',
    name: 'USBTMC',
    async send(lines) {
      for (const line of lines) {
        const data = new TextEncoder().encode(line + '\n');
        const msg = new Uint8Array(12 + data.length + (-data.length & 3));
        msg.set(header(DEV_DEP_MSG_OUT, nextTag(), data.length, EOM));
        msg.set(data, 12);
        await out(msg);
      }
    },
    async recv() {
      const parts: Uint8Array[] = [];
      for (let p = await part(); ; p = await part()) {
        parts.push(p.data);
        if (p.eom) return join(parts);
      }
    },
    close: () => { if (!closed) shut(); },
    onClose: null,
  };
  return link;
}

function join(parts: Uint8Array[]) {
  if (parts.length === 1) return parts[0];
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) { out.set(p, at); at += p.length; }
  return out;
}
