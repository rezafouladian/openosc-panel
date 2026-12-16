// Deep memory's overview bar (the device's thumbnail): the whole record (several screens, model.ts deepWindow), each
// channel's bucket minimum to maximum on its own scale, the trigger, and the window the plot shows (the screen, or
// the zoom) lit, the rest dimmed. Pure drawing.
import { colors } from '../../theme';
import { fitCanvas } from '../../ui';
import { barSpans, barWindow } from '../../views/scopeCanvas';
import { joinedSpans, type VbThumb } from '../deep';
import { deepWindow, DIVS_Y, screenWindow, type VbView } from '../model';
import type { VbScope } from '../store';

export const OVERVIEW_H = 40; // CSS px

// Record time ↔ bar fraction.
const barFraction = (s: VbScope, t: number) => { const r = deepWindow(s); return (t - r.t0) / r.span; };
export const barTime = (s: VbScope, f: number) => { const r = deepWindow(s); return r.t0 + f * r.span; };

export function drawOverview(c: HTMLCanvasElement, s: VbScope, th: VbThumb | null, zoom: VbView | null) {
  const { g, W, H, dpr } = fitCanvas(c), col = colors();
  const X = (t: number) => barFraction(s, t) * W;
  for (const bucket of th?.ch ?? []) {
    const { ch } = bucket, c = s.ch[ch], { lo, hi } = joinedSpans(bucket.lo, bucket.hi);
    if (!c?.on) continue;
    const Y = (v: number) => H / 2 - (v / c.vdiv + c.offsetDiv) * (H / DIVS_Y);
    g.fillStyle = col.ch[ch];
    barSpans(g, H, lo, hi, (j) => X(th!.t0 + j * th!.dt), Math.max(dpr, (th!.dt / deepWindow(s).span) * W), Y, dpr);
  }
  const view = zoom ?? screenWindow(s);
  barWindow(g, W, H, X(0), X(view.t0), X(view.t0 + view.span), dpr);
}
