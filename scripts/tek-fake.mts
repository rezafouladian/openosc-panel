// A simulated Tektronix MDO3104 on its SCPI socket server (TCP 4000), for the checks and for trying the panel without
// the scope. Models what the MDO3104 (fw 1.30) did on the bench: one answer message per line of queries (answers
// joined by ';'), binary blocks for CURVe?, no answer at all (and event 2244) to CURVe? of a channel that is off,
// "Query INTERRUPTED" (410) when a line arrives before the last answer went out, the event queue (*ESR?, ALLEv?).
// Signals: CH1 the probe-compensation square (1 kHz, 0–2.5 V), CH2 a 10 kHz 1 Vpp sine; CH3 AUX OUT and CH4 AFG OUT,
// as on the bench (2026-12-16; option AFG, in *OPT?): AUX OUT the A trigger (3.3 V before the trigger, 0 V after) or
// the AFG's sync (a 0–3.3 V square at its frequency rising at t = 0, 0 V while the AFG is off), the AFG its sine,
// square, pulse, ramp or DC (the other functions drawn as a sine), small noise while off; D0–D15 (option MDO3MSO) a binary counter of a 100 kHz clock (D0 changes every 10 µs, Dk every 2^k × 10 µs),
// read as the digital collection (DATa:SOUrce DIGital, 4 bytes a sample; bits 17–19 set, as the MDO3104 sent them with
// CH2–CH4 off). Only the commands the panel sends are known; any other is a command error (113, "Undefined header").
// VXI-11 too (serveFakeTek's `rpcbind`): a portmapper and the core channel, as the MDO3104's (a read with no answer
// ends in error 15 at the client's timeout; device_clear drops what is in hand).
// Standalone: node --import ./scripts/ts-resolve.mjs scripts/tek-fake.mts   (listens on 127.0.0.1:4000, and 111 for VXI-11
// where it may: macOS lets a user bind a port below 1024 only on every interface, so there the socket server alone)
import { createServer, type Socket } from 'node:net';
import { pathToFileURL } from 'node:url';
import { listening } from './fake-net.mts';

type Ch = { on: boolean; scale: number; pos: number; offset: number; coupling: string; bw: number; term: number; gain: number };
const FULL_BW = 1e9;
const MIN_XINCR = 2e-10; // 5 GS/s
const RECORD_LENGTHS = [1000, 10_000, 100_000, 1_000_000, 5_000_000, 10_000_000];
const SIGNALS: ((t: number) => number)[] = [
  (t) => ((t * 1e3) % 1 + 1) % 1 < 0.5 ? 2.5 : 0,
  (t) => 0.5 * Math.sin(2 * Math.PI * 1e4 * t),
];
// The AFG's functions (the manual's names, as sent in full): the most Vpp into a high impedance (50 Ω: half), and the
// highest frequency (0: none). The short form is the upper-case part of the manual's mnemonic.
const AFG_FNS: Record<string, { short: string; amp: number; maxHz: number }> = {
  SINE: { short: 'SINE', amp: 5, maxHz: 50e6 }, SQUARE: { short: 'SQU', amp: 5, maxHz: 25e6 }, PULSE: { short: 'PULS', amp: 5, maxHz: 25e6 },
  RAMP: { short: 'RAMP', amp: 5, maxHz: 500e3 }, NOISE: { short: 'NOIS', amp: 5, maxHz: 0 }, DC: { short: 'DC', amp: 5, maxHz: 0 },
  SINC: { short: 'SINC', amp: 3, maxHz: 2e6 }, GAUSSIAN: { short: 'GAUS', amp: 2.5, maxHz: 5e6 }, LORENTZ: { short: 'LOREN', amp: 2.4, maxHz: 5e6 },
  ERISE: { short: 'ERIS', amp: 2.5, maxHz: 5e6 }, EDECAY: { short: 'EDECA', amp: 2.5, maxHz: 5e6 }, HAVERSINE: { short: 'HAVERSIN', amp: 5, maxHz: 5e6 },
  CARDIAC: { short: 'CARD', amp: 5, maxHz: 500e3 }, ARBITRARY: { short: 'ARB', amp: 5, maxHz: 25e6 },
};
const AUX_HIGH = 3.3; // AUX OUT's high level, measured
// The DVM (option DVM, as measured on the MDO3104): a readout every DVM_MS of the source channel's input as its
// V/div lets it through (clipped past ±5.08 divisions, with no warning), 9.91E+37 and event 2224 while it has none
// (DVM_MS after a change), the history (the readings of the last DVM_HISTORY_MS; 0 until DVM_HISTORY_START_MS),
// the minimum and maximum since a change or RESET. Auto range moves the V/div one 1-2-5 step a second until the
// signal fits ±5 divisions. A frequency without a signal (or a low one) raises 552, an AC reading of near nothing 541.
const DVM_MS = 250, DVM_HISTORY_MS = 5000, DVM_HISTORY_START_MS = 800, DVM_RANGE_MS = 1000;
const NONE = '9.91E+37';
const VDIV_STEPS = [1e-3, 2e-3, 5e-3, 1e-2, 2e-2, 5e-2, 0.1, 0.2, 0.5, 1, 2, 5, 10];
const sci = (v: number, digits: number) => v.toExponential(digits).toUpperCase().replace(/E([-+])(\d)$/, (_m, s: string, d: string) => `E${s}0${d}`); // 7.113E-01
// The 1-2-4 timebase: a typed value goes to the nearest step at or above it (as the knob's).
const TDIVS = [-9, -8, -7, -6, -5, -4, -3, -2, -1, 0, 1, 2, 3].flatMap((e) => [1, 2, 4].map((m) => +(m * 10 ** e).toPrecision(1))).filter((x) => x <= 1000);

// A mnemonic as a pattern: its upper-case short form, then the rest optional ("SCAle" → SCA(?:LE)?).
const mn = (w: string) => {
  const short = w.replace(/[a-z].*$/, ''), rest = w.slice(short.length).toUpperCase();
  return rest ? `${short}(?:${rest})?` : short;
};
const header = (path: string) => new RegExp(`^${path.split(':').map((p) => p.replace(/[A-Za-z_]+/g, (w) => (w === 'CH' ? 'CH' : mn(w)))).join(':')}$`);

export class FakeTek {
  ch: Ch[] = [0, 1, 2, 3].map((k) => ({ on: k === 0, scale: k === 0 ? 1 : 0.2, pos: 0, offset: 0, coupling: 'DC', bw: FULL_BW, term: 1e6, gain: k === 0 ? 0.1 : 1 }));
  horiz = { scale: 4e-4, delayOn: true, delay: 0, pos: 50, recLen: 10_000 };
  trig = { src: 'CH1', slope: 'RISE', mode: 'AUTO', levels: [1.2, 0, 0, 0] };
  acq = { on: true, stopAfter: 'RUNSTOP', mode: 'SAMPLE', count: 0 };
  data = { source: 'CH1', enc: 'RIBINARY', width: 1, start: 1, stop: 10_000 };
  // The digital lines: on, and the two thresholds (D0–D7's, D8–D15's; a line's trigger level is its group's).
  dig = { on: Array<boolean>(16).fill(false), thr: [1.4, 1.4] };
  digCurves = 0; // CURVe? of the digital collection answered
  // The zoom as the MDO3104's: MODe ON turns the window's STATE on too, OFF leaves it; the scale snaps down to the
  // 1-2-4 steps within its range (zoomRange); the position is the window's centre in % of the record.
  zoom = { mode: false, state: false, scale: 4e-6, pos: 50 };
  parts = 0; // CURVe? reads of part of a record (DATa:STARt past 1)
  headerOn = true; // the scope's default; the panel turns it off
  esr = 0;
  events: [number, string][] = [];
  log: string[] = []; // the commands set (not queries), for the checks
  curveMs = 35; // the scope's own time per CURVe?
  autosets = 0;
  forces = 0; // TRIGger FORCe
  preambles = 0; // WFMOutpre? answered
  // The AFG (power-on values as the MDO3104's) and AUX OUT's source; hasAfg: the option installed (*OPT?).
  hasAfg = true;
  afg = { on: false, fn: 'SINE', freq: 100e3, amp: 0.5, offset: 0, duty: 50, width: 1e-6, sym: 50, noise: false, noisePct: 0, load: 'HIGHZ' };
  aux = 'ATRIGGER';
  hasDvm = true;
  dvm = { mode: 'OFF', src: 0, auto: false, style: 'FULL' };
  // The readout (NaN: none) and when it was taken, its history, the extremes since a change, when the change was.
  private dvmOut = { at: -Infinity, v: NaN, freq: NaN, ac: NaN };
  private dvmHist: [number, number][] = [];
  private dvmInf = { lo: NaN, hi: NaN };
  private dvmSince = Date.now();
  private dvmRanged = 0;

  // A channel's signal at t (s from the trigger).
  signal(k: number, t: number) {
    if (k < 2) return SIGNALS[k](t);
    const a = this.afg, p = ((t * a.freq) % 1 + 1) % 1;
    if (k === 2) return this.aux === 'AFG' ? (a.on && p < 0.5 ? AUX_HIGH : 0) : t < 0 ? AUX_HIGH : 0;
    if (!a.on) return (Math.random() - 0.5) * 0.02;
    const shape = a.fn === 'DC' ? 0 : a.fn === 'SQUARE' ? (p < a.duty / 100 ? 1 : -1) : a.fn === 'PULSE' ? (p < a.width * a.freq ? 1 : -1)
      : a.fn === 'RAMP' ? (p < a.sym / 100 ? (2 * p) / (a.sym / 100) - 1 : 1 - (2 * (p - a.sym / 100)) / (1 - a.sym / 100))
        : a.fn === 'NOISE' ? Math.random() * 2 - 1 : Math.sin(2 * Math.PI * p);
    const noise = a.noise ? (Math.random() * 2 - 1) * (a.noisePct / 100) : 0;
    return a.offset + (a.amp / 2) * (shape + noise);
  }
  // The AFG's limits for its function and load (the manual's tables); the scope clamps a value past them.
  private afgAmpMax() { return AFG_FNS[this.afg.fn].amp * (this.afg.load === 'FIFTY' ? 0.5 : 1); }
  private afgOffsetMax() { return 2.5 * (this.afg.load === 'FIFTY' ? 0.5 : 1); }
  private afgFn(a: string) { const u = a.toUpperCase(); return Object.keys(AFG_FNS).find((k) => u.startsWith(AFG_FNS[k].short) && k.startsWith(u)); }

  private event(code: number, text: string, bit: number) { this.events.push([code, text]); this.esr |= bit; }
  interrupt() { this.event(410, 'Query INTERRUPTED', 0x04); }

  // Acquisitions while a client is on (every 50 ms); the stop function.
  run() {
    const t = setInterval(() => this.tick(), 50);
    return () => clearInterval(t);
  }

  // The settings of the last acquisition: as on the scope, a waveform (its preamble and data) keeps them until the
  // next one, while the setting queries answer the new values at once.
  vxiClears = 0; // VXI-11 device_clear calls
  verbose = true; // the scope's power-on default: long words in answers (BINARY, LINEAR, TIME)
  held = { horiz: { ...this.horiz }, ch: this.ch.map((c) => ({ ...c })), dig: [...this.dig.on] };

  // Acquisitions go on while running (~20 a second here); a single one stops after one.
  tick() {
    if (!this.acq.on) return;
    this.acq.count++;
    this.held = { horiz: { ...this.horiz }, ch: this.ch.map((c) => ({ ...c })), dig: [...this.dig.on] };
    if (this.acq.stopAfter === 'SEQUENCE') this.acq.on = false;
  }

  private chOf(s: string) { return +s - 1; }

  // One unit of a line: a query's answer (string or bytes), or null for a command.
  // undefined: no answer at all (CURVe? of a channel that is off).
  unit(text: string): string | Uint8Array | null | undefined {
    const m = /^:?([^\s?]+)(\?)?\s*(.*)$/.exec(text.trim());
    if (!m) return null;
    const [, head, q, arg] = m;
    const H = head.toUpperCase();
    for (const [re, get, set] of this.table()) {
      const hit = re.exec(H);
      if (!hit) continue;
      if (q) {
        if (!get) return this.undefinedHeader(head);
        const a = get(hit);
        // With headers on (the scope's default) an answer carries its header, a common (*) query's excepted.
        return this.headerOn && typeof a === 'string' && !H.startsWith('*') ? `:${H} ${a}` : a;
      }
      if (!set) return this.undefinedHeader(head);
      this.log.push(`${H} ${arg}`);
      set(hit, arg.trim());
      return null;
    }
    return this.undefinedHeader(head);
  }
  private undefinedHeader(head: string) { this.event(113, `Undefined header; Command not found; ${head}`, 0x20); return null; }

  // The DVM's commands and queries (model above DVM_MS). A change of mode or source, or RESET, starts over.
  private dvmTable(onOff: (a: string) => boolean): ReturnType<FakeTek['table']> {
    const d = this.dvm, restart = () => { this.dvmSince = Date.now(); this.dvmOut.at = -Infinity; this.dvmHist = []; this.dvmInf = { lo: NaN, hi: NaN }; };
    const read = (pick: () => number, what: 'value' | 'freq' = 'value') => () => {
      this.dvmUpdate();
      const v = pick();
      if (what === 'freq' && Number.isNaN(this.dvmOut.freq) && d.mode !== 'OFF') this.event(552, 'Measurement warning, Frequency too low', 0x10);
      if (what === 'value' && d.mode.startsWith('AC') && this.dvmOut.ac < 0.02 * this.ch[d.src].scale) this.event(541, 'Measurement warning, Low signal amplitude', 0x10);
      if (Number.isNaN(v)) { if (d.mode !== 'OFF') this.event(2224, 'Measurement error, WAIT calculating', 0x10); return NONE; }
      return sci(v, d.mode === 'FREQUENCY' || what === 'freq' ? 4 : 3);
    };
    const hist = (f: (vs: number[]) => number) => () => {
      if (Date.now() - this.dvmSince < DVM_HISTORY_START_MS) return '0.0E+0';
      const vs = this.dvmHist.map(([, v]) => v);
      return vs.length ? sci(f(vs), 3) : NONE;
    };
    return [
      [header('DVM'), null, (_m, v) => { if (/^RESET$/i.test(v)) restart(); }],
      [header('DVM:MODe'), () => (d.mode === 'FREQUENCY' && !this.verbose ? 'FREQ' : d.mode), (_m, v) => {
        const m = v.toUpperCase(), mode = m.startsWith('FREQ') ? 'FREQUENCY' : m;
        if (!['OFF', 'DC', 'ACRMS', 'ACDCRMS', 'FREQUENCY'].includes(mode)) return void this.event(222, 'Data out of range', 0x10);
        if (mode !== d.mode) { d.mode = mode; restart(); }
      }],
      [header('DVM:SOUrce'), () => `CH${d.src + 1}`, (_m, v) => {
        const k = +(/^CH([1-4])$/i.exec(v)?.[1] ?? 0) - 1;
        if (k < 0) return void this.event(222, 'Data out of range', 0x10);
        if (k !== d.src) { d.src = k; restart(); }
      }],
      [header('DVM:AUTORange'), () => (d.auto ? '1' : '0'), (_m, v) => { d.auto = onOff(v); this.dvmRanged = Date.now(); }],
      [header('DVM:DISPLAYSTYle'), () => d.style, (_m, v) => { d.style = /^MIN/i.test(v) ? 'MINIMUM' : 'FULL'; }],
      [header('DVM:MEASUrement:VALue'), read(() => this.dvmOut.v), null],
      [header('DVM:MEASUrement:FREQuency'), read(() => this.dvmOut.freq, 'freq'), null],
      [header('DVM:MEASUrement:HIStory:AVErage'), hist((vs) => vs.reduce((a, b) => a + b, 0) / vs.length), null],
      [header('DVM:MEASUrement:HIStory:MAXimum'), hist((vs) => Math.max(...vs)), null],
      [header('DVM:MEASUrement:HIStory:MINImum'), hist((vs) => Math.min(...vs)), null],
      [header('DVM:MEASUrement:INFMAXimum'), () => (Number.isNaN(this.dvmInf.hi) ? NONE : sci(this.dvmInf.hi, 3)), null],
      [header('DVM:MEASUrement:INFMINimum'), () => (Number.isNaN(this.dvmInf.lo) ? NONE : sci(this.dvmInf.lo, 3)), null],
    ];
  }

  // A new readout once DVM_MS has passed (the first DVM_MS after a change: none yet), from 20 ms of the source's
  // input sampled 100 k times, clipped to the channel's window; auto range's step, at most one a second.
  private dvmUpdate() {
    const d = this.dvm, now = Date.now();
    if (d.mode === 'OFF' || now - this.dvmOut.at < DVM_MS) return;
    this.dvmOut.at = now;
    if (now - this.dvmSince < DVM_MS) { this.dvmOut.v = NaN; return; }
    const c = this.ch[d.src], lo = c.offset + (-5.08 - c.pos) * c.scale, hi = c.offset + (5.08 - c.pos) * c.scale;
    const n = 100_000, span = 0.02, x: number[] = new Array(n);
    let sum = 0, sq = 0, mn = Infinity, mx = -Infinity;
    for (let i = 0; i < n; i++) {
      const raw = this.signal(d.src, (i / n) * span);
      mn = Math.min(mn, raw); mx = Math.max(mx, raw);
      const v = Math.min(hi, Math.max(lo, raw));
      x[i] = v; sum += v; sq += v * v;
    }
    const mean = sum / n, ac = Math.sqrt(Math.max(0, sq / n - mean * mean));
    this.dvmOut.ac = ac;
    this.dvmOut.freq = this.dvmFreq(x, mean, span);
    // Volts to a thousandth of a division (the readout's 4 digits); no float noise around 0 V.
    const q = (x: number) => Math.round(x / (c.scale / 1000)) * (c.scale / 1000);
    const v = d.mode === 'DC' ? q(mean) : d.mode === 'ACRMS' ? q(ac) : d.mode === 'ACDCRMS' ? q(Math.sqrt(sq / n)) : this.dvmOut.freq;
    this.dvmOut.v = v;
    if (!Number.isNaN(v)) {
      this.dvmHist = [...this.dvmHist.filter(([t]) => now - t < DVM_HISTORY_MS), [now, v]];
      this.dvmInf = { lo: Number.isNaN(this.dvmInf.lo) ? v : Math.min(this.dvmInf.lo, v), hi: Number.isNaN(this.dvmInf.hi) ? v : Math.max(this.dvmInf.hi, v) };
    }
    if (d.auto && now - this.dvmRanged >= DVM_RANGE_MS) this.dvmRange(c, mn, mx, now);
  }
  // Rising crossings of the mean (hysteresis 20 % of the swing) over the window; none under 30 mV of swing (the
  // simulated idle input's noise is 20 mV).
  private dvmFreq(x: number[], mean: number, span: number) {
    let lo = Infinity, hi = -Infinity;
    for (const v of x) { lo = Math.min(lo, v); hi = Math.max(hi, v); }
    if (hi - lo < 0.03) return NaN;
    const h = 0.2 * (hi - lo);
    let up = x[0] > mean, first = -1, last = -1, rises = 0;
    for (let i = 1; i < x.length; i++) {
      if (!up && x[i] > mean + h / 2) { up = true; if (first < 0) first = i; else rises++; last = i; } else if (up && x[i] < mean - h / 2) up = false;
    }
    return rises ? rises / (((last - first) / x.length) * span) : NaN;
  }
  // One step toward the smallest V/div at which the signal stays within ±5 divisions of the centre.
  private dvmRange(c: Ch, mn: number, mx: number, now: number) {
    const need = Math.max(Math.abs(mx - c.offset), Math.abs(mn - c.offset)) / 5;
    const want = VDIV_STEPS.find((s) => s >= need) ?? VDIV_STEPS.at(-1)!, at = VDIV_STEPS.findIndex((s) => s >= c.scale * 0.999);
    const to = want > c.scale ? VDIV_STEPS[at + 1] : want < c.scale ? VDIV_STEPS[Math.max(0, at - 1)] : c.scale;
    if (to !== undefined && to !== c.scale) { c.scale = to; this.dvmRanged = now; }
  }

  // The AFG's commands and queries (answers in the long or short form, as VERBose says), and AUXout:SOUrce.
  private afgTable(num: (a: string) => number, onOff: (a: string) => boolean, f: (v: number) => string): ReturnType<FakeTek['table']> {
    const a = this.afg, lim = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
    const word = (long: string, short: string) => (this.verbose ? long : short);
    return [
      [header('AFG:FUNCtion'), () => word(a.fn, AFG_FNS[a.fn].short), (_m, v) => {
        const fn = this.afgFn(v);
        if (!fn) return void this.event(222, 'Data out of range', 0x10);
        a.fn = fn;
        a.amp = Math.min(a.amp, this.afgAmpMax());
        if (AFG_FNS[fn].maxHz) a.freq = Math.min(a.freq, AFG_FNS[fn].maxHz);
      }],
      [header('AFG:FREQuency'), () => f(a.freq), (_m, v) => { a.freq = lim(num(v), 0.1, AFG_FNS[a.fn].maxHz || 50e6); }],
      [header('AFG:AMPLitude'), () => f(a.amp), (_m, v) => { a.amp = lim(num(v), 0.02 * (a.load === 'FIFTY' ? 0.5 : 1), this.afgAmpMax()); }],
      [header('AFG:OFFSet'), () => f(a.offset), (_m, v) => { a.offset = lim(num(v), -this.afgOffsetMax(), this.afgOffsetMax()); }],
      [header('AFG:SQUare:DUty'), () => f(a.duty), (_m, v) => { a.duty = lim(num(v), 10, 90); }],
      [header('AFG:PULse:WIDth'), () => f(a.width), (_m, v) => { a.width = lim(num(v), Math.max(10e-9, 0.1 / a.freq), 0.9 / a.freq); }],
      [header('AFG:RAMP:SYMmetry'), () => f(a.sym), (_m, v) => { a.sym = lim(num(v), 0, 100); }],
      [header('AFG:NOISEAdd:STATE'), () => (a.noise ? '1' : '0'), (_m, v) => { a.noise = onOff(v); }],
      [header('AFG:NOISEAdd:PERCent'), () => f(a.noisePct), (_m, v) => { a.noisePct = lim(num(v), 0, 100); }],
      [header('AFG:OUTPut:LOAd:IMPEDance'), () => (a.load === 'FIFTY' ? word('FIFTY', 'FIF') : 'HIGHZ'), (_m, v) => {
        const fifty = /^FIF/i.test(v), was = a.load;
        a.load = fifty ? 'FIFTY' : 'HIGHZ';
        // The levels follow the load (into 50 Ω the output reaches half): clamped to the new limits.
        if (was !== a.load) { a.amp = Math.min(a.amp, this.afgAmpMax()); a.offset = lim(a.offset, -this.afgOffsetMax(), this.afgOffsetMax()); }
      }],
      [header('AFG:OUTPut:STATE'), () => (a.on ? '1' : '0'), (_m, v) => { a.on = onOff(v); }],
      [header('AUXout:SOUrce'), () => (this.aux === 'AFG' ? 'AFG' : word('ATRIGGER', 'ATRIG')), (_m, v) => {
        if (/^REFO/i.test(v)) return void this.event(241, `Hardware missing; AUXout:SOUrce ${v}`, 0x10);
        this.aux = /^AFG$/i.test(v) ? 'AFG' : 'ATRIGGER';
      }],
    ];
  }

  private table(): [RegExp, ((m: RegExpExecArray) => string | Uint8Array | undefined) | null, ((m: RegExpExecArray, a: string) => void) | null][] {
    const c = (m: RegExpExecArray) => this.ch[this.chOf(m[1])];
    const num = (a: string) => +a;
    const onOff = (a: string) => /^(ON|1)$/i.test(a);
    const f = (v: number) => String(+v.toPrecision(6));
    return [
      [/^\*IDN$/, () => 'TEKTRONIX,MDO3104,FAKE0001,CF:91.1CT FV:v1.30', null],
      [/^\*ESR$/, () => { const v = this.esr; this.esr = 0; return String(v); }, null],
      [/^\*OPC$/, () => '1', null],
      [/^\*OPT$/, () => `MSO:Mixed Signal Oscilloscope,${this.hasAfg ? 'AFG:Arbitrary Function Generator,' : ''}${this.hasDvm ? 'DVM:Digital Voltmeter,' : ''}SA:Spectrum analyzer`, null],
      ...(this.hasAfg ? this.afgTable(num, onOff, f) : []),
      ...(this.hasDvm ? this.dvmTable(onOff) : []),
      [header('ALLEv'), () => {
        const e = this.events.splice(0);
        return e.length ? e.map(([k, s]) => `${k},"${s}"`).join(',') : '0,"No events to report - queue empty"';
      }, null],
      [header('CONFIGuration:ANALOg:NUMCHANnels'), () => '4', null],
      [header('CONFIGuration:ANALOg:BANDWidth'), () => f(FULL_BW), null],
      [header('CONFIGuration:DIGITAl:NUMCHANnels'), () => '16', null],
      [/^SEL(?:ECT)?:D(\d+)$/, (m) => (this.dig.on[+m[1]] ? '1' : '0'), (m, a) => { this.dig.on[+m[1]] = onOff(a); }],
      [/^D(\d+):THR(?:ESHOLD)?$/, (m) => f(this.dig.thr[+m[1] < 8 ? 0 : 1]), (m, a) => { this.dig.thr[+m[1] < 8 ? 0 : 1] = Math.min(25, Math.max(-15, num(a))); }],
      [/^TRIG(?:GER)?:A:LEV(?:EL)?:D(\d+)$/, (m) => f(this.dig.thr[+m[1] < 8 ? 0 : 1]), (m, a) => { this.dig.thr[+m[1] < 8 ? 0 : 1] = num(a); }],
      [header('HEADer'), () => (this.headerOn ? '1' : '0'), (_m, a) => { this.headerOn = onOff(a); }],
      [header('VERBose'), () => (this.verbose ? '1' : '0'), (_m, a) => { this.verbose = onOff(a); }],
      [header('AUTOSet'), null, () => {
        this.autosets++;
        this.ch[0] = { ...this.ch[0], on: true, scale: 1, pos: 0, offset: 0 };
        this.horiz.scale = 4e-4;
        this.trig.src = 'CH1';
        this.trig.levels[0] = 1.25;
      }],
      [/^SEL(?:ECT)?:CH([1-4])$/, (m) => (c(m).on ? '1' : '0'), (m, a) => { c(m).on = onOff(a); }],
      [/^CH([1-4]):SCA(?:LE)?$/, (m) => f(c(m).scale), (m, a) => { c(m).scale = Math.min(10 / c(m).gain, Math.max(1e-3 / c(m).gain, num(a))); }],
      [/^CH([1-4]):POS(?:ITION)?$/, (m) => f(c(m).pos), (m, a) => { c(m).pos = Math.min(5, Math.max(-5, num(a))); }],
      [/^CH([1-4]):OFFS(?:ET)?$/, (m) => f(c(m).offset), (m, a) => { c(m).offset = num(a); }],
      [/^CH([1-4]):COUP(?:LING)?$/, (m) => c(m).coupling, (m, a) => { c(m).coupling = a.toUpperCase().startsWith('AC') ? 'AC' : 'DC'; }],
      [/^CH([1-4]):BAN(?:DWIDTH)?$/, (m) => f(c(m).bw), (m, a) => { const v = /^FUL/i.test(a) ? FULL_BW : num(a); c(m).bw = v >= FULL_BW ? FULL_BW : v > 20e6 ? 250e6 : 20e6; }],
      [/^CH([1-4]):TER(?:MINATION)?$/, (m) => f(c(m).term), (m, a) => { c(m).term = /^FIF/i.test(a) || num(a) < 1000 ? 50 : 1e6; }],
      [/^CH([1-4]):PRO(?:BE)?:GAIN$/, (m) => f(c(m).gain), null],
      [header('HORizontal:SCAle'), () => f(this.horiz.scale), (_m, a) => { this.horiz.scale = TDIVS.find((x) => x >= num(a) * 0.999) ?? TDIVS[TDIVS.length - 1]; }],
      [header('HORizontal:DELay:MODe'), () => (this.horiz.delayOn ? '1' : '0'), (_m, a) => { this.horiz.delayOn = onOff(a); }],
      [header('HORizontal:DELay:TIMe'), () => f(this.horiz.delay), (_m, a) => { this.horiz.delay = num(a); }],
      [header('HORizontal:POSition'), () => f(this.horiz.pos), (_m, a) => { this.horiz.pos = Math.min(100, Math.max(0, num(a))); }],
      [header('HORizontal:RECOrdlength'), () => String(this.horiz.recLen), (_m, a) => { this.horiz.recLen = RECORD_LENGTHS.find((n) => n >= num(a)) ?? 10_000_000; }],
      [header('HORizontal:SAMPLERate'), () => f(this.horiz.recLen / (10 * this.horiz.scale)), null],
      [header('TRIGger:A:EDGE:SOUrce'), () => this.trig.src, (_m, a) => { this.trig.src = a.toUpperCase(); }],
      [header('TRIGger:A:EDGE:SLOpe'), () => this.trig.slope.slice(0, this.trig.slope === 'FALL' ? 4 : 3), (_m, a) => { const s = a.toUpperCase(); this.trig.slope = s.startsWith('F') ? 'FALL' : s.startsWith('E') ? 'EITHER' : 'RISE'; }],
      [header('TRIGger:A:MODe'), () => (this.trig.mode === 'AUTO' ? 'AUTO' : 'NORMAL'), (_m, a) => { this.trig.mode = a.toUpperCase().startsWith('N') ? 'NORMAL' : 'AUTO'; }],
      [/^TRIG(?:GER)?:A:LEV(?:EL)?:CH([1-4])$/, (m) => f(this.trig.levels[this.chOf(m[1])]), (m, a) => { this.trig.levels[this.chOf(m[1])] = num(a); }],
      [header('TRIGger'), null, (_m, a) => { if (/^FORC/i.test(a)) { this.forces++; this.tick(); } }],
      [header('TRIGger:STATE'), () => (this.acq.on ? 'TRIGGER' : 'SAVE'), null],
      [header('ACQuire:STATE'), () => (this.acq.on ? '1' : '0'), (_m, a) => { this.acq.on = /^(RUN|ON|1)$/i.test(a); }],
      [header('ACQuire:STOPAfter'), () => (this.acq.stopAfter === 'SEQUENCE' ? 'SEQ' : 'RUNST'), (_m, a) => { this.acq.stopAfter = a.toUpperCase().startsWith('SEQ') ? 'SEQUENCE' : 'RUNSTOP'; }],
      [header('ACQuire:MODe'), () => this.acq.mode.slice(0, 3), (_m, a) => { this.acq.mode = a.toUpperCase(); }],
      [header('ACQuire:NUMACq'), () => String(this.acq.count), null],
      [header('DATa:SOUrce'), () => this.data.source, (_m, a) => { this.data.source = /^DIG/i.test(a) ? 'DIGITAL' : a.toUpperCase(); this.data.width = 1; }],
      [header('DATa:ENCdg'), () => this.data.enc.slice(0, 3), (_m, a) => { this.data.enc = a.toUpperCase(); }],
      [header('DATa:WIDth'), () => String(this.data.width), (_m, a) => { this.data.width = num(a); }],
      [header('DATa:STARt'), () => String(this.data.start), (_m, a) => { this.data.start = Math.max(1, num(a)); }],
      [header('DATa:STOP'), () => String(this.data.stop), (_m, a) => { this.data.stop = num(a); }],
      [header('WFMOutpre'), () => this.preamble(), null],
      [header('ZOOm'), () => `${this.zoom.mode ? 1 : 0};${this.zoom.state ? 1 : 0};${f(this.zoom.scale)};${f(this.zoom.pos)};${f(this.recSpan() / 10 / this.zoom.scale)}`, null],
      [header('ZOOm:MODe'), () => (this.zoom.mode ? '1' : '0'), (_m, a) => { this.zoom.mode = onOff(a); if (this.zoom.mode) this.zoom.state = true; }],
      [header('ZOOm:ZOOM1:STATE'), () => (this.zoom.state ? '1' : '0'), (_m, a) => { this.zoom.state = onOff(a); }],
      [header('ZOOm:ZOOM1:SCAle'), () => f(this.zoom.scale), (_m, a) => {
        const [lo, hi] = this.zoomRange(), v = Math.min(hi, Math.max(lo, num(a)));
        this.zoom.scale = TDIVS.findLast((x) => x <= v * 1.000001) ?? lo;
      }],
      [header('ZOOm:ZOOM1:POSition'), () => f(this.zoom.pos), (_m, a) => { this.zoom.pos = Math.min(100, Math.max(0, num(a))); }],
      [header('ZOOm:ZOOM1:FACtor'), () => f(this.recSpan() / 10 / this.zoom.scale), null],
      [header('ZOOm:ZOOM1:TRIGPOS'), () => f(this.recStart() + (this.zoom.pos / 100) * this.recSpan()), null],
      [header('CURVe'), () => this.curve(), null],
    ];
  }

  private source() {
    const k = /^CH([1-4])$/.exec(this.data.source);
    return k ? +k[1] - 1 : -1;
  }
  private points() { return Math.max(0, Math.min(this.held.horiz.recLen, this.data.stop) - this.data.start + 1); }
  // The screen's 10 divisions, unless that takes a rate past 5 GS/s: then 200 ps and a longer record (MDO3104).
  private xincr() { return Math.max((10 * this.held.horiz.scale) / this.held.horiz.recLen, MIN_XINCR); }
  private recSpan() { return this.held.horiz.recLen * this.xincr(); }
  private recStart() {
    const h = this.held.horiz, span = this.recSpan();
    return h.delayOn ? h.delay - span / 2 : -(h.pos / 100) * span;
  }
  // The record's start whatever DATa:STARt is (live: only the points follow it).
  private xzero() { return this.recStart(); }
  // The zoom's s/div range: 10 samples a division (or a 5000th of the record's tenth) to half the record's tenth.
  private zoomRange() { return [Math.max(10 * this.xincr(), this.recSpan() / 50_000), this.recSpan() / 20]; }
  // 25 codes a division at 1 byte; YOFF is +pos·25 (live: position 2 div put 0 V at code 50), offset subtracted first.
  private ymult(c: Ch) { return c.scale / 25; }

  private preamble() {
    this.preambles++;
    if (this.data.source === 'DIGITAL') return this.digPreamble();
    const k = this.source();
    if (k < 0 || !this.ch[k].on) { this.event(2244, 'Source waveform is not active', 0x10); return undefined; }
    const c = this.held.ch[k];
    const id = `"Ch${k + 1}, ${c.coupling} coupling, ${eng(c.scale)}V/div, ${eng(this.held.horiz.scale)}s/div, ${this.held.horiz.recLen} points, Sample mode"`;
    const [bin, lin, tim] = this.verbose ? ['BINARY', 'LINEAR', 'TIME'] : ['BIN', 'LINEA', 'TIM'];
    return ['1', '8', bin, 'RI', 'MSB', id, String(this.points()), 'Y', lin, '"s"', this.xincr().toExponential(4), this.xzero().toExponential(4), '0',
      '"V"', this.ymult(c).toExponential(4), String(c.pos * 25), c.offset.toExponential(4), tim, 'ANALOG', '0.0E+0', '0.0E+0', '0.0E+0'].join(';');
  }

  // The digital collection (as the MDO3104's, 2 ms/div: "Digital, unknown coupling, 2.000ms/div, 100000 points,
  // Digital mode"; YUNIT "State"): only with a line on (not tried live without: taken as a channel's, no answer).
  private digPreamble() {
    if (!this.dig.on.some(Boolean)) { this.event(2244, 'Source waveform is not active', 0x10); return undefined; }
    const id = `"Digital, unknown coupling, ${eng(this.held.horiz.scale)}s/div, ${this.held.horiz.recLen} points, Digital mode"`;
    const [bin, lin, tim] = this.verbose ? ['BINARY', 'LINEAR', 'TIME'] : ['BIN', 'LINEA', 'TIM'];
    return [String(this.data.width), String(8 * this.data.width), bin, 'RI', 'MSB', id, String(this.points()), 'Y', lin, '"s"', this.xincr().toExponential(4), this.xzero().toExponential(4), '0',
      '"State"', '1.0000', '0.0E+0', '0.0E+0', tim, 'ANALOG', '0.0E+0', '0.0E+0', '0.0E+0'].join(';');
  }
  private digCurve() {
    if (!this.dig.on.some(Boolean) || this.data.width !== 4) { this.event(2244, 'Source waveform is not active', 0x10); return undefined; }
    this.digCurves++;
    const n = this.points(), dx = this.xincr(), x0 = this.xzero() + (this.data.start - 1) * dx, out = new Uint8Array(4 * n), view = new DataView(out.buffer);
    const mask = this.held.dig.reduce((m, on, k) => (on ? m | (1 << k) : m), 0);
    if (this.data.start > 1) this.parts++;
    for (let i = 0; i < n; i++) view.setUint32(4 * i, ((Math.floor((x0 + i * dx) * 1e5 + 1e-6) & mask) | 0xe0000) >>> 0);
    return out;
  }

  private curve() {
    if (this.data.source === 'DIGITAL') return this.digCurve();
    const k = this.source();
    if (k < 0 || !this.ch[k].on) { this.event(2244, 'Source waveform is not active', 0x10); return undefined; }
    const c = this.held.ch[k], n = this.points(), y = this.ymult(c), dx = this.xincr(), x0 = this.xzero() + (this.data.start - 1) * dx;
    if (this.data.start > 1) this.parts++;
    const out = new Uint8Array(n);
    const view = new DataView(out.buffer);
    for (let i = 0; i < n; i++) {
      const code = Math.round((this.signal(k, x0 + i * dx) - c.offset) / y + c.pos * 25); // as the MDO3104: position 2 div, 0 V → code 50
      view.setInt8(i, Math.max(-128, Math.min(127, code)));
    }
    return out;
  }
}

// As the scope writes values in a waveform's WFId: four digits and a prefix ("400.0u", "1.000", "20.00m").
function eng(v: number) {
  const e = Math.floor(Math.log10(Math.abs(v)) / 3);
  const p = Math.min(1, Math.max(-4, e));
  return (v / 10 ** (3 * p)).toPrecision(4) + ['p', 'n', 'u', 'm', '', 'k'][p + 4];
}

// A block: '#' N, the length in N digits, the bytes.
const block = (b: Uint8Array) => {
  const len = String(b.length);
  return Buffer.concat([Buffer.from(`#${len.length}${len}`), b]);
};

// One client's lines, in order, answered through `answer`. A line that arrives while an answer is being made
// interrupts it: the answer is dropped, event 410 (as the MDO3104 does).
class Session {
  private lines: string[] = [];
  private busy = false;
  private interrupted = false;
  private fake: FakeTek;
  private answer: (b: Buffer) => void;
  constructor(fake: FakeTek, answer: (b: Buffer) => void) { this.fake = fake; this.answer = answer; }

  push(line: string) {
    this.lines.push(line);
    if (this.busy) this.interrupted = true;
    void this.work();
  }
  clear() { this.lines.length = 0; this.interrupted = this.busy; }

  private async work() {
    if (this.busy) return;
    this.busy = true;
    while (this.lines.length) {
      const answers = this.answers(this.lines.shift()!);
      if (!answers) continue;
      if (answers.some((a) => a instanceof Uint8Array)) await new Promise((r) => setTimeout(r, this.fake.curveMs));
      if (this.interrupted || this.lines.length) { this.interrupted = false; this.fake.interrupt(); continue; }
      const parts = answers.flatMap((a, i) => [...(i ? [Buffer.from(';')] : []), typeof a === 'string' ? Buffer.from(a) : block(a)]);
      this.answer(Buffer.concat([...parts, Buffer.from('\n')]));
    }
    this.busy = false;
  }

  // A line's answers; null for none (commands only, or a query the scope leaves unanswered).
  private answers(line: string) {
    const out: (string | Uint8Array)[] = [];
    for (const u of splitUnits(line)) {
      const a = this.fake.unit(u);
      if (a === undefined) return null;
      if (a !== null) out.push(a);
    }
    return out.length ? out : null;
  }
}

// `rpcbind`: VXI-11's portmapper port as well (0: any free one), its port in the result.
export async function serveFakeTek(fake: FakeTek, port = 4000, host = '127.0.0.1', rpcbind?: number): Promise<{ close: () => Promise<void>; rpcbindPort?: number }> {
  const raw = await serveSocket(fake, port, host);
  if (rpcbind === undefined) return raw;
  const vxi = await serveVxi11(fake, host, rpcbind).catch(async (e) => { await raw.close(); throw e; }); // the socket server too
  return { rpcbindPort: vxi.rpcbindPort, close: async () => { await vxi.close(); await raw.close(); } };
}

function serveSocket(fake: FakeTek, port: number, host: string) {
  const sockets = new Set<Socket>();
  const stop = fake.run();
  const server = createServer((socket) => {
    sockets.add(socket);
    const session = new Session(fake, (b) => { if (!socket.destroyed) socket.write(b); });
    let pending = Buffer.alloc(0);
    socket.on('data', (d) => {
      pending = Buffer.concat([pending, d]);
      for (let nl = pending.indexOf(0x0a); nl >= 0; nl = pending.indexOf(0x0a)) {
        session.push(pending.subarray(0, nl).toString('latin1'));
        pending = pending.subarray(nl + 1);
      }
    });
    socket.on('close', () => sockets.delete(socket));
    socket.on('error', () => {});
  });
  return listening(server, sockets, port, host, stop);
}

// ---------------------------------------------------------------- VXI-11: ONC RPC over TCP, record-marked, XDR
const VXI11_CORE = 395183;
// Whole RPC records in `buf` (fragments joined), and what is left.
function records(buf: Buffer) {
  const out: Buffer[] = [];
  let at = 0, parts: Buffer[] = [];
  for (let p = 0; p + 4 <= buf.length;) {
    const h = buf.readUInt32BE(p), end = p + 4 + (h & 0x7fffffff);
    if (end > buf.length) break;
    parts.push(buf.subarray(p + 4, end));
    p = end;
    if (h & 0x80000000) { out.push(Buffer.concat(parts)); parts = []; at = p; }
  }
  return { out, rest: buf.subarray(at) };
}
// An accepted, successful reply to `xid` with these results.
function reply(xid: number, words: number[], data?: Buffer) {
  const body = Buffer.alloc(4 * (6 + words.length) + (data ? 4 + data.length + (-data.length & 3) : 0));
  [xid, 1, 0, 0, 0, 0, ...words].forEach((w, i) => body.writeUInt32BE(w >>> 0, 4 * i));
  if (data) { body.writeUInt32BE(data.length, 4 * (6 + words.length)); data.copy(body, 4 * (7 + words.length)); }
  const mark = Buffer.alloc(4);
  mark.writeUInt32BE((0x80000000 | body.length) >>> 0);
  return Buffer.concat([mark, body]);
}
// A call: xid, procedure, and its arguments (after the credentials and the verifier).
function callOf(rec: Buffer) {
  const credLen = rec.readUInt32BE(28), at = 32 + ((credLen + 3) & ~3);
  const verLen = rec.readUInt32BE(at + 4);
  return { xid: rec.readUInt32BE(0), prog: rec.readUInt32BE(12), proc: rec.readUInt32BE(20), args: rec.subarray(at + 8 + ((verLen + 3) & ~3)) };
}
const opaqueAt = (b: Buffer, at: number) => b.subarray(at + 4, at + 4 + b.readUInt32BE(at));

// One core-channel connection: its link's answers wait in `out` for device_read; calls are answered in turn.
class VxiLink {
  private out: Buffer | null = null;
  private waiters: (() => void)[] = [];
  private session: Session;
  private fake: FakeTek;
  constructor(fake: FakeTek) {
    this.fake = fake;
    this.session = new Session(fake, (b) => {
      if (this.out) fake.interrupt(); // an unread answer is dropped for the new one
      this.out = b;
      for (const w of this.waiters.splice(0)) w();
    });
  }
  async answer(proc: number, a: Buffer, xid: number): Promise<Buffer> {
    switch (proc) {
      case 10: return reply(xid, [0, 1, 0, 4096]); // create_link: error, lid, abort port, maxRecvSize
      case 11: { // device_write: lid, io_timeout, lock_timeout, flags, data
        for (const line of opaqueAt(a, 16).toString('latin1').split('\n')) if (line.trim()) this.session.push(line);
        return reply(xid, [0, opaqueAt(a, 16).length]);
      }
      case 12: { // device_read: lid, requestSize, io_timeout, lock_timeout, flags, termChar
        const size = a.readUInt32BE(4), ms = a.readUInt32BE(8);
        if (!(await this.until(ms))) return reply(xid, [15, 0], Buffer.alloc(0));
        const data = this.out!.subarray(0, size), rest = this.out!.subarray(data.length);
        this.out = rest.length ? rest : null;
        return reply(xid, [0, rest.length ? 0 : 4], data);
      }
      case 15: this.fake.vxiClears++; this.session.clear(); this.out = null; return reply(xid, [0]); // device_clear
      case 23: return reply(xid, [0]); // destroy_link
      default: return reply(xid, [8]); // operation not supported
    }
  }
  // An answer to read, within `ms`.
  private async until(ms: number) {
    const end = Date.now() + ms;
    while (!this.out) {
      const left = end - Date.now();
      if (left <= 0) return false;
      await new Promise<void>((r) => { this.waiters.push(r); setTimeout(r, left); });
    }
    return true;
  }
}

// RPC over TCP: each connection's records, answered by `answer` in turn.
function rpcServer(sockets: Set<Socket>, answer: (conn: object) => (proc: number, args: Buffer, xid: number, prog: number) => Promise<Buffer>) {
  return createServer((socket) => {
    sockets.add(socket);
    const handle = answer({});
    let pending = Buffer.alloc(0), turn = Promise.resolve();
    socket.on('data', (d) => {
      const { out, rest } = records(Buffer.concat([pending, d]));
      pending = Buffer.from(rest);
      for (const rec of out) {
        const c = callOf(rec);
        turn = turn.then(async () => { const r = await handle(c.proc, c.args, c.xid, c.prog); if (!socket.destroyed) socket.write(r); });
      }
    });
    socket.on('close', () => sockets.delete(socket));
    socket.on('error', () => {});
  });
}

async function serveVxi11(fake: FakeTek, host: string, rpcbind: number) {
  const sockets = new Set<Socket>();
  const core = await listening(rpcServer(sockets, () => { const link = new VxiLink(fake); return (proc, a, xid) => link.answer(proc, a, xid); }), sockets, 0, host);
  const corePort = core.port;
  // The portmapper: GETPORT (3) of VXI-11's core program over TCP → the core channel; anything else → 0.
  const pmap = await listening(rpcServer(sockets, () => async (proc, a, xid) => reply(xid, [proc === 3 && a.readUInt32BE(0) === VXI11_CORE && a.readUInt32BE(8) === 6 ? corePort : 0])), sockets, rpcbind, host);
  return { rpcbindPort: pmap.port, close: async () => { await pmap.close(); await core.close(); } };
}

// ---------------------------------------------------------------- USB: USBTMC, as WebUSB shows the device
// The WebUSB device of an MDO3104 (src/tek/io/usbtmc.ts UsbDev): interface 0 class 0xFE/3/1, bulk OUT 2, bulk IN 1.
// A request for an answer (REQUEST_DEV_DEP_MSG_IN) is met by the next bulk IN read once the answer is made, in parts
// of at most the size asked and PART bytes (the MDO3104's limit); a read with none to give waits (WebUSB has no
// timeout) until close(). As on the MDO3104, an answer part asked for and not read (the device closed under it, or
// the answer made after) stays on bulk IN, and until it is read no control request is answered.
const PART = 161_792;
export class FakeUsbTek {
  vendorId = 0x0699;
  productId = 0x0408;
  productName = 'MDO3104';
  configuration = { configurationValue: 1, interfaces: [{ interfaceNumber: 0, alternate: { interfaceClass: 0xfe, interfaceSubclass: 3, interfaceProtocol: 1, endpoints: [
    { endpointNumber: 1, direction: 'in', type: 'bulk' }, { endpointNumber: 2, direction: 'out', type: 'bulk' }, { endpointNumber: 3, direction: 'in', type: 'interrupt' }] } }] };
  opened = false;
  claimed = false;
  clears = 0;
  outBuf: Buffer | null = null; // the answer made and not yet sent (all of it)
  tail: Buffer | null = null; // a part stuck on bulk IN
  private asked: { tag: number; size: number } | null = null;
  private waiters: (() => void)[] = [];
  private stop: (() => void) | null = null;
  private session: Session;
  private fake: FakeTek;
  constructor(fake: FakeTek) {
    this.fake = fake;
    this.session = new Session(fake, (b) => {
      if (this.outBuf) fake.interrupt(); // an unread answer is dropped for the new one
      this.outBuf = b;
      if (this.asked && !this.claimed) this.tail = this.part(); // asked for, and nobody reads any more
      this.wake();
    });
  }

  async open() { this.opened = true; this.stop ??= this.fake.run(); }
  async close() {
    if (this.claimed && this.asked && this.outBuf) this.tail = this.part(); // a read cancelled under a part
    this.opened = this.claimed = false;
    this.wake();
  }
  // Acquisitions stop with the simulator (they go on while the device is closed, as the scope's do).
  shutdown() { this.stop?.(); this.stop = null; }
  async selectConfiguration() {}
  async claimInterface(n: number) { if (!this.opened || n !== 0) throw new Error('cannot claim'); this.claimed = true; }
  async clearHalt() {}

  // INITIATE_CLEAR (5): pending input and output dropped; CHECK_CLEAR_STATUS (6): done. Neither while a part is stuck.
  async controlTransferIn(setup: { request: number }, length: number) {
    await this.until(() => !this.tail);
    if (setup.request === 5) {
      this.clears++;
      this.session.clear();
      this.outBuf = null;
      this.asked = null;
      return { status: 'ok' as const, data: new DataView(new Uint8Array([1]).buffer) };
    }
    if (setup.request === 6) return { status: 'ok' as const, data: new DataView(new Uint8Array([1, 0]).buffer, 0, length) };
    return { status: 'stall' as const };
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
    const msg = this.tail ?? this.part();
    const data = msg.subarray(0, length);
    this.tail = data.length < msg.length ? msg.subarray(data.length) : null;
    this.wake();
    return { status: 'ok' as const, data: new DataView(data.buffer, data.byteOffset, data.length) };
  }

  // The next part of the answer asked for, its header first (EOM on the last), out of `outBuf`.
  private part() {
    const { tag, size } = this.asked!;
    const data = this.outBuf!.subarray(0, Math.min(size, PART));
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

// A line's units: split at ';' outside quotes.
function splitUnits(line: string) {
  const out: string[] = [];
  let cur = '', quoted = false;
  for (const ch of line) {
    if (ch === '"') quoted = !quoted;
    if (ch === ';' && !quoted) { out.push(cur); cur = ''; } else cur += ch;
  }
  if (cur.trim()) out.push(cur);
  return out;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  try {
    await serveFakeTek(new FakeTek(), 4000, '127.0.0.1', 111);
    console.log('Fake Tektronix MDO3104 on 127.0.0.1: SCPI socket server 4000, VXI-11 (portmapper 111)');
  } catch (e) {
    await serveFakeTek(new FakeTek());
    console.log(`Fake Tektronix MDO3104 on 127.0.0.1:4000 (SCPI socket server; no VXI-11: port 111 ${(e as { code?: string }).code ?? 'refused'})`);
  }
}
