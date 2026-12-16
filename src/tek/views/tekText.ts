// The Tektronix scope's settings as text on the plot: the timebase line, the trigger with the scope's run state (the
// corner of its own screen; shown as the VirtualBench's TRIG, ARM, AUTO, STOP), and the channels' labels with their edge marks. Pure.
import { t } from '../../i18n';
import type { Frame } from '../../frame';
import { fmtHz, fmtTime, fmtVolt } from '../../format';
import type { CursorMode } from '../../store';
import { hasT, hasV } from '../../views/cursors';
import type { RunState } from '../../views/ScopeRun';
import { DIG_SRC, digLabel, DIVS_X, DIVS_Y, isDigSrc, recordWindow, thrGroup, zoomFactor, type TekChannel, type TekRecord, type TekScope } from '../model';

type Win = { t0: number; span: number }; // the time the plot shows (viewWindow)

export const fmtPoints = (n: number) => (n >= 1e6 ? `${+(n / 1e6).toPrecision(3)} M` : n >= 1e3 ? `${+(n / 1e3).toPrecision(3)} k` : String(n));
export const fmtRate = (r: number) => (r >= 1e9 ? `${+(r / 1e9).toPrecision(3)} GS/s` : r >= 1e6 ? `${+(r / 1e6).toPrecision(3)} MS/s` : r >= 1e3 ? `${+(r / 1e3).toPrecision(3)} kS/s` : `${+r.toPrecision(3)} S/s`);

// The time/div (zoomed: the zoom's, its factor, and the main one), the sample rate (the capture's, `xinc`, when there
// is one: past the scope's top rate the record outgrows the screen, 1 M at 4 µs/div is 5 GS/s, not 25), the record's
// points, and where the screen lies: the delay, or the trigger position when it is not the middle.
export function timeText(s: TekScope, xinc?: number, rec?: TekRecord | null) {
  const rate = xinc ? 1 / xinc : s.recLen / (DIVS_X * s.tdiv);
  const where = s.delayOn ? (s.delay ? ` · ${t('delay {t}', { t: fmtTime(s.delay) })}` : '') : s.pos !== 50 ? ` · ${t('trigger at {p} %', { p: +s.pos.toFixed(1) })}` : '';
  const k = zoomFactor(s, recordWindow(s, rec));
  const tdiv = s.zoom.on ? `${fmtTime(s.zoom.scale)}/div · ${t('zoom ×{k}', { k: +k.toPrecision(3) })} (${fmtTime(s.tdiv)}/div)` : `${fmtTime(s.tdiv)}/div`;
  return `${tdiv} · ${fmtRate(rate)} · ${t('{n} pts', { n: fmtPoints(s.recLen) })}${where}`;
}

const SLOPE = { RIS: '↑', FALL: '↓', EITH: '↕' } as const;
// A line's level: its group's threshold (dig).
export const trigText = ({ src, slope, level }: TekScope['trig'], dig: TekScope['dig']) => (src < 0 ? t('other source')
  : isDigSrc(src) ? `${digLabel(src - DIG_SRC)} ${SLOPE[slope]} ${fmtVolt(dig.thr[thrGroup(src - DIG_SRC)])}` : `CH${src + 1} ${SLOPE[slope]} ${fmtVolt(level)}`);

// TRIGger:STATE? (long words with VERBose on, the scope's default; short without) as the VirtualBench's run state:
// TRIGGER → TRIG, READY (Normal, waiting) and ARMED → ARM, AUTO (running untriggered) → AUTO, SAVE → STOP. `run` the
// panel's own, so a Stop shows at once. Null: nothing read yet, or a word the manual does not list.
export function runState(state: string, run: TekScope['run']): RunState | null {
  const s = state.toUpperCase();
  if (s.startsWith('SAV') || (run === 'STOP' && !s)) return 'STOP';
  if (s.startsWith('TRIG')) return 'TRIG';
  if (s.startsWith('AUTO')) return 'AUTO';
  if (s.startsWith('REA') || s.startsWith('ARM')) return 'ARM';
  return null;
}

// A channel's label: V/div, coupling, the probe; what is not the default besides (50 Ω, a bandwidth limit, an offset).
export function chLabel(i: number, c: TekChannel, fullBw: number) {
  const extra = [c.term < 1000 && '50 Ω', c.bw < fullBw * 0.999 && `BW ${+(c.bw / 1e6).toPrecision(3)} MHz`, c.offset && t('offset {v}', { v: fmtVolt(c.offset) })].filter(Boolean);
  return [`CH${i + 1} ${fmtVolt(c.scale)}/div ${c.coupling} ×${+(1 / c.probeGain).toPrecision(3)}`, ...extra].join(' · ');
}

// The trace against the screen: CLIP when the capture reached the ADC's end codes (the scope's codes are the screen's,
// 25 a division: the ends are ±5.08 divisions, a division past the screen's edge; the levels there read wrong); else an
// arrow when its samples on screen (the screen's 10 divisions of a longer record, or the zoom's) go past its top or bottom (a 50th of a
// division of slack for a trace that sits on the edge).
export function edgeMark(f: Frame, c: Pick<TekChannel, 'scale' | 'pos' | 'offset'>, { t0, span }: Win): 'clip' | '↑' | '↓' | '↕' | '' {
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

// The A/B cursors' readouts: the time lines' places (trigger-relative), ΔT and 1/ΔT across them; ΔV across the level
// lines on each channel on, by its V/div.
export function cursorCells(mode: CursorMode, cur: { a: number; b: number; ya: number; yb: number }, s: TekScope, { t0, span }: Win) {
  const dt = Math.abs(cur.b - cur.a) * span, dy = Math.abs(cur.yb - cur.ya) * DIVS_Y, cells: { l: string; v: string }[] = [];
  if (hasT(mode)) cells.push({ l: 'A', v: fmtTime(t0 + cur.a * span) }, { l: 'B', v: fmtTime(t0 + cur.b * span) }, { l: 'ΔT', v: fmtTime(dt) }, { l: '1/ΔT', v: dt ? fmtHz(1 / dt) : '—' });
  if (hasV(mode)) s.ch.forEach((c, i) => c.on && cells.push({ l: `ΔV CH${i + 1}`, v: fmtVolt(dy * c.scale) }));
  return cells;
}
