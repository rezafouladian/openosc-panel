// Logic lines as the scopes' lanes show them (VirtualBench, Tektronix): a capture's lines as entries, each holding from
// its stamp to the next one's; the threshold presets; the CSV of channels and lines. Pure.
import { t } from './i18n';
import type { Unit } from './device';
import type { Frame } from './frame';

// lines: the line numbers captured (bit k of an entry's word is line k: lo for 0–31, hi for 32 and up); stamps: each
// entry's first sample (the last stamp is the record's end); t0: the record's first sample's time (s from the
// trigger); dt: the sample period.
export type Logic = { lines: number[]; stamps: Uint32Array; lo: Uint32Array; hi: Uint32Array; t0: number; dt: number };

// A decoded bus's words (VirtualBench, Tektronix, SDS), drawn as boxes on a lane (views/busLanes.ts): from t to end (s from
// the trigger), kind its colour.
export type BusMark = { text: string; kind: 'data' | 'addr' | 'mark' | 'bad' };
export type BusWord = BusMark & { t: number; end: number };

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

// The last acquisition as CSV parts: time from the trigger, each channel's volts or amperes (units, by channel), each line's level (0 / 1). With a
// channel on, a row per sample (the lines' levels at that time, empty outside their record); lines alone, a row per
// change (all of it, and short). null: nothing acquired. `label`: a line's column name.
// A CSV cell: a line's or bus's name may hold commas and quotes.
export const quoted = (s: string) => `"${s.replaceAll('"', '""')}"`;
export const cell = (s: string) => (/[",]/.test(s) ? quoted(s) : s);
// names: the channels', '' without one; no commas or quotes, so that refsFromCsv finds its columns.
const chColumn = (ch: number, name: string | undefined, unit: Unit) => `CH${ch + 1}${name ? ` ${name.replace(/[\s",]+/g, ' ').trim()}` : ''} (${unit})`;
export function lanesCsv(tr: { ch: number; frame: Frame }[], lg: Logic | null, label: (k: number) => string, units: readonly Unit[], names: readonly string[] = []): string[] | null {
  if (!tr.length && !lg) return null;
  const lines = lg?.lines ?? [];
  const parts = [`${['time (s)', ...tr.map((x) => chColumn(x.ch, names[x.ch], units[x.ch])), ...lines.map((k) => cell(label(k)))].join(',')}\n`];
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

const CH_COL = /^CH([1-4])(?: .*)? \(([VA])\)$/;
export function refsFromCsv(text: string): { refs: Map<number, Frame> } | { error: string } {
  const lines = text.split(/\r?\n/).filter(Boolean), head = lines[0]?.split(',') ?? [], n = lines.length - 1;
  const cols = head.flatMap((h, i) => { const m = CH_COL.exec(h); return m ? [{ i, ch: Number(m[1]) - 1, unit: m[2] as Unit }] : []; });
  if (head[0] !== 'time (s)' || !cols.length) return { error: t('not a scope CSV from this panel (time (s), CH1 (V)…)') };
  if (n < 2) return { error: t('the file has fewer than two rows') };
  const times = new Float64Array(n), volts = cols.map(() => new Float32Array(n));
  for (let r = 0; r < n; r++) {
    const bad = readRow(lines[r + 1].split(','), [0, ...cols.map((c) => c.i)], (k, v) => { if (k) volts[k - 1][r] = v; else times[r] = v; });
    if (bad !== null) return { error: t('row {row}: {problem}', { row: r + 2, problem: t('"{value}" is not a number', { value: bad }) }) };
  }
  const xinc = (times[n - 1] - times[0]) / (n - 1);
  if (!(xinc > 0)) return { error: t('Sample times must increase') };
  return { refs: new Map(cols.map((c, k) => [c.ch, { ch: 0, seq: 0, xorig: times[0], xinc, volts: volts[k], unit: c.unit } satisfies Frame])) };
}

// The cells at `at` as numbers into `put` (the k-th asked); the first that isn't one, else null.
function readRow(cells: string[], at: number[], put: (k: number, v: number) => void): string | null {
  for (const [k, i] of at.entries()) {
    const v = Number(cells[i]);
    if (!cells[i] || !Number.isFinite(v)) return cells[i] ?? '';
    put(k, v);
  }
  return null;
}

// References use the same time and channel columns as lanesCsv, each of its channel's unit then (units: now). Changes redraw even a stopped scope.
export function channelRefs(scopeData: { refs: readonly (Frame | null)[]; traces: { ch: number; frame: Frame }[] }, changed: () => void, units: () => readonly Unit[]) {
  const withRefs = (p: Map<number, Frame | null>) => {
    scopeData.refs = scopeData.refs.map((r, ch) => (p.has(ch) ? p.get(ch)! : r));
    changed();
  };
  // False when the channel has no trace captured.
  function freezeRef(ch: number) {
    const f = scopeData.traces.find((tr) => tr.ch === ch)?.frame;
    if (f) withRefs(new Map([[ch, { ...f, volts: f.volts.slice(), unit: units()[ch] }]]));
    return !!f;
  }
  const clearRef = (ch: number) => withRefs(new Map([[ch, null]]));
  // The channels loaded, or what is wrong with the file.
  function loadRefCsv(text: string): { chans: number[] } | { error: string } {
    const r = refsFromCsv(text);
    if ('error' in r) return r;
    withRefs(r.refs);
    return { chans: [...r.refs.keys()] };
  }
  return { freezeRef, clearRef, loadRefCsv };
}
