// The scopes' logic lanes (VirtualBench, Tektronix), under the analog plot on the same time axis: one lane per line
// that is on, high and low as two heights, labelled on the left; the divisions and the trigger's time. Pure drawing.
import { colors } from '../theme';
import { logicBit, type Logic } from '../lanes';
import type { CursorMode } from '../store';
import { fitCanvas } from '../ui';
import { hasT } from './cursors';
import { drawCursors } from './scopeCanvas';

// `n` equal lanes on the plot's time axis (win: the time it shows, in `divs` divisions) with the trigger's time and the
// A/B cursors' time lines, their content by `draw`.
type View = { cursors: CursorMode; cur: Omit<Parameters<typeof drawCursors>[3], 'drag'> };
export function drawLanes(c: HTMLCanvasElement, n: number, win: { t0: number; span: number }, divs: number, view: View, draw: (g: CanvasRenderingContext2D, W: number, lane: number, X: (t: number) => number, dpr: number) => void) {
  const { g, W, H, dpr } = fitCanvas(c);
  g.fillStyle = colors().plot;
  g.fillRect(0, 0, W, H);
  if (!n) return;
  const lane = H / n, X = (t: number) => ((t - win.t0) / win.span) * W;
  laneGrid(g, W, H, Array.from({ length: n - 1 }, (_, i) => (i + 1) * lane), divs, dpr);
  trigLine(g, X(0), H, dpr);
  draw(g, W, lane, X, dpr);
  if (hasT(view.cursors)) drawCursors(g, W, H, { ...view.cur, drag: null }, 'T', dpr, false);
}

// A long name would hide the trace.
const NAME_MAX = 16;
export const laneText = (s: string) => (s.length > NAME_MAX ? `${s.slice(0, NAME_MAX - 1).trimEnd()}…` : s);

// Each of `lines` (line numbers) in a lane of `lane` device px from the top; X: a time (s from the trigger) to x.
export function drawLines(g: CanvasRenderingContext2D, W: number, lines: number[], lane: number, lg: Logic | null, X: (t: number) => number, label: (k: number) => string, dpr: number) {
  const col = colors();
  g.font = `${10 * dpr}px ui-monospace, monospace`;
  g.textBaseline = 'middle';
  lines.forEach((k, i) => {
    const top = i * lane, yHi = top + lane * 0.22, yLo = top + lane * 0.78;
    if (lg?.lines.includes(k)) trace(g, lg, k, X, W, yHi, yLo, dpr);
    // The label on the plot's colour, over the trace.
    const text = laneText(label(k)), w = g.measureText(text).width + 6 * dpr;
    g.fillStyle = col.plot;
    g.fillRect(0, top + 1, w, lane - 2);
    g.fillStyle = col.dig;
    g.fillText(text, 3 * dpr, top + lane / 2);
  });
}

// The trigger's time, as the position marker above the analog plot.
export function trigLine(g: CanvasRenderingContext2D, x: number, H: number, dpr: number) {
  g.strokeStyle = colors().amber;
  g.globalAlpha = 0.6;
  g.setLineDash([4 * dpr, 4 * dpr]);
  g.lineWidth = dpr;
  g.beginPath(); g.moveTo(Math.round(x) + 0.5, 0); g.lineTo(Math.round(x) + 0.5, H); g.stroke();
  g.setLineDash([]);
  g.globalAlpha = 1;
}

// `divs` divisions across, and a line between lanes at each of `rows` (their tops but the first).
export function laneGrid(g: CanvasRenderingContext2D, W: number, H: number, rows: number[], divs: number, dpr: number) {
  g.strokeStyle = colors().grid;
  g.lineWidth = dpr;
  g.beginPath();
  for (let i = 1; i < divs; i++) { const x = Math.round((i * W) / divs) + 0.5; g.moveTo(x, 0); g.lineTo(x, H); }
  for (const r of rows) { const y = Math.round(r) + 0.5; g.moveTo(0, y); g.lineTo(W, y); }
  g.stroke();
}

// Line k across the screen: entry j holds from stamps[j] to stamps[j + 1]. Changes closer than a pixel draw over each
// other, so a busy stretch shows as a filled band.
function trace(g: CanvasRenderingContext2D, lg: Logic, k: number, X: (t: number) => number, W: number, yHi: number, yLo: number, dpr: number) {
  const n = lg.stamps.length, at = (j: number) => X(lg.t0 + lg.stamps[j] * lg.dt);
  g.strokeStyle = colors().dig;
  g.lineWidth = 1.3 * dpr;
  g.beginPath();
  let started = false;
  for (let j = 0; j < n - 1; j++) {
    const x1 = at(j), x2 = at(j + 1);
    if (x2 < 0) continue;
    if (x1 > W) break;
    const y = logicBit(lg, k, j) ? yHi : yLo;
    if (started) g.lineTo(Math.max(0, x1), y);
    else { g.moveTo(Math.max(0, x1), y); started = true; }
    g.lineTo(Math.min(W, x2), y);
  }
  g.stroke();
}
