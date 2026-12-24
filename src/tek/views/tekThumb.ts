// The zoom's overview bar (the scope's upper window): the whole record, each channel's minimum to maximum per pixel
// column on its own vertical scale, the trigger, and the zoom's window lit, the rest dimmed. The scope sends raw points
// only (no thinning), so the columns are made in the browser from the last whole read (`columns` in model.ts). Pure.
import { colors } from '../../theme';
import { fitCanvas } from '../../ui';
import { barSpans, barWindow } from '../../views/scopeCanvas';
import { asSeen, DIVS_Y, viewWindow, type TekRecord, type TekScope } from '../model';

export const OVERVIEW_H = 40; // CSS px

// Record time ↔ bar fraction.
export const barTime = (r: TekRecord, f: number) => r.t0 + f * r.span;

export function drawOverview(c: HTMLCanvasElement, s: TekScope, r: TekRecord, cols: { ch: number; lo: Float32Array; hi: Float32Array }[]) {
  const { g, W, H, dpr } = fitCanvas(c), col = colors();
  const X = (t: number) => ((t - r.t0) / r.span) * W;
  for (const { ch, lo, hi } of cols) {
    if (!s.ch[ch]?.on) continue;
    const set = asSeen(s.ch[ch]);
    const Y = (v: number) => H / 2 - ((v - set.offset) / set.scale + set.pos) * (H / DIVS_Y);
    g.fillStyle = col.ch[ch];
    const w = W / lo.length;
    barSpans(g, H, lo, hi, (j) => j * w, Math.max(w, dpr), Y, dpr);
  }
  const view = viewWindow(s, r);
  barWindow(g, W, H, X(0), X(view.t0), X(view.t0 + view.span), dpr);
}
