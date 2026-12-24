// The simulated MDO3104's spectrum analyzer (scripts/tek-fake.mts), as measured on the bench scope (fw 1.31): a trace on
// turns every channel and line off and a channel on turns the traces off; traces of 751 points, 4-byte floats in
// watts, MSB first; after a frequency change the settings answer at once and the traces stay the last capture's for
// LAG_MS (stopped: until the next capture); CURVe? of a trace that is off is never answered.
// The input: tones of TONES, a leak at 0 Hz, and noise that follows the RBW.
export const TONES: [hz: number, dBm: number][] = [[100e6, -20], [200e6, -50], [1e9, -35], [2.4e9, -45]];
const LEAK_DBM = -40, NOISE_DBM_HZ = -127.3, POINTS = 751, LAG_MS = 300;
const IDS = ['NORM', 'AVE', 'MAXH', 'MINH'] as const, NAMES = { NORM: 'NORMal', AVE: 'AVErage', MAXH: 'MAXHold', MINH: 'MINHold' };
const UNITS: Record<string, number> = { DBM: 0, DBUW: 30, DBMV: 46.9897, DBUV: 106.9897, DBMA: 13.0103, DBUA: 73.0103 };
type Id = (typeof IDS)[number];
type Row = [RegExp, ((m: RegExpExecArray) => string | Uint8Array | undefined) | null, ((m: RegExpExecArray, a: string) => void) | null];
const watts = (dBm: number) => 10 ** (dBm / 10 - 3);
const lim = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

export class FakeRf {
  on: Record<Id, boolean> = { NORM: false, AVE: false, MAXH: false, MINH: false };
  max = 3e9;
  center = 1.5e9; span = 3e9;
  auto = true; private manual = 3e6;
  ref = 0; // dBm
  units = 'DBM'; scale = 10; pos = 0; navg = 16;
  count = 0; // captures in the average
  curves = 0; // CURVe? answered
  autos = 0; resets = 0;
  asked: (() => void) | null = null; // once the status is answered (a button pressed right then)
  private changed = -Infinity;
  private traces: Record<Id, Float64Array> | null = null;

  shown() { return IDS.some((k) => this.on[k]); }
  off() { for (const k of IDS) this.on[k] = false; }
  rbw() { return this.auto ? Math.max(30, this.span / 1000) : lim(this.manual, Math.max(30, this.span / 200_000), this.span / 20); }
  private moved() { this.changed = Date.now(); }
  private clear() { this.traces = null; this.count = 0; }
  private dirty = false;

  // One capture (while the scope runs, with a trace on), when its time is up (300 / RBW s from the last one or the last
  // CURVe?, which starts it over); the first of new frequencies LAG_MS after the change. True when one was made.
  private begun = 0;
  capture() {
    const now = Date.now();
    if (now - this.changed < LAG_MS || now - Math.max(this.begun, this.changed) < 3e5 / this.rbw()) return false;
    this.begun = now;
    if (this.changed > 0) { this.changed = -Infinity; this.dirty = true; }
    if (this.dirty) { this.clear(); this.dirty = false; }
    const w = this.sweep(), t = this.traces;
    this.count = Math.min(this.navg, this.count + 1);
    this.traces = t ? {
      NORM: w, AVE: t.AVE.map((x, i) => x + (w[i] - x) / this.count), MAXH: t.MAXH.map((x, i) => Math.max(x, w[i])), MINH: t.MINH.map((x, i) => Math.min(x, w[i])),
    } : { NORM: w, AVE: w, MAXH: w, MINH: w };
    return true;
  }
  private sweep() {
    const rbw = this.rbw(), step = this.span / (POINTS - 1), f0 = this.center - this.span / 2, noise = watts(NOISE_DBM_HZ + 10 * Math.log10(rbw));
    return Float64Array.from({ length: POINTS }, (_, i) => {
      const f = f0 + i * step;
      // Each tone's level through the RBW filter (Gaussian, −3 dB at ± RBW / 2), the point the largest of its bucket.
      const tone = (hz: number, dBm: number) => watts(dBm) * 10 ** (-0.3 * ((2 * Math.max(0, Math.abs(f - hz) - step / 2)) / rbw) ** 2);
      return [...TONES, [0, LEAK_DBM] as const].reduce((sum, [hz, dBm]) => sum + tone(hz, dBm), noise * (0.5 + Math.random() * 2));
    });
  }
  // The input past the reference level's range (the strongest tone in the span, 5 dB over it).
  private clipping() { return TONES.some(([hz, dBm]) => Math.abs(hz - this.center) < this.span / 2 && dBm > this.ref + 5); }

  curve(source: string): Uint8Array | undefined {
    const k = IDS.find((x) => source.startsWith(`RF_${x}`));
    if (!k || !this.on[k]) return undefined;
    this.curves++;
    this.begun = Date.now();
    const out = new Uint8Array(4 * POINTS), v = new DataView(out.buffer), w = this.traces?.[k];
    for (let i = 0; i < POINTS; i++) v.setFloat32(4 * i, w ? w[i] : 1e-12);
    return out;
  }

  // header: a mnemonic's pattern (tek-fake.mts). shownNow: a trace turned on.
  table(header: (path: string) => RegExp, shownNow: () => void): Row[] {
    const num = (v: number) => String(+v.toPrecision(12)), add = () => UNITS[this.units];
    const setSpan = (v: number) => { this.span = lim(v, 1e3, this.max); this.moved(); };
    return [
      [header('CONFIGuration:RF:BANDWidth'), () => num(this.max), null],
      ...IDS.map((k): Row => [header(`SELect:RF_${NAMES[k]}`), () => (this.on[k] ? '1' : '0'), (_m, a) => {
        const on = /^(ON|1)$/i.test(a);
        if (on && !this.shown()) shownNow();
        this.on[k] = on;
      }]),
      [header('RF:FREQuency'), () => num(this.center), (_m, a) => { this.center = lim(+a, 0, this.max); this.moved(); }],
      [header('RF:SPAN'), () => num(this.span), (_m, a) => setSpan(+a)],
      [header('RF:RBW'), () => num(this.rbw()), (_m, a) => {
        if (+a === this.rbw()) return; // the value it has: its mode stays too
        this.auto = false; this.manual = +a; this.manual = this.rbw(); this.moved();
      }],
      [header('RF:RBW:MODe'), () => (this.auto ? 'AUTO' : 'MANUAL'), (_m, a) => { this.manual = this.rbw(); this.auto = /^AUTO/i.test(a); this.moved(); }],
      [header('RF:REFLevel'), () => num(this.ref + add()), (_m, a) => {
        if (/^AUTO/i.test(a)) { this.autos++; this.ref = -15; } else this.ref = lim(Math.round((+a - add()) / 5) * 5, -140, 20);
      }],
      [header('RF:SCAle'), () => num(this.scale), (_m, a) => { this.scale = [1, 2, 5, 10, 20].find((x) => x >= +a) ?? 20; }],
      [header('RF:POSition'), () => num(this.pos), (_m, a) => { this.pos = lim(+a, -20, 20); }],
      [header('RF:UNIts'), () => this.units, (_m, a) => { if (a.toUpperCase() in UNITS) this.units = a.toUpperCase(); }],
      [header('RF:RF_AVErage:NUMAVg'), () => String(this.navg), (_m, a) => { this.navg = 2 ** Math.round(Math.log2(lim(+a, 2, 512))); }],
      [header('RF:RF_AVErage:COUNt'), () => { const f = this.asked; this.asked = null; f?.(); return String(this.count); }, null],
      [header('RF:CLIPPing'), () => (this.clipping() ? '1' : '0'), null],
      [header('RF:SPECTRUMTrace'), null, () => { this.resets++; this.clear(); }],
    ];
  }
}
