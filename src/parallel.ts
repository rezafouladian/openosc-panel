// A parallel bus's values from a capture's digital lines (VirtualBench, Tektronix): its lines in any order, as text too.
import type { Decoded } from './decode';
import { logicBit, type Logic } from './lanes';

// clk: a word at each clkEdge of that line, null at each change of the lines. lines: from the most significant bit.
export type ClockEdge = 'Rising' | 'Falling' | 'Either';
export type ParallelSetup = { lines: number[]; clk: number | null; clkEdge: ClockEdge };

const FIRST_CLK = 32; // the VirtualBench's CLK0 and CLK1 are numbered after its D lines
const label = (k: number) => (k < FIRST_CLK ? `D${k}` : `CLK${k - FIRST_CLK}`);
// "D7–D0", "D1, D0, D2, D3".
export function linesText(lines: number[]): string {
  const out: string[] = [];
  for (let i = 0; i < lines.length;) {
    const dir = lines[i + 1] - lines[i];
    let j = i;
    while (Math.abs(dir) === 1 && lines[j + 1] - lines[j] === dir) j++;
    if (j - i < 2) j = i; // two of a run stay two
    out.push(j > i ? `${label(lines[i])}–${label(lines[j])}` : label(lines[i]));
    i = j + 1;
  }
  return out.join(', ');
}
// Typed: "D1 D0 D2-D7", the D left out too, of `count` D lines and `clks` clock lines. null: not lines that make a bus (each once, D or CLK lines alone).
export function linesFrom(text: string, count: number, clks = 0): number[] | null {
  const lines = text.trim().toLowerCase().replace(/\s*[-–:]\s*/g, '-').split(/[\s,]+/).filter(Boolean).flatMap((w) => {
    const m = /^(d|clk|)(\d\d?)(?:-(d|clk|)(\d\d?))?$/.exec(w), kind = m?.[1] || 'd', a = Number(m?.[2]), z = Number(m?.[4] ?? m?.[2]);
    if (!m || (m[3] && m[3] !== kind) || Math.max(a, z) >= (kind === 'd' ? count : clks)) return [NaN];
    return Array.from({ length: Math.abs(z - a) + 1 }, (_, i) => (kind === 'd' ? 0 : FIRST_CLK) + a + Math.sign(z - a) * i);
  });
  const clk = lines.filter((k) => k >= FIRST_CLK).length;
  return lines.length && !lines.includes(NaN) && new Set(lines).size === lines.length && (!clk || clk === lines.length) ? lines : null;
}

// Whether line k changes at entry j by the edge given.
function edgeAt(lg: Logic, k: number, edge: ClockEdge, j: number) {
  const now = logicBit(lg, k, j);
  return now !== logicBit(lg, k, j - 1) && (edge === 'Either' || (edge === 'Rising') === (now === 1));
}

// The values with the sample each starts at (lines not in the record read 0). Without a clock: one at each change of
// value. With one: one at each clock edge, of the lines just before it (the entry the edge ends: data that changes with
// the edge counts from the next one), so values passing between edges (lines changing a little apart) are not words; and
// none when the clock is not in the record.
export function parallelValues(lg: Logic, { lines, clk, clkEdge }: ParallelSetup): { stamps: number[]; data: number[] } {
  const n = lg.stamps.length - 1, value = (j: number) => lines.reduce((v, k) => 2 * v + logicBit(lg, k, j), 0);
  const stamps: number[] = [], data: number[] = [];
  const add = (j: number, v: number) => { stamps.push(lg.stamps[j]); data.push(v); };
  if (clk === null) {
    for (let j = 0; j < n; j++) { const v = value(j); if (data.at(-1) !== v) add(j, v); }
  } else if (lg.lines.includes(clk)) {
    for (let j = 1; j < n; j++) if (edgeAt(lg, clk, clkEdge, j)) add(j, value(j - 1));
  }
  return { stamps, data };
}

// Each value held to the next one, and a message of its own. The first without a clock began before the record.
export function parallel(lg: Logic, b: ParallelSetup): Decoded {
  const { stamps, data } = parallelValues(lg, b), at = (s: number) => lg.t0 + s * lg.dt, end = at(lg.stamps[lg.stamps.length - 1]), digits = Math.ceil(b.lines.length / 4);
  const words = data.map((v, j) => ({ text: v.toString(16).toUpperCase().padStart(digits, '0'), kind: 'data' as const, t: at(stamps[j]), end: j + 1 < data.length ? at(stamps[j + 1]) : end }));
  return { words, rows: words.map((w, j) => ({ t: w.t, id: '', data: w.text, text: '', bad: '', late: b.clk === null && j === 0 })) };
}
