// The Tektronix scope's logic lanes, under its plot on the same time axis (views/logicLanes.ts): one lane per line
// that is on, the trigger's time, the A/B cursors' time lines. Pure drawing.
import { colors } from '../../theme';
import { fitCanvas } from '../../ui';
import type { Logic } from '../../lanes';
import type { CursorMode } from '../../store';
import { hasT } from '../../views/cursors';
import { drawLines, laneGrid, trigLine } from '../../views/logicLanes';
import { drawCursors } from '../../views/scopeCanvas';
import { digLabel, DIVS_X, type TekScope } from '../model';
import type { TekState } from '../store';

// win: the time the plot shows (viewWindow).
export function drawTekLogic(c: HTMLCanvasElement, s: TekScope, lg: Logic | null, win: { t0: number; span: number }, view: { cursors: CursorMode; cur: TekState['cur'] }) {
  const { g, W, H, dpr } = fitCanvas(c);
  const lines = s.dig.on.flatMap((on, k) => (on ? [k] : []));
  g.fillStyle = colors().plot;
  g.fillRect(0, 0, W, H);
  if (!lines.length) return;
  const lane = H / lines.length, X = (t: number) => ((t - win.t0) / win.span) * W;
  laneGrid(g, W, H, lines.map((_, i) => i * lane).slice(1), DIVS_X, dpr);
  trigLine(g, X(0), H, dpr);
  drawLines(g, W, lines, lane, lg, X, digLabel, dpr);
  if (hasT(view.cursors)) drawCursors(g, W, H, { ...view.cur, drag: null }, 'T', dpr, false);
}
