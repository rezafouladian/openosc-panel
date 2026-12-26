// fallow-ignore-file unused-class-member -- WebUSB's methods and fields, called by src/io/usbtmc.ts through navigator.usb
// A USBTMC instrument as WebUSB shows it (the UsbDev of src/io/usbtmc.ts), for the checks: interface 0 class
// 0xFE/3/1, bulk OUT 2, bulk IN 1, interrupt IN 3. A subclass gives it a session (`session`: the lines it receives, a
// device clear) and hands each answer made to `answered`.
// A request for an answer (REQUEST_DEV_DEP_MSG_IN) is met by the next bulk IN read once the answer is made, in parts
// of at most the size asked and `part` bytes (the MDO3104's limit by default); a read with none to give waits (WebUSB
// has no timeout) until close(). As on the MDO3104, an answer part asked for and not read (the device closed under
// it, or the answer made after) stays on bulk IN, and until it is read no control request is answered.
import { assert } from './assert.mts';

export type TmcSession = { push(line: string): void; clear(): void };
// A stalled transfer as Chrome reports it: status 'stall' with an empty DataView, not none (an SDS1204X-E's stalled
// INITIATE_CLEAR read with getUint8(0): "Offset is outside the bounds of the DataView", 2026-12-19).
const STALL = { status: 'stall' as const, data: new DataView(new ArrayBuffer(0)) };

export abstract class FakeUsbTmc {
  abstract vendorId: number;
  abstract productId: number;
  abstract productName: string;
  configuration = { configurationValue: 1, interfaces: [{ interfaceNumber: 0, alternate: { interfaceClass: 0xfe, interfaceSubclass: 3, interfaceProtocol: 1, endpoints: [
    { endpointNumber: 1, direction: 'in', type: 'bulk' }, { endpointNumber: 2, direction: 'out', type: 'bulk' }, { endpointNumber: 3, direction: 'in', type: 'interrupt' }] } }] };
  opened = false;
  claimed = false;
  clears = 0;
  noClear = false; // INITIATE_CLEAR stalls (unsupported: the SDS1204X-E, 2026-12-19)
  outBuf: Buffer | null = null; // the answer made and not yet sent (all of it)
  tail: Buffer | null = null; // a part stuck on bulk IN
  protected abstract session: TmcSession;
  private asked: { tag: number; size: number } | null = null;
  private waiters: (() => void)[] = [];
  private part: number;
  constructor(part = 161_792) { this.part = part; }

  // Hooks: the device opened; an answer not read was dropped for a newer one.
  protected onOpen() {}
  protected dropped() {}

  // The session's answer, whole.
  protected answered(b: Buffer) {
    if (this.outBuf) this.dropped(); // an unread answer is dropped for the new one
    this.outBuf = b;
    if (this.asked && !this.claimed) this.tail = this.nextPart(); // asked for, and nobody reads any more
    this.wake();
  }

  async open() { this.opened = true; this.onOpen(); }
  async close() {
    if (this.claimed && this.asked && this.outBuf) this.tail = this.nextPart(); // a read cancelled under a part
    this.opened = this.claimed = false;
    this.wake();
  }
  async selectConfiguration() {}
  async claimInterface(n: number) { if (!this.opened || n !== 0) throw new Error('cannot claim'); this.claimed = true; }
  async clearHalt() {}

  // INITIATE_CLEAR (5): pending input and output dropped; CHECK_CLEAR_STATUS (6): done. Neither while a part is stuck.
  async controlTransferIn(setup: { request: number }, length: number) {
    await this.until(() => !this.tail);
    if (setup.request === 5 && this.noClear) return STALL;
    if (setup.request === 5) {
      this.clears++;
      this.session.clear();
      this.outBuf = null;
      this.asked = null;
      return { status: 'ok' as const, data: new DataView(new Uint8Array([1]).buffer) };
    }
    if (setup.request === 6) return { status: 'ok' as const, data: new DataView(new Uint8Array([1, 0]).buffer, 0, length) };
    return STALL;
  }

  async transferOut(ep: number, data: Uint8Array) {
    this.live();
    const b = Buffer.from(data), id = b[0], tag = b[1], size = b.readUInt32LE(4);
    if (ep !== 2 || b[2] !== (~tag & 0xff)) return { status: 'stall' };
    if (id === 1) this.session.push(b.subarray(12, 12 + size).toString('latin1').replace(/\n$/, ''));
    if (id === 2) this.asked = { tag, size };
    return { status: 'ok' };
  }

  async transferIn(_ep: number, length: number) {
    await this.until(() => !!this.tail || (!!this.outBuf && !!this.asked));
    const msg = this.tail ?? this.nextPart();
    const data = msg.subarray(0, length);
    this.tail = data.length < msg.length ? msg.subarray(data.length) : null;
    this.wake();
    return { status: 'ok' as const, data: new DataView(data.buffer, data.byteOffset, data.length) };
  }

  // The next part of the answer asked for, its header first (EOM on the last), out of `outBuf`.
  private nextPart() {
    const { tag, size } = this.asked!;
    const data = this.outBuf!.subarray(0, Math.min(size, this.part));
    const rest = this.outBuf!.subarray(data.length);
    this.outBuf = rest.length ? rest : null;
    this.asked = null;
    const h = Buffer.alloc(12);
    h.set([2, tag, ~tag & 0xff]);
    h.writeUInt32LE(data.length, 4);
    h[8] = rest.length ? 0 : 1;
    return Buffer.concat([h, data, Buffer.alloc(-data.length & 3)]);
  }

  // Waits for `ready`, for as long as the interface is claimed (a transfer is cancelled by close()).
  private async until(ready: () => boolean) {
    this.live();
    while (!ready()) {
      await new Promise<void>((r) => this.waiters.push(r));
      this.live();
    }
  }
  private wake() { for (const w of this.waiters.splice(0)) w(); }
  private live() { if (!this.claimed) throw new Error('The transfer was cancelled.'); }
}

// navigator.usb for the checks (Node has none): the devices granted before, the chooser giving `pick` (and granting
// it), the disconnect listeners (`unplug`). `noWebUsb` takes it away again.
type Listener = (e: { device: unknown }) => void;
export function fakeWebUsb(granted: unknown[], pick: unknown) {
  const listeners = new Set<Listener>();
  const usb = {
    granted, picks: 0, filters: [] as unknown[], listeners,
    unplug(device: unknown) { for (const fn of listeners) fn({ device }); },
  };
  Object.defineProperty(globalThis.navigator, 'usb', { configurable: true, value: {
    getDevices: async () => usb.granted,
    requestDevice: async (o: { filters: unknown[] }) => {
      usb.picks++;
      usb.filters = o.filters;
      usb.granted = [...usb.granted, pick];
      return pick;
    },
    addEventListener: (_t: string, fn: Listener) => listeners.add(fn),
    removeEventListener: (_t: string, fn: Listener) => listeners.delete(fn),
  } });
  return usb;
}

// A panel's USB connection without WebUSB (Node has no navigator.usb): refused with a reason.
export async function refusedWithoutUsb(connect: (to: { via: 'usb' }) => Promise<void>, state: () => { link: string; error: string | null }) {
  await connect({ via: 'usb' });
  assert.equal(state().link, 'disconnected');
  assert.match(state().error ?? '', /no WebUSB/);
}

export const noWebUsb = () => Object.defineProperty(globalThis.navigator, 'usb', { configurable: true, value: undefined });
