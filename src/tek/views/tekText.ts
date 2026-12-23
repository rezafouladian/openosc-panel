// The Tektronix scope's settings as text on the plot: the timebase line, the trigger with the scope's run state (the
// corner of its own screen; shown as the VirtualBench's TRIG, ARM, AUTO, STOP), and the channels' labels with their edge marks. Pure.
import { t } from '../../i18n';
import { fmtTime, fmtVolt } from '../../format';
import type { RunState } from '../../views/ScopeRun';
import { DIG_SRC, digLabel, DIVS_X, isDigSrc, recordWindow, thrGroup, zoomFactor, type TekChannel, type TekRecord, type TekScope } from '../model';

import { fmtPoints, fmtRate } from '../../views/channelText';
export { fmtPoints, fmtRate, cursorCells, edgeMark } from '../../views/channelText';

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
