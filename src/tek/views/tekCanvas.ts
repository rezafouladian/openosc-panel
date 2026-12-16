// The Tektronix scope's trace canvas: the ZOYI scope's grid, traces and markers (views/scopeCanvas.ts) on the
// scope's 10 × 8 divisions. Pure drawing from the traces and settings it is given.
import { colors } from '../../theme';
import { fitCanvas } from '../../ui';
import type { CursorMode } from '../../store';
import type { ChMath, Frame } from '../../frame';
import { channelMarks, clampY, drawCursors, drawGrid, drawTrace, marker, waiting } from '../../views/scopeCanvas';
import type { TekTrace } from '../io';
import { DIVS_Y, type TekChannel, type TekScope } from '../model';

// Volts → canvas y: the scope's own vertical, (v − offset) / scale + position divisions above the centre.
const yOf = (H: number, c: Pick<TekChannel, 'scale' | 'pos' | 'offset'>) => (v: number) => H / 2 - ((v - c.offset) / c.scale + c.pos) * (H / DIVS_Y);

// `win`: the time shown (viewWindow: the screen, or the zoom's window); `view`: the panel's own on top, the cursors and
// MATH (`math`: its trace, null when off), on its scale and offset.
type View = { cursors: CursorMode; cur: { a: number; b: number; ya: number; yb: number }; math: Pick<ChMath, 'scale' | 'offsetDiv'> };
export function drawTek(cv: HTMLCanvasElement, s: TekScope, traces: readonly TekTrace[], math: Frame | null, win: { t0: number; span: number }, view: View) {
  const { g, W, H, dpr } = fitCanvas(cv);
  drawGrid(g, W, H, dpr);
  const { t0, span } = win;
  for (const { ch, frame } of traces) {
    const set = s.ch[ch];
    if (set?.on) drawTrace(g, W, H, frame, yOf(H, set), colors().ch[ch], 'live', t0, span, 'sinc', dpr);
  }
  const mY = yOf(H, { scale: view.math.scale, pos: view.math.offsetDiv, offset: 0 });
  if (math) drawTrace(g, W, H, math, mY, colors().math, 'live', t0, span, 'sinc', dpr);
  const marks = s.ch.flatMap((c, i) => (c.on ? [{ i, Y: yOf(H, c), level: s.trig.src === i ? s.trig.level : null }] : []));
  const trigX = (-t0 / span) * W;
  channelMarks(g, W, H, marks, trigX, dpr);
  if (math) marker(g, 0, clampY(mY(0), H), colors().math, 'M', 'right', dpr);
  if (trigX < 0 || trigX > W) trigOff(g, W, trigX < 0, dpr);
  if (view.cursors !== 'OFF') drawCursors(g, W, H, { ...view.cur, drag: null }, view.cursors, dpr);
  if (!traces.length) waiting(g, W, H, dpr);
}

// The trigger point off the screen (a delay): an arrow at the top edge on its side, where its grab is.
function trigOff(g: CanvasRenderingContext2D, W: number, left: boolean, dpr: number) {
  const x = left ? 2 * dpr : W - 2 * dpr, d = left ? 1 : -1;
  g.fillStyle = colors().amber;
  g.beginPath();
  g.moveTo(x, 6 * dpr); g.lineTo(x + d * 10 * dpr, 0); g.lineTo(x + d * 10 * dpr, 12 * dpr);
  g.fill();
}
