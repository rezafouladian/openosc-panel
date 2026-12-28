// A simulated VirtualBench (VB-8034) speaking the LCI Thrift protocol on TCP (framed transport), for the checks and
// for trying the panel without the instrument. Models what was measured on a live VB-8034: sessions and
// arbitration (one UserAPI controller per instrument, −375903), the sample clock (1.5 GHz ÷ 1, 2, 4, 8k), range
// errors that name their limits, Read's 8-bit codes, outputs readable only while enabled (−375945).
// Signals: CH1 the probe-compensation square (1 kHz, 0–5 V), CH2 the generator's output, CH3 a 50 kHz 1 Vpp sine,
// CH4 the generator through an RC low-pass (DUT_FC, for the Bode sweep: its sine exactly, other shapes as a sine); logic lines D0–D7 the bits of a 100 kHz counter (D0 50 kHz … D7 ≈ 390 Hz), CLK0 a 200 kHz clock, the
// others low; the TRIG input the generator's output; the DMM's DC volts measure the +25 V supply output.
// Standalone: node --import ./scripts/ts-resolve.mjs scripts/vb-fake.mts   (listens on 127.0.0.1:9090)
import { createServer, type Socket } from 'node:net';
import { pathToFileURL } from 'node:url';
import { ENUMS, type Method } from '../src/vb/schema.ts';
import { fftInPlace } from '../src/fft.ts';
import { decodeCall, encodeReply, type Value } from '../src/vb/thrift.ts';
import { framed, framedCut } from '../src/vb/io/pipes.ts';
import { Inbox } from '../src/inbox.ts';
import { listening } from './fake-net.mts';
import { FakeInfo } from './vb-fake-info.mts';
import { fakePhosphor } from './vb-fake-phos.mts';
import { ArbError, FakeArb } from './vb-fake-arb.mts';
import { DigError, FakeDig } from './vb-fake-dig.mts';
import { playedAt, VOLTS, type Played } from './bus-signals.mts';
import { BusError, busLine, busPeriod, FakeBuses, type Rec } from './vb-fake-bus.mts';

const RANGES = [0.05, 0.1, 0.2, 0.5, 1, 2, 5, 10, 20, 0.02];
// The TRIG input: wired to the generator's output (as on the bench, 2026-12-16), a logic input at this threshold
// (assumed: an LVTTL input's 1.4 V; not measured).
const TRIG_IN_THRESHOLD = 1.4;
// CH4's circuit: a first-order RC low-pass at 10 kHz (−3 dB and −45° there).
export const DUT_FC = 10e3;
// The device FFT's windows as cosine sums (w = Σ (−1)^k a_k cos(2πkj / (n − 1))).
const FFT_WINDOWS: Record<string, number[]> = {
  Rectangle: [1], Hanning: [0.5, 0.5], Hamming: [0.54, 0.46], Blackman: [0.42, 0.5, 0.08], ExactBlackman: [7938 / 18608, 9240 / 18608, 1430 / 18608],
  BlackmanHarris: [0.42323, 0.49755, 0.07922], BlackmanHarris4Term: [0.35875, 0.48829, 0.14128, 0.01168], BlackmanNuttall: [0.3635819, 0.4891775, 0.1365995, 0.0106411],
  BlackmanHarris7Term: [0.27105140069342, 0.43329793923448, 0.21812299954311, 0.06592544638803, 0.01081174209837, 0.00077658482522, 0.00001388721735],
  FlatTop: [0.21557895, 0.41663158, 0.277263158, 0.083578947, 0.006947368], LowSidelobe: [0.323215218, 0.471492057, 0.17553428, 0.028497078, 0.001261367],
};
const FFT_US_PER_SAMPLE = 0.5; // the device's time (live VB-8034: 62.5 k samples 30 ms, 1 M 0.52 s)
const MAX_POINTS = 1_048_575;
class LciError extends Error {
  code: number;
  json: string;
  constructor(code: number, json: string) { super(String(code)); this.code = code; this.json = json; }
}
const rangeError = (code: number, given: number, min: number, max: number) => new LciError(code, JSON.stringify({ signature: 'lci', version: 1, descr: [
  { usage: 1, interpret: 2, data: given }, { usage: 2, interpret: 2, data: min }, { usage: 3, interpret: 2, data: max }, { usage: 6, interpret: 0, data: 'fake' }] }));
const within = (v: number, min: number, max: number, code = -375961) => { if (!(v >= min - 1e-12 && v <= max + 1e-12)) throw rangeError(code, v, min, max); return v; };

const READ_HOLD_MS = 250;
const EVENT_WAIT_MS = 1000;
const PHOSPHOR_MS = 25; // a phosphor image (live: 25–45 ms)
const MOVES_CONFIG = /^LCI_MSO_(ConfigureTiming|ConfigureAnalogChannel|Configure\w+Trigger|DeconfigureBus)$/;
const CHANNEL_NAMES = ['mso/1', 'mso/2', 'mso/3', 'mso/4'];

const FULL_BW = 350e6; // the VB-8034's
type Ch = { on: boolean; range: number; offset: number; probe: number; coup: number; imp: number; bw: number };
type Req = Record<string, Value>;

// The rate the lines get for one asked (live VB-8034): the next above, 3, 6 or a multiple of 12 trigger ticks a sample.
function logicRate(want: number) {
  if (want < 15259.03 || want > 1.0001e9) throw new LciError(-375902, `{"signature":"lci","version":1,"descr":[{"usage":0,"interpret":2,"data":1205},{"usage":1,"interpret":0,"data":${want}},{"usage":2,"interpret":0,"data":15259.03},{"usage":3,"interpret":0,"data":1000000000}]}`);
  const n = (3e9 / want) * (1 + 1e-12);
  return 3e9 / (n < 6 ? 3 : n < 12 ? 6 : Math.floor(n / 12) * 12);
}

export class FakeVb {
  calls: { method: Method; args: Req }[] = [];
  // Milliseconds to hold a call's reply (the live daemon stalls now and then); the connection's later calls wait
  // behind it, as on the daemon.
  stall: ((method: Method) => number) | null = null;
  noSignal = false; // Autosetup finds nothing (inputs open)
  holders: Record<string, number | null> = { mso: null, dmm: null, fgen: null, ps: null };
  sfpReserved = false; // another program (NI's app) holds the device's SFP session: an SFP Initialize is refused (−375915)
  private nextHandle = 4;
  // monitor: an SFP session opened while another held the instrument; dataReady: it gets DataReady events, the last
  // capture it was told of in `told`.
  private handles = new Map<number, { inst: string; conn: number; monitor: boolean; dataReady: boolean; told: number }>();
  // The capture's ConfigID: moved by one by each of these calls (live VB-8034, whatever their values); the record a
  // zoom read reads (`held`, kept after a Stop) and its DataID.
  configId = 100;
  private dataId = 5000;
  held: { t0: number; acq: number; pre: number; rate: number; ch: Ch[]; configId: number; dataId: number; reason: number } | null = null;
  ch: Ch[] = [0, 1, 2, 3].map((i) => ({ on: i === 0, range: 10, offset: 0, probe: 10, coup: 1, imp: 0, bw: FULL_BW }));
  timing = { rate: 62.5e6, acq: 0.016, pre: 0.008 };
  trig = { type: 1, src: 'mso/1', level: 0, slope: 0 }; // type: LCI_MSO_TriggerType; src, level, slope: the analog edge's
  dtrig = { src: 'mso/d0', slope: 0 }; // the digital edge's, kept apart as on the live daemon
  // The pattern's (source as the daemon gives it back, with spaces), and the pulse widths' (analog, digital):
  // polarity 0 Positive / 1 Negative, cmp LCI_MSO_ComparisonMode, limits in s.
  pattern = { src: 'mso/d0:7', pat: 'XXXXXXXX' };
  awidth = { src: 'mso/1', pol: 0, level: 0, cmp: 0, lo: 0, hi: 1e-3 };
  dwidth = { src: 'mso/d0', pol: 0, cmp: 0, lo: 0, hi: 1e-3 };
  glitch = 'mso/d0'; // the glitch trigger's line
  // The bus decoders (vb-fake-bus.mts) and the last record, which the zoom read reads (kept after a Stop, as live).
  buses = new FakeBuses((s) => this.digLines(s), (k, t) => this.logic(k, t));
  rec: Rec | null = null;
  // The logic analyzer: 34 lines (mso/d0–31, clk0–1); its sample rate the scope's (auto) or its own (here
  // Manual, 250 MS/s, as another program may leave it).
  dig = { on: Array<boolean>(34).fill(false), threshold: 2, auto: false, rate: 250e6 };
  autoTimeout = 0; // s; 0 = the daemon's own choice, about 0.5 s on the live VB-8034
  acq: { state: number; done: number; auto: boolean; reason: number; at: number } = { state: 0, done: 0, auto: false, reason: 0, at: 0 };
  dmm = { func: 0, auto: true, range: 10, inputR: 0, term: [0, 0] }; // term: auto range's current input, DC and AC (0 mA, 1 A)
  current = { jack: 0, amps: 0 }; // a current into one of the two inputs
  product = 30686; // another model's ID, for its limits
  gen = { shape: 0, freq: 1000, duty: 50, amp: 2, offset: 0, running: false };
  arb = new FakeArb(); // its arbitrary waveform and output filter
  about = new FakeInfo(); // Device info's calibration, temperatures, saved setups
  pins = new FakeDig(); // digital I/O, SPI and I2C
  ps = { v: [0, 0, 0], i: [0.5, 0.5, 0.5], on: false, tracking: false };

  // ---- one call; throws LciError for the device's refusals
  handle(conn: number, method: Method, a: Req): Value | undefined {
    this.calls.push({ method, args: a });
    const io = method.match(/^LCI_(Dig|SPI|I2C)_(\w+)/);
    if (io) {
      try { return this.pins.handle(conn, io[1] as 'Dig' | 'SPI' | 'I2C', io[2], a); } catch (e) {
        throw e instanceof DigError ? new LciError(e.code, '{}') : e;
      }
    }
    const inst = method.match(/^LCI_(MSO|DMM|FGEN|PS)_/)?.[1].toLowerCase();
    if (method.endsWith('_Initialize')) return this.init(conn, inst!, a);
    if (method === 'LCI_GetNextEvent') return this.nextEvent(a.InstrumentHandleIn as number);
    if (method === 'LCI_GetDeviceInfo') return { DeviceName: 'VB8034-Fake', SerialNumber: 0x30a881f, ProductID: this.product, TCPAddresses: '127.0.0.1:9090;[fd18::1]:9090;[fe80::1]:9090', PrimaryMACAddress: '00:80:2f:00:00:01', FirmwareVersion: '18.0.0f0', InterfaceClass: 4, InUseBySFP: false };
    const known = this.about.answer(method, a);
    if (known === null) throw new LciError(-375905, '{}');
    if (known !== undefined) return known;
    const h = (a.InstrumentHandle ?? a.InstrumentHandleIn) as number;
    const s = this.handles.get(h);
    if (!s || s.inst !== inst) throw new LciError(-375906, '{}');
    if (method.endsWith('_Close')) { this.handles.delete(h); if (!s.monitor) this.holders[inst!] = null; return undefined; }
    const name = method.replace(/^LCI_/, ''), arb = this.arbAnswer(name, a);
    if (arb !== undefined) return arb ?? undefined;
    const fn = (this as unknown as Record<string, (a: Req) => Value | undefined>)[name];
    if (!fn) throw new Error(`fake: ${method} not simulated`);
    const r = fn.call(this, a);
    if (MOVES_CONFIG.test(method)) this.configId++;
    return r;
  }

  private init(conn: number, inst: string, a: Req) {
    const holder = this.holders[inst];
    if (a.ClientType === ENUMS.LCI_ClientType.UserAPI && holder !== null && holder !== conn) throw new LciError(-375903, '{}');
    if (a.ClientType === ENUMS.LCI_ClientType.SFP && this.sfpReserved) throw new LciError(-375915, '{}');
    const h = this.nextHandle++, monitor = a.ClientType === ENUMS.LCI_ClientType.SFP && holder !== null && holder !== conn;
    this.handles.set(h, { inst, conn, monitor, dataReady: a.ClientType === ENUMS.LCI_ClientType.SFP && !!a.SendDataReadyEvent, told: this.held?.dataId ?? 0 });
    if (!monitor) this.holders[inst] = conn;
    return { APIVersionOut: a.APIVersionIn as number, InstrumentHandleOut: h, IsMonitor: monitor };
  }

  dropConnection(conn: number) {
    this.pins.drop(conn);
    for (const [h, s] of this.handles) if (s.conn === conn) { this.handles.delete(h); if (!s.monitor) this.holders[s.inst] = null; }
  }

  // An SFP session's next event: DataReady for a capture it was not told of yet (DataID, ConfigID), else NoOp after
  // its wait (blockFor).
  private nextEvent(h: number) {
    const s = this.handles.get(h);
    if (!s) throw new LciError(-375906, '{}');
    this.MSO_QueryAcquisitionStatus();
    const c = this.held;
    if (!s.dataReady || !c || c.dataId <= s.told) return { Event: ENUMS.LCI_LCIEvent.NoOp, EventData: new Uint8Array(0) };
    s.told = c.dataId;
    const d = new DataView(new ArrayBuffer(24));
    [[4, c.dataId], [5, c.configId]].forEach(([k, v], i) => { d.setUint32(i * 12, k, true); d.setUint32(i * 12 + 4, 4, true); d.setInt32(i * 12 + 8, v, true); });
    return { Event: ENUMS.LCI_LCIEvent.DataReady, EventData: new Uint8Array(d.buffer) };
  }
  private pendingEvent(h: number) {
    const s = this.handles.get(h);
    return !!s?.dataReady && !!this.held && this.held.dataId > s.told;
  }

  // ---- DMM
  DMM_QueryMeasurement() { return { Function: this.dmm.func, AutoRange: this.dmm.auto, Range: this.dmm.range }; }
  DMM_QueryDCVoltage() { return this.dmm.inputR; }
  DMM_ConfigureMeasurement(a: Req) {
    if (a.FunctionIsSet) { this.dmm.func = a.Function as number; this.dmm.auto = true; this.dmm.range = [10, 10, 1, 1, 1e4, 3, 1e3][this.dmm.func] ?? 10; }
    if (a.AutoRangeIsSet) this.dmm.auto = a.AutoRange as boolean;
    if (a.ManualRangeIsSet) this.dmm.range = within(a.ManualRange as number, 0.1, 300);
  }
  DMM_ConfigureDCVoltage(a: Req) { this.dmm.inputR = a.InputResistance as number; }
  DMM_QueryDCCurrent() { return this.dmm.term[0]; }
  DMM_QueryACCurrent() { return this.dmm.term[1]; }
  DMM_ConfigureDCCurrent(a: Req) { this.dmm.term[0] = a.AutoRangeTerminal as number; }
  DMM_ConfigureACCurrent(a: Req) { this.dmm.term[1] = a.AutoRangeTerminal as number; }
  // The current read: only on the input measured, the one auto range is told or the manual range's.
  private amps() {
    const { func, auto, range, term } = this.dmm;
    if (func !== 2 && func !== 3) return 0;
    return (auto ? term[func - 2] : +(range >= (func === 2 ? 1 : 0.5))) === this.current.jack ? this.current.amps : 0;
  }
  DMM_Read() {
    const noise = (Math.random() - 0.5) * 2e-4;
    const v = this.dmm.func === 0 ? (this.ps.on ? this.ps.v[1] : 0) + noise : this.dmm.func === 4 ? Infinity : this.dmm.func === 1 ? 0.0002 + noise / 2 : noise / 100 + this.amps();
    return { Measurement: v };
  }

  // ---- MSO
  MSO_QueryAnalogChannel(a: Req) {
    const c = this.ch[+String(a.Channel).slice(4) - 1];
    return { ChannelEnabled: c.on, VerticalRange: c.range, VerticalOffset: c.offset, ProbeAttenuation: c.probe, VerticalCoupling: c.coup, Hidden: false };
  }
  // As the live VB-8034: 50 Ω or 1 MΩ; the bandwidth 20 MHz or full (between: full; 0: full; above: refused).
  MSO_QueryAnalogChannelCharacteristics(a: Req) {
    const c = this.ch[+String(a.Channel).slice(4) - 1];
    return { InputImpedance: c.imp, BandwidthLimit: c.bw };
  }
  MSO_ConfigureAnalogChannelCharacteristics(a: Req) {
    this.notAcquiring();
    const c = this.ch[+String(a.Channel).slice(4) - 1];
    if (a.InputImpedanceIsSet) c.imp = a.InputImpedance as number;
    if (a.BandwidthLimitIsSet) {
      const bw = within(a.BandwidthLimit as number, 0, FULL_BW, -375902);
      c.bw = bw > 0 && bw <= 20e6 ? 20e6 : FULL_BW;
    }
  }
  MSO_ConfigureAnalogChannel(a: Req) {
    this.notAcquiring();
    const c = this.ch[+String(a.Channel).slice(4) - 1];
    if (a.ProbeAttenuationIsSet) c.probe = a.ProbeAttenuation as number;
    if (a.EnableChannelIsSet) c.on = a.EnableChannel as boolean;
    if (a.VerticalRangeIsSet) {
      const want = within(a.VerticalRange as number, 0.02 * c.probe, 20 * c.probe);
      c.range = [...RANGES].sort((x, y) => x - y).find((r) => r * c.probe >= want * 0.9999)! * c.probe;
    }
    if (a.VerticalOffsetIsSet) c.offset = within(a.VerticalOffset as number, -c.range * 2, c.range * 2);
    if (a.VerticalCouplingIsSet) c.coup = a.VerticalCoupling as number;
  }
  MSO_QueryTiming() { return { SampleRate: this.timing.rate, AcquisitionTime: this.timing.acq, PretriggerTime: this.timing.pre, SamplingMode: 0 }; }
  MSO_ConfigureTiming(a: Req) {
    this.notAcquiring();
    const want = a.SampleRateIsSet ? (a.SampleRate as number) : this.timing.rate;
    within(want, 1.5e9 / 98304, 1.5e9, -375902);
    let d = Math.ceil(1.5e9 / want - 1e-9);
    d = d <= 1 ? 1 : d <= 2 ? 2 : d <= 4 ? 4 : Math.ceil(d / 8) * 8;
    const rate = 1.5e9 / d, acq = a.AcquisitionTimeIsSet ? (a.AcquisitionTime as number) : this.timing.acq;
    within(acq, 1 / rate, MAX_POINTS / rate);
    // The device's pretrigger runs from one trigger tick (1 / 1.5 GHz) up: 0 or below is −375902 (live, 2026-12-16).
    if (a.PretriggerTimeIsSet) within(a.PretriggerTime as number, 0.999 / 1.5e9, 281470, -375902);
    this.timing = { rate, acq, pre: Math.min(acq, a.PretriggerTimeIsSet ? (a.PretriggerTime as number) : this.timing.pre) };
  }
  MSO_QueryTriggerType() { return this.trig.type; }
  MSO_QueryAnalogEdgeTrigger() { return { TriggerHysteresis: 0, TriggerSource: this.trig.src, TriggerLevel: this.trig.level, TriggerSlope: this.trig.slope }; }
  MSO_ConfigureAnalogEdgeTrigger(a: Req) {
    this.notAcquiring();
    if (a.TriggerInstance !== 0) throw new LciError(-375902, '{}');
    this.trig = { type: 1, src: a.TriggerSourceIsSet ? String(a.TriggerSource) : this.trig.src, level: a.TriggerLevelIsSet ? (a.TriggerLevel as number) : this.trig.level, slope: a.TriggerSlopeIsSet ? (a.TriggerSlope as number) : this.trig.slope };
  }
  // Line names: mso/dN, mso/clkN, ranges (mso/d0:7) and comma lists of them.
  private digLines(spec: string) {
    return spec.split(',').flatMap((part) => {
      const m = /^mso\/(d|clk)(\d+)(?::(\d+))?$/.exec(part.trim());
      if (!m) throw new LciError(-375905, '{}');
      const base = m[1] === 'clk' ? 32 : 0, a = +m[2], b = m[3] === undefined ? a : +m[3];
      return Array.from({ length: Math.abs(b - a) + 1 }, (_, i) => base + a + (b >= a ? i : -i)); // in the order given
    });
  }
  MSO_EnableDigitalChannels(a: Req) {
    this.notAcquiring();
    for (const k of this.digLines(String(a.Channel))) this.dig.on[k] = a.EnableChannel as boolean;
  }
  // Bit i: the i-th line of the expanded list (live VB-8034).
  MSO_QueryEnabledChannelMask(a: Req) { return this.digLines(String(a.Channels)).reduce((m, k, i) => m + (this.dig.on[k] ? 2 ** i : 0), 0); }
  MSO_ConfigureDigitalThreshold(a: Req) { this.notAcquiring(); this.dig.threshold = within(a.Threshold as number, -0.8, 3.3, -375902); }
  MSO_QueryDigitalThreshold() { return this.dig.threshold; }
  MSO_ConfigureAdvancedDigitalTiming(a: Req) {
    this.notAcquiring();
    if (a.DigitalSampleRateControlIsSet) this.dig.auto = a.DigitalSampleRateControl === 0;
    if (a.DigitalSampleRateIsSet) this.dig.rate = logicRate(a.DigitalSampleRate as number);
  }
  MSO_QueryAdvancedDigitalTiming() { return { DigitalSampleRateControl: this.dig.auto ? 0 : 1, DigitalSampleRate: this.laRate(), BufferControl: 0, BufferPretriggerPercent: 50 }; }
  MSO_ConfigureDigitalEdgeTrigger(a: Req) {
    this.notAcquiring();
    if (a.TriggerInstance !== 0) throw new LciError(-375902, '{}');
    const src = a.TriggerSourceIsSet ? String(a.TriggerSource) : this.dtrig.src;
    if (src !== 'trig') this.digLines(src); // the TRIG input too (as live; `mso/trig` −375905)
    this.dtrig = { src, slope: a.TriggerSlopeIsSet ? (a.TriggerSlope as number) : this.dtrig.slope };
    this.trig.type = 2;
  }
  MSO_QueryDigitalEdgeTrigger() { return { TriggerSource: this.dtrig.src, TriggerSlope: this.dtrig.slope }; }
  MSO_ConfigureDigitalGlitchTrigger(a: Req) {
    this.notAcquiring();
    if (a.TriggerInstance !== 0) throw new LciError(-375902, '{}');
    if (this.digLines(String(a.TriggerSource)).length !== 1) throw new LciError(-375902, '{}');
    this.glitch = String(a.TriggerSource);
    this.trig.type = 4;
  }
  MSO_QueryDigitalGlitchTrigger() { return this.glitch; }
  private bus<T>(f: () => T): T {
    try { return f(); } catch (e) { if (e instanceof BusError) throw new LciError(e.code, '{}'); throw e; }
  }
  MSO_ConfigureSPIBus(a: Req) { this.notAcquiring(); this.bus(() => this.buses.spi(a)); }
  MSO_ConfigureI2CBus(a: Req) { this.notAcquiring(); this.bus(() => this.buses.i2c(a)); }
  MSO_ConfigureParallelBus(a: Req) { this.notAcquiring(); this.bus(() => this.buses.parallel(a)); }
  MSO_QueryParallelBus(a: Req) { return this.bus(() => this.buses.query(a, ENUMS.LCI_MSO_BusType.Parallel)); }
  MSO_DeconfigureBus(a: Req) { this.notAcquiring(); this.bus(() => this.buses.deconfigure(a)); }
  MSO_QueryBusTypes(a: Req) { return this.bus(() => this.buses.types(a)); }
  MSO_QuerySPIBus(a: Req) { return this.bus(() => this.buses.query(a, ENUMS.LCI_MSO_BusType.SPI)); }
  MSO_QueryI2CBus(a: Req) { return this.bus(() => this.buses.query(a, ENUMS.LCI_MSO_BusType.I2C)); }
  MSO_ZoomReadLogicAnalyzer(a: Req) { return this.bus(() => this.buses.zoomRead(a, this.rec)); }
  // One char per line of the source, in its order; a pattern of another length: −375957 (live VB-8034).
  MSO_ConfigureDigitalPatternTrigger(a: Req) {
    this.notAcquiring();
    if (a.TriggerInstance !== 0) throw new LciError(-375902, '{}');
    const src = a.TriggerSourceIsSet ? String(a.TriggerSource) : this.pattern.src, pat = a.TriggerPatternIsSet ? String(a.TriggerPattern).toUpperCase() : this.pattern.pat;
    if (this.digLines(src).length !== pat.length) throw new LciError(-375957, '{}');
    if (!/^[01X]*$/.test(pat)) throw new LciError(-375902, '{}');
    this.pattern = { src: src.split(',').map((x) => x.trim()).join(', '), pat };
    this.trig.type = 3;
  }
  MSO_QueryDigitalPatternTrigger() { return { TriggerSource: this.pattern.src, TriggerPattern: this.pattern.pat }; }
  MSO_ConfigureAnalogPulseWidthTrigger(a: Req) {
    const w = this.widthOf(a, this.awidth);
    if (!CHANNEL_NAMES.includes(w.src)) throw new LciError(-375905, '{}');
    this.awidth = { ...w, level: a.TriggerLevelIsSet ? (a.TriggerLevel as number) : this.awidth.level };
    this.trig.type = 5;
  }
  MSO_QueryAnalogPulseWidthTrigger() { const w = this.awidth; return { TriggerSource: w.src, TriggerPolarity: w.pol, TriggerLevel: w.level, ComparisonMode: w.cmp, LowerLimit: w.lo, UpperLimit: w.hi }; }
  MSO_ConfigureDigitalPulseWidthTrigger(a: Req) {
    const w = this.widthOf(a, this.dwidth);
    this.digLines(w.src);
    this.dwidth = w;
    this.trig.type = 6;
  }
  MSO_QueryDigitalPulseWidthTrigger() { const w = this.dwidth; return { TriggerSource: w.src, TriggerPolarity: w.pol, ComparisonMode: w.cmp, LowerLimit: w.lo, UpperLimit: w.hi }; }
  // Limits in s up to 2³² ns, lower ≤ upper whatever the mode (−375902, live VB-8034).
  private widthOf(a: Req, w: { src: string; pol: number; cmp: number; lo: number; hi: number }) {
    this.notAcquiring();
    if (a.TriggerInstance !== 0) throw new LciError(-375902, '{}');
    const set = (k: string, v: Value) => (a[`${k}IsSet`] ? a[k] : v);
    const lo = set('LowerLimit', w.lo) as number, hi = set('UpperLimit', w.hi) as number;
    if (lo < 0 || hi > 4.294967295 || lo > hi) throw new LciError(-375902, '{}');
    return { src: String(set('TriggerSource', w.src)), pol: set('TriggerPolarity', w.pol) as number, cmp: set('ComparisonMode', w.cmp) as number, lo, hi };
  }
  MSO_ConfigureAutoTriggerTimeout(a: Req) {
    this.notAcquiring();
    this.autoTimeout = within(a.AutoTriggerTimeout as number, 0, 1e4);
  }
  // With nothing connected (`noSignal`) the live daemon turns every channel off and warns 374303.
  MSO_Autosetup() {
    this.notAcquiring();
    if (this.noSignal) { this.ch = this.ch.map((c) => ({ ...c, on: false })); return { code: 374303, json: '{}' }; }
    this.ch[0] = { ...this.ch[0], on: true, range: 10, offset: 0 };
    this.timing = { rate: 1.5e9 / 3000, acq: 0.005, pre: 0.0025 };
    return { code: 0, json: '' };
  }
  MSO_Run(a: Req) {
    if (this.acq.state === 1) throw new LciError(-375902, '{}');
    if (!this.ch.some((c) => c.on) && !this.dig.on.some(Boolean)) throw new LciError(-375958, '{}'); // nothing to acquire (live VB-8034)
    // A trigger in reach completes after the record time; else Auto fires after the auto-trigger timeout, Normal waits.
    const at = this.findTrigger(), reach = at !== null, auto = (this.autoTimeout || 0.5) * 1000;
    this.merging = { on: !!a.AcquireMultiple, until: Infinity };
    this.acq = { state: 1, auto: a.AutoTrigger as boolean, done: Date.now() + this.timing.acq * 1000 + (reach ? 5 : auto), reason: reach ? 0 : 2, at: at ?? 0 };
    if (!reach && !this.acq.auto) this.acq.done = Infinity;
  }
  MSO_ForceTrigger() { if (this.acq.state === 1) { this.acq.done = Date.now(); this.acq.reason = 1; } }
  MSO_Stop() { this.acq.state = 0; this.merging.until = Math.min(this.merging.until, Date.now()); }
  // AcquireMultiple: the device goes on acquiring after its one event, until the next Run or a Stop (live: ~85
  // waveforms a second), and its phosphor image merges them all.
  merging = { on: false, until: Infinity };
  private heldAt = 0;
  waveforms() { return this.merging.on ? 1 + Math.floor(Math.max(0, Math.min(Date.now(), this.merging.until) - this.heldAt) / 12) : 1; }
  // The record a zoom read is of (its ConfigID, or −375973) and its channels on.
  private zoomed(a: Req) {
    const c = this.held;
    if (!c) throw new LciError(-375909, '{}');
    if (a.ConfigID !== c.configId) throw new LciError(-375973, '{}');
    return { c, on: c.ch.map((ch, i) => [ch, i] as const).filter(([ch]) => ch.on) };
  }
  MSO_ZoomReadPhosphor(a: Req) {
    const { c, on } = this.zoomed(a), code = (i: number, t: number) => {
      const ch = c.ch[i], v = this.signal(i, c.t0 + t) + (Math.random() - 0.5) * ch.range * 0.01;
      return Math.max(-128, Math.min(127, Math.round(((v - ch.offset) * 120) / ch.range)));
    };
    return {
      TriggerReason: c.reason, Channels: on.map(([, i]) => i), VerticalRanges: on.map(([ch]) => RANGES.indexOf(ch.range / ch.probe)), VoltageOffsets: on.map(([ch]) => ch.offset),
      ProbeAttenuations: on.map(([ch]) => ch.probe), DataID: c.dataId,
      ...fakePhosphor(a, { native: Math.round(3e9 / c.rate), pre: c.pre, acq: c.acq }, on.map(([, i]) => i), this.waveforms(), code, (n) => new LciError(n, '{}')),
    };
  }
  MSO_QueryAcquisitionStatus() {
    if (this.acq.state === 1 && Date.now() >= this.acq.done) this.complete();
    return this.acq.state;
  }
  // The record, as the device holds it from here (for Read and the zoom reads, after a Stop too).
  private complete() {
    this.acq.state = 3;
    this.heldAt = Date.now();
    const { rate, acq, pre } = this.timing;
    this.held = { t0: this.acq.reason === 0 ? this.acq.at : Math.random(), acq, pre, rate, ch: this.ch.map((c) => ({ ...c })), configId: this.configId, dataId: ++this.dataId, reason: this.acq.reason };
    this.rec = { trig: this.held.t0, acq, pre, laPeriod: 1 / this.laRate(), lines: this.dig.on.flatMap((on, k) => (on ? [k] : [])) };
    if (this.fftLeftOn) this.fftBusyUntil = Date.now() + (Math.min(this.fftLeftOn, acq * rate) * FFT_US_PER_SAMPLE) / 1000;
  }
  // The device's FFT left on by the last zoom read (its window's samples), and when the FFT of the last capture ends.
  fftLeftOn = 0;
  fftBusyUntil = 0;
  // The live daemon holds a Read until the acquisition completes, or ~250 ms: then it answers TimedOut with no
  // samples and stays armed. A stopped scope refuses it (−375909). The connection's later calls wait behind it.
  // GetNextEvent waits up to ~1 s for an event.
  blockFor(method: Method, a: Req = {}) {
    if (method === 'LCI_GetNextEvent') {
      if (this.pendingEvent(a.InstrumentHandleIn as number)) return 0;
      return this.acq.state === 1 ? Math.max(1, Math.min(EVENT_WAIT_MS, this.acq.done - Date.now() + 1)) : EVENT_WAIT_MS;
    }
    // Left on, the device's FFT runs after every capture, and the next Run or zoom read waits for it (live VB-8034).
    const busy = this.fftBusyUntil - Date.now();
    if ((method === 'LCI_MSO_Run' || method === 'LCI_MSO_ZoomReadScope') && busy > 0) return busy + (method === 'LCI_MSO_ZoomReadScope' && a.EnableFFT ? 1 : 0);
    // The device's FFT takes its time, unless it is the same call again (live: ~1 ms).
    if (method === 'LCI_MSO_ZoomReadScope' && a.EnableFFT && this.held) {
      if (JSON.stringify(a) === this.fftKey) return 1;
      const n = Math.min((a.MainZoomWindowSize as number) / 3e9, this.held.acq) * this.held.rate;
      return Math.round((n * FFT_US_PER_SAMPLE) / 1000);
    }
    if (method === 'LCI_MSO_ZoomReadPhosphor') return PHOSPHOR_MS;
    if (method !== 'LCI_MSO_Read' || this.acq.state !== 1) return 0;
    return Math.max(0, Math.min(READ_HOLD_MS, this.acq.done - Date.now()));
  }
  MSO_Read() {
    this.MSO_QueryAcquisitionStatus();
    if (this.acq.state === 0) throw new LciError(-375909, '{}');
    if (this.acq.state !== 3) return { TriggerReason: 0, TimedOut: true, ScopeRawSamples: new Uint8Array(0), ScopeChannels: [] };
    const { rate, acq, pre } = this.timing, n = Math.round(rate * acq) + 1, dt = 1 / rate;
    const on = this.ch.map((c, i) => [c, i] as const).filter(([c]) => c.on);
    const t0 = this.held!.t0;
    const raw = new Int8Array(n * on.length);
    on.forEach(([c, i], k) => {
      for (let j = 0; j < n; j++) {
        const v = this.signal(i, t0 - pre + j * dt) + (Math.random() - 0.5) * c.range * 0.004;
        raw[k * n + j] = Math.max(-128, Math.min(127, Math.round(((v - c.offset) * 120) / c.range)));
      }
    });
    return {
      TriggerReason: this.acq.reason, TimedOut: false, ScopeRawSamples: new Uint8Array(raw.buffer), ScopeChannels: on.map(([, i]) => i),
      ScopeSamplePeriodInTriggerTicks: Math.round(3e9 / rate), VerticalRanges: on.map(([c]) => RANGES.indexOf(c.range / c.probe)),
      VoltageOffsets: on.map(([c]) => c.offset), ProbeAttenuations: on.map(([c]) => c.probe), SamplingMode: 0,
      ScopeT0OffsetFromTrigger: Math.round(-pre * 1e12), ScopeDataFormat: 1, TriggerTimestamp: 0, ...this.logicRecord(t0),
    };
  }
  // The held record through a window and a thumbnail (live VB-8034): its ConfigID or −375973; windows centred on
  // their offset (ticks from the trigger) and clipped to the record; periods whole multiples of the record's; Sample
  // every N-th sample, PeakDetect each bucket's minimums then its maximums. Worked out from the signal, so a 1 M
  // sample record costs only the samples asked for.
  MSO_ZoomReadScope(a: Req) {
    const { c, on } = this.zoomed(a), native = Math.round(3e9 / c.rate);
    const part = (period: number, size: number, offset: number, peak: boolean) => {
      const per = Math.max(native, Math.round(period / native) * native), dt = per / 3e9, mid = offset / 3e9, half = size / 6e9;
      const lo = Math.max(-c.pre, mid - half), hi = Math.min(c.acq - c.pre, mid + half);
      const n = Math.max(0, Math.floor((hi - lo) / dt) + (peak ? 0 : 1)), raw = new Int8Array(n * on.length * (peak ? 2 : 1));
      on.forEach(([ch, i], k) => {
        const code = (t: number) => Math.max(-128, Math.min(127, Math.round(((this.signal(i, c.t0 + t) + (Math.random() - 0.5) * ch.range * 0.004 - ch.offset) * 120) / ch.range)));
        for (let j = 0; j < n; j++) {
          if (!peak) { raw[k * n + j] = code(lo + j * dt); continue; }
          let mn = 127, mx = -128;
          for (let q = 0; q < 8; q++) { const v = code(lo + (j + q / 8) * dt); mn = Math.min(mn, v); mx = Math.max(mx, v); }
          raw[2 * k * n + j] = mn;
          raw[(2 * k + 1) * n + j] = mx;
        }
      });
      return { raw: new Uint8Array(raw.buffer), per, t0: Math.round(lo * 1e12) };
    };
    const main = part(a.MainZoomSamplePeriod as number, a.MainZoomWindowSize as number, a.MainZoomOffset as number, a.MainZoomSampleMode === ENUMS.LCI_MSO_SamplingMode.PeakDetect);
    this.fftLeftOn = a.EnableFFT ? Math.round(((a.MainZoomWindowSize as number) / 3e9) * c.rate) : 0;
    const fft = a.EnableFFT ? this.fftOf(a, on[a.FFTChannel as number]) : { FFTRealSamples: new Uint8Array(0), FFTImaginarySamples: new Uint8Array(0), FFTDeltaFrequency: 0, FFTStartFrequency: 0, FFTSize: 0 };
    const thumb = a.ZoomThumb ? part(a.ThumbZoomSamplePeriod as number, a.ThumbZoomWindowSize as number, a.ThumbZoomOffset as number, true) : { raw: new Uint8Array(0), per: 0, t0: 0 };
    return {
      TriggerReason: c.reason, Channels: on.map(([, i]) => i), VerticalRanges: on.map(([ch]) => RANGES.indexOf(ch.range / ch.probe)), VoltageOffsets: on.map(([ch]) => ch.offset),
      ProbeAttenuations: on.map(([ch]) => ch.probe), DataID: c.dataId, ThumbRawSamples: thumb.raw, ThumbCoercedSamplePeriod: thumb.per, ThumbT0OffsetFromTrigger: thumb.t0,
      MainRawSamples: main.raw, MainCoercedSamplePeriod: main.per, MainT0OffsetFromTrigger: main.t0, ...fft, ScopeDataFormat: 1,
    };
  }
  // The device's FFT of a channel over the main window (live VB-8034, src/vb/devFft.ts): every sample at the record's
  // rate, as codes (volts × 120 ÷ range: the DC left in), windowed and divided by the window's mean, zero-padded to a
  // power of two; buckets of whole bins from the lowest frequency asked rounded down to a whole step, to the highest,
  // each the bin of largest magnitude. A step under a bin: −375994.
  fftKey = '';
  private fftOf(a: Req, chan: readonly [Ch, number] | undefined) {
    const c = this.held!;
    if (!chan) throw new LciError(-375902, '{}');
    const [ch, i] = chan, mid = (a.MainZoomOffset as number) / 3e9, half = (a.MainZoomWindowSize as number) / 6e9, dt = 1 / c.rate;
    const lo = Math.max(-c.pre, mid - half), hi = Math.min(c.acq - c.pre, mid + half), n = Math.max(2, Math.floor((hi - lo) / dt) + 1);
    const P = 2 ** Math.ceil(Math.log2(n)), bin = c.rate / P, per = Math.floor((a.FFTZoomDeltaFrequency as number) / bin);
    if (per < 1) throw new LciError(-375994, '{"error":"Can\'t zoom in"}');
    const name = Object.entries(ENUMS.LCI_MSO_FFTWindow).find(([, v]) => v === a.FFTWindowType)?.[0] ?? 'Hanning', co = FFT_WINDOWS[name];
    const re = new Float64Array(P), im = new Float64Array(P);
    let wsum = 0;
    for (let j = 0; j < n; j++) {
      let w = 0;
      for (let k = 0; k < co.length; k++) w += (k % 2 ? -1 : 1) * co[k] * Math.cos((2 * Math.PI * k * j) / (n - 1));
      wsum += w;
      const v = this.signal(i, c.t0 + lo + j * dt) + (Math.random() - 0.5) * ch.range * 0.004;
      re[j] = w * Math.max(-128, Math.min(127, Math.round(((v - ch.offset) * 120) / ch.range))) + (w * ch.offset * 120) / ch.range;
    }
    for (let j = 0; j < n; j++) re[j] *= n / wsum;
    fftInPlace(re, im);
    const s0 = Math.floor((a.FFTZoomMinFrequency as number) / (per * bin)) * per;
    const count = Math.max(0, Math.min(Math.floor(((a.FFTZoomMaxFrequency as number) - s0 * bin) / (per * bin)) + 1, Math.ceil((P / 2 + 1 - s0) / per)));
    const outRe = new DataView(new ArrayBuffer(4 * count)), outIm = new DataView(new ArrayBuffer(4 * count));
    for (let b = 0; b < count; b++) {
      let best = s0 + b * per;
      for (let k = best + 1; k < Math.min(s0 + (b + 1) * per, P / 2 + 1); k++) if (Math.hypot(re[k], im[k]) > Math.hypot(re[best], im[best])) best = k;
      outRe.setFloat32(4 * b, re[best], true);
      outIm.setFloat32(4 * b, im[best], true);
    }
    this.fftKey = JSON.stringify(a);
    return { FFTRealSamples: new Uint8Array(outRe.buffer), FFTImaginarySamples: new Uint8Array(outIm.buffer), FFTDeltaFrequency: per * bin, FFTStartFrequency: s0 * bin, FFTSize: n };
  }
  // The enabled lines, transition-encoded: an entry (u32 LE sample index, u64 LE word with bit k = line k) at the
  // record's start and at every change, then an end marker at the record length (live VB-8034).
  private logicRecord(t0: number) {
    const lines = this.dig.on.flatMap((on, k) => (on ? [k] : []));
    if (!lines.length) return { LARawTimestamps: new Uint8Array(0), LARawData: new Uint8Array(0), LAChannels: [], LASamplePeriodInTriggerTicks: 3, LAT0OffsetFromTrigger: 0 };
    const { acq, pre } = this.timing, rate = this.laRate();
    const n = Math.round(rate * acq) + 1, dt = 1 / rate, at: number[] = [], words: [number, number][] = [];
    for (let j = 0; j < n; j++) {
      let lo = 0, hi = 0;
      for (const k of lines) if (this.logic(k, t0 - pre + j * dt)) { if (k < 32) lo = (lo | (1 << k)) >>> 0; else hi |= 1 << (k - 32); }
      const last = words[words.length - 1];
      if (!last || last[0] !== lo || last[1] !== hi) { at.push(j); words.push([lo, hi]); }
    }
    at.push(n); words.push(words[words.length - 1]);
    const ts = new DataView(new ArrayBuffer(at.length * 4)), data = new DataView(new ArrayBuffer(at.length * 8));
    at.forEach((x, i) => { ts.setUint32(i * 4, x, true); data.setUint32(i * 8, words[i][0], true); data.setUint32(i * 8 + 4, words[i][1], true); });
    return { LARawTimestamps: new Uint8Array(ts.buffer), LARawData: new Uint8Array(data.buffer), LAChannels: lines, LASamplePeriodInTriggerTicks: Math.round(3e9 / rate), LAT0OffsetFromTrigger: Math.round(-pre * 1e12) };
  }
  // The lines' sample rate: Automatic follows the scope's, up to 1 GS/s (live VB-8034).
  private laRate() { return this.dig.auto ? Math.min(this.timing.rate, 1e9) : this.dig.rate; }
  // Line k's level (0 / 1) at time t: D0–D7 a 100 kHz counter's bits, D8 a 30 ns pulse every 10 µs (a glitch at
  // logic periods past 30 ns), D10–D14 SPI and I2C transfers (vb-fake-bus.mts), CLK0 200 kHz, the rest low.
  logic(k: number, t: number): number {
    const level = playedAt(this.played, 4 + k, t);
    if (level !== undefined) return level;
    const odd = (x: number) => (((Math.floor(x) % 2) + 2) % 2 === 1 ? 1 : 0); // also before t = 0
    if (k < 8) return odd((t * 100e3) / 2 ** k);
    if (k === 8) return ((t % 10e-6) + 10e-6) % 10e-6 < 30e-9 ? 1 : 0;
    if (k === 32) return odd(t * 400e3);
    return busLine(k, t) ?? 0; // D10–D14: SPI and I2C traffic
  }
  private static linePeriod(k: number) { return k < 8 ? 2 ** (k + 1) / 100e3 : k === 8 ? 10e-6 : k === 32 ? 1 / 200e3 : busPeriod(k) ?? 1e-3; }
  private notAcquiring() { if (this.acq.state === 1) throw new LciError(-375902, '{}'); }

  // Volts on channel i at time t (seconds, any origin).
  played: Played | null = null; // bus traffic in place of its own signals (4 + k: line k)
  signal(i: number, t: number): number {
    const level = playedAt(this.played, i, t);
    if (level !== undefined) return VOLTS * level;
    if (i === 0) return (t * 1000) % 1 < 0.5 ? 5 : 0;
    if (i === 2) return 0.5 * Math.sin(2 * Math.PI * 50e3 * t);
    const g = this.gen;
    if (!g.running) return 0;
    if (this.arb.on) return this.arb.volts(t);
    const p = (((t * g.freq) % 1) + 1) % 1, a = g.amp / 2;
    if (i === 3) { const x = g.freq / DUT_FC; return g.offset + (a / Math.hypot(1, x)) * Math.sin(2 * Math.PI * p - Math.atan(x)); }
    const shape = [Math.sin(2 * Math.PI * p), p < g.duty / 100 ? 1 : -1, p < 0.5 ? 4 * p - 1 : 3 - 4 * p, 0][g.shape];
    return g.offset + a * shape;
  }
  // The trigger's condition as a function of time (the source at or above the level, a line high, the pattern
  // matching, inside the pulse) and one period of the source to scan it at.
  private trigCond(): { hold: (t: number) => boolean; period: number } {
    const type = this.trig.type, line = (k: number) => (t: number) => this.logic(k, t) === 1;
    const chan = (src: string, level: number) => { const i = CHANNEL_NAMES.indexOf(src); return { f: (t: number) => this.signal(i, t) >= level, period: this.chPeriod(i) }; };
    if (type === 3) {
      const lines = this.digLines(this.pattern.src), want = [...this.pattern.pat];
      const period = Math.max(1e-6, ...lines.filter((k, i) => want[i] !== 'X' && (k < 8 || k === 32)).map((k) => FakeVb.linePeriod(k)));
      return { hold: (t) => lines.every((k, i) => want[i] === 'X' || String(this.logic(k, t)) === want[i]), period };
    }
    if (type === 2 && this.dtrig.src === 'trig') return { hold: (t) => this.signal(1, t) >= TRIG_IN_THRESHOLD, period: this.chPeriod(1) };
    if (type === 2 || type === 4 || type === 6) {
      const src = [, , this.dtrig.src, , this.glitch, , this.dwidth.src][type]!, k = this.digLines(src)[0], pos = type !== 6 || this.dwidth.pol === 0;
      return { hold: (t) => line(k)(t) === pos, period: FakeVb.linePeriod(k) };
    }
    const w = this.awidth, { f, period } = type === 5 ? chan(w.src, w.level) : chan(this.trig.src, this.trig.level);
    const pos = type !== 5 || w.pol === 0;
    return { hold: (t) => f(t) === pos, period };
  }
  private chPeriod(i: number) { return this.played?.waves[i] ? this.played.every : i === 1 || i === 3 ? (this.arb.on ? this.arb.period : 1 / this.gen.freq) : i === 2 ? 1 / 50e3 : 1e-3; }
  // Whether a change of the condition at t (to `now`) fires the trigger: an edge with its slope, a pulse ending
  // (started at `from`) whose width passes, a high pulse shorter than a logic sample ending, the pattern starting to match.
  private fires(now: boolean, t: number, from: number) {
    const type = this.trig.type;
    if (type === 3) return now;
    if (type === 4) return !now && t - from < 1 / this.laRate();
    if (type === 5 || type === 6) {
      const { cmp, lo, hi } = type === 5 ? this.awidth : this.dwidth, w = t - from;
      return !now && Number.isFinite(from) && [w > hi, w < lo, w > lo && w < hi, w < lo || w > hi][cmp];
    }
    const slope = type === 2 ? this.dtrig.slope : this.trig.slope;
    return slope === 2 || (slope === 0) === now;
  }
  // A time the trigger fires (a random start 1 s in, so the record before it is past t = 0 too, then three periods
  // scanned), or null when it never does. A pattern that always matches fires at once (live VB-8034).
  private findTrigger(): number | null {
    const { hold, period } = this.trigCond(), steps = 4000, dt = period / steps;
    const start = 1 + Math.random() * 100 * period;
    let prev = hold(start), from = NaN;
    for (let j = 1; j <= steps * 3; j++) {
      const t = start + j * dt, now = hold(t);
      if (now !== prev) {
        if (this.fires(now, t, from)) return t;
        if (now) from = t;
        prev = now;
      }
    }
    return this.trig.type === 3 && prev ? start : null;
  }

  // ---- FGEN
  FGEN_QueryStandardWaveform() { const g = this.gen; return { WaveformFunction: g.shape, Frequency: g.freq, DutyCycle: g.duty, Amplitude: g.amp, DCOffset: g.offset }; }
  FGEN_QueryGenerationStatus() { return this.gen.running ? 0 : 1; }
  FGEN_ConfigureStandardWaveform(a: Req) {
    const g = { ...this.gen };
    if (a.WaveformFunctionIsSet) g.shape = a.WaveformFunction as number;
    if (a.FrequencyIsSet) g.freq = within(a.Frequency as number, 1e-6, [this.product === 30900 ? 40e6 : 20e6, 5e6, 1e6, 5e6][g.shape]);
    if (a.DutyCycleIsSet) g.duty = within(a.DutyCycle as number, 10, 90);
    if (a.AmplitudeIsSet) g.amp = a.Amplitude as number;
    if (a.DCOffsetIsSet) g.offset = a.DCOffset as number;
    if (Math.abs(g.offset) + (g.shape === 3 ? 0 : g.amp / 2) > 12 + 1e-9) throw new LciError(-375992, '{}'); // refused whole (live)
    Object.assign(this.gen, g);
    this.arb.standard();
  }
  private arbAnswer(name: string, a: Req) {
    this.arb.maxRate = this.product === 30900 ? 200e6 : 125e6;
    try { return this.arb.answer(name, a); } catch (e) { throw e instanceof ArbError ? new LciError(e.code, '{}') : e; }
  }
  FGEN_Run() { this.gen.running = true; }
  FGEN_Stop() { this.gen.running = false; }

  // ---- PS
  private psIndex(ch: Value) { const i = ['ps/+6V', 'ps/+25V', 'ps/-25V'].indexOf(String(ch)); if (i < 0) throw new LciError(-375905, '{}'); return i; }
  PS_QueryVoltageOutput(a: Req) { const i = this.psIndex(a.Channel); return { VoltageLevel: this.psLevel(i), CurrentLimit: this.ps.i[i] }; }
  // Tracking: −25 V follows +25 V over a level of its own, which it takes meanwhile and goes back to after (live VB-8034).
  psLevel(i: number) { return i === 2 && this.ps.tracking ? 0 - this.ps.v[1] : this.ps.v[i]; }
  PS_ConfigureVoltageOutput(a: Req) {
    const i = this.psIndex(a.Channel), lim = (this.product === 30454 ? [[0, 6, 0.01, 1], [0, 25, 0.005, 0.5], [-25, 0, 0.005, 0.5]] : [[0, 6, 0.03, 3], [0, 25, 0.01, 1], [-25, 0, 0.01, 1]])[i];
    if (a.VoltageLevelIsSet) this.ps.v[i] = within(a.VoltageLevel as number, lim[0], lim[1]);
    if (a.CurrentLimitIsSet) this.ps.i[i] = within(a.CurrentLimit as number, lim[2], lim[3]);
  }
  PS_EnableAllOutputs(a: Req) { this.ps.on = a.EnableOutputs as boolean; }
  PS_QueryOutputsEnabled() { return this.ps.on; }
  PS_EnableTracking(a: Req) { this.ps.tracking = a.EnableTracking as boolean; }
  PS_QueryTracking() { return this.ps.tracking; }
  PS_ReadOutputs() {
    if (!this.ps.on) throw new LciError(-375945, '{}');
    return { ActualVoltageLevels: this.ps.v.map((_, i) => this.psLevel(i) - 0.0029), ActualCurrentLevels: [0.00012, 0.00012, 0.00012], States: [1, 1, 1] };
  }
}

// A TCP server for `fake` (framed transport). Returns a closer.
export function serveFakeVb(fake: FakeVb, port = 9090, host = '127.0.0.1'): Promise<{ close: () => Promise<void>; port: number }> {
  let nextConn = 0;
  const sockets = new Set<Socket>();
  const server = createServer((socket) => {
    const conn = ++nextConn;
    sockets.add(socket);
    const inbox = new Inbox(framedCut, true);
    socket.on('data', (d) => inbox.push(new Uint8Array(d.buffer, d.byteOffset, d.byteLength)));
    socket.on('close', () => { sockets.delete(socket); inbox.end(); fake.dropConnection(conn); });
    socket.on('error', () => {});
    void (async () => {
      for (;;) {
        let msg: Uint8Array;
        try { msg = await inbox.next(); } catch { return; }
        const { method, seq, args } = decodeCall(msg);
        const block = fake.blockFor(method, args);
        if (block) await new Promise((r) => setTimeout(r, block));
        let reply: Uint8Array;
        try { reply = encodeReply(method, seq, fake.handle(conn, method, args)); } catch (e) {
          if (!(e instanceof LciError)) throw e;
          reply = encodeReply(method, seq, undefined, { code: e.code, json: e.json });
        }
        const hold = fake.stall?.(method) ?? 0;
        if (hold) await new Promise((r) => setTimeout(r, hold));
        socket.write(framed(reply));
      }
    })();
  });
  return listening(server, sockets, port, host);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  await serveFakeVb(new FakeVb());
  console.log('Simulated VirtualBench (VB-8034) on 127.0.0.1:9090: connect the panel to 127.0.0.1 over Network.');
}
