// The simulated Tektronix scope's MATH (scripts/tek-fake.mts), as measured on the MDO3104 (fw 1.31, 2026-12-24): one waveform,
// an expression of the channels or an FFT, read like a channel at 2 bytes. A new expression, or another V/div of a source, takes
// LAG_MS: until then the waveform is the one before, then the scope has chosen the scale, position and units. A scale sent with an
// expression spoils that (the trace keeps the scale and units before it while the settings answer the new ones); an FFT without
// one keeps the volts before it. An FFT's axis is named in seconds from −20 µs, its XINCR in Hz.
import { spectrum, type FftWindow } from '../src/fft.ts';

type Row = [RegExp, ((m: RegExpExecArray) => string) | null, ((m: RegExpExecArray, arg: string) => void) | null];
// The channel's volts over the record (points of it, dx apart); vdivs: as set, so a change is seen.
type Record_ = { n: number; dx: number; x0: number; volts: (k: number) => Float64Array; vdivs: string };
type V = Float64Array | number;
const LAG_MS = 150, CODES = 6400;
const WINDOWS = { RECTANGULAR: 'RECT', HAMMING: 'HAMM', HANNING: 'HANN', BLACKMANHARRIS: 'BLACK' } as Record<string, FftWindow>;

// Their cosine terms.
const DC_TERMS: Record<string, number[]> = { RECTANGULAR: [1], HAMMING: [0.54, -0.46], HANNING: [0.5, -0.5], BLACKMANHARRIS: [0.35875, -0.48829, 0.14128, -0.01168] };

const FN: Record<string, (v: Float64Array, dx: number) => V> = {
  ABS: (v) => v.map(Math.abs), SQRT: (v) => v.map(Math.sqrt), LOG: (v) => v.map(Math.log10), EXP: (v) => v.map(Math.exp),
  MEAN: (v) => v.reduce((a, b) => a + b, 0) / v.length,
  INTG: (v, dx) => { let s = 0; return v.map((x) => (s += x * dx)); },
  DIFF: (v, dx) => v.map((x, i) => (i ? (x - v[i - 1]) / dx : 0)),
};
const OPS: [string, (a: number, b: number) => number][][] = [
  [['<', (a, b) => +(a < b)], ['>', (a, b) => +(a > b)]], [['+', (a, b) => a + b], ['-', (a, b) => a - b]], [['*', (a, b) => a * b], ['/', (a, b) => a / b]],
];
const each = (a: V, b: V, n: number, f: (x: number, y: number) => number) =>
  (typeof a === 'number' && typeof b === 'number' ? f(a, b) : Float64Array.from({ length: n }, (_, i) => f(typeof a === 'number' ? a : a[i], typeof b === 'number' ? b : b[i])));

// Throws on an expression the scope would refuse.
function evaluate(text: string, r: Record_): Float64Array {
  const tok = text.match(/\d+(?:\.\d+)?(?:E[-+]?\d+)?|[A-Z]+\d?|[-+*/()<>]|./g) ?? [];
  let at = 0;
  const level = (k: number): V => {
    if (k === OPS.length) return atom();
    let a = level(k + 1);
    for (let op; (op = OPS[k].find(([s]) => s === tok[at]));) { at++; a = each(a, level(k + 1), r.n, op[1]); }
    return a;
  };
  const atom = (): V => {
    const x = tok[at++] ?? '', ch = /^CH([1-4])$/.exec(x);
    if (/^\d/.test(x)) return +x;
    if (ch) return r.volts(+ch[1] - 1);
    if (x !== '(' && !(FN[x] && tok[at++] === '(')) throw new Error(x);
    const v = level(0);
    if (tok[at++] !== ')') throw new Error('unclosed');
    return FN[x] ? FN[x](typeof v === 'number' ? new Float64Array(r.n).fill(v) : v, r.dx) : v;
  };
  const v = level(0);
  if (at < tok.length) throw new Error(tok[at]);
  return typeof v === 'number' ? new Float64Array(r.n).fill(v) : v;
}
const unitOf = (e: string) => (/^INTG/.test(e) ? 'Vs' : /^DIFF/.test(e) ? 'V/s' : /^CH\d\*CH\d$/.test(e) ? 'VV' : /^CH\d\/CH\d$/.test(e) ? 'V/V' : /^(SQRT|LOG|EXP)|[<>]/.test(e) ? '?' : 'V');

export class FakeMath {
  on = false;
  type = 'DUAL';
  def = 'CH1+CH2';
  private defs: Record<string, string> = { DUAL: 'CH1+CH2', ADVANCED: 'CH1', FFT: 'FFT(CH1)' }; // each type keeps its own
  scale = 0.1;
  pos = 0;
  win = 'HANNING';
  defines = 0; // expressions and FFTs taken
  curves = 0; // CURVe? of it answered
  // What the waveform is made with, and the change on its way.
  private made = { fft: false, def: 'CH1+CH2', win: 'HANNING', scale: 0.1, pos: 0, unit: 'V' };
  private due: { at: number; scaled: boolean } | null = null;
  private vdivs = '';
  private record: () => Record_;
  private rfOn: () => boolean;
  constructor(record: () => Record_, rfOn: () => boolean) { this.record = record; this.rfOn = rfOn; }
  shown() { return this.on && !this.rfOn(); }
  // As set on its front panel.
  press(p: Partial<Pick<FakeMath, 'on' | 'type' | 'def'>>) { Object.assign(this, p); this.change(); }

  private touch() { if (this.due) this.due.scaled = true; else { this.made.scale = this.scale; this.made.pos = this.pos; } }
  private change() { this.due = { at: Date.now() + LAG_MS, scaled: false }; }
  private sync() {
    const r = this.record();
    if (this.shown() && r.vdivs !== this.vdivs) { this.vdivs = r.vdivs; if (this.type !== 'FFT') this.change(); }
    if (!this.due || !this.shown() || Date.now() < this.due.at) return;
    const { scaled } = this.due, fft = this.type === 'FFT', was = this.made;
    this.due = null;
    if (fft) { this.made = { fft, def: this.def, win: this.win, scale: scaled ? this.scale : was.scale, pos: scaled ? this.pos : was.pos, unit: scaled ? 'dB' : was.unit }; return; }
    this.made = { ...was, fft, def: this.def };
    if (scaled) return;
    const v = evaluate(this.def, r), hi = v.reduce((a, x) => Math.max(a, Math.abs(x)), 1e-12) / 4;
    const e = 10 ** Math.floor(Math.log10(hi)), scale = [1, 2, 5, 10].map((m) => m * e).find((s) => s >= hi) ?? 10 * e;
    this.scale = +scale.toPrecision(1);
    this.pos = -0.32;
    Object.assign(this.made, { scale: this.scale, pos: this.pos, unit: unitOf(this.def) });
  }

  private volts(r: Record_) {
    if (!this.made.fft) return evaluate(this.made.def, r);
    // Half the rate over as many points as the record's: the panel's own transform (padded to a power of two), read between its bins.
    const ch = +/CH(\d)/.exec(this.made.def)![1] - 1, v = r.volts(ch), mean = v.reduce((a, b) => a + b, 0) / v.length;
    const amp = spectrum(Float32Array.from(v), WINDOWS[this.made.win]), m = amp.length;
    // The DC it leaves in, two points a resolution: the window's own spectrum.
    const terms = DC_TERMS[this.made.win], sinc = (x: number) => (Math.abs(x) < 1e-9 ? 1 : Math.sin(Math.PI * x) / (Math.PI * x));
    const leak = (x: number) => Math.abs(terms.reduce((sum, c, j) => sum + (j ? (c / 2) * (sinc(x - j) + sinc(x + j)) : c * sinc(x)), 0)) / terms[0];
    return Float64Array.from({ length: r.n }, (_, k) => 20 * Math.log10(Math.max(1e-7, Math.abs(mean) * leak(k / 2), amp[Math.min(m - 1, Math.round((k / r.n) * m))] / Math.SQRT2)));
  }
  // The points asked for (1-based), or undefined: not shown, or an FFT past 100 k points (seconds, and it may fail).
  curve(start: number, stop: number) {
    this.sync();
    const r = this.record();
    if (!this.shown() || (this.made.fft && r.n > 100_000)) return undefined;
    this.curves++;
    const v = this.volts(r).subarray(start - 1, stop), out = new Uint8Array(2 * v.length), view = new DataView(out.buffer);
    v.forEach((x, i) => view.setInt16(2 * i, Math.round(Math.min(5.12, Math.max(-5.12, x / this.made.scale + this.made.pos)) * CODES - 1e-9 * Math.sign(x)) | 0));
    return out;
  }
  // The preamble's fields from NR_PT on.
  preamble(points: number, name: (scale: number, unit: string, r: Record_) => string) {
    this.sync();
    if (!this.shown()) return undefined;
    const r = this.record(), m = this.made;
    return ['2', '16', 'BINARY', 'RI', 'MSB', name(m.scale, m.unit, r), String(points), 'Y', 'LINEAR', '"s"', (m.fft ? 1 / (2 * r.dx * r.n) : r.dx).toExponential(4),
      (m.fft ? -20e-6 : r.x0).toExponential(4), '0', `"${m.unit}"`, (m.scale / CODES).toExponential(6), (m.pos * CODES).toExponential(6), '0.0E+0', 'TIME', 'ANALOG', '0.0E+0', '0.0E+0', '0.0E+0'].join(';');
  }

  table(header: (path: string) => RegExp, event: (code: number, text: string) => void): Row[] {
    const f = (v: number) => String(+v.toPrecision(6));
    const get = (g: () => string) => () => { this.sync(); return g(); };
    return [
      [header('SELect:MATH'), () => (this.shown() ? '1' : '0'), (_m, v) => { const on = /^(ON|1)$/i.test(v); if (on && !this.on) this.change(); this.on = on; }],
      // While the RF input is shown it is the spectrum's MATH that answers.
      [header('MATH:TYPe'), () => (this.rfOn() ? 'SPECTRUM' : this.type), (_m, v) => { const type = /^ADV/i.test(v) ? 'ADVANCED' : /^FFT/i.test(v) ? 'FFT' : 'DUAL'; if (type === this.type) return; this.defs[this.type] = this.def; this.type = type; this.def = this.defs[type]; this.change(); }],
      [header('MATH:DEFine'), () => (this.rfOn() ? '"RF_NORMAL-RF_AVERAGE"' : `"${this.type === 'FFT' ? `FFT(${/CH\d/.exec(this.def)?.[0]}, ${this.win}, LOGRMS)` : this.def}"`), (_m, v) => {
        const def = v.replace(/["\s]/g, '').toUpperCase(), fft = /^FFT\(CH[1-4](?:,([A-Z]+))?(?:,LOGRMS)?\)$/.exec(def);
        try {
          if (this.type === 'FFT') { if (!fft || (fft[1] && !WINDOWS[fft[1]])) throw new Error(def); this.win = fft[1] ?? this.win; } else evaluate(def, { ...this.record(), n: 2, volts: () => new Float64Array(2) });
        } catch { return event(2235, `Math error, invalid math description; ${v}`); }
        this.def = def;
        this.defines++;
        this.change();
      }],
      [header('MATH:VERTical:SCAle'), get(() => f(this.scale)), (_m, v) => { this.scale = +v; this.touch(); }],
      [header('MATH:VERTical:POSition'), get(() => f(this.pos)), (_m, v) => { this.pos = +v; this.touch(); }],
    ];
  }
}
