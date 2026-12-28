// An arbitrary waveform being made for an instrument's generator (the VirtualBench's FGEN, the Tektronix AFG): one period
// of points from −1 to 1, which the amplitude and offset scale to volts. Built from a preset (arb.ts), a scope trace, a
// CSV, a decoder test pattern or drawn (views/ArbEditor.tsx).
import { PRESETS, resample } from './arb';
import { PATTERN_DEFAULT, patternTable, type Pattern } from './arbPatterns';
import { clamp } from './format';
import type { Frame } from './frame';
import { t } from './i18n';

export const WAVE_MIN = 2;
export type ArbFrom = 'preset' | 'trace' | 'csv' | 'pattern';
export type WaveLevels = { amp: number; offset: number; freq: number };
// loaded: the instrument's waveform (null: not known); pending: one not uploaded; match: the volts and frequency of the
// trace it came from, sent with it when `matching`, or a pattern's own frequency, always sent (`own`); busy: an upload or a read under way.
export type WaveEdit = {
  loaded: Float32Array | null; pending: Float32Array | null; from: ArbFrom; preset: string; trace: string; count: number; pattern: Pattern;
  match: Partial<WaveLevels> & { own?: true } | null; matching: boolean; busy: boolean;
};
export const WAVE_EDIT: WaveEdit = { loaded: null, pending: null, from: 'preset', preset: 'sine', trace: '', count: 1000, pattern: PATTERN_DEFAULT, match: null, matching: true, busy: false };

// The levels and frequency that go with the pending waveform.
export function sentLevels({ match, matching }: Pick<WaveEdit, 'match' | 'matching'>): Partial<WaveLevels> {
  const { own, ...levels } = match ?? {};
  return own || matching ? levels : {};
}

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

// A decoder test pattern, high at 1 and low at −1, with the frequency that gives its bits their time. The generator takes
// max points, maxRate of them a second, and frequencies in whole steps of `step` Hz (0: any): there the idle time at the end is
// stretched to the next slower one (to less than twice the points), which leaves the bits right.
export function patternWave(p: Pattern, { max, maxRate, step }: { max: number; maxRate: number; step: number }): { points: Float32Array; freq: number } | { error: string } {
  const r = patternTable(p, { minPts: WAVE_MIN, maxPts: Math.floor(max / 2), maxRate }, 0, 1);
  if ('error' in r) return r;
  const at = r.rate / r.codes.length, freq = step ? Math.max(1, Math.floor(at / step + 1e-9)) * step : at;
  const points = new Float32Array(Math.round(r.rate / freq)).fill(r.codes.at(-1)! ? 1 : -1);
  points.set(Float32Array.from(r.codes, (c) => (c ? 1 : -1)));
  return { points, freq: +freq.toPrecision(12) };
}

// The part of a trace on screen as one period, with the levels and frequency that play it back as it was (within what
// the generator can do: `fit`); null for a flat one, or none on screen.
export function traceWave(f: Frame, view: { t0: number; span: number }, n: number, fit: (m: WaveLevels) => WaveLevels): { points: Float32Array; match: WaveLevels } | null {
  const a = clamp(Math.ceil((view.t0 - f.xorig) / f.xinc - 1e-6), 0, f.volts.length), b = clamp(Math.ceil((view.t0 + view.span - f.xorig) / f.xinc - 1e-6), a, f.volts.length);
  if (b - a < WAVE_MIN) return null;
  const v = f.volts.subarray(a, b), points = fullScale(resample(v, n));
  if (!points) return null;
  const { lo, hi } = extent(v);
  return { points, match: fit({ amp: hi - lo, offset: (hi + lo) / 2, freq: 1 / ((b - a) * f.xinc) }) };
}

// A CSV: one value a line, or the column after the first (a time) of several; headings and # comments at the top. Values
// within ±1 are used as they are, others scaled to fill it; more points than the memory holds are thinned.
export function parseWave(text: string, max: number): { points: Float32Array } | { error: string } {
  const v: number[] = [];
  for (const [i, line] of text.replace(/^\uFEFF/, '').split(/\r?\n/).entries()) {
    if (!line.trim() || line.startsWith('#')) continue;
    const cells = line.split(/[,;\t]/).map((s) => s.trim()), cell = cells[1] ?? cells[0], x = cell ? Number(cell) : NaN;
    if (Number.isFinite(x)) v.push(x);
    else if (v.length) return { error: t('line {line}: "{text}" is not a number', { line: i + 1, text: cell.slice(0, 24) }) };
  }
  if (v.length < WAVE_MIN) return { error: t('no waveform in it: at least {n} values, one a line', { n: WAVE_MIN }) };
  const points = within(v.length > max ? resample(v, max) : v);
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
