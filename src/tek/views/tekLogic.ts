// The Tektronix scope's logic lanes, under its plot on the same time axis (views/logicLanes.ts): one lane per line
// that is on, the trigger's time, the A/B cursors' time lines. Pure drawing.
import type { Logic } from '../../lanes';
import { drawLanes, drawLines } from '../../views/logicLanes';
import { DIVS_X, lineName, type TekScope } from '../model';

type View = Parameters<typeof drawLanes>[4];

// A long label would hide the trace.
const NAME_MAX = 16;
const cut = (s: string) => (s.length > NAME_MAX ? `${s.slice(0, NAME_MAX - 1).trimEnd()}…` : s);

// win: the time the plot shows (viewWindow).
export function drawTekLogic(c: HTMLCanvasElement, s: TekScope, lg: Logic | null, win: { t0: number; span: number }, view: View) {
  const lines = s.dig.on.flatMap((on, k) => (on ? [k] : []));
  drawLanes(c, lines.length, win, DIVS_X, view, (g, W, lane, X, dpr) => drawLines(g, W, lines, lane, lg, X, (k) => cut(lineName(s.dig, k)), dpr));
}
