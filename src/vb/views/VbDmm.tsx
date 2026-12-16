// The VirtualBench multimeter: readout, trend, statistics; function, range and input on the side, as the ZOYI
// multimeter view lays them out (views/Dmm.tsx).
import { clsx } from 'clsx';
import { Download, Pause, Play, Trash2 } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import uPlot from 'uplot';
import { fmtCharge, fmtStable } from '../../format';
import { t } from '../../i18n';
import { axis, legendIn, legendValue, Plot } from '../../Plot';
import { decimate, REC_MAX } from '../../recording';
import { heldIdx, histogram, stdDev, windowExtent } from '../../stats';
import { SavedOffer, SaveStatus } from '../../views/SavedRec';
import { ChartNote, gapTicks, histData, histNote, histOpts, ManualY, RangeNotes, TrendPanel, yAuto, type TrendKind, type YRange } from '../../views/dmmTrend';
import { useDev } from '../../store';
import { colors } from '../../theme';
import { Btn, Panel, Row, Seg, SIDE, SPLIT, Stat, Toggle, useNow } from '../../ui';
import * as vb from '../io';
import { CONT_OHMS, DMM_FUNCS, dmmLsd, dmmReads, dmmSpec, type VbDmmFunc } from '../model';
import { useVb, type VbReading } from '../store';

const DIGITS = 6; // 5½ digits
const si = (v: number, unit: string, digits = DIGITS) => fmtStable(v, unit, digits).text;

export function VbDmm() {
  return (
    <div className={`${SPLIT} @[77rem]/main:grid-cols-[1fr_320px]`}>
      <div className="min-w-0 space-y-4">
        <Readout />
        <SavedNotice />
        <Trend />
        <Statistics />
      </div>
      <aside className={`space-y-4 ${SIDE}`}>
        <FunctionPanel />
        <RangePanel />
        <LogPanel />
      </aside>
    </div>
  );
}

// Readings per second over the last 20 recorded.
function rate() {
  const r = vb.trend.rec, n = r.length, k = Math.min(20, n - 1);
  const dt = k > 1 ? r.t(n - 1) - r.t(n - 1 - k) : 0;
  return dt > 0 ? k / dt : 0;
}

function Readout() {
  const dmm = useVb((s) => s.dmm);
  const reading = useVb((s) => s.reading);
  const paused = useVb((s) => s.dmmPaused);
  const count = useVb((s) => s.dmmCount);
  const spec = dmmSpec(dmm.func);
  const perSecond = rate(); // `count` re-renders this per reading
  const live = reading !== null && !reading.over && !paused;
  const beep = dmm.func === 'CONT' && live && reading.v < CONT_OHMS;
  return (
    <Panel title={t(spec.label)} right={<Badges live={live} />}>
      <BigValue reading={reading} unit={spec.unit} live={live} />
      {reading === null && !paused && <Settling />}
      {beep && <p className="mb-2 text-center text-sm font-semibold text-success">{t('Continuity: below {ohms} Ω', { ohms: CONT_OHMS })}</p>}
      <div className="flex flex-wrap justify-around gap-x-4 gap-y-1 border-t border-border pt-3 text-xs">
        <Meta label={t('Range')} value={rangeText(dmm)} />
        {dmm.func === 'DCV' && <Meta label={t('Input')} value={dmm.hiZ ? '> 10 GΩ' : '10 MΩ'} />}
        <Meta label={t('Rate')} value={perSecond ? `${perSecond.toFixed(1)}/s` : '—'} />
        <Meta label={t('Samples')} value={count.toLocaleString('en')} />
      </div>
    </Panel>
  );
}

// The value in 5½ digits, its prefix held while it hovers at a decade (fmtStable); OL on an overload.
function BigValue({ reading, unit, live }: { reading: VbReading | null; unit: string; live: boolean }) {
  const prev = useRef<number | undefined>(undefined);
  let text = '—', shown = unit;
  if (reading?.over) [text, shown] = ['OL', ''];
  else if (reading) {
    const f = fmtStable(reading.v, unit, DIGITS, prev.current);
    prev.current = f.exp;
    [text, shown] = splitUnit(f.text);
  }
  const tone = reading?.over ? 'text-danger' : live ? 'text-accent' : 'text-muted';
  return (
    <div className="@container flex items-end justify-center gap-4 py-6">
      <span
        className={clsx('font-mono text-[length:clamp(3rem,14cqw,7rem)] leading-none font-bold tabular-nums', tone)}
        style={live ? { textShadow: '0 0 28px color-mix(in srgb, var(--color-accent) var(--glow-text), transparent)' } : undefined}
      >
        {text}
      </span>
      <span className="mb-2 font-mono text-3xl font-semibold text-muted">{shown}</span>
    </div>
  );
}

// No reading yet after a change: the meter settles first (AC on auto range ~5 s, live VB-8034). Shown once the wait
// is noticeable, so a DC change (0.1 s) does not flash it.
function Settling() {
  const [slow, setSlow] = useState(false);
  useEffect(() => { const id = setTimeout(() => setSlow(true), 700); return () => clearTimeout(id); }, []);
  return slow && <p className="mb-2 text-center text-xs text-muted">{t('The meter is settling: the first AC reading on auto range takes about 5 s.')}</p>;
}

// fmtStable's "1.23456 mV" → ['1.23456', 'mV'].
const splitUnit = (s: string): [string, string] => { const i = s.lastIndexOf(' '); return [s.slice(0, i), s.slice(i + 1)]; };

function rangeText(dmm: ReturnType<typeof useVb.getState>['dmm']) {
  const spec = dmmSpec(dmm.func);
  if (!spec.ranges.length) return '—';
  const r = si(dmm.range, spec.unit, 3);
  return dmm.auto ? t('Auto · {range}', { range: r }) : r;
}

function Meta({ label, value }: { label: string; value: string }) {
  return <span className="flex gap-1.5"><span className="text-muted">{label}</span><span className="font-mono text-fg">{value}</span></span>;
}

function Badges({ live }: { live: boolean }) {
  const auto = useVb((s) => s.dmm.auto && dmmSpec(s.dmm.func).ranges.length > 0);
  const paused = useVb((s) => s.dmmPaused);
  const badge = 'rounded border px-1.5 py-0.5';
  return (
    <div className="flex gap-1.5 text-xs font-semibold">
      {auto && <span className={`${badge} border-border text-muted`}>{t('AUTO')}</span>}
      {paused && <span className={`${badge} border-amber/50 text-amber`}>{t('PAUSED')}</span>}
      {live && <span className={`${badge} border-success/50 text-success`}>{t('LIVE')}</span>}
    </div>
  );
}

// ---------------------------------------------------------------- trend
const STEPPED = uPlot.paths.stepped!({ align: 1 });

// Line: the readings over time; Histogram: their distribution, as the ZOYI's (views/dmmTrend.tsx).
function Trend() {
  const [kind, setKind] = useState<TrendKind>('line');
  const [win, setWin] = useState(60);
  const legend = useRef<HTMLDivElement>(null);
  return (
    <TrendPanel {...{ kind, setKind, win, setWin, legend }}>
      {kind === 'line' ? <TrendLine legend={legend} win={win} /> : <Distribution legend={legend} />}
    </TrendPanel>
  );
}

// One bar per display count (model.ts dmmLsd), labelled in the prefix of the most common value.
function Distribution({ legend }: { legend: React.RefObject<HTMLDivElement | null> }) {
  const count = useVb((s) => s.dmmCount);
  const unit = useVb((s) => dmmSpec(s.dmm.func).unit);
  const theme = useDev((s) => s.theme);
  const st = vb.trend.stats, center = useVb((s) => s.reading?.v ?? 0);
  const bins = useMemo(() => histogram(st.counts, st.lsd || 1, center), [count, st, center]);
  const mode = bins.reduce((b, x) => (x.kind === 'in' && x.count > b.count ? x : b), { value: center, count: -1 }).value;
  const { exp, text } = fmtStable(mode, unit, DIGITS), div = 10 ** exp, shown = text.slice(text.lastIndexOf(' ') + 1);
  const hdp = Math.max(0, Math.round(-Math.log10((st.lsd || 1) / div)));
  const opts = useMemo(() => ({ ...histOpts((v) => (v / div).toFixed(hdp), shown), legend: legendIn(legend) }), [div, hdp, shown, theme, legend]);
  return <>
    <Plot opts={opts} data={histData(bins)} className="h-64" />
    <p className="mt-3 text-[11px] text-muted">{histNote(bins, st.n)}</p>
  </>;
}

// The readings over time, stepped; Y auto (never narrower than ±20 counts) or a typed range, kept per function.
function TrendLine({ legend, win }: { legend: React.RefObject<HTMLDivElement | null>; win: number }) {
  const count = useVb((s) => s.dmmCount);
  const func = useVb((s) => s.dmm.func), unit = dmmSpec(func).unit;
  const lsd = useVb((s) => vb.trend.stats.lsd || dmmLsd(s.dmm.func, 0, s.dmm.auto ? null : s.dmm.range));
  const stored = useVb((s) => s.trendY), manual = stored?.func === func ? stored : null;
  const setManual = (r: YRange | null) => useVb.getState().set({ trendY: r && { func, ...r } });
  const theme = useDev((s) => s.theme);
  const now = useNow();
  const rec = vb.trend.rec;
  const x1 = Math.max(now, rec.last ?? 0), x0 = win ? x1 - win : (rec.first ?? x1 - 10);
  const trace = useMemo(() => decimate(rec, x0, x1), [count, x0, x1]);
  const gaps = useRef(trace.gaps);
  gaps.current = trace.gaps;
  const opts = useMemo<Omit<uPlot.Options, 'width' | 'height'>>(() => ({
    legend: legendIn(legend),
    hooks: { draw: [gapTicks(gaps)] },
    cursor: { y: false, drag: { x: false }, dataIdx: (u, _s, near, x) => heldIdx(u.data[0], near, x) },
    scales: { x: { time: true, auto: false }, y: { range: manual ? [manual.lo, manual.hi] : (_u, mn, mx) => yAuto(mn, mx, lsd) } },
    axes: [{ ...axis(), space: 70 }, { ...axis(), size: 80, values: (_u, ticks) => ticks.map((v) => si(v, unit, 4)) }],
    series: [{}, { label: t('Reading'), value: legendValue((v) => si(v, unit)), stroke: colors().accent, width: 1.5, paths: STEPPED, points: { show: false } }],
  }), [unit, theme, legend, manual?.lo, manual?.hi, lsd]);
  const [lo, hi] = windowExtent(trace.t, trace.v, x0, x1);
  const auto = () => yAuto(lo, hi, lsd);
  return <>
    <div className="relative">
      <Plot opts={opts} data={[trace.t, trace.v]} x={[x0, x1]} className="h-64" />
      <EmptyNote shown={trace.v.some((v) => v != null)} />
      {manual && <RangeNotes manual={manual} lo={lo} hi={hi} fmt={(x) => si(x, unit)} />}
    </div>
    <ManualY manual={manual} setManual={setManual} sc={yScale(auto(), unit, lsd)} auto={auto} check={(x) => unreadable(x, func)} />
  </>;
}

// No reading in the window: why. A pause and an overload are gaps (the amber ticks under the line).
function EmptyNote({ shown }: { shown: boolean }) {
  const paused = useVb((s) => s.dmmPaused);
  const over = useVb((s) => s.reading?.over ?? false);
  const offered = useVb((s) => s.savedOffer !== null);
  if (shown) return null;
  const text = offered ? t('Restore or discard the saved recording to chart readings')
    : paused ? t('Paused: press "Resume" to chart readings and collect statistics')
    : over ? t('Overload (OL): the input is beyond the range. Readings chart again once it is back in range.')
    : vb.recFull() ? t('The recording is full: the trend shows its readings up to then.')
    : t("Waiting for the meter's first reading");
  return <ChartNote text={text} />;
}

// The Min / Max fields' unit: the prefix of the readings shown (`[lo, hi]`: their auto range), so it does not move
// while a range is typed; decimals down to one count (`lsd`).
function yScale([lo, hi]: [number, number], unit: string, lsd: number) {
  const { text, exp } = fmtStable(Math.max(Math.abs(lo), Math.abs(hi)), unit, DIGITS), div = 10 ** exp;
  return { div, unit: splitUnit(text)[1], dp: Math.min(6, Math.max(0, Math.round(-Math.log10(lsd / div)))) };
}

// Null when the meter reads `x` in `func`, else why not.
function unreadable(x: number, func: VbDmmFunc) {
  const [lo, hi] = dmmReads(func);
  if (x >= lo && x <= hi) return null;
  const unit = dmmSpec(func).unit;
  return t('{func} reads {lo} … {hi}', { func: t(dmmSpec(func).label), lo: si(lo, unit, 4), hi: Number.isFinite(hi) ? si(hi, unit, 4) : '∞' });
}

function Statistics() {
  useVb((s) => s.dmmCount); // re-render per reading
  const unit = useVb((s) => dmmSpec(s.dmm.func).unit);
  const isCurrent = useVb((s) => s.dmm.func === 'DCI');
  const st = vb.trend.stats, n = st.n;
  const fmt = (x: number) => (n ? si(x, unit) : '—');
  return (
    <Panel title={t('Statistics')}>
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 2xl:grid-cols-6">
        <Stat label={t('Average')} value={fmt(st.mean)} />
        <Stat label={t('Minimum')} value={fmt(st.min)} tone="text-success" />
        <Stat label={t('Maximum')} value={fmt(st.max)} tone="text-danger" />
        <Stat label={t('Peak to peak')} value={fmt(st.max - st.min)} />
        <Stat label={t('Std dev σ')} value={fmt(stdDev(st))} />
        <Stat label={t('Count')} value={n ? n.toLocaleString('en') : '—'} />
        {isCurrent && <Stat label={t('Charge')} value={fmtCharge(vb.trend.rec.coulombs / 3600)} />}
      </div>
    </Panel>
  );
}

// ---------------------------------------------------------------- controls
function FunctionPanel() {
  const func = useVb((s) => s.dmm.func);
  const pick = (f: VbDmmFunc) => useVb.getState().patch('dmm', { func: f, auto: true });
  return (
    <Panel title={t('Function')}>
      <div className="grid grid-cols-2 gap-2">
        {DMM_FUNCS.map((f) => (
          <button
            key={f.id}
            onClick={() => pick(f.id)}
            aria-pressed={f.id === func}
            className={clsx('rounded-md border px-2 py-2 text-xs font-medium transition-colors', f.id === func ? 'border-accent bg-accent/15 text-fg' : 'border-border bg-canvas text-muted hover:text-fg')}
          >
            {t(f.label)}
          </button>
        ))}
      </div>
    </Panel>
  );
}

function RangePanel() {
  const dmm = useVb((s) => s.dmm);
  const patch = useVb((s) => s.patch);
  const spec = dmmSpec(dmm.func);
  if (!spec.ranges.length && dmm.func !== 'DCV') return null;
  return (
    <Panel title={t('Range')}>
      <div className="space-y-3">
        {spec.ranges.length > 0 && <>
          <Toggle label={t('Auto range')} on={dmm.auto} onChange={(auto) => patch('dmm', { auto })} />
          <div className="flex flex-wrap gap-1.5">
            {spec.ranges.map((r) => (
              <Btn key={r} active={!dmm.auto && dmm.range === r} onClick={() => patch('dmm', { auto: false, range: r })} className="font-mono">{si(r, spec.unit, 3)}</Btn>
            ))}
          </div>
        </>}
        {dmm.func === 'DCV' && (
          <Row label={t('Input resistance')}>
            <Seg size="xs" value={dmm.hiZ ? 'hi' : 'lo'} onChange={(v) => patch('dmm', { hiZ: v === 'hi' })} options={[{ id: 'lo', label: '10 MΩ' }, { id: 'hi', label: '> 10 GΩ' }]} />
          </Row>
        )}
      </div>
    </Panel>
  );
}

// A recording saved by an earlier page, of another function than the meter's (one of the same carries on by itself:
// src/vb/io/dmm.ts autoRestore). Restore puts the meter back in its function.
function SavedNotice() {
  const offer = useVb((s) => s.savedOffer);
  const func = useVb((s) => s.dmm.func);
  if (!offer) return null;
  const name = t(dmmSpec(offer.func).label);
  const hint = offer.func !== func ? t('Restore switches the meter to {name} and carries on recording.', { name }) : undefined;
  return <SavedOffer offer={offer} name={name} hint={hint} restore={() => vb.restoreDmm()} discard={vb.discardDmm} />;
}

// The recording carries on from the one saved before the reload (restored on its own when the meter was still in
// its function, or by Restore).
function RestoredNote() {
  const r = useVb((s) => s.restored);
  return r && <p className="mb-3 text-xs text-muted">{t('Carried on from the saved recording: {n} readings, up to {time}.', { n: r.valid.toLocaleString('en'), time: new Date(r.last * 1000).toLocaleString() })}</p>;
}

function LogPanel() {
  const paused = useVb((s) => s.dmmPaused);
  const count = useVb((s) => s.dmmCount);
  const full = useVb(() => vb.recFull()); // re-read per reading (`count`)
  const offered = useVb((s) => s.savedOffer !== null);
  return (
    <Panel title={t('Recording')}>
      <p className="mb-3 text-xs text-muted">{t('Every reading since the function changed is kept (up to 1.8 million) for the trend, statistics and CSV, and saved in the browser: a reload offers it back.')}</p>
      <div className="mb-3"><SaveStatus st={useVb((s) => s.saveState)} /></div>
      <RestoredNote />
      {offered && <p className="mb-3 text-xs text-amber">{t('Restore or discard the saved recording first: until then readings show and are not recorded.')}</p>}
      {full && <p role="status" className="mb-3 text-xs text-amber">{t('The limit of {n} readings is reached: the trend, statistics and CSV stop here. Export the CSV, then press "Clear" to start again.', { n: REC_MAX.toLocaleString('en') })}</p>}
      <div className="flex flex-wrap gap-2">
        <Btn onClick={() => vb.pauseDmm(!paused)} active={paused}>{paused ? <><Play size={13} /> {t('Resume')}</> : <><Pause size={13} /> {t('Pause')}</>}</Btn>
        <Btn onClick={vb.clearTrend}><Trash2 size={13} /> {t('Clear')}</Btn>
        <Btn onClick={vb.exportDmmCsv} disabled={!count}><Download size={13} /> CSV</Btn>
      </div>
    </Panel>
  );
}
