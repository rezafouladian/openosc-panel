// The simulated VirtualBench's bus traffic and decoders (vb-fake.mts): an SPI transfer on D10 (SCLK), D11 (MOSI),
// D12 (CS, active low) and an I2C one on D13 (SDA), D14 (SCL), each a script of the decoded entries the device would
// give and the line levels that carry them. A slot's decoder gives the script's entries when it is set on those
// lines with the script's settings, else idle only. Zoom reads as on the live VB-8034 (src/vb/bus.ts): the window's
// centre from the trigger and its size in ticks, clipped to the record; one entry a zoom sample (the last).
import { ENUMS } from '../src/vb/schema.ts';
import type { Value } from '../src/vb/thrift.ts';

const TICKS = 3e9, US = 1e-6;
const ST = { Idle: 0, Data: 3, AddrWrite: 5, Stop: 14, Start: 15, Ack: 17 } as const;
type Req = Record<string, Value>;
type Script = { period: number; entries: [t: number, state: number, data: number][] };
export class BusError extends Error {
  code: number;
  constructor(code: number) { super(String(code)); this.code = code; }
}

// SPI, mode 0, MSB first, 1 µs bits: CS low 5–24 µs of every 50 µs, A5 from 6 µs, 3C from 15 µs.
const SPI_WORDS = [[6, 0xa5], [15, 0x3c]] as const;
const SPI: Script = { period: 50 * US, entries: [[0, ST.Idle, 0], ...SPI_WORDS.flatMap(([s, v]) => [[s * US, ST.Data, v], [(s + 8) * US, ST.Idle, 0]] as [number, number, number][])] };
// I2C, 2 µs bits from 11 µs of every 100 µs: Start, address 0x50 write, Ack, 3C, Ack, Stop.
const I2C_BITS = [...bits(0x50 << 1), 0, ...bits(0x3c), 0];
const I2C: Script = {
  period: 100 * US,
  entries: [[0, ST.Idle, 0], [10 * US, ST.Start, 0], [11 * US, ST.AddrWrite, 0x50], [27 * US, ST.Ack, 0], [29 * US, ST.Data, 0x3c], [45 * US, ST.Ack, 0], [48 * US, ST.Stop, 0], [49 * US, ST.Idle, 0]],
};
function bits(v: number) { return Array.from({ length: 8 }, (_, i) => (v >> (7 - i)) & 1); }
const phase = (t: number, period: number) => ((t % period) + period) % period;

// Line k's level at t, for the bus lines (D10–D14); null for others.
export function busLine(k: number, t: number): number | null {
  if (k >= 10 && k <= 12) {
    const u = phase(t, SPI.period) / US, w = SPI_WORDS.find(([s]) => u >= s && u < s + 8);
    if (k === 12) return u >= 5 && u < 24 ? 0 : 1;
    if (!w) return 0;
    const b = Math.floor(u - w[0]);
    return k === 10 ? (u - w[0] - b >= 0.5 ? 1 : 0) : (w[1] >> (7 - b)) & 1;
  }
  if (k === 13 || k === 14) {
    const u = phase(t, I2C.period) / US, sda = k === 13;
    if (u < 10 || u >= 49) return 1;
    if (u < 11) return sda ? 0 : 1; // Start: SDA falls with SCL high
    if (u >= 47) return sda ? 0 : u >= 48 ? 1 : 0; // Stop: SCL rises, then SDA
    const cell = Math.floor((u - 11) / 2);
    return sda ? I2C_BITS[cell] : (u - 11) % 2 >= 1 ? 1 : 0;
  }
  return null;
}
export const busPeriod = (k: number) => (k >= 10 && k <= 12 ? SPI.period : k === 13 || k === 14 ? I2C.period : null);

type Slot = { type: number; q: Req } | null;
export type Rec = { trig: number; acq: number; pre: number; laPeriod: number; lines: number[] }; // trig: the trigger, absolute s

export class FakeBuses {
  slots: Slot[] = Array<Slot>(8).fill(null);
  private lines: (spec: string) => number[];
  private logic: (k: number, t: number) => number;
  constructor(lines: (spec: string) => number[], logic: (k: number, t: number) => number) { this.lines = lines; this.logic = logic; }
  private slot(bus: Value) {
    const m = /^mso\/bus([0-7])$/.exec(String(bus).trim());
    if (!m) throw new BusError(-375905);
    return +m[1];
  }
  private one(name: Value) { const l = this.lines(String(name)); if (l.length !== 1) throw new BusError(-375902); return String(name); }
  spi(a: Req) {
    if (String(a.ChipSelectChannel) === '') throw new BusError(-375902); // live VB-8034, also with ClockIdleTime framing
    if (!((a.WordLength as number) >= 4 && (a.WordLength as number) <= 32)) throw new BusError(-375902);
    const q = { ...a, DataChannel: this.one(a.DataChannel), ClockChannel: this.one(a.ClockChannel), ChipSelectChannel: this.one(a.ChipSelectChannel), BusEnabled: a.EnableBus };
    this.slots[this.slot(a.Bus)] = { type: ENUMS.LCI_MSO_BusType.SPI, q };
  }
  i2c(a: Req) {
    this.slots[this.slot(a.Bus)] = { type: ENUMS.LCI_MSO_BusType.I2C, q: { BusEnabled: a.EnableBus, DataChannel: this.one(a.DataChannel), ClockChannel: this.one(a.ClockChannel), FramingMode: 0 } };
  }
  deconfigure(a: Req) { this.slots[this.slot(a.Bus)] = null; }
  // A comma list of slots or a range (mso/bus0:3), as the live daemon takes them.
  // Up to 32 lines; CLK lines only alone (live VB-8034: mixed −375900). The list kept as given.
  parallel(a: Req) {
    const lines = this.lines(String(a.Channels));
    if (lines.length > 32 || (lines.some((k) => k >= 32) && lines.some((k) => k < 32))) throw new BusError(-375900);
    this.slots[this.slot(a.Bus)] = { type: ENUMS.LCI_MSO_BusType.Parallel, q: { BusEnabled: a.EnableBus, Channels: String(a.Channels), DataOrder: a.DataOrder } };
  }
  types(a: Req) {
    return String(a.Bus).split(',').flatMap((part) => {
      const m = /^mso\/bus([0-7])(?::([0-7]))?$/.exec(part.trim());
      if (!m) throw new BusError(-375905);
      const x = +m[1], y = m[2] === undefined ? x : +m[2];
      return Array.from({ length: y - x + 1 }, (_, i) => this.slots[x + i]?.type ?? ENUMS.LCI_MSO_BusType.None);
    });
  }
  query(a: Req, type: number) {
    const s = this.slots[this.slot(a.Bus)];
    if (!s || s.type !== type) throw new BusError(-375902);
    return s.q;
  }
  // A parallel slot's blob: only its lines, bit 0's first (compression 1; live VB-8034: the list reversed for MSBFirst).
  private parBlob(q: Req) {
    const lines = this.lines(String(q.Channels)), bits = q.DataOrder === ENUMS.LCI_MSO_DataOrder.MSBFirst ? lines.reverse() : lines;
    const b = new Uint8Array(8 + bits.length);
    b[1] = 1; b[2] = 1;
    new DataView(b.buffer).setUint32(4, bits.length, true);
    b.set(bits, 8);
    return b;
  }
  // The script a slot decodes: its lines and settings must be the script's.
  private scriptOf(s: Slot): Script | null {
    if (!s?.q.BusEnabled) return null;
    const q = s.q, E = ENUMS;
    if (s.type === E.LCI_MSO_BusType.I2C) return q.DataChannel === 'mso/d13' && q.ClockChannel === 'mso/d14' ? I2C : null;
    const spi = q.ClockChannel === 'mso/d10' && q.DataChannel === 'mso/d11' && q.ChipSelectChannel === 'mso/d12' && q.WordLength === 8
      && q.SampleEdge === E.LCI_Edge.Rising && q.DataOrder === E.LCI_MSO_DataOrder.MSBFirst && q.FramingMode === E.LCI_MSO_SPIFramingMode.ChipSelect && q.ChipSelectPolarity === E.LCI_Polarity.IdleHigh;
    return spi ? SPI : null;
  }
  zoomReads = 0;
  zoomRead(a: Req, rec: Rec | null) {
    if (!rec) throw new BusError(-375909);
    this.zoomReads++;
    const per = a.ZoomSamplePeriod as number, dt = per / TICKS;
    if (per < Math.round(rec.laPeriod * TICKS)) throw new BusError(-375994); // finer than the record (live)
    const size = (a.ZoomWindowSize as number) / TICKS, mid = (a.ZoomOffset as number) / TICKS;
    const lo = Math.max(-rec.pre, mid - size / 2), hi = Math.min(rec.acq - rec.pre, mid + size / 2);
    const n = Math.max(0, Math.floor((hi - lo) / dt)) + 1, at = (j: number) => rec.trig + lo + j * dt;
    // As the live VB-8034's: per sample 2 bits a line, packed, the low one the level (deep.ts zoomLogic).
    const nl = rec.lines.length, ts = new DataView(new ArrayBuffer(n * 4)), data = new Uint8Array(Math.ceil((n * nl) / 4));
    for (let j = 0; j < n; j++) {
      ts.setUint32(j * 4, j, true);
      rec.lines.forEach((k, i) => { const p = 2 * (j * nl + i); if (this.logic(k, at(j))) data[p >> 3] |= 1 << (p & 7); });
    }
    const used = this.slots.flatMap((s, i) => (s?.q.BusEnabled ? [i] : []));
    return {
      TriggerReason: 0, LARawTimestamps: new Uint8Array(ts.buffer), LARawData: data, LAChannels: rec.lines,
      LAT0OffsetFromTrigger: Math.round(lo * 1e12), CoercedSamplePeriod: per, DataID: 0, BusChannels: used,
      BusSampleData: used.map((i) => (this.slots[i]!.type === ENUMS.LCI_MSO_BusType.Parallel ? this.parBlob(this.slots[i]!.q) : blob(entries(this.scriptOf(this.slots[i]), rec.trig + lo, dt, n)))),
    };
  }
}

// The script's entries in a window from `a` (absolute s), n zoom samples of dt: the one in effect at the start at
// sample 0, then each at its sample, a later one in the same sample taking its place.
function entries(sc: Script | null, a: number, dt: number, n: number): [number, number, number][] {
  if (!sc) return [[0, ST.Idle, 0]];
  const out: [number, number, number][] = [];
  const first = Math.floor(a / sc.period), last = Math.floor((a + n * dt) / sc.period);
  for (let p = first; p <= last; p++) {
    for (const [t, state, v] of sc.entries) {
      const j = Math.floor((p * sc.period + t - a) / dt);
      if (j >= n) break;
      const e: [number, number, number] = [Math.max(0, j), state, v];
      if (out.length && out[out.length - 1][0] === e[0]) out[out.length - 1] = e;
      else out.push(e);
    }
  }
  return out;
}

function blob(es: [number, number, number][]) {
  const n = es.length, b = new Uint8Array(9 * n + 8), v = new DataView(b.buffer);
  v.setUint32(4, n, true);
  es.forEach(([s, state, d], j) => { v.setUint32(8 + 4 * j, s, true); b[8 + 4 * n + j] = state; v.setUint32(8 + 5 * n + 4 * j, d, true); });
  return b;
}
