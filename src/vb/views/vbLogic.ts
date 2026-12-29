// The VirtualBench's logic lanes (views/logicLanes.ts: one lane per line shown, in the order chosen: ../lines.ts), then a lane per bus decoder
// (vbBus.ts). Pure drawing from the capture and settings it is given.
import { colors } from '../../theme';
import { hasT } from '../../views/cursors';
import { drawCursors } from '../../views/scopeCanvas';
import { fitCanvas } from '../../ui';
import { DIVS_X, lineText, type VbLogic } from '../model';
import { drawLines, laneGrid, trigLine } from '../../views/logicLanes';
import { drawnLines } from '../lines';
import type { VbScope, VbState } from '../store';
import type { BusDecode } from '../../serialBus';
import type { VbDecoded } from '../bus';
import { BUS_LANE, drawBusLanes } from '../../views/busLanes';
import { busCount, vbLanes } from './vbBus';
import { trigX, viewWindow } from './vbCanvas';

type Shown = { logic: VbLogic | null; buses: VbDecoded[] | null; decoded: BusDecode[] };
// view: the plot's A/B cursors (their time lines cross the lanes too), zoom, and the message picked in the table (a band).
export function drawLogic(c: HTMLCanvasElement, s: VbScope, { logic: lg, buses: dec, decoded }: Shown, view: Pick<VbState, 'cursors' | 'cur' | 'zoom' | 'busPick' | 'busNames' | 'lineNames' | 'lineOrder' | 'lineHidden' | 'serial'>) {
  const { g, W, H, dpr } = fitCanvas(c);
  const col = colors(), lines = drawnLines({ ...view, scope: s }), buses = busCount(s.buses, view.serial);
  g.fillStyle = col.plot;
  g.fillRect(0, 0, W, H);
  if (!lines.length && !buses) return;
  const busTop = H - buses * BUS_LANE * dpr, lane = lines.length ? busTop / lines.length : 0;
  laneGrid(g, W, H, [...lines.map((_, i) => i * lane), ...Array.from({ length: buses }, (_, i) => busTop + i * BUS_LANE * dpr)].slice(1), DIVS_X, dpr);
  const win = viewWindow(s, view.zoom), { t0, span } = win, X = (x: number) => ((x - t0) / span) * W;
  if (view.busPick) {
    const a = X(view.busPick.t);
    g.fillStyle = `${col.accent}40`;
    g.fillRect(a, 0, Math.max(X(view.busPick.end) - a, 2 * dpr), H);
  }
  trigLine(g, trigX(win, W), H, dpr);
  drawLines(g, W, lines, lane, lg, X, (k) => lineText(view.lineNames, k), dpr);
  drawBusLanes(g, W, busTop, vbLanes({ buses: s.buses, serial: view.serial, names: view.busNames }, dec, decoded), X, dpr);
  if (hasT(view.cursors)) drawCursors(g, W, H, { ...view.cur, drag: null }, 'T', dpr, false);
}
