// The VirtualBench scope's trace canvas: the ZOYI scope's grid and markers (views/scopeCanvas.ts), four channels.
// Pure drawing from the traces and settings it is given.
import type { Frame, Interp } from '../../frame';
import { t } from '../../i18n';
import { colors } from '../../theme';
import { fitCanvas } from '../../ui';
import { channelMarks, clampY, drawCursors, drawGrid, drawPersistence, drawTrace, marker, waiting } from '../../views/scopeCanvas';
import type { Persistence } from '../../persist';
import type { MeasMark } from '../../scopeAnalysis';
import { drawChanMark } from '../../views/channelCanvas';
import type { VbPhosphor } from '../phosphor';
import { drawPhosphor } from './phosphorCanvas';
import { DIVS_Y, MATH_KEY, screenWindow, type VbRefs, type VbTrace, type VbView } from '../model';
import type { VbChannel, VbScope, VbState } from '../store';

// Volts → canvas y on a channel's V/div and position (offsetDiv: where its 0 V sits, in divisions above the centre).
const yOf = (H: number, c: Pick<VbChannel, 'vdiv' | 'offsetDiv'>) => (v: number) => H / 2 - (v / c.vdiv + c.offsetDiv) * (H / DIVS_Y);

// What is on screen: a stopped capture's zoom, else the whole record (the 10-division screen).
export const viewWindow = (s: VbScope, zoom: VbView | null) => zoom ?? screenWindow(s);
// The trigger's x on a canvas W wide; off screen when zoomed away from it.
export const trigX = ({ t0, span }: VbView, W: number) => (-t0 / span) * W;

// view: the A/B cursors' mode and places (drawn when not off), the zoom, the interpolation, and MATH (its trace:
// `math`, null when off).
// refs: R1–R4, under the traces, each on its channel's scale and position (on or off). persist: the persistence image
// under them both, null when off (or zoomed: it is of the whole screen). mark: the tapped readout's.
// phos: the device's phosphor image, in place of the traces it has (over them when it is coarse on screen); null when off.
export function drawVb(c: HTMLCanvasElement, s: VbScope, traces: VbTrace[], math: Frame | null, refs: VbRefs, persist: Persistence | null, view: Pick<VbState, 'cursors' | 'cur' | 'zoom' | 'math' | 'interp'>, mark: MeasMark | null, phos: VbPhosphor | null) {
  const { g, W, H, dpr } = fitCanvas(c);
  drawGrid(g, W, H, dpr);
  if (persist && !view.zoom) drawPersistence(g, W, H, s.ch.map((ch) => ch.on), persist);
  const win = { ...viewWindow(s, view.zoom), interp: view.interp };
  refs.forEach((r, ch) => r && s.ch[ch] && trace(g, W, H, r, yOf(H, s.ch[ch]), colors().ch[ch], win, dpr, true));
  liveTraces(g, W, H, s, traces, phos, win, dpr);
  const mY = yOf(H, { vdiv: view.math.scale, offsetDiv: view.math.offsetDiv });
  if (math) trace(g, W, H, math, mY, colors().math, win, dpr);
  markers(g, W, H, s, trigX(win, W), dpr);
  if (mark) drawChanMark(g, W, H, mark, mark.src === MATH_KEY ? mY : yOf(H, s.ch[mark.src]), win, dpr);
  if (math) marker(g, 0, clampY(mY(0), H), colors().math, 'M', 'right', dpr);
  const analog = s.ch.some((c) => c.on);
  if (!analog && !s.dig.on.some(Boolean)) waiting(g, W, H, dpr, t('No channel on: tick CH1–CH4 or a digital line on the right to acquire'));
  else if (analog && !traces.length) waiting(g, W, H, dpr);
  if (view.cursors !== 'OFF') drawCursors(g, W, H, { ...view.cur, drag: null }, view.cursors, dpr);
}

// Each channel on: its phosphor image, its trace, or both.
function liveTraces(g: CanvasRenderingContext2D, W: number, H: number, s: VbScope, traces: VbTrace[], phos: VbPhosphor | null, win: VbView & { interp: Interp }, dpr: number) {
  const y = (i: number) => (s.ch[i]?.on ? yOf(H, s.ch[i]) : null), imaged = phos ? drawPhosphor(g, W, phos, win, y) : [];
  for (const { ch, frame } of traces) {
    const Y = y(ch);
    if (Y && !imaged.includes(ch)) trace(g, W, H, frame, Y, colors().ch[ch], win, dpr);
  }
}

// A trace in the ZOYI's look (scopeCanvas.ts drawTrace): 'old' is the live look, joined in `interp` between samples
// wider apart than a column; a reference is dimmed and dashed.
const trace = (g: CanvasRenderingContext2D, W: number, H: number, f: Frame, Y: (v: number) => number, color: string, { t0, span, interp }: VbView & { interp: Interp }, dpr: number, ref = false) =>
  drawTrace(g, W, H, f, Y, color, ref ? 'ref' : 'old', t0, span, interp, dpr);

function markers(g: CanvasRenderingContext2D, W: number, H: number, s: VbScope, x: number, dpr: number) {
  const level = (i: number) => (s.trig.type === 'pattern' || s.trig.src !== i ? null : s.trig.level);
  channelMarks(g, W, H, s.ch.flatMap((ch, i) => (ch.on ? [{ i, Y: yOf(H, ch), level: level(i) }] : [])), x, dpr);
}
