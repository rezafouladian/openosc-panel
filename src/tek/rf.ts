// The Tektronix MDO's spectrum analyzer (the RF input): its settings both ways, the traces, their peaks. Pure.
// Measured on an MDO3104 (fw 1.31, 2026-12-23): RF and the channels exclude each other there (a trace on turns every
// channel and line off, a channel on turns the traces off; an MDO4000 shows both), free run only. A trace is 751
// points from start to stop, 4-byte floats, MSB first, in watts whatever RF:UNIts says; the settings answer in the
// units. STARt / STOP answer 5 digits, FREQuency and SPAN 12, so the panel uses these.
import { clamp, step125 } from '../format';

export type RfTraceId = 'NORM' | 'AVE' | 'MAXH' | 'MINH';
export const RF_TRACES: { id: RfTraceId; src: string }[] = [
  { id: 'NORM', src: 'RF_NORMal' }, { id: 'AVE', src: 'RF_AVErage' }, { id: 'MAXH', src: 'RF_MAXHold' }, { id: 'MINH', src: 'RF_MINHold' },
];
// The units of level (RF:UNIts), and what each adds to a level in dBm (into 50 Ω): as the scope converts them.
export const RF_UNITS = { DBM: { label: 'dBm', add: 0 }, DBUW: { label: 'dBµW', add: 30 }, DBMV: { label: 'dBmV', add: 46.9897 }, DBUV: { label: 'dBµV', add: 106.9897 }, DBMA: { label: 'dBmA', add: 13.0103 }, DBUA: { label: 'dBµA', add: 73.0103 } } as const;
export type RfUnit = keyof typeof RF_UNITS;
export type TekRf = {
  on: Record<RfTraceId, boolean>;
  center: number; span: number; // Hz
  rbw: number; rbwAuto: boolean; // auto: span ÷ RF:SPANRbwratio (1000), at least 30 Hz
  ref: number; units: RfUnit; // the reference level, in `units`
  scale: number; pos: number; // dB a division; divisions the reference level is above the graticule's top (−3: 3 below)
  navg: number; // of the Average trace
};
export const RF_INITIAL: TekRf = { on: { NORM: false, AVE: false, MAXH: false, MINH: false }, center: 1.5e9, span: 3e9, rbw: 3e6, rbwAuto: true, ref: 0, units: 'DBM', scale: 10, pos: 0, navg: 16 };
export const RF_DIVS = 10; // the scope's graticule in RF: 10 × 10

// The limits the scope clamps to: the reference level in 5 dB steps of dBm, dB/div in 1-2-5, averages in powers of 2,
// the RBW from a 200,000th of the span (30 Hz) to a 20th.
export const RF_REF = { min: -140, max: 20, step: 5 } as const;
export const RF_SCALES = [1, 2, 5, 10, 20];
export const RF_AVERAGES = [2, 4, 8, 16, 32, 64, 128, 256, 512];
const MIN_SPAN = 1e3, MIN_RBW = 30;
export const rbwRange = (span: number) => ({ lo: Math.max(MIN_RBW, span / 200_000), hi: span / 20 });
// A window of the RF input's 0 … max, moved inside it (the scope would show empty negative frequencies).
export function rfWindow(center: number, span: number, max: number) {
  const s = Math.min(max, Math.max(MIN_SPAN, span));
  return { span: s, center: Math.min(max - s / 2, Math.max(s / 2, center)) };
}

// A frequency with the digits a span of 1 kHz at 3 GHz needs; an axis or a marker's.
export function fmtRfHz(hz: number) {
  const a = Math.abs(hz), [d, u] = a >= 1e9 ? [1e9, 'GHz'] : a >= 1e6 ? [1e6, 'MHz'] : a >= 1e3 ? [1e3, 'kHz'] : [1, 'Hz'];
  return `${+(hz / d).toPrecision(9)} ${u}`;
}

export const rfShown = (r: TekRf) => RF_TRACES.some((x) => r.on[x.id]);

// How long a capture takes: ~0.3 s at a 1 kHz RBW, 3 s at 100 Hz, 9 s at 30 Hz. The scope may answer nothing
// meanwhile, so every query then waits that much longer (rfSlack; TekConn.slack).
export const captureSeconds = (rbw: number) => 300 / rbw;
export const rfSlack = (r: TekRf) => (rfShown(r) ? Math.min(60_000, 2500 * captureSeconds(r.rbw)) : 0);

// ---------------------------------------------------------------- settings ⇄ SCPI
export const RF_QUERY = `${RF_TRACES.map((x) => `SELect:${x.src}?`).join(';:')};:RF:FREQuency?;:RF:SPAN?;:RF:RBW?;:RF:RBW:MODe?;:RF:REFLevel?;:RF:SCAle?;:RF:POSition?;:RF:UNIts?;:RF:RF_AVErage:NUMAVg?`;
export const RF_ANSWERS = 13;
export function rfOf(u: readonly (string | Uint8Array)[]): TekRf {
  const s = (k: number) => String(u[k] ?? '').trim().toUpperCase(), units = s(11) as RfUnit;
  return {
    on: { NORM: s(0) === '1', AVE: s(1) === '1', MAXH: s(2) === '1', MINH: s(3) === '1' },
    center: +s(4), span: +s(5), rbw: +s(6), rbwAuto: s(7).startsWith('AUTO'), ref: +s(8), scale: +s(9), pos: +s(10), units: units in RF_UNITS ? units : 'DBM', navg: +s(12),
  };
}
const HEADERS = [['ref', 'RF:REFLevel'], ['scale', 'RF:SCAle'], ['pos', 'RF:POSition'], ['navg', 'RF:RF_AVErage:NUMAVg'], ['span', 'RF:SPAN'], ['center', 'RF:FREQuency']] as const;
// What changed, as commands. New units alone: the scope converts its reference level itself. The span before the RBW,
// whose range follows it; the RBW's mode by itself: the value it has sent again leaves it on auto (live).
export function rfCommands(a: TekRf, b: TekRf): string[] {
  const out = RF_TRACES.filter((x) => a.on[x.id] !== b.on[x.id]).map((x) => `SELect:${x.src} ${b.on[x.id] ? 'ON' : 'OFF'}`);
  if (a.units !== b.units) out.push(`RF:UNIts ${b.units}`);
  for (const [k, head] of HEADERS) if (a[k] !== b[k] && !(k === 'ref' && a.units !== b.units)) out.push(`${head} ${b[k]}`);
  if (a.rbwAuto !== b.rbwAuto) out.push(`RF:RBW:MODe ${b.rbwAuto ? 'AUTO' : 'MANual'}`);
  if (!b.rbwAuto && a.rbw !== b.rbw) out.push(`RF:RBW ${b.rbw}`);
  return out;
}

// ---------------------------------------------------------------- traces
// A trace as read, at the frequencies it was captured at.
export type RfTrace = { watts: Float32Array; f0: number; df: number };
export function rfTrace(block: Uint8Array, center: number, span: number): RfTrace {
  const v = new DataView(block.buffer, block.byteOffset, block.byteLength), n = Math.floor(block.length / 4);
  return { watts: Float32Array.from({ length: n }, (_, i) => v.getFloat32(4 * i)), f0: center - span / 2, df: span / Math.max(1, n - 1) };
}
export const sameTrace = (a: RfTrace, b: RfTrace) => a.watts.length === b.watts.length && a.watts.every((x, i) => x === b.watts[i]);

// Watts as a level in the units; −∞ for none.
export const levelOf = (watts: number, units: RfUnit) => 10 * Math.log10(watts * 1000) + RF_UNITS[units].add;
// The level at the graticule's top.
export const topLevel = (r: Pick<TekRf, 'ref' | 'pos' | 'scale'>) => r.ref - r.pos * r.scale;

// The whole trace under the graticule: nothing to see (a narrow RBW's noise is low).
export const allBelow = (tr: RfTrace, r: TekRf) => levelOf(tr.watts.reduce((a, b) => Math.max(a, b), 0), r.units) < topLevel(r) - RF_DIVS * r.scale;

type RfPoint = { hz: number; watts: number };
const at = (tr: RfTrace, i: number): RfPoint => ({ hz: tr.f0 + i * tr.df, watts: tr.watts[i] });
// The highest point within `reach` Hz of `hz` (the nearest point at least); null outside the trace.
export function pointNear(tr: RfTrace, hz: number, reach: number): RfPoint | null {
  const last = tr.watts.length - 1, mid = Math.round((hz - tr.f0) / tr.df), r = Math.max(0, Math.round(reach / tr.df));
  if (mid < 0 || mid > last) return null;
  let best = mid;
  for (let i = Math.max(0, mid - r); i <= Math.min(last, mid + r); i++) if (tr.watts[i] > tr.watts[best]) best = i;
  return at(tr, best);
}

// The strongest peaks, highest first: 15 dB over the trace's median (noise alone reaches ~10–13 dB in 751 points), each
// parted from a higher one by a dip of 6 dB or more. Not the leak at 0 Hz (the first 3 RBW from it).
const PEAK_OVER_DB = 15;
const DIP = 10 ** (6 / 10);
export function rfPeaks(tr: RfTrace, rbw: number, max = 5): RfPoint[] {
  const w = tr.watts, floor = [...w].sort((x, y) => x - y)[w.length >> 1] * 10 ** (PEAK_OVER_DB / 10), out: number[] = [];
  const first = Math.max(0, Math.ceil((3 * rbw - tr.f0) / tr.df)), add = (i: number) => { if (w[i] >= floor) out.push(i); };
  // Rising: looking for a top (`hi`, its point) until the trace falls 6 dB from it; then for 6 dB up from the bottom.
  let rising = true, hi = first, lo = Infinity;
  for (let i = first; i < w.length; i++) {
    if (rising) {
      if (w[i] > w[hi]) hi = i;
      else if (w[i] * DIP < w[hi]) { add(hi); rising = false; lo = w[i]; }
    } else if (w[i] < lo) lo = w[i];
    else if (w[i] > lo * DIP) { rising = true; hi = i; }
  }
  if (rising && hi < w.length) add(hi);
  return out.sort((x, y) => w[y] - w[x]).slice(0, max).map((i) => at(tr, i));
}

// Frequency and each trace's level, one line a point (the traces of one pass share their frequencies).
export function rfCsv(traces: Partial<Record<RfTraceId, RfTrace>>, units: RfUnit): string | null {
  const shown = RF_TRACES.flatMap(({ id, src }) => (traces[id] ? [{ src, tr: traces[id] }] : []));
  if (!shown.length) return null;
  const { f0, df, watts } = shown[0].tr, use = shown.filter(({ tr }) => tr.f0 === f0 && tr.df === df && tr.watts.length === watts.length);
  const head = ['Frequency (Hz)', ...use.map(({ src }) => `${src.toUpperCase()} (${RF_UNITS[units].label})`)].join(',');
  const row = (_: number, i: number) => [+(f0 + i * df).toFixed(3), ...use.map(({ tr }) => levelOf(tr.watts[i], units).toFixed(2))].join(',');
  return `${[head, ...Array.from(watts, row)].join('\n')}\n`;
}

// The settings a wheel notch or an arrow key makes: the span in 1-2-5 steps about `hz` (which stays where it is on
// screen), and the reference level by the scope's 5 dB (dir 1: up).
export function zoomSpan(r: Pick<TekRf, 'center' | 'span'>, dir: 1 | -1, max: number, hz = r.center) {
  const span = Math.min(max, Math.max(MIN_SPAN, step125(r.span, dir)));
  return rfWindow(hz + (r.center - hz) * (span / r.span), span, max);
}
export function refAt(r: Pick<TekRf, 'units'>, level: number) {
  const { min, max, step } = RF_REF, add = RF_UNITS[r.units].add;
  return +(clamp(Math.round((level - add) / step) * step, min, max) + add).toFixed(4);
}
export const stepRef = (r: Pick<TekRf, 'ref' | 'units'>, dir: 1 | -1) => refAt(r, r.ref + dir * RF_REF.step);
