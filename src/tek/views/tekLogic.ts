// The Tektronix scope's logic lanes, under its plot on the same time axis (views/logicLanes.ts): one lane per line
// that is on, the trigger's time, the A/B cursors' time lines; and the decoded buses' lanes (../bus.ts). Pure drawing.
import { colors } from '../../theme';
import { fitCanvas } from '../../ui';
import type { Logic } from '../../lanes';
import type { CursorMode } from '../../store';
import { hasT } from '../../views/cursors';
import { drawLines, laneGrid, trigLine } from '../../views/logicLanes';
import { BUS_LANE, drawBusLanes } from '../../views/busLanes';
import { drawCursors } from '../../views/scopeCanvas';
import { busTag, type BusDecode, type TekBuses } from '../bus';
import { DIVS_X, lineName, type TekScope } from '../model';
import type { TekState } from '../store';

type View = { cursors: CursorMode; cur: TekState['cur'] };

// A long label would hide the trace.
const NAME_MAX = 16;
const cut = (s: string) => (s.length > NAME_MAX ? `${s.slice(0, NAME_MAX - 1).trimEnd()}…` : s);

// win: the time the plot shows (viewWindow).
export function drawTekLogic(c: HTMLCanvasElement, s: TekScope, lg: Logic | null, win: { t0: number; span: number }, view: View) {
  const lines = s.dig.on.flatMap((on, k) => (on ? [k] : []));
  drawLanes(c, lines.length, win, view, (g, W, lane, X, dpr) => drawLines(g, W, lines, lane, lg, X, (k) => cut(lineName(s.dig, k)), dpr));
}

export function drawTekBuses(c: HTMLCanvasElement, buses: TekBuses, dec: BusDecode[], win: { t0: number; span: number }, view: View) {
  const lanes = buses.flatMap((b, slot) => (b ? [{ label: busTag(b, slot), words: dec.find((d) => d.slot === slot)?.words ?? [] }] : []));
  drawLanes(c, lanes.length, win, view, (g, W, _, X, dpr) => drawBusLanes(g, W, 0, lanes, X, dpr));
}
export const busesHeight = (buses: TekBuses) => buses.filter(Boolean).length * BUS_LANE;

// `n` equal lanes on the plot's time axis, their content by `draw`.
function drawLanes(c: HTMLCanvasElement, n: number, win: { t0: number; span: number }, view: View, draw: (g: CanvasRenderingContext2D, W: number, lane: number, X: (t: number) => number, dpr: number) => void) {
  const { g, W, H, dpr } = fitCanvas(c);
  g.fillStyle = colors().plot;
  g.fillRect(0, 0, W, H);
  if (!n) return;
  const lane = H / n, X = (t: number) => ((t - win.t0) / win.span) * W;
  laneGrid(g, W, H, Array.from({ length: n - 1 }, (_, i) => (i + 1) * lane), DIVS_X, dpr);
  trigLine(g, X(0), H, dpr);
  draw(g, W, lane, X, dpr);
  if (hasT(view.cursors)) drawCursors(g, W, H, { ...view.cur, drag: null }, 'T', dpr, false);
}
