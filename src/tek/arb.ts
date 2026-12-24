// The AFG's arbitrary waveform (option AFG, MDO3000): one period of 2–131072 points from −1 to 1, which the amplitude and
// offset scale to volts. Built from a preset (arb.ts), a scope trace, a CSV or drawn; sent to the scope's edit memory,
// which plays as the function ARBITRARY and keeps its waveform over a power cycle; ARB1–4 are its storage.
// Live on an MDO3104 (fw 1.31, 2026-12-23): values kept in steps of 2⁻¹⁵; one past ±1 refused whole (event 120), the
// waveform then as it was; as text 10 k points 0.23 s, 131072 3.2 s, read back in binary 0.02 / 0.12 s.
import { PRESETS, resample } from '../arb';
import { clamp } from '../format';
import type { Frame } from '../frame';
import { t } from '../i18n';
import { afgFn, afgLimits, AFG_MIN_HZ, type TekAfg } from './model';

export const ARB_MIN = 2, ARB_MAX = 131_072;
export const ARB_RATE = 250e6; // the AFG's samples a second (data sheet): faster than this, points are left out

export type ArbFrom = 'preset' | 'trace' | 'csv';
// A storage slot: its label and when it was saved ('' while empty).
type ArbSlot = { label: string; saved: string };
type Levels = Partial<Pick<TekAfg, 'amp' | 'offset' | 'freq'>>;
// loaded: the edit memory's points as last read (null: not read yet); pending: a waveform not uploaded; match: the volts
// and frequency of the trace it came from, sent with it when `matching`; slots: ARB1–4 (null: not read).
export type TekArb = {
  loaded: Float32Array | null; pending: Float32Array | null; from: ArbFrom; preset: string; trace: string; count: number;
  match: Levels | null; matching: boolean; slots: ArbSlot[] | null; busy: boolean;
};
export const ARB_INITIAL: TekArb = { loaded: null, pending: null, from: 'preset', preset: 'sine', trace: '', count: 1000, match: null, matching: true, slots: null, busy: false };

const extent = (v: ArrayLike<number>) => {
  let lo = Infinity, hi = -Infinity;
  for (let i = 0; i < v.length; i++) { lo = Math.min(lo, v[i]); hi = Math.max(hi, v[i]); }
  return { lo, hi };
};
// The lowest value at −1, the highest at 1; null for a flat one (nothing to scale).
export function fullScale(v: ArrayLike<number>): Float32Array | null {
  const { lo, hi } = extent(v);
  return hi > lo ? Float32Array.from(v, (x) => (2 * (x - lo)) / (hi - lo) - 1) : null;
}

export const ARB_PRESETS = PRESETS.filter((p) => p.id !== 'dc'); // DC is a function of its own
export function presetWave(id: string, n: number): Float32Array {
  const p = ARB_PRESETS.find((x) => x.id === id) ?? ARB_PRESETS[0];
  return fullScale(Array.from({ length: n }, (_, i) => p.at(i / n, i))) ?? new Float32Array(n);
}

// The part of a trace on screen as one period, with the levels and frequency that play it back as it was (within what
// the AFG can do); null for a flat one, or none on screen.
export function traceWave(f: Frame, view: { t0: number; span: number }, n: number, load: TekAfg['load']): { points: Float32Array; match: Levels } | null {
  const a = clamp(Math.ceil((view.t0 - f.xorig) / f.xinc - 1e-6), 0, f.volts.length), b = clamp(Math.ceil((view.t0 + view.span - f.xorig) / f.xinc - 1e-6), a, f.volts.length);
  if (b - a < ARB_MIN) return null;
  const v = f.volts.subarray(a, b), points = fullScale(resample(v, n));
  if (!points) return null;
  const { lo, hi } = extent(v), lim = afgLimits(load), arb = afgFn('ARBITRARY');
  return { points, match: {
    amp: clamp(hi - lo, lim.minAmp, load === 'FIFTY' ? arb.amp / 2 : arb.amp), offset: clamp((hi + lo) / 2, -lim.offset, lim.offset),
    freq: clamp(1 / ((b - a) * f.xinc), AFG_MIN_HZ, arb.maxHz),
  } };
}

// A CSV: one value a line, or the column after the first (a time) of several; headings and # comments at the top. Values
// within ±1 are used as they are, others scaled to fill it; more points than the memory holds are thinned.
export function parseWave(text: string): { points: Float32Array } | { error: string } {
  const v: number[] = [];
  for (const [i, line] of text.replace(/^\uFEFF/, '').split(/\r?\n/).entries()) {
    if (!line.trim() || line.startsWith('#')) continue;
    const cells = line.split(/[,;\t]/).map((s) => s.trim()), cell = cells[1] ?? cells[0], x = cell ? Number(cell) : NaN;
    if (Number.isFinite(x)) v.push(x);
    else if (v.length) return { error: t('line {line}: "{text}" is not a number', { line: i + 1, text: cell.slice(0, 24) }) };
  }
  if (v.length < ARB_MIN) return { error: t('no waveform in it: at least {n} values, one a line', { n: ARB_MIN }) };
  const points = within(v.length > ARB_MAX ? resample(v, ARB_MAX) : v);
  return points ? { points } : { error: t('all its values are the same') };
}
const within = (v: number[]) => { const { lo, hi } = extent(v); return lo >= -1 && hi <= 1 ? Float32Array.from(v) : fullScale(v); };
export const waveCsv = (p: Float32Array) => `value\n${Array.from(p, (x) => +x.toFixed(6)).join('\n')}\n`;

// A stroke drawn from one place to another (x 0–1 across the period, y −1–1): the points between, in a straight line.
export function stroke(p: Float32Array, a: { x: number; y: number }, b: { x: number; y: number }): Float32Array {
  const out = p.slice(), at = (x: number) => clamp(Math.floor(x * p.length), 0, p.length - 1), i = at(a.x), k = at(b.x);
  for (let j = Math.min(i, k); j <= Math.max(i, k); j++) out[j] = clamp(i === k ? b.y : a.y + ((b.y - a.y) * (j - i)) / (k - i), -1, 1);
  return out;
}

// A path over w × h, 1 at the top: each point held until the next while there is room, else each column's extremes.
export function wavePath(p: Float32Array, w: number, h: number): string {
  const y = (v: number) => (((1 - v) / 2) * h).toFixed(1);
  if (p.length <= w) return Array.from(p, (v, i) => `${i ? 'L' : 'M'}${((i * w) / p.length).toFixed(2)},${y(v)}H${(((i + 1) * w) / p.length).toFixed(2)}`).join('');
  return Array.from({ length: w }, (_, c) => {
    const { lo, hi } = extent(p.subarray(Math.floor((c * p.length) / w), Math.floor(((c + 1) * p.length) / w)));
    return `${c ? 'L' : 'M'}${c},${y(c % 2 ? lo : hi)}V${y(c % 2 ? hi : lo)}`;
  }).join('');
}

// ---------------------------------------------------------------- the scope's commands
const EMEM = 'AFG:ARBitrary:EMEM';
// Five decimals: finer than the memory's steps (3.05e-5) needs.
export const pointsLine = (p: Float32Array) => `${EMEM}:POINTS ${Array.from(p, (x) => +x.toFixed(5)).join(',')}`;
export const POINTS_QUERY = `${EMEM}:POINTS:ENCdg BINary;:${EMEM}:POINTS?;:${EMEM}:POINTS:ENCdg ASCii`; // ASCii: the scope's default
// The binary answer: 4-byte floats, low byte first.
export function pointsOf(b: Uint8Array): Float32Array {
  const view = new DataView(b.buffer, b.byteOffset, b.byteLength);
  return Float32Array.from({ length: b.length >> 2 }, (_, i) => view.getFloat32(4 * i, true));
}
const SLOTS = [1, 2, 3, 4];
export const SLOT_QUERY = SLOTS.flatMap((k) => ['LABel', 'DATE', 'TIMe'].map((x) => `AFG:ARBitrary:ARB${k}:${x}?`)).join(';:');
export function slotsOf(u: readonly (string | Uint8Array)[]): ArbSlot[] {
  const s = (k: number) => String(u[k] ?? '').replace(/^"|"$/g, '').trim();
  return SLOTS.map((_, i) => ({ label: s(3 * i), saved: `${s(3 * i + 1)} ${s(3 * i + 2)}`.trim() }));
}
