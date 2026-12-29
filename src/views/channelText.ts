import type { Unit } from '../device';
import type { Frame } from '../frame';
import { fmtHz, fmtTime, fmtVolt } from '../format';
import type { CursorMode } from '../store';
import { hasT, hasV } from './cursors';

export type PlotChannel = { on: boolean; scale: number; offset: number; pos: number };
const DIVS_Y = 8;
type Win = { t0: number; span: number }; // the time the plot shows (viewWindow)

export const fmtPoints = (n: number) => (n >= 1e6 ? `${+(n / 1e6).toPrecision(3)} M` : n >= 1e3 ? `${+(n / 1e3).toPrecision(3)} k` : String(n));
export const fmtRate = (r: number) => (r >= 1e9 ? `${+(r / 1e9).toPrecision(3)} GS/s` : r >= 1e6 ? `${+(r / 1e6).toPrecision(3)} MS/s` : r >= 1e3 ? `${+(r / 1e3).toPrecision(3)} kS/s` : `${+r.toPrecision(3)} S/s`);

// The trace against the screen: CLIP when the capture reached the ADC's end codes (the scope's codes are the screen's,
// 25 a division: the ends are ±5.08 divisions, a division past the screen's edge; the levels there read wrong); else an
// arrow when its samples on screen (the screen's 10 divisions of a longer record, or the zoom's) go past its top or bottom (a 50th of a
// division of slack for a trace that sits on the edge).
export function edgeMark(f: Frame, c: Pick<PlotChannel, 'scale' | 'pos' | 'offset'>, { t0, span }: Win): 'clip' | '↑' | '↓' | '↕' | '' {
  if (f.clipped) return 'clip';
  const n = f.volts.length;
  const i0 = Math.max(0, Math.ceil((t0 - f.xorig) / f.xinc - 1e-6)), i1 = Math.min(n, Math.floor((t0 + span - f.xorig) / f.xinc + 1e-6) + 1);
  const slack = 0.02, top = c.offset + (DIVS_Y / 2 - c.pos + slack) * c.scale, bottom = c.offset + (-DIVS_Y / 2 - c.pos - slack) * c.scale;
  let above = false, below = false;
  for (let i = i0; i < i1 && !(above && below); i++) {
    const v = f.volts[i];
    if (v > top) above = true;
    else if (v < bottom) below = true;
  }
  return above && below ? '↕' : above ? '↑' : below ? '↓' : '';
}

// The A/B cursors' readouts: the time lines' places (trigger-relative), ΔT and 1/ΔT across them; ΔV (ΔI) across the level
// lines on each channel on, by its scale.
export function cursorCells(mode: CursorMode, cur: { a: number; b: number; ya: number; yb: number }, s: { ch: Pick<PlotChannel, 'on' | 'scale'>[] }, { t0, span }: Win, units: readonly Unit[]) {
  const dt = Math.abs(cur.b - cur.a) * span, dy = Math.abs(cur.yb - cur.ya) * DIVS_Y, cells: { l: string; v: string }[] = [];
  if (hasT(mode)) cells.push({ l: 'A', v: fmtTime(t0 + cur.a * span) }, { l: 'B', v: fmtTime(t0 + cur.b * span) }, { l: 'ΔT', v: fmtTime(dt) }, { l: '1/ΔT', v: dt ? fmtHz(1 / dt) : '—' });
  if (hasV(mode)) s.ch.forEach((c, i) => c.on && cells.push({ l: `${units[i] === 'A' ? 'ΔI' : 'ΔV'} CH${i + 1}`, v: fmtVolt(dy * c.scale, units[i]) }));
  return cells;
}
