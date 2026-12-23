import { clsx } from 'clsx';
import { Crosshair, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { measKindOff, measSources, shownMeasPicks, toggleMeasPick, useDevice } from './screens';
import { approxFreq, hasMarks, type MeasKey, type MeasStat } from '../meas';
import { mathUnit } from '../frame';
import { stdDev } from '../stats';
import { fmtStable } from '../format';
import * as io from '../io';
import { MEAS_MAX, MEAS_PICKS, mathShown, set, useDev, type MeasPick } from '../store';
import { MATH_COLOR } from './ScopeMath';
import { CH_COLOR } from '../ui';
import { N_, t } from '../i18n';

type Kind = MeasKey | 'fc';
type Spec = { l: string; unit: string; digits: number; hint?: string };

const SPECS: Record<Kind, Spec> = {
  freq: { l: N_('Freq'), unit: 'Hz', digits: 5 },
  period: { l: N_('Period'), unit: 's', digits: 4 },
  fc: { l: 'FC', unit: 'Hz', digits: 5, hint: N_('hardware frequency counter (current value only)') },
  vpp: { l: N_('Vpp'), unit: 'V', digits: 4 },
  max: { l: 'Max', unit: 'V', digits: 4 },
  min: { l: 'Min', unit: 'V', digits: 4 },
  amp: { l: N_('Amp'), unit: 'V', digits: 4, hint: N_('top − base') },
  top: { l: N_('Top'), unit: 'V', digits: 4 },
  base: { l: N_('Base'), unit: 'V', digits: 4 },
  mean: { l: N_('Mean'), unit: 'V', digits: 4 },
  rms: { l: 'RMS', unit: 'V', digits: 4 },
  acRms: { l: N_('AC RMS'), unit: 'V', digits: 4 },
  duty: { l: N_('Duty'), unit: '%', digits: 1 },
  edges: { l: N_('Edges'), unit: '', digits: 0, hint: N_('rising edges in the window') },
  rise: { l: 'Rise', unit: 's', digits: 4, hint: N_('10–90 %; an edge sharper than one screen point reads about one point') },
  pwid: { l: '+Width', unit: 's', digits: 4, hint: N_('rising to falling edge at 50 %, mean of complete high pulses; about one screen point precise') },
  nwid: { l: '−Width', unit: 's', digits: 4, hint: N_('falling to rising edge at 50 %, mean of complete low pulses; about one screen point precise') },
  phase: { l: 'Phase', unit: '°', digits: 1, hint: N_('CH2 vs CH1, lag negative (as Bode), ±180°. From rising edges, about one screen point precise. On a square wave it is the edge delay, not the phase Bode shows. — when the channels come from different records.') },
  delay: { l: N_('Delay'), unit: 's', digits: 4, hint: N_('CH2 rise minus CH1 rise, positive when CH2 is later. From rising edges, about one screen point precise. On a square wave it is the edge delay, not the phase Bode shows. — when the channels come from different records.') },
};

const SRC_HINT: Record<string, string> = {
  EDGE: N_('device: from edges in the screen window'),
  SPEC: N_('device: estimated from the spectrum (fewer than 8 points per period)'),
  CNT: N_('device: hardware counter'),
  'CNT?': N_('device: approximate hardware count (not a clean count, or ended before the record)'),
  NONE: N_('device: no frequency found'),
  HOST: N_('computed in the browser from the live frame'),
};

const hintText = (hint?: string) => (hint ? t(hint) : undefined);
// A tap on a row with markers (meas.ts hasMarks) shows them on the trace, or hides them: the row focused, by its id.
type MarkFocus = { id: string | null; set: (id: string | null) => void };
const markHint = (k: Kind) => t(k === 'pwid' || k === 'nwid' ? N_('Tap: show the first complete pulse on the trace') : N_('Tap: show where it was measured on the trace'));
const rowTitle = (k: Kind, hint?: string) => (hasMarks(k) ? [hint, markHint(k)].filter(Boolean).join(' · ') : hint);

// Such a row's <tr> props.
function markRow(id: string, focus: MarkFocus) {
  const toggle = () => focus.set(focus.id === id ? null : id);
  const onKeyDown = (e: React.KeyboardEvent) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); toggle(); } };
  return { role: 'button', tabIndex: 0, 'aria-pressed': focus.id === id, onClick: toggle, onKeyDown, className: clsx('cursor-pointer', focus.id === id && 'bg-accent/10') };
}

// A slot on every row, empty without markers: the columns stay aligned.
function MarkSlot({ marked, focused, color }: { marked: boolean; focused: boolean; color: string }) {
  return <span className="mr-1 inline-block w-3 align-[-1px]">{marked && <Crosshair size={12} className={focused ? undefined : 'text-muted'} style={focused ? { color } : undefined} />}</span>;
}
const srcHintText = (src: string) => t(SRC_HINT[src] ?? src);

// A readout's source, as the shared table and picker see it: a channel or MATH. unit: MATH's level unit (V, A, V², W).
export type MeasSrc = { id: number; name: string; color: string; on: boolean; unit?: string };
// A row of the table: its current value, statistics, hint (else the readout's own), ≈ when only approximate.
export type MeasRow = { src: MeasSrc; k: Kind; v: number; st?: MeasStat; hint?: string; approx?: boolean };

const specOf = (src: MeasSrc, k: Kind): Spec => (src.unit !== undefined && SPECS[k].unit === 'V' ? { ...SPECS[k], unit: src.unit } : SPECS[k]);
const specHint = (k: Kind) => hintText(SPECS[k].hint);

// `exp` keeps an SI prefix (fmtStable); σ passes none and gets its own, with fewer digits.
function cell(s: Spec, v: number, exp?: number, sd = false): { text: string; exp: number } {
  if (!Number.isFinite(v)) return { text: '—', exp: exp ?? 0 };
  if (s.unit === '%' || s.unit === '°') return { text: `${v.toFixed(sd ? 2 : 1)} ${s.unit}`, exp: 0 };
  if (s.unit === '') return { text: String(s.digits ? +v.toPrecision(sd ? 3 : s.digits) : +v.toFixed(2)), exp: 0 }; // a MATH ratio, or Edges
  return fmtStable(v, s.unit, sd ? 3 : s.digits, exp);
}
const measText = (src: MeasSrc, k: Kind, v: number) => cell(specOf(src, k), v).text;

// A width under 10 points of its frame is only point-precise (pt: one point's time): the note says so, else null.
const COARSE_PTS = 10;
export function coarseWidth(k: Kind, v: number, pt: number): string | null {
  if ((k !== 'pwid' && k !== 'nwid') || !(v < COARSE_PTS * pt)) return null;
  return t('±1 point = {pt}: use a faster timebase for a precise width', { pt: fmtStable(pt, 's', 3).text });
}

export function useFrameTick() {
  const [, setVer] = useState(-1);
  useEffect(() => {
    const id = setInterval(() => setVer(io.scopeData.version), 300);
    return () => clearInterval(id);
  }, []);
}

const TH = 'px-2 py-1 text-right font-normal text-muted';
const TD = 'px-2 py-0.5 text-right tabular-nums whitespace-nowrap';

// The chosen readouts, a row each: current value and statistics (min, max, mean, σ, n). focus: rows can show where
// they were measured (the ZOYI's).
export function MeasRows({ rows, focus }: { rows: MeasRow[]; focus?: MarkFocus }) {
  const exps = useRef(new Map<string, number>()); // sticky SI prefix per row
  return (
    <table className="w-full font-mono text-xs">
      <thead>
        <tr><th />{['Current', 'Min', 'Max', 'Mean', 'σ'].map((h) => <th key={h} className={TH}>{t(h)}</th>)}<th className={TH}>n</th></tr>
      </thead>
      <tbody>
        {rows.map(({ src, k, v, st, hint, approx }) => {
          const id = `${src.id}:${k}`, spec = specOf(src, k), now = cell(spec, v, exps.current.get(id));
          exps.current.set(id, now.exp);
          const marked = !!focus && hasMarks(k), about = hint ?? specHint(k);
          return (
            <tr key={id} {...(marked && markRow(id, focus))}>
              <td className="py-0.5 pr-2 whitespace-nowrap" title={focus ? rowTitle(k, about) : about}>
                {focus && <MarkSlot marked={marked} focused={focus.id === id} color={src.color} />}
                <span className="font-bold" style={{ color: src.color }}>{src.name}</span> <span className="text-muted">{t(spec.l)}</span>
              </td>
              <td className={clsx(TD, 'text-fg')}>{approx && now.text !== '—' ? `≈ ${now.text}` : now.text}</td>
              <StatCells spec={spec} st={st} exp={now.exp} />
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

// Min, max and mean in the row's prefix; n is "kept/all" once a reading was left out. FC has none.
function StatCells({ spec, st, exp }: { spec: Spec; st?: MeasStat; exp: number }) {
  const r = st?.run, n = r?.n ?? 0, total = n + (st?.skipped ?? 0);
  const texts = n ? [cell(spec, r!.min, exp), cell(spec, r!.max, exp), cell(spec, r!.mean, exp), cell(spec, stdDev(r!), undefined, true)].map((c) => c.text) : ['—', '—', '—', '—'];
  const left = total > n ? t('{n} of {total} left out: not measured, or a level while the ADC clipped', { n: total - n, total }) : undefined;
  return (
    <>
      {texts.map((text, i) => <td key={i} className={clsx(TD, 'text-fg')}>{text}</td>)}
      <td className={clsx(TD, 'text-muted')} title={left}>{!st ? '—' : left ? `${n}/${total}` : n}</td>
    </>
  );
}

// Every readout of every source with its current value; the ticked ones (at most `max`) show in MeasRows. Inside the
// plot area: the trace stays visible around it. has: whether the source has that readout (phase: not CH1's);
// rowOff: why a readout's row is dimmed, if it is.
export function MeasPickDialog<K extends Kind>({ srcs, kinds, has, picked, value, toggle, count, max, onClose, rowOff = () => undefined }: {
  srcs: MeasSrc[]; kinds: readonly K[]; has: (src: MeasSrc, k: K) => boolean; picked: (src: MeasSrc, k: K) => boolean;
  value: (src: MeasSrc, k: K) => number; toggle: (src: MeasSrc, k: K) => void; count: number; max: number; onClose: () => void;
  rowOff?: (k: K) => string | undefined;
}) {
  const full = count >= max;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  return (
    <div className="absolute inset-0 z-20 flex items-start justify-center overflow-auto bg-black/60 p-3" onClick={onClose}>
      <div role="dialog" aria-label={t('Measurements')} className="rounded-lg border border-border bg-panel p-3" onClick={(e) => e.stopPropagation()}>
        <div className="mb-2 flex items-center justify-between gap-4">
          <h2 className="text-sm font-semibold">
            {t('Measurements')} <span className={clsx('font-normal', full ? 'text-amber' : 'text-muted')}>· {count}/{max}{full && t(': untick one to add another')}</span>
          </h2>
          <button aria-label={t('Close')} onClick={onClose} className="text-muted hover:text-fg"><X size={16} /></button>
        </div>
        <table className="font-mono text-xs">
          <thead>
            <tr><th />{srcs.map((src) => (
              <th key={src.id} className="px-2 pb-1 text-left font-bold" style={{ color: src.color }}>{src.name}{!src.on && <span className="font-normal text-muted"> {t('(off)')}</span>}</th>
            ))}</tr>
          </thead>
          <tbody>
            {kinds.map((k) => (
              <tr key={k}>
                <td className={clsx('pr-2 text-muted', rowOff(k) && 'opacity-40')} title={rowOff(k) ?? specHint(k)}>{t(SPECS[k].l)}</td>
                {srcs.map((src) => {
                  if (!has(src, k)) return <td key={src.id} />;
                  const on = picked(src, k);
                  return (
                    <td key={src.id} className="px-2">
                      <label className={clsx('flex items-center gap-2', !on && full && 'opacity-40')}>
                        <input type="checkbox" checked={on} disabled={!on && full} onChange={() => toggle(src, k)} />
                        <span className="w-[11ch] tabular-nums text-fg">{src.on ? measText(src, k, value(src, k)) : '—'}</span>
                      </label>
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

// ---- The ZOYI's: CH1, CH2 and MATH (2), the picks in the store (MEAS_PICKS), the hardware counter FC.
type Src = 0 | 1 | 2;
const split = (p: MeasPick) => [+p[0] as Src, p.slice(2) as Kind] as const;
// Which sources show: the channels that are on, MATH while its trace is shown.
function useSources(): MeasSrc[] {
  const ch = useDev((st) => st.scope.ch), math = useDev(mathShown), m = useDev((st) => st.math);
  return [
    ...([0, 1] as const).map((i) => ({ id: i, name: `CH${i + 1}`, color: CH_COLOR[i], on: ch[i].on })),
    { id: 2, name: 'M', color: MATH_COLOR, on: math, unit: mathUnit(m.op, m.perR) },
  ];
}

function current(ch: Src, k: Kind, fcnt: number[]): number {
  if (k === 'fc') return fcnt[ch] > 0 && !io.scopeData.hist ? fcnt[ch] : NaN; // the meter's counter of the held record
  return io.shownMeas()[ch]?.[k] ?? NaN;
}

function zoyiHint(ch: Src, k: Kind, v: number, fc: { trigSrc: number; qual: string }) {
  const src = io.shownMeas()[ch]?.src ?? '', coarse = coarseWidth(k, v, io.shownMeas()[ch]?.pt ?? NaN);
  const hint = k === 'freq' ? srcHintText(src) : k === 'fc' && fc.trigSrc === ch + 1 && fc.qual ? `${specHint(k)} · ${fc.qual}` : coarse ? `${specHint(k)} · ${coarse}` : specHint(k);
  return { hint, approx: ((k === 'freq' || k === 'period') && approxFreq(src)) || coarse !== null };
}

export function MeasTable() {
  useFrameTick();
  const picks = useDev((st) => st.scopeMeas);
  const chans = useDev((st) => st.scope.ch);
  const srcs = useSources(), mark = useDev((st) => st.scopeMark);
  const { fcnt, qual } = useDev((st) => st.scopeStatus);
  const trigSrc = useDev((st) => st.scope.trig.src);
  const zoomed = useDev((st) => io.heldZoom(st) !== null), back = useDev((st) => st.scopeHistory);
  const meas = io.shownMeas(), hist = io.scopeData.hist;
  const rows = picks.map(split).filter(([ch]) => srcs[ch].on).map(([ch, k]): MeasRow => {
    const v = current(ch, k, fcnt);
    return { src: srcs[ch], k, v, st: k === 'fc' ? undefined : io.scopeData.stats.get(`${ch}:${k}`), ...zoyiHint(ch, k, v, { trigSrc, qual }) };
  });
  if (!meas.some(Boolean)) return <span className="text-muted">{t('No frame yet')}</span>;
  if (!rows.length) return <span className="text-muted">{t('No readout chosen for a channel that is on: pick some with Measure.')}</span>;
  const clipped = ([0, 1] as const).filter((ch) => chans[ch].on && meas[ch]?.clipped);
  return (
    <div className="overflow-x-auto">
      {hist ? <p className="text-accent" title={t("Statistics, the counter and the FFT stay the held record's")}>{t("History −{back}: current values from that frame ({n} points, the browser's)", { back, n: hist.frames[0].volts.length })}</p>
        : zoomed && <p className="text-accent" title={t("Readouts, statistics and the FFT are of the zoomed part of the record")}>{t('Zoomed: readouts of the part on screen')}</p>}
      {clipped.map((ch) => (
        <p key={ch} className="text-danger"><b>CH{ch + 1} {t('CLIP')}</b>{t(": the ADC clipped. Levels, rise time, pulse widths and CH2's phase and delay read wrong and stay out of the statistics.")}</p>
      ))}
      <MeasRows rows={rows} focus={{ id: mark, set: (id) => set({ scopeMark: id as MeasPick | null }) }} />
    </div>
  );
}

const KINDS = [...new Set(MEAS_PICKS.map((p) => split(p)[1]))];

export function MeasPicker({ onClose }: { onClose: () => void }) {
  useFrameTick();
  const picks = useDev((st) => st.scopeMeas);
  const all = useSources();
  const dev = useDevice();
  const srcs = measSources(dev).map((i) => all[i]); // one input: no CH2 and MATH columns
  const shown = shownMeasPicks(dev, picks); // CH2/MATH picks of a two-input meter stay saved, unseen and uncounted
  const fcnt = useDev((st) => st.scopeStatus.fcnt);
  const pick = (src: MeasSrc, k: Kind) => `${src.id}:${k}` as MeasPick;
  const toggle = (src: MeasSrc, k: Kind) => set({ scopeMeas: toggleMeasPick(dev, picks, pick(src, k)) });
  return <MeasPickDialog srcs={srcs} kinds={KINDS} count={shown.length} max={MEAS_MAX} onClose={onClose} toggle={toggle}
    has={(src, k) => MEAS_PICKS.includes(pick(src, k))} picked={(src, k) => picks.includes(pick(src, k))} value={(src, k) => current(src.id as Src, k, fcnt)}
    rowOff={(k) => measKindOff(dev, MEAS_PICKS.includes(`0:${k}` as MeasPick))} />; // phase/delay: CH2 against CH1
}
