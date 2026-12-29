// Browser-side analysis for four-channel scopes. A trace carries its physical channel separately from Frame.
import { IMP_R } from './bodeMath';
import type { FftSpan, FftWindow } from './fft';
import type { Unit } from './device';
import { CH_MATH_OFF, chMath, chPower, followsView, mathInputs, srcUnits, xyValues, type ChMath, type Frame, type MathView, type XyAxisData } from './frame';
import type { CursorMode, FftScale, XyStyle } from './store';
import { measureWithMarks, phaseDelay, powerOf, type Marks, type Meas, type MeasKey } from './meas';

export const MATH_KEY = 4;
export type AnalysisState = {
  cursors: CursorMode; // the plot's A/B cursors (views/cursors.ts), the panel's own (not the scope's)
  cur: { a: number; b: number; ya: number; yb: number }; // time a/b, level ya/yb: fractions of the plot
  // The readouts under the plot (`${channel 0–3}:${readout}`, meas.ts MEAS_KEYS; views/MeasPanel.tsx), computed in
  // the browser; measPicking: the picker is open.
  measPicks: string[]; measPicking: boolean;
  // What each channel reads: V, or A through a current clamp, whose mV/A is a probe ratio (device.ts probeText): only the unit of its
  // readings, never sent.
  units: Unit[];
  measMark: string | null; // the pick whose markers the trace shows (meas.ts hasMarks), as the ZOYI's scopeMark
  // MATH: of CH1–CH4 (frame.ts chMath), the panel's own (not the scope's MATH), view-only; mathR: its ÷ R (Ω);
  // mathSeq: bumped as MATH is worked out again from the traces held. The spectrum of a channel (views/ChanFft.tsx).
  math: ChMath; mathR: number; mathSeq: number;
  fft: boolean; fftSrc: number; fftWin: FftWindow; fftScale: FftScale; fftSpan: FftSpan; fftMarkers: boolean; fftHarm: boolean;
};

export const analysisDefaults = (): AnalysisState => ({
  cursors: 'OFF' as CursorMode,
  cur: { a: 0.3, b: 0.7, ya: 0.3, yb: 0.55 },
  measPicks: ['0:freq', '0:vpp', '0:mean', '0:rms', '1:freq', '1:vpp', '2:freq', '2:vpp', '3:freq', '3:vpp'],
  measPicking: false,
  units: ['V', 'V', 'V', 'V'],
  measMark: null,
  math: CH_MATH_OFF, mathR: IMP_R.initial, mathSeq: 0,
  fft: false, fftSrc: 0, fftWin: 'HANN' as FftWindow, fftScale: 'DBV' as FftScale, fftSpan: 'AUTO' as FftSpan, fftMarkers: false, fftHarm: false,
});

type Trace = { ch: number; frame: Frame };
// marks: where each readout in meas was measured.
// own: the instrument's own MATH of the same traces (ChMath.own).
type Data = { traces: Trace[]; meas: Map<number, Meas>; marks: Map<number, Marks>; math: Frame | null; own?: Frame | null };

// win: the time on screen (MATH's integral, derivative and AC depend on it).
export function analyze(data: Data, view: MathSetup, win: MathView) {
  const { traces } = data;
  const ch1 = traces.find((t) => t.ch === 0)?.frame;
  data.meas = new Map();
  data.marks = new Map();
  for (const { ch, frame } of traces) readouts(data, ch, frame, ch > 0 ? ch1 : undefined);
  updateMath(data, view, win);
}

// A source's readouts and their places. ch1: what its phase and delay are against, if anything.
function readouts(data: Pick<Data, 'meas' | 'marks'>, id: number, f: Frame, ch1?: Frame) {
  const { meas, marks } = measureWithMarks(f);
  data.meas.set(id, { ...meas, clipped: !!f.clipped, ...(ch1 && phaseDelay(ch1, f)) });
  data.marks.set(id, marks);
}

// The readout tapped (measMark) with its source, for the plot to draw; null without one, or with no trace of it.
export type MeasMark = { src: number; key: MeasKey; meas: Meas; marks: Marks | null };
export function measMarkOf(data: Pick<Data, 'meas' | 'marks'>, id: string | null): MeasMark | null {
  if (id === null) return null;
  const [n, key] = id.split(':') as [string, MeasKey], src = +n, meas = data.meas.get(src);
  return meas ? { src, key, meas, marks: data.marks.get(src) ?? null } : null;
}
// Dropped, not paused, once its readout is unpicked or its trace is off: picking it again doesn't bring the markers
// back unasked. Each store subscribes it.
export function dropMark(s: Pick<AnalysisState, 'measMark' | 'measPicks' | 'math'> & { scope: { ch: readonly { on: boolean }[] }; set: (p: { measMark: null }) => void }) {
  if (s.measMark === null) return;
  const src = +s.measMark.split(':')[0], needs = src === MATH_KEY ? mathInputs(s.math) : [src];
  const kept = s.measPicks.includes(s.measMark) && !(src === MATH_KEY && s.math.op === 'OFF') && needs.every((i) => s.scope.ch[i]?.on);
  if (!kept) s.set({ measMark: null });
}

type MathSetup = Pick<AnalysisState, 'math' | 'mathR' | 'units'>;
// Another MATH, or what the channels read: the statistics start over.
export const mathChanged = (s: MathSetup, prev: MathSetup) => s.math !== prev.math || s.mathR !== prev.mathR || s.units !== prev.units;
// Whether held traces need MATH worked out again: another setting of it, or the view moved under one that follows it.
export const mathStale = (s: MathSetup, prev: MathSetup, moved: boolean) => mathChanged(s, prev) || (moved && followsView(s.math));

// A change of operation also works on a stopped trace.
export function updateMath(data: Omit<Data, 'traces'> & { traces: readonly Trace[] }, view: MathSetup, win: MathView) {
  const { math, mathR, units } = view, m = (data.math = math.own ? data.own ?? null : chMath(data.traces, math, mathR, win, units));
  if (!m) { data.meas.delete(MATH_KEY); return; }
  readouts(data, MATH_KEY, m);
  if (chPower(math, units)) Object.assign(data.meas.get(MATH_KEY)!, power(data.traces, math, units));
}
// P, S and PF of its two sources. The mean of a power is P: over the record's cut cycles it would read a second, slightly different one.
function power(traces: readonly Trace[], m: ChMath, units: readonly Unit[]) {
  const pair = [m.a, m.b].flatMap((ch, k) => traces.filter((x) => x.ch === ch).map((x): Frame => ({ ...x.frame, ch: k as 0 | 1 })));
  const { weak, ...p } = powerOf(pair, srcUnits(m, units));
  return { ...p, ...(weak !== undefined && { weak: weak ? m.b : m.a }), ...(Number.isFinite(p.p) && { mean: p.p }) };
}

// The clamps offered for a current channel, as probe ratios: 1 V/A to 1 mV/A.
export const CLAMPS = [1, 2, 5, 10, 20, 50, 100, 200, 500, 1000];

// The references whose unit is their channel's now; another is kept, not shown (frame.ts refFits).
export const shownRefs = (refs: readonly (Frame | null)[], units: readonly Unit[]) => refs.map((r, ch) => (r && (r.unit ?? 'V') === units[ch] ? r : null));

// ---- X-Y: one source against another (0–3 a channel, MATH_KEY MATH), sample by sample, view-only.
export type XyState = { xy: boolean; xyStyle: XyStyle; xyAxes: { x: number; y: number } };
export const XY_OFF: XyState = { xy: false, xyStyle: 'dots', xyAxes: { x: 0, y: 1 } };
export const xySourceName = (src: number) => (src === MATH_KEY ? 'MATH' : `CH${src + 1}`);
// "X", "Y" or "XY" for a source on the axes, else "".
export const xyTag = (src: number, a: XyState['xyAxes']) => (a.x === src ? 'X' : '') + (a.y === src ? 'Y' : '');

// At most this many points: every n-th sample of a longer trace (a dot each, drawn again with every capture).
export const XY_POINTS = 20_000;
// A frame's samples in `win` (all of them without one), thinned to XY_POINTS.
export function xySamples(f: Frame, win?: { t0: number; span: number }): Float32Array {
  const v = xyValues(f)!, at = (t: number) => (t - f.xorig) / f.xinc;
  const from = win ? Math.max(0, Math.ceil(at(win.t0) - 1e-6)) : 0, to = win ? Math.min(v.length, Math.floor(at(win.t0 + win.span) + 1e-6) + 1) : v.length;
  const n = Math.max(0, to - from), step = Math.ceil(n / XY_POINTS);
  if (step <= 1) return v.subarray(from, from + n);
  return Float32Array.from({ length: Math.floor((n - 1) / step) + 1 }, (_, i) => v[from + i * step]);
}
// An axis's samples on its scale and position; null when its source has no trace (a channel off, MATH off).
export function xyAxisOf(src: number, ch: readonly { on: boolean; scale: number; offset: number; pos: number }[], data: { traces: readonly Trace[]; math: Frame | null },
  math: Pick<ChMath, 'scale' | 'offsetDiv'>, win?: { t0: number; span: number }): XyAxisData | null {
  if (src === MATH_KEY) return data.math && { v: xySamples(data.math, win), scale: math.scale, offsetDiv: math.offsetDiv };
  const c = ch[src], f = c?.on ? data.traces.find((t) => t.ch === src)?.frame : undefined;
  return f ? { v: xySamples(f, win), scale: c.scale, offsetDiv: c.pos - c.offset / c.scale } : null;
}
