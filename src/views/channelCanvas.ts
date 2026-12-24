// A four-channel plot on eight vertical divisions. The SDS uses 14 horizontal divisions, Tektronix uses 10.
import { colors } from '../theme';
import { fitCanvas } from '../ui';
import type { CursorMode } from '../store';
import type { ChMath, Frame, Interp } from '../frame';
import type { Persistence } from '../persist';
import { MATH_KEY, type MeasMark } from '../scopeAnalysis';
import { drawPersistence, channelMarks, clampY, drawCursors, drawGrid, drawTrace, marker, waiting } from './scopeCanvas';
import { drawMeasMarks } from './measMarks';
import type { PlotChannel } from './channelText';

const DIVS_Y = 8;
type PlotScope = { ch: PlotChannel[]; trig: { src: number; level: number; upper?: number } }; // upper: a second level (the Tektronix's runt, rise time)
type Trace = { ch: number; frame: Frame };
// Volts → canvas y: the scope's own vertical, (v − offset) / scale + position divisions above the centre.
const yOf = (H: number, c: Omit<PlotChannel, 'on'>) => (v: number) => H / 2 - ((v - c.offset) / c.scale + c.pos) * (H / DIVS_Y);

// `win`: the time shown (viewWindow: the screen, or the zoom's window); `view`: the panel's own on top, the cursors and
// MATH (`math`: its trace, null when off), on its scale and offset.
type View = { cursors: CursorMode; cur: { a: number; b: number; ya: number; yb: number }; math: Pick<ChMath, 'scale' | 'offsetDiv'> };
type Options = { divisions?: number; interp?: Interp; left?: number[]; refs?: readonly (Frame | null)[]; persist?: Persistence; mark?: MeasMark | null };
// 'old': the live look, joined in `interp` between samples wider apart than a pixel (the Tektronix's frames say no
// window of their own).
export function drawChannels(cv: HTMLCanvasElement, s: PlotScope, traces: readonly Trace[], math: Frame | null, win: { t0: number; span: number }, view: View, opts: Options = {}) {
  const { divisions = 10, interp = 'sinc', left = [], refs, persist, mark } = opts;
  const { g, W, H, dpr } = fitCanvas(cv);
  drawGrid(g, W, H, dpr, divisions);
  const { t0, span } = win;
  if (persist) drawPersistence(g, W, H, s.ch.map((c) => c.on), persist);
  refs?.forEach((f, i) => {
    if (f) drawTrace(g, W, H, f, yOf(H, s.ch[i]), colors().ch[i], 'ref', t0, span, interp, dpr);
  });
  for (const { ch, frame } of traces) {
    const set = s.ch[ch];
    if (set?.on) drawTrace(g, W, H, frame, yOf(H, set), colors().ch[ch], 'old', t0, span, interp, dpr);
  }
  const mY = yOf(H, { scale: view.math.scale, pos: view.math.offsetDiv, offset: 0 });
  if (math) drawTrace(g, W, H, math, mY, colors().math, 'old', t0, span, interp, dpr);
  const marks = s.ch.flatMap((c, i) => (c.on ? [{ i, left: left[i], Y: yOf(H, c), level: s.trig.src === i ? s.trig.level : null, upper: s.trig.upper }] : []));
  const trigX = (-t0 / span) * W;
  channelMarks(g, W, H, marks, trigX, dpr);
  if (mark) drawChanMark(g, W, H, mark, mark.src === MATH_KEY ? mY : yOf(H, s.ch[mark.src]), win, dpr);
  if (math) marker(g, (left[s.ch.length] ?? 0) * dpr, clampY(mY(0), H), colors().math, 'M', 'right', dpr);
  if (trigX < 0 || trigX > W) trigOff(g, W, trigX < 0, dpr);
  if (view.cursors !== 'OFF') drawCursors(g, W, H, { ...view.cur, drag: null }, view.cursors, dpr);
  if (!traces.length) waiting(g, W, H, dpr);
}

// The tapped readout's markers, in its trace's colour (the VirtualBench's canvas too).
export const drawChanMark = (g: CanvasRenderingContext2D, W: number, H: number, m: MeasMark, Y: (v: number) => number, win: { t0: number; span: number }, dpr: number) =>
  drawMeasMarks(g, W, H, Y, m.src === MATH_KEY ? colors().math : colors().ch[m.src], m, { at: win.t0, span: win.span }, dpr);

// The trigger point off the screen (a delay): an arrow at the top edge on its side, where its grab is.
function trigOff(g: CanvasRenderingContext2D, W: number, left: boolean, dpr: number) {
  const x = left ? 2 * dpr : W - 2 * dpr, d = left ? 1 : -1;
  g.fillStyle = colors().amber;
  g.beginPath();
  g.moveTo(x, 6 * dpr); g.lineTo(x + d * 10 * dpr, 0); g.lineTo(x + d * 10 * dpr, 12 * dpr);
  g.fill();
}
