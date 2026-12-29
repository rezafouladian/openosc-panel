import { clsx } from 'clsx';
import { Crosshair, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { isPower, measGroups, measSources, shownMeasPicks, toggleMeasPick, useDevice } from './screens';
import { MeasIcon } from './measIcons';
import { approxFreq, hasMarks, type Meas, type MeasKey, type MeasStat, type PowerKey } from '../meas';
import { stdDev } from '../stats';
import { fmtStable } from '../format';
import * as io from '../io';
import { MEAS_MAX, mathShown, mathUnitOf, powerBlocker, powerShown, set, useDev, type MeasPick } from '../store';
import { MATH_COLOR } from './ScopeMath';
import { CH_COLOR } from '../ui';
import { N_, t } from '../i18n';

type Kind = MeasKey | PowerKey | 'fc';
type Spec = { l: string; unit: string; digits: number; hint?: string };

const SPECS: Record<Kind, Spec> = {
  freq: { l: N_('Freq'), unit: 'Hz', digits: 5 },
  period: { l: N_('Period'), unit: 's', digits: 4 },
  fc: { l: 'FC', unit: 'Hz', digits: 5, hint: N_('hardware frequency counter, without statistics') },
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
  pwid: { l: N_('+Width'), unit: 's', digits: 4, hint: N_('rising to falling edge at 50 %, mean of complete high pulses; about one screen point precise') },
  nwid: { l: N_('−Width'), unit: 's', digits: 4, hint: N_('falling to rising edge at 50 %, mean of complete low pulses; about one screen point precise') },
  phase: { l: 'Phase', unit: '°', digits: 1, hint: N_('CH2 against CH1 by their rising edges; negative: CH2 lags') },
  delay: { l: N_('Delay'), unit: 's', digits: 4, hint: N_('CH2 rise minus CH1 rise; positive: CH2 is later') },
  p: { l: 'P', unit: 'W', digits: 4, hint: N_('Real power, over whole cycles') },
  s: { l: 'S', unit: 'VA', digits: 4, hint: N_('Apparent power: RMS voltage × RMS current') },
  pf: { l: 'PF', unit: '', digits: 3, hint: N_('Power factor P ÷ S; negative: power flows back or the clamp is reversed') },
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
export type MarkFocus = { id: string | null; set: (id: string | null) => void };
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

// A readout's source, as the shared table and picker see it: a channel or MATH. unit: its level unit (V, A, V², W; none: V).
export type MeasSrc = { id: number; name: string; color: string; on: boolean; unit?: string };
// A row of the table: its current value, statistics, hint (else the readout's own), ≈ when only approximate.
export type MeasRow = { src: MeasSrc; k: Kind; v: number; st?: MeasStat; hint?: string; approx?: boolean };

function specOf(src: MeasSrc, k: Kind): Spec {
  const s = SPECS[k];
  if (src.unit === undefined || s.unit !== 'V') return s;
  return { ...s, unit: src.unit, ...(k === 'vpp' && src.unit === 'A' && src.name !== 'M' && { l: N_('Ipp') }) }; // the meter's name for a current's
}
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

// The chosen readouts, a row each: current value and statistics (min, max, mean, σ, n). focus: the row whose
// markers the trace shows.
export function MeasRows({ rows, focus }: { rows: MeasRow[]; focus: MarkFocus }) {
  const exps = useRef(new Map<string, number>()); // sticky SI prefix per row
  return (
    <table className="w-full font-mono text-xs">
      <thead>
        <tr><th />{[N_('Now'), 'Min', 'Max', 'Mean', 'σ'].map((h) => <th key={h} className={TH}>{t(h)}</th>)}<th className={TH}>n</th></tr>
      </thead>
      <tbody>
        {rows.map(({ src, k, v, st, hint, approx }) => {
          const id = `${src.id}:${k}`, spec = specOf(src, k), now = cell(spec, v, exps.current.get(id));
          exps.current.set(id, now.exp);
          const marked = hasMarks(k), about = hint ?? specHint(k);
          return (
            <tr key={id} {...(marked && markRow(id, focus))}>
              <td className="py-0.5 pr-2 whitespace-nowrap" title={rowTitle(k, about)}>
                <MarkSlot marked={marked} focused={focus.id === id} color={src.color} />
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

// One source at a time (tabs; none with one), its readouts as tiles by group with their current values. The picked ones
// (at most `max`) show in MeasRows. Inside the plot area: the trace stays visible around it. groups: a source's tiles
// (screens.ts MEAS_GROUPS); off: why one can't be picked; why: a group's that is off whole, as text.
type PickGroup<K> = { l: string; tiles: { k: K; off?: string }[]; why?: string };
export function MeasPickDialog<K extends Kind>({ srcs, groups, picked, value, toggle, count, max, onClose }: {
  srcs: MeasSrc[]; groups: (src: MeasSrc) => PickGroup<K>[]; picked: (src: MeasSrc, k: K) => boolean;
  value: (src: MeasSrc, k: K) => number; toggle: (src: MeasSrc, k: K) => void; count: number; max: number; onClose: () => void;
}) {
  const full = count >= max;
  const [id, setId] = useState(() => (srcs.find((x) => x.on) ?? srcs[0]).id);
  const src = srcs.find((x) => x.id === id) ?? srcs[0];
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  return (
    <div className="absolute inset-0 z-20 flex items-start justify-center overflow-auto bg-black/60 p-3" onClick={onClose}>
      <div role="dialog" aria-label={t('Measurements')} className="w-full max-w-2xl rounded-lg border border-border bg-panel p-3" onClick={(e) => e.stopPropagation()}>
        <div className="mb-2 flex items-center justify-between gap-4">
          <h2 className="text-sm font-semibold">
            {t('Measurements')} <span className={clsx('font-normal', full ? 'text-amber' : 'text-muted')}>· {count}/{max}{full && t(': remove one to add another')}</span>
          </h2>
          <button aria-label={t('Close')} onClick={onClose} className="text-muted hover:text-fg"><X size={16} /></button>
        </div>
        {srcs.length > 1 && (
          <div role="tablist" className="mb-3 flex flex-wrap gap-1 border-b border-border">
            {srcs.map((x) => <SourceTab key={x.id} src={x} active={x === src} n={groups(x).flatMap((g) => g.tiles).filter(({ k }) => picked(x, k)).length} onClick={() => setId(x.id)} />)}
          </div>
        )}
        {groups(src).map((g) => (
          <section key={g.l} className="mb-2 last:mb-0">
            <h3 className="mb-1 text-[11px] text-muted">{t(g.l)}{g.why && ` · ${g.why}`}</h3>
            <div className="grid grid-cols-[repeat(auto-fill,minmax(7.5rem,1fr))] gap-1.5">
              {g.tiles.map(({ k, off }) => <Tile key={k} spec={specOf(src, k)} k={k} off={off} color={src.color} picked={picked(src, k)} full={full} onPick={() => toggle(src, k)}
                text={src.on && !off ? measText(src, k, value(src, k)) : '—'} />)}
            </div>
          </section>
        ))}
      </div>
    </div>
  );
}

function SourceTab({ src, active, n, onClick }: { src: MeasSrc; active: boolean; n: number; onClick: () => void }) {
  return (
    <button role="tab" aria-selected={active} onClick={onClick}
      className={clsx('-mb-px flex items-center gap-1.5 border-b-2 px-3 py-1.5 text-xs font-bold', !active && 'border-transparent opacity-70 hover:opacity-100')}
      style={{ color: src.color, borderColor: active ? src.color : undefined }}>
      {src.name === 'M' ? 'MATH' : src.name}
      {!src.on && <span className="font-normal text-muted">{t('(off)')}</span>}
      {n > 0 && <span className="rounded-full px-1.5 text-[10px] leading-4 text-canvas" style={{ background: src.color }}>{n}</span>}
    </button>
  );
}

type TileProps = { k: Kind; spec: Spec; off?: string; color: string; picked: boolean; full: boolean; onPick: () => void; text: string };
// aria-disabled, not disabled: a disabled button shows no tooltip in some browsers, and the reason is in it. A saved pick
// can go even while its readout is off.
function Tile({ k, spec, off, color, picked, full, onPick, text }: TileProps) {
  const dim = !!off || (!picked && full), locked = !picked && dim;
  return (
    <button aria-pressed={picked} aria-disabled={locked} title={off ?? specHint(k)} onClick={() => !locked && onPick()}
      className={clsx('flex min-h-11 flex-col items-start gap-0.5 rounded-md border px-2 py-1.5 text-left', dim ? clsx('opacity-40', locked && 'cursor-default border-border') : picked ? '' : 'border-border hover:border-muted')}
      style={picked ? { borderColor: color, background: `color-mix(in srgb, ${color} 15%, transparent)` } : undefined}>
      <span className="flex items-center gap-1.5 text-xs text-fg"><MeasIcon k={k} style={{ color: picked ? color : 'var(--color-muted)' }} />{t(spec.l)}</span>
      <span className="font-mono text-[11px] text-muted tabular-nums">{text}</span>
    </button>
  );
}

// ---- The ZOYI's: CH1, CH2 and MATH (2), the picks in the store (MEAS_PICKS), the hardware counter FC.
type Src = 0 | 1 | 2;
const split = (p: MeasPick) => [+p[0] as Src, p.slice(2) as Kind] as const;
// Which sources show: the channels that are on, MATH while its trace is shown.
function useSources(): MeasSrc[] {
  const ch = useDev((st) => st.scope.ch), math = useDev(mathShown), unit = useDev(mathUnitOf);
  return [
    ...([0, 1] as const).map((i) => ({ id: i, name: `CH${i + 1}`, color: CH_COLOR[i], on: ch[i].on, unit: ch[i].unit })),
    { id: 2, name: 'M', color: MATH_COLOR, on: math, unit },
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

// Why a picked P, S or PF reads "—", and what to change. m: MATH's readouts.
export function powerNote(m: Meas | null | undefined, kinds: string[], srcs: MeasSrc[]): string | null {
  const ch = m?.weak;
  if (!m || m.p === undefined || !kinds.some(isPower)) return null;
  if (Number.isNaN(m.p)) return t('P, S and PF need a whole cycle on screen: use a slower timebase.');
  if (ch === undefined || !kinds.includes('pf')) return null;
  return t('PF: CH{n} is too small on screen, lower its {scale}.', { n: ch + 1, scale: srcs[ch].unit === 'A' ? t('Amps/div') : t('Volts/div') });
}

export function MeasTable() {
  useFrameTick();
  const picks = useDev((st) => st.scopeMeas);
  const chans = useDev((st) => st.scope.ch);
  const srcs = useSources(), mark = useDev((st) => st.scopeMark), power = useDev(powerShown);
  const { fcnt, qual } = useDev((st) => st.scopeStatus);
  const trigSrc = useDev((st) => st.scope.trig.src);
  const zoomed = useDev((st) => io.heldZoom(st) !== null), back = useDev((st) => st.scopeHistory);
  const meas = io.shownMeas(), hist = io.scopeData.hist;
  const rows = picks.map(split).filter(([ch, k]) => srcs[ch].on && (power || !isPower(k))).map(([ch, k]): MeasRow => {
    const v = current(ch, k, fcnt);
    return { src: srcs[ch], k, v, st: k === 'fc' ? undefined : io.scopeData.stats.get(`${ch}:${k}`), ...zoyiHint(ch, k, v, { trigSrc, qual }) };
  });
  if (!meas.some(Boolean)) return <span className="text-muted">{t('No frame yet')}</span>;
  if (!rows.length) return <span className="text-muted">{t('No readout chosen for a channel that is on: pick some with Measure.')}</span>;
  const note = powerNote(io.shownMeas()[2], rows.map((x) => x.k), srcs), clipped = ([0, 1] as const).filter((ch) => chans[ch].on && meas[ch]?.clipped);
  return (
    <div className="overflow-x-auto">
      {hist ? <p className="text-accent" title={t("Statistics, the counter and the FFT stay the held record's")}>{t("History −{back}: values from that frame ({n} points)", { back, n: hist.frames[0].volts.length })}</p>
        : zoomed && <p className="text-accent" title={t("Readouts, statistics and the FFT are of the zoomed part of the record")}>{t('Zoomed: readouts of the part on screen')}</p>}
      {clipped.map((ch) => (
        <p key={ch} className="text-danger"><b>CH{ch + 1} {t('CLIP')}</b>{t(": readouts can be wrong and are left out of the statistics. Raise its scale or move the trace.")}</p>
      ))}
      {note && <p role="status" className="text-amber">{note}</p>}
      <MeasRows rows={rows} focus={{ id: mark, set: (id) => set({ scopeMark: id as MeasPick | null }) }} />
    </div>
  );
}

export function MeasPicker({ onClose }: { onClose: () => void }) {
  useFrameTick();
  const picks = useDev((st) => st.scopeMeas);
  const all = useSources();
  const dev = useDevice();
  const srcs = measSources(dev).map((i) => all[i]); // one input: no CH2 and MATH tabs
  const shown = shownMeasPicks(dev, picks); // CH2/MATH picks of a two-input meter stay saved, unseen and uncounted
  const fcnt = useDev((st) => st.scopeStatus.fcnt);
  const pick = (src: MeasSrc, k: Kind) => `${src.id}:${k}` as MeasPick;
  const power = useDev(powerShown), powerWhy = useDev(powerBlocker);
  // P, S and PF come with MATH CH1×CH2: a tap turns it on, and picks. A saved pick only shows then: it isn't taken away.
  const toggle = (src: MeasSrc, k: Kind) => {
    const p = pick(src, k), start = isPower(k) && !power && !powerWhy;
    if (start) io.startMath({ op: 'MUL' });
    if (!start || !picks.includes(p)) set({ scopeMeas: toggleMeasPick(dev, picks, p) });
  };
  return <MeasPickDialog srcs={srcs} groups={(src) => measGroups(dev, src.id as Src, powerWhy)} count={shown.length} max={MEAS_MAX} onClose={onClose} toggle={toggle}
    picked={(src, k) => picks.includes(pick(src, k))} value={(src, k) => current(src.id as Src, k, fcnt)} />;
}
