// What a logic line does in a capture, for a scope's table of lines (views/LineTable.tsx): how often it changes, its
// frequency, duty and pulse widths. Pure.
import { logicWave } from './decode';
import type { Logic } from './lanes';

// level: it holds this one all through (null: it changes). freq (Hz) and duty (%) over the whole periods captured, high
// and low (s) the mean of the whole pulses; NaN without one. coarse: its shortest pulse is a sample or two, so the
// values may be wrong and shorter pulses missed.
export type LineMeas = { line: number; level: number | null; edges: number; freq: number; duty: number; high: number; low: number; coarse: boolean };

const COARSE = 2.5; // samples

export function measureLine(lg: Logic, line: number): LineMeas | null {
  const w = logicWave(lg, line);
  if (!w) return null;
  const { edges } = w, n = edges.length, sum = [0, 0], count = [0, 0];
  let least = Infinity;
  for (let j = 1; j < n; j++) {
    const level = w.first ^ (j & 1), width = edges[j] - edges[j - 1]; // after edge j − 1
    sum[level] += width;
    count[level]++;
    least = Math.min(least, width);
  }
  const mean = (level: number) => (count[level] ? sum[level] / count[level] : NaN);
  return { line, level: n ? null : w.first, edges: n, ...periods(edges, w.first), high: mean(1), low: mean(0), coarse: least < COARSE * lg.dt };
}

// From one rising edge to the last, as the channels' readouts; with a single one, between the falling edges.
function periods(edges: number[], first: number) {
  const rise = first ? 1 : 0, from = edges.length - rise >= 3 ? rise : 1 - rise;
  const n = Math.floor((edges.length - 1 - from) / 2);
  if (n < 1) return { freq: NaN, duty: NaN };
  const span = edges[from + 2 * n] - edges[from];
  let part = 0; // at the level after `from`
  for (let j = from; j < from + 2 * n; j += 2) part += edges[j + 1] - edges[j];
  return { freq: n / span, duty: (100 * (from === rise ? part : span - part)) / span };
}

export const measureLines = (lg: Logic) => lg.lines.flatMap((k) => measureLine(lg, k) ?? []);
