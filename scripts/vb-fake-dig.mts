// The simulated VirtualBench's digital I/O (vb-fake.mts): the pins dig/0–7 and trig, reserved line by line as on the
// live VB-8034 (sessions on other lines run side by side), and its SPI and I2C instruments. On the SPI bus: a flash
// that answers 9F with its ID, anything else comes back a byte late. On the I2C bus: a 256-byte memory at 0x50.
import { PIN_COUNT, pinName, pinsOf, SPI_HZ } from '../src/vb/dig.ts';
import type { Value } from '../src/vb/thrift.ts';

type Req = Record<string, Value>;
type Kind = 'Dig' | 'SPI' | 'I2C';
export class DigError extends Error {
  code: number;
  constructor(code: number) { super(String(code)); this.code = code; }
}
const BUS_PINS: Record<string, number[]> = { SPI: [0, 1, 2, 3], I2C: [6, 7] };
const FLASH_ID = [0xff, 0xef, 0x40, 0x18];
const POLLS = 2; // a transfer is under way for this many polls

export class FakeDig {
  pins = Array.from({ length: PIN_COUNT }, () => ({ mode: 'in' as 'in' | 'out' | 'sig', level: false, sig: 0 }));
  outside: boolean[] = Array<boolean>(PIN_COUNT).fill(false); // what drives the open pins
  spi = { rate: 100e3, pol: 0, phase: 0, cs: 1 };
  i2c = { rate: 0, addr: 0x60, size: 0, pull: true };
  memory = Uint8Array.from({ length: 256 }, (_, i) => i);
  frames: number[][] = []; // the last SPI transfer, by chip select
  private pointer = 0;
  private xfer: { data: number[]; wrote: number; polls: number; code?: number } = { data: [], wrote: 0, polls: 0 };
  private sessions = new Map<number, { kind: Kind; pins: number[]; conn: number }>();
  private next = 1000;

  // Who holds what, for the checks.
  held() { return [...this.sessions.values()].map((s) => `${s.kind} ${s.pins.map(pinName).join(',')}`).sort(); }
  // Another program's session on some lines.
  reserve(pins: number[]) { const h = this.next++; this.sessions.set(h, { kind: 'Dig', pins, conn: -1 }); return () => this.sessions.delete(h); }
  drop(conn: number) { for (const [h, s] of this.sessions) if (s.conn === conn) this.sessions.delete(h); }
  level(k: number) { const p = this.pins[k]; return p.mode === 'in' ? this.outside[k] : p.level; }

  handle(conn: number, kind: Kind, op: string, a: Req): Value | undefined {
    if (op === 'Read' && kind === 'Dig') return { APIVersionOut: a.APIVersionIn, Data: this.lines(a.Lines).map((k) => this.level(k)) };
    if (op === 'PollTransfer') return this.poll(kind);
    if (op === 'Initialize') return this.open(conn, kind, a);
    const h = (a.InstrumentHandle ?? a.InstrumentHandleIn) as number, s = this.sessions.get(h);
    if (s?.kind !== kind) throw new DigError(-375906);
    if (op === 'Close') { this.sessions.delete(h); return undefined; }
    if (kind === 'Dig') return this.dig(s.pins, op, a);
    return kind === 'SPI' ? this.spiOp(op, a) : this.i2cOp(op, a);
  }

  private lines(list: Value) {
    const l = pinsOf(String(list));
    if (!l.length) throw new DigError(-375905);
    return l;
  }
  private open(conn: number, kind: Kind, a: Req) {
    const pins = kind === 'Dig' ? this.lines(a.Lines) : BUS_PINS[kind];
    for (const s of this.sessions.values()) if (s.pins.some((k) => pins.includes(k))) throw new DigError(-375903);
    const h = this.next++;
    this.sessions.set(h, { kind, pins, conn });
    return { APIVersionOut: a.APIVersionIn, InstrumentHandleOut: h, IsMonitor: false };
  }

  // A bus's pins take their idle levels only once it is configured; after its session they are plain outputs.
  private idle() { [this.spi.pol, 0, null, this.spi.cs].forEach((v, k) => { if (v !== null) this.pins[k] = { mode: 'out', level: !!v, sig: 0 }; }); }

  private dig(mine: number[], op: string, a: Req): Value | undefined {
    const own = (list: Value) => { const l = this.lines(list); if (l.some((k) => !mine.includes(k))) throw new DigError(-375905); return l; };
    const names = (mode: string) => mine.filter((k) => this.pins[k].mode === mode).map(pinName).join(', ');
    switch (op) {
      case 'TristateLines': for (const k of own(a.Lines)) this.pins[k] = { ...this.pins[k], mode: 'in' }; return undefined;
      case 'Write': {
        const data = a.Data as boolean[], l = own(a.Lines);
        if (data.length !== l.length) throw new DigError(-375902);
        l.forEach((k, i) => { this.pins[k] = { ...this.pins[k], mode: 'out', level: data[i] }; });
        return undefined;
      }
      case 'ExportSignal': if (a.Signal === 2 || a.Signal === 3) throw new DigError(-375902); this.pins[own(a.Line)[0]] = { mode: 'sig', level: false, sig: a.Signal as number }; return undefined;
      case 'QueryLineConfiguration': return { TristateLines: names('in'), StaticLines: names('out'), ExportLines: names('sig') };
      case 'QueryExportSignal': return this.pins[own(a.Line)[0]].sig;
    }
    throw new Error(`fake: Dig_${op} not simulated`);
  }

  private spiOp(op: string, a: Req): Value | undefined {
    if (op === 'QueryBusConfiguration') return { ClockRate: this.spi.rate, ClockPolarity: this.spi.pol, ClockPhase: this.spi.phase, ChipSelectPolarity: this.spi.cs };
    if (op === 'ConfigureBus') {
      if (a.ClockRateIsSet) {
        const hz = a.ClockRate as number;
        if (hz < SPI_HZ.min || hz > SPI_HZ.max) throw new DigError(-375902);
        this.spi.rate = 125e6 / Math.ceil(125e6 / hz);
      }
      if (a.ClockPolarityIsSet) this.spi.pol = a.ClockPolarity as number;
      if (a.ClockPhaseIsSet) this.spi.phase = a.ClockPhase as number;
      if (a.ChipSelectPolarityIsSet) this.spi.cs = a.ChipSelectPolarity as number;
      this.idle();
      return undefined;
    }
    const sent = (a.WriteData as number[]).map((v) => v & 0xff), n = a.BytesPerFrame as number;
    if (!(n > 0) || sent.length % n) throw new DigError(-375984);
    this.frames = Array.from({ length: sent.length / n }, (_, i) => sent.slice(i * n, (i + 1) * n));
    const data = this.frames.flatMap((f) => (f[0] === 0x9f ? f.map((_, i) => FLASH_ID[i] ?? 0) : [0, ...f.slice(0, -1)]));
    this.xfer = { data, wrote: sent.length, polls: POLLS };
    return undefined;
  }

  private i2cOp(op: string, a: Req): Value | undefined {
    if (op === 'QueryBusConfiguration') return { ClockRate: this.i2c.rate, Address: this.i2c.addr, AddressSize: this.i2c.size, PullUpsEnabled: this.i2c.pull };
    if (op === 'ConfigureBus') {
      if (a.AddressIsSet && (a.Address as number) > ((a.AddressSize ?? this.i2c.size) ? 0x3ff : 0x7f)) throw new DigError(-375902);
      this.i2c = { rate: a.ClockRate as number, addr: a.Address as number, size: a.AddressSize as number, pull: a.EnablePullUps as boolean };
      this.outside[6] = this.outside[7] = this.i2c.pull;
      return undefined;
    }
    const sent = ((a.WriteData ?? []) as number[]).map((v) => v & 0xff), want = (a.NumberOfBytesToRead ?? 0) as number;
    if (!this.i2c.pull) { this.xfer = { data: [], wrote: 0, polls: POLLS, code: -375988 }; return undefined; }
    if (this.i2c.addr !== 0x50) { this.xfer = { data: [], wrote: 0, polls: POLLS, code: -375989 }; return undefined; }
    if (sent.length) this.pointer = sent[0];
    for (const v of sent.slice(1)) this.memory[this.pointer++ & 0xff] = v;
    const data = Array.from({ length: want }, () => this.memory[this.pointer++ & 0xff]);
    this.xfer = { data, wrote: sent.length, polls: POLLS };
    return undefined;
  }

  // Bytes go out signed, as Thrift's do.
  private poll(kind: Kind): Value {
    const x = this.xfer;
    if (x.polls > 0) { x.polls--; return { ReadData: [], ...(kind === 'I2C' && { NumberOfBytesWritten: 0 }), IsFinished: false }; }
    if (x.code) throw new DigError(x.code);
    return { ReadData: x.data.map((v) => (v << 24) >> 24), ...(kind === 'I2C' && { NumberOfBytesWritten: x.wrote }), IsFinished: true };
  }
}
