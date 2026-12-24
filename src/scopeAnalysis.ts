// Browser-side analysis for four-channel scopes. A trace carries its physical channel separately from Frame.
import { IMP_R } from './bodeMath';
import type { FftSpan, FftWindow } from './fft';
import { CH_MATH_OFF, chMath, followsView, type ChMath, type Frame, type MathView } from './frame';
import type { CursorMode, FftScale } from './store';
import { measure, phaseDelay, type Meas } from './meas';

export const MATH_KEY = 4;
export type AnalysisState = {
  cursors: CursorMode; // the plot's A/B cursors (views/cursors.ts), the panel's own (not the scope's)
  cur: { a: number; b: number; ya: number; yb: number }; // time a/b, level ya/yb: fractions of the plot
  // The readouts under the plot (`${channel 0–3}:${readout}`, meas.ts MEAS_KEYS; views/MeasPanel.tsx), computed in
  // the browser; measPicking: the picker is open.
  measPicks: string[]; measPicking: boolean;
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
  math: CH_MATH_OFF, mathR: IMP_R.initial, mathSeq: 0,
  fft: false, fftSrc: 0, fftWin: 'HANN' as FftWindow, fftScale: 'DBV' as FftScale, fftSpan: 'AUTO' as FftSpan, fftMarkers: false, fftHarm: false,
});

type Trace = { ch: number; frame: Frame };
type Data = { traces: Trace[]; meas: Map<number, Meas>; math: Frame | null };

// win: the time on screen (MATH's integral, derivative and AC depend on it).
export function analyze(data: Data, view: AnalysisState, win: MathView) {
  const { traces } = data;
  const ch1 = traces.find((t) => t.ch === 0)?.frame;
  data.meas = new Map(traces.map((t) => [t.ch, {
    ...measure(t.frame), clipped: !!t.frame.clipped, ...(ch1 && t.ch > 0 ? phaseDelay(ch1, t.frame) : { phase: NaN, delay: NaN }),
  }]));
  updateMath(data, view, win);
}

type MathSetup = Pick<AnalysisState, 'math' | 'mathR'>;
// Whether held traces need MATH worked out again: another setting of it, or the view moved under one that follows it.
export const mathStale = (s: MathSetup, prev: MathSetup, moved: boolean) => s.math !== prev.math || s.mathR !== prev.mathR || (moved && followsView(s.math));

// A change of operation also works on a stopped trace.
export function updateMath(data: Omit<Data, 'traces'> & { traces: readonly Trace[] }, view: MathSetup, win: MathView) {
  const { math, mathR } = view, m = (data.math = chMath(data.traces, math, mathR, win));
  if (m) data.meas.set(MATH_KEY, { ...measure(m), clipped: !!m.clipped, phase: NaN, delay: NaN });
  else data.meas.delete(MATH_KEY);
}
