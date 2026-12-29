// The Tektronix scope's settings as text on the plot: the timebase line, the trigger with the scope's run state (the
// corner of its own screen; shown as the VirtualBench's TRIG, ARM, AUTO, STOP), and the channels' labels with their edge marks. Pure.
import { probeText, type Unit } from '../../device';
import { t } from '../../i18n';
import { fmtTime, fmtVolt } from '../../format';
import type { RunState } from '../../views/ScopeRun';
import { DIVS_X, recordWindow, thrGroup, zoomFactor, type TekAcqMode, type TekChannel, type TekDig, type TekRecord, type TekScope } from '../model';
import { idBits, patternText, wordBits, type TekBusTrig } from '../busTrig';
import { DIG_SRC, hasUpper, HOLDOFF, isDigSrc, srcName, type TekTrig, type TekTrigType } from '../trig';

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
  return `${tdiv} · ${fmtRate(rate)} · ${t('{n} pts', { n: fmtPoints(s.recLen) })}${s.acqMode === 'SAM' ? '' : ` · ${acqText(s)}`}${where}`;
}

const SLOPE = { RIS: '↑', FALL: '↓', EITH: '↕' } as const, EDGE = { POS: '↑', NEG: '↓', EIT: '↕' } as const;
const SIGN = { LESS: '<', MORE: '>', EQ: '=', UNEQ: '≠', SLOW: '>', FAST: '<' } as const;
const PULSE = { POS: 'high pulse', NEG: 'low pulse' } as const, RUNT = { POS: 'high runt', NEG: 'low runt', EIT: 'runt' } as const;
// A pulse width's condition: one limit, or two.
const widthText = ({ when, t: v, lo, hi }: TekTrig['width']) => (when === 'WIT' ? `${fmtTime(lo)}…${fmtTime(hi)}` : when === 'OUT' ? `<${fmtTime(lo)} >${fmtTime(hi)}` : `${SIGN[when]} ${fmtTime(v)}`);
const STAYS = { STAYSH: 'high', STAYSL: 'low', EIT: 'still' } as const;
// What each type looks for, between the source and its level.
const LOOKS: Partial<Record<TekTrigType, (tr: TekTrig) => string>> = {
  edge: (tr) => SLOPE[tr.slope],
  width: (tr) => `${t(PULSE[tr.width.pol])} ${widthText(tr.width)}`,
  timeout: (tr) => `${t(STAYS[tr.timeout.pol])} > ${fmtTime(tr.timeout.t)}`,
  runt: ({ runt }) => `${t(RUNT[runt.pol])}${runt.when === 'OCC' ? '' : ` ${SIGN[runt.when]} ${fmtTime(runt.t)}`}`,
  rise: ({ rise }) => `${EDGE[rise.pol]} ${t('in')} ${SIGN[rise.when]} ${fmtTime(rise.t)}`,
  video: ({ video }) => `${t('video')} ${video.std === 'NTS' ? 'NTSC' : video.std}`,
};
// A line's level: its group's threshold (dig).
const levelText = (tr: TekTrig, dig: TekDig, units: readonly Unit[]) => {
  if (tr.src < 0 || tr.type === 'video') return '';
  if (isDigSrc(tr.src)) return ` ${fmtVolt(dig.thr[thrGroup(tr.src - DIG_SRC)])}`;
  const unit = units[tr.src];
  return ` ${fmtVolt(tr.levels[tr.src], unit)}${hasUpper(tr.type) ? ` / ${fmtVolt(tr.uppers[tr.src], unit)}` : ''}`;
};
// The pattern's inputs that count ("CH1=1 D3=0"), and its clock.
const logicText = ({ inputs, clk, edge }: TekTrig['logic']) =>
  [t('pattern'), ...[...inputs].flatMap((v, i) => (v === 'X' ? [] : [`${srcName(i)}=${v}`])), clk >= 0 && `${srcName(clk)} ${SLOPE[edge]}`].filter(Boolean).join(' ');
// A bus trigger: the bus, and what in it ("CAN ID 123 DE AD").
const BUS_ON = { start: 'start', rstart: 'repeated start', stop: 'stop', sync: 'sync', frame: 'frame type', end: 'end', ack: 'no acknowledge', error: 'error', wake: 'wake-up', sleep: 'sleep' } as const;
const QUAL = { EQ: '', UNEQ: '≠ ', LESS: '< ', LESSEQ: '≤ ', MORE: '> ', MOREEQ: '≥ ', IN: '', OUT: '∉ ' } as const;
function busText({ bus, cond }: TekBusTrig) {
  if (!bus) return t('bus');
  const kind = bus.kind.toUpperCase(), { on } = cond;
  if (on !== 'id' && on !== 'data' && on !== 'iddata') return `${kind} ${t(BUS_ON[on])}`;
  const range = cond.qual === 'IN' || cond.qual === 'OUT', words = (p: string) => patternText(p, wordBits(bus));
  const data = `${QUAL[cond.qual]}${words(cond.data)}${range ? `…${words(cond.hi)}` : ''}`;
  return [kind, ...(on === 'data' ? [] : [`ID ${patternText(cond.id, idBits(bus, cond.ext))}`]), ...(on === 'id' ? [] : [data])].join(' ');
}
// units: what the channels read. The holdoff once it is past the scope's least.
export const trigText = (tr: TekTrig, dig: TekDig, bus: TekBusTrig, units: readonly Unit[]) =>
  lookText(tr, dig, bus, units) + (tr.holdoff > HOLDOFF.lo * 1.01 ? ` · ${t('holdoff {time}', { time: fmtTime(tr.holdoff) })}` : '');
function lookText(tr: TekTrig, dig: TekDig, bus: TekBusTrig, units: readonly Unit[]): string {
  if (tr.type === 'logic') return logicText(tr.logic);
  if (tr.type === 'sethold') return `${t('setup/hold')} ${srcName(tr.sethold.clk)} ${SLOPE[tr.sethold.edge]} ${tr.sethold.data}`.trim();
  if (tr.type === 'bus') return busText(bus);
  return tr.src === -1 ? t('other source') : `${tr.src < 0 ? t('AC line') : srcName(tr.src)} ${LOOKS[tr.type]!(tr)}${levelText(tr, dig, units)}`;
}

// How the points are made, with the captures an average or an envelope takes.
export const ACQ_LABEL: Record<TekAcqMode, string> = { SAM: 'Sample', PEAK: 'Peak detect', HIR: 'High resolution', AVE: 'Average', ENV: 'Envelope' };
export const acqText = (s: Pick<TekScope, 'acqMode' | 'navg' | 'nenv'>) => t(ACQ_LABEL[s.acqMode]) + (s.acqMode === 'AVE' ? ` ${s.navg}` : s.acqMode === 'ENV' ? ` ${s.nenv || '∞'}` : '');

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

// Its probe as a ratio: 10 for a gain of 0.1.
export const probeOf = (c: Pick<TekChannel, 'probeGain'>) => +(1 / c.probeGain).toPrecision(3);
// A channel's label: its name on the scope, V/div, coupling, the probe; what is not the default besides (50 Ω, a bandwidth limit, an offset, inverted, a deskew).
export function chLabel(i: number, c: TekChannel, fullBw: number, unit: Unit) {
  const extra = [c.term < 1000 && '50 Ω', c.bw < fullBw * 0.999 && `BW ${+(c.bw / 1e6).toPrecision(3)} MHz`, c.offset && t('offset {v}', { v: fmtVolt(c.offset, unit) }), c.inv && t('inverted'), c.deskew && t('deskew {t}', { t: fmtTime(c.deskew) })].filter(Boolean);
  return [`CH${i + 1}${c.label && ` “${c.label}”`} ${fmtVolt(c.scale, unit)}/div ${c.coupling} ${probeText(probeOf(c), unit)}`, ...extra].join(' · ');
}
