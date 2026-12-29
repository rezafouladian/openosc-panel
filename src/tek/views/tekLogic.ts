// The Tektronix scope's logic lanes, under its plot on the same time axis (views/logicLanes.ts): one lane per line
// shown (../lines.ts), the trigger's time, the A/B cursors' time lines. Pure drawing.
import type { Logic } from '../../lanes';
import { drawLanes, drawLines } from '../../views/logicLanes';
import { DIVS_X, lineName, type TekScope } from '../model';

type View = Parameters<typeof drawLanes>[4];

// win: the time the plot shows (viewWindow).
export function drawTekLogic(c: HTMLCanvasElement, s: TekScope, lines: number[], lg: Logic | null, win: { t0: number; span: number }, view: View) {
  drawLanes(c, lines.length, win, DIVS_X, view, (g, W, lane, X, dpr) => drawLines(g, W, lines, lane, lg, X, (k) => lineName(s.dig, k), dpr));
}
