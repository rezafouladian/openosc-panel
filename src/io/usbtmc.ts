// An instrument over USB: USBTMC (USB488 subclass) through WebUSB, shared by the panels that speak SCPI (Tektronix
// scopes, the Siglent SDM and SDS). The same SCPI as over the network, framed in USBTMC bulk messages (USBTMC 1.0,
// §3.2–3.3): a 12-byte header [MsgID, bTag, ~bTag, 0, TransferSize u32 LE, attributes, 3 reserved], the data, padding
// to 4 bytes. A query's answer is asked for (REQUEST_DEV_DEP_MSG_IN, up to a size) and read from bulk IN until a
// transfer has EOM set.
// The MDO3104 (VID 0x0699, PID 0x0408): interface 0, class 0xFE/3/1, bulk OUT 2, bulk IN 1 (interrupt IN 3 unused).
// macOS gives no driver to it, so the browser can claim it; on Windows a VISA's USBTMC driver keeps it from the browser
// (WinUSB must be its driver), on Linux the kernel's usbtmc driver may. Siglent (VID 0xF4EC): the SDS1204X-E checked
// (short messages only, the newest answer kept: `maxMessage`); the SDM3055 not yet tried.
import { hostOs } from '../platform';

// The part of WebUSB the link uses (no DOM types for it in this project).
type UsbEndpoint = { endpointNumber: number; direction: 'in' | 'out'; type: 'bulk' | 'interrupt' | 'isochronous' };
type UsbInterface = { interfaceNumber: number; alternate: { interfaceClass: number; interfaceSubclass: number; endpoints: UsbEndpoint[] } };
type Setup = { requestType: 'class'; recipient: 'interface'; request: number; value: number; index: number };
type InResult = { status: 'ok' | 'stall' | 'babble'; data?: DataView };
type UsbDev = {
  vendorId: number;
  productId?: number;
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

const TMC = { interfaceClass: 0xfe, interfaceSubclass: 3 };
const DEV_DEP_MSG_OUT = 1, REQUEST_DEV_DEP_MSG_IN = 2, INITIATE_CLEAR = 5, CHECK_CLEAR_STATUS = 6;
const EOM = 1;
const CHUNK = 1 << 22; // asked for per answer part (the MDO3104 sends at most 161 792 bytes a part whatever is asked)
const sleep = (ms: number) => new Promise<null>((r) => setTimeout(() => r(null), ms));
// A transfer, or null when it has not ended in `ms` (WebUSB transfers have no timeout; the late one stays pending until
// the device is closed). A failed transfer counts as one that did not end.
const within = <T>(p: Promise<T>, ms: number) => Promise.race([p.catch(() => null), sleep(ms)]);

// Which instruments a panel takes: the maker's USB vendor ID, what the instrument is called in messages ('scope',
// 'multimeter'), and, when one maker's other instruments may be granted too (Siglent's scopes and meters share a
// vendor ID), which granted device is this panel's without the chooser (none passes: the chooser). `maxMessage`: the
// longest program message (bytes of SCPI text) the instrument takes over USB; a longer line is sent as several,
// split at its ';' (see splitMessage), and their answers joined again. The SDS1204X-E's bulk OUT stops (NAKs every
// transfer, a device clear stalls) after a message of ~55 bytes (48 went through; 2026-12-19). `readSize`: the bytes
// asked of a part's first read (default CHUNK + 512, 4 MB, for the MDO's parts of up to 161 792 bytes in one transfer);
// the browser sets a buffer of that size aside for each read, so an instrument whose transfers are small (the
// SDS1204X-E's are 64 bytes) asks less: the rest of a part comes in further reads either way.
export type UsbTmcKind = { vendorId: number; what: string; ours?: (d: UsbDev) => boolean; maxMessage?: number; readSize?: number };

// A line of SCPI cut at its ';' (outside quoted strings) into messages of at most `max` characters; a unit longer than
// that goes alone. The leading ':' of a unit after the first stays: a message may begin with an absolute header.
export function splitMessage(line: string, max: number): string[] {
  const units: string[] = [];
  let cur = '', quoted = false;
  for (const ch of line) {
    if (ch === '"') quoted = !quoted;
    if (ch === ';' && !quoted) { units.push(cur); cur = ''; } else cur += ch;
  }
  units.push(cur);
  const out: string[] = [];
  for (const u of units) {
    if (out.length && out[out.length - 1].length + 1 + u.length <= max) out[out.length - 1] += ';' + u;
    else out.push(u);
  }
  return out.filter((m) => m.trim() !== '');
}
// Whether a message asks for an answer (a '?' outside quoted strings).
const asks = (m: string) => m.replace(/"[^"]*"/g, '').includes('?');

// A USBTMC device of `kind` the page may use: one granted before (no chooser), else the browser's chooser, which
// needs a click on the page. The chooser lists the maker's USBTMC devices (WebUSB matches the class on an interface).
export async function pickUsb(kind: UsbTmcKind): Promise<UsbDev> {
  const usb = webUsb();
  if (!usb) throw new Error('this browser has no WebUSB: use Chrome, Edge or Opera on a desktop, from https or localhost');
  const granted = (await usb.getDevices()).filter((d) => d.vendorId === kind.vendorId && (kind.ours?.(d) ?? true));
  if (granted.length) return granted[0];
  try {
    return await usb.requestDevice({ filters: [{ vendorId: kind.vendorId, classCode: TMC.interfaceClass, subclassCode: TMC.interfaceSubclass }] });
  } catch (e) {
    throw new Error(e instanceof Error && e.name === 'NotFoundError' ? `no ${kind.what} was picked` : String(e));
  }
}

// A USBTMC link: program messages out (each line one message), response messages in, whole. Its shape fits the
// Tektronix link (TekLink in src/tek/io/conn.ts) and the Siglent one (ScpiConn in src/io/scpi.ts).
type UsbTmcLink = {
  via: 'usb';
  name: string; // shown: USBTMC
  send(lines: readonly string[]): Promise<void>;
  recv(ms: number): Promise<Uint8Array>;
  close(): void;
  onClose: ((why: string) => void) | null; // it went down by itself, and why (not called for close())
};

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

// What to do about a driver that keeps the instrument (`what`) from the browser, on this system.
function driverHint(why: string, what: string) {
  const os = hostOs();
  if (os === 'windows') return `${why}: on Windows the ${what} needs the WinUSB driver (Zadig: see the note on the connect screen)`;
  if (os === 'linux') return `${why}: on Linux install the panel's udev rules (see the note on the connect screen)`;
  return why;
}

async function openTmc(dev: UsbDev, what: string) {
  await dev.open().catch((e: unknown) => {
    // Windows: another driver than WinUSB holds the scope (NI-VISA's IVI USBTMC driver); Linux: no udev rule gives the
    // user the device (both "Access denied", checked 2026-12-16).
    const { name, message } = (e ?? {}) as { name?: string; message?: string };
    if (name === 'SecurityError' || /access denied/i.test(message ?? '')) throw new Error(driverHint(`the browser may not open the ${what} over USB (access denied)`, what));
    throw e;
  });
  if (!dev.configuration) await dev.selectConfiguration(1);
  const ep = tmcOf(dev);
  await dev.claimInterface(ep.iface).catch((e: unknown) => {
    // Linux: the kernel's usbtmc driver holds the interface (checked 2026-12-16, Ubuntu 22.04); the rules release it.
    if (hostOs() !== 'linux') throw e;
    throw new Error(driverHint(`${(e as { message?: string })?.message ?? String(e)} (the kernel's usbtmc driver holds it)`, what));
  });
  return ep;
}

// What an earlier session left on bulk IN: the rest of an answer part (a tab closed or reloaded, or a query given up,
// in the middle of one). Until it is read the MDO3104 answers no control request, so no device clear either. Read and
// dropped until a read waits 150 ms; closing the device then cancels that read.
async function drain(dev: UsbDev, ep: number) {
  let n = 0;
  const more = (r: InResult | null) => r?.status === 'ok' && !!r.data?.byteLength; // a stall or nothing: done
  for (let r = await within(dev.transferIn(ep, 1 << 20), 150); more(r); r = await within(dev.transferIn(ep, 1 << 20), 150)) n += r!.data!.byteLength;
  await dev.close().catch(() => {});
  return n;
}

// A device clear (USBTMC INITIATE_CLEAR, CHECK_CLEAR_STATUS until done, then the bulk OUT halt cleared): drops an
// answer a session left unread (seen on the MDO3104: the next query gets its own answer). Settings are untouched.
// A device without it (the SDS1204X-E stalls INITIATE_CLEAR) is left as it is: the drain before is all it gets.
async function deviceClear(dev: UsbDev, iface: number, out: number, what: string) {
  const ctl = async (request: number, length: number) => {
    const r = await within(dev.controlTransferIn({ requestType: 'class', recipient: 'interface', request, value: 0, index: iface }, length), 1000);
    if (!r) throw new Error(`the ${what}'s USB interface does not answer: unplug the ${what} and plug it in again`);
    // A stall (the SDS1204X-E's INITIATE_CLEAR) comes from Chrome with an empty DataView: no answer.
    return r.status === 'ok' && r.data && r.data.byteLength > 0 ? r.data.getUint8(0) : undefined;
  };
  if ((await ctl(INITIATE_CLEAR, 1)) !== 1) return; // nothing to clear
  for (let i = 0; i < 100 && (await ctl(CHECK_CLEAR_STATUS, 2)) === 2; i++) await sleep(10); // 2: still clearing
  await dev.clearHalt('out', out);
}

export async function usbLink(dev: UsbDev, kind: UsbTmcKind): Promise<UsbTmcLink> {
  const { what, maxMessage } = kind, firstRead = kind.readSize ?? CHUNK + 512;
  await drain(dev, (await openTmc(dev, what)).in);
  const ep = await openTmc(dev, what);
  await deviceClear(dev, ep.iface, ep.out, what);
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
    link.onClose?.(`the ${what} was unplugged`);
  };
  usb?.addEventListener('disconnect', unplugged);

  const out = async (bytes: Uint8Array) => {
    if (closed) throw new Error('USB link closed');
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
    const first = await read(firstRead);
    if (first.length < 12 || first[0] !== REQUEST_DEV_DEP_MSG_IN || first[1] !== t) throw new Error('USB read: an answer out of step');
    const size = new DataView(first.buffer, first.byteOffset).getUint32(4, true);
    const chunks = [first.subarray(12)];
    for (let got = first.length - 12; got < size; got += chunks[chunks.length - 1].length) chunks.push(await read(size - got + 3));
    return { data: join(chunks).subarray(0, size), eom: (first[8] & EOM) !== 0 };
  };

  const message = async () => {
    const parts: Uint8Array[] = [];
    for (let p = await part(); ; p = await part()) {
      parts.push(p.data);
      if (p.eom) return join(parts);
    }
  };
  // A line sent as several messages (only with `maxMessage`): the messages not sent yet, per line, for recv. The
  // SDS1204X-E keeps only the newest message's answer (TDIV?, SARA?, TRMD? sent before any read: only TRMD?'s came,
  // 2026-12-19), so a message goes out only once the one before has been answered.
  const pending: string[][] = [];
  const sendOne = async (m: string) => {
    const data = new TextEncoder().encode(m + '\n');
    const msg = new Uint8Array(12 + data.length + (-data.length & 3));
    msg.set(header(DEV_DEP_MSG_OUT, nextTag(), data.length, EOM));
    msg.set(data, 12);
    await out(msg);
  };
  // Sends `rest`'s messages up to the first that asks for an answer; whether one did.
  const sendUntilAsked = async (rest: string[]) => {
    while (rest.length) {
      const m = rest.shift()!;
      await sendOne(m);
      if (asks(m)) return true;
    }
    return false;
  };

  const link: UsbTmcLink = {
    via: 'usb',
    name: 'USBTMC',
    async send(lines) {
      for (const line of lines) {
        const msgs = maxMessage && line.length > maxMessage ? splitMessage(line, maxMessage) : [line];
        if (msgs.length > 1 && msgs.some(asks)) {
          pending.push(msgs);
          await sendUntilAsked(msgs);
        } else for (const m of msgs) await sendOne(m);
      }
    },
    // The next response message; a split line's answers joined with ';' into one, as the line's own would be: each
    // read before the next message is sent.
    async recv() {
      const rest = pending.shift();
      if (!rest) return message();
      const all: Uint8Array[] = [];
      for (;;) {
        const m = await message();
        const more = rest.length > 0 && await sendUntilAsked(rest);
        // Each message's end ('\n') dropped but the last's (one byte only: a block's data may end in 0x0A too).
        all.push(more && m[m.length - 1] === 0x0a ? m.subarray(0, -1) : m);
        if (!more) return join(all);
        all.push(SEMI);
      }
    },
    close: () => { if (!closed) shut(); },
    onClose: null,
  };
  return link;
}

const SEMI = new Uint8Array([0x3b]);

function join(parts: Uint8Array[]) {
  if (parts.length === 1) return parts[0];
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) { out.set(p, at); at += p.length; }
  return out;
}
