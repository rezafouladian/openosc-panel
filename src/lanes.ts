// Logic lines as the scopes' lanes show them (VirtualBench, Tektronix): a capture's lines as entries, each holding from
// its stamp to the next one's; the threshold presets; the CSV of channels and lines. Pure.
import type { Frame } from './frame';

// lines: the line numbers captured (bit k of an entry's word is line k: lo for 0–31, hi for 32 and up); stamps: each
// entry's first sample (the last stamp is the record's end); t0: the record's first sample's time (s from the
// trigger); dt: the sample period.
export type Logic = { lines: number[]; stamps: Uint32Array; lo: Uint32Array; hi: Uint32Array; t0: number; dt: number };

// Line k's level in entry j.
export const logicBit = (lg: Logic, k: number, j: number) => (k < 32 ? (lg.lo[j] >>> k) & 1 : (lg.hi[j] >>> (k - 32)) & 1);

// Line k's level at time t (s from the trigger); null outside the record.
export function logicAt(lg: Logic, k: number, t: number): number | null {
  const i = (t - lg.t0) / lg.dt, n = lg.stamps.length;
  if (n < 2 || i < 0 || i >= lg.stamps[n - 1]) return null;
  let a = 0, b = n - 2; // the last entry with stamps[j] <= i
  while (a < b) { const m = (a + b + 1) >> 1; if (lg.stamps[m] <= i) a = m; else b = m - 1; }
  return logicBit(lg, k, a);
}

// A word a sample (bit k: line k, lines 0–31) as entries: one where the `lines` change, so a quiet record of a million
// samples is a few entries. The last stamp is the samples' count.
export function logicRuns(words: Uint32Array, lines: number[], t0: number, dt: number): Logic {
  const mask = lines.reduce((m, k) => (k < 32 ? m | (1 << k) : m), 0) >>> 0, n = words.length;
  const stamps: number[] = [], lo: number[] = [];
  for (let i = 0, last = -1; i < n; i++) {
    const v = (words[i] & mask) >>> 0;
    if (v !== last) { stamps.push(i); lo.push(v); last = v; }
  }
  stamps.push(n);
  lo.push(lo.at(-1) ?? 0);
  return { lines, stamps: Uint32Array.from(stamps), lo: Uint32Array.from(lo), hi: new Uint32Array(lo.length), t0, dt };
}

// Common logic families' switching points, for a threshold.
export const THRESHOLD_PRESETS = [{ v: 0.9, label: '1.8 V' }, { v: 1.25, label: '2.5 V' }, { v: 1.65, label: '3.3 V' }, { v: 1.4, label: 'TTL' }] as const;

// The last acquisition as CSV parts: time from the trigger, each channel's volts, each line's level (0 / 1). With a
// channel on, a row per sample (the lines' levels at that time, empty outside their record); lines alone, a row per
// change (all of it, and short). null: nothing acquired. `label`: a line's column name.
export function lanesCsv(tr: { ch: number; frame: Frame }[], lg: Logic | null, label: (k: number) => string): string[] | null {
  if (!tr.length && !lg) return null;
  const lines = lg?.lines ?? [];
  const parts = [`${['time (s)', ...tr.map((x) => `CH${x.ch + 1} (V)`), ...lines.map(label)].join(',')}\n`];
  const rows = tr.length ? analogRows(tr, lg) : logicRows(lg!);
  for (let i = 0; i < rows.length; i += 10_000) parts.push(rows.slice(i, i + 10_000).join(''));
  return parts;
}

function analogRows(tr: { frame: Frame }[], lg: Logic | null) {
  const f0 = tr[0].frame, n = Math.min(...tr.map((x) => x.frame.volts.length)), rows: string[] = [];
  const end = lg ? lg.stamps[lg.stamps.length - 1] : 0;
  let j = 0; // the logic entry holding at this sample
  for (let i = 0; i < n; i++) {
    const t = f0.xorig + i * f0.xinc;
    let dig = '';
    if (lg) {
      const at = (t - lg.t0) / lg.dt;
      while (j < lg.stamps.length - 2 && lg.stamps[j + 1] <= at) j++;
      dig = lg.lines.map((k) => (at >= 0 && at < end ? `,${logicBit(lg, k, j)}` : ',')).join('');
    }
    rows.push(`${t.toExponential(9)},${tr.map((x) => x.frame.volts[i].toPrecision(6)).join(',')}${dig}\n`);
  }
  return rows;
}

const logicRows = (lg: Logic) => Array.from({ length: lg.stamps.length - 1 }, (_, j) =>
  `${(lg.t0 + lg.stamps[j] * lg.dt).toExponential(9)},${lg.lines.map((k) => logicBit(lg, k, j)).join(',')}\n`);
