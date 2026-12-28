// The multimeter's trend panel parts shared by the ZOYI's (views/DmmTrend.tsx) and the VirtualBench's (vb/views/VbDmm.tsx):
// the panel and its Line / Histogram switch, the line's manual Y range, gap ticks and notes, and the distribution view: one bar per display
// count of the recorded readings (stats.ts histogram), centred on the most common, with the readings beyond ±100 counts
// collected in amber edge bars.
import { clsx } from 'clsx';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { useEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from 'react';
import uPlot from 'uplot';
import { fmtStable } from '../format';
import { N_, t } from '../i18n';
import { axis, legendIn, legendValue, Plot } from '../Plot';
import { fitTrendZoom, histogram, heldIdx, spanAtLeast, stdDev, stepTrendZoom, windowExtent, type DmmStats, type Span, type ZoomStep } from '../stats';
import { decimate, type Recording } from '../recording';
import { useDev, type Cond, type DmmFont } from '../store';
import { colors } from '../theme';
import { Btn, Panel, Seg, Stat, Toggle, useNow } from '../ui';
import type { LogPhase, MeterLog, MeterLogState } from '../meterLog';
import { drawLevels, levelsOf, pressStart, waitingFor, withPreview, type Levels } from './logTrend';
import { usePicture, type Picture } from './pip';
import type { PngRow } from './png';

// A multimeter view's main column. Two columns: at least one screen high (100cqh: main inside its padding), the trend
// growing into what the other panels leave. A fixed height would end the grid there and cut the sticky sidebar when the
// page scrolls.
export const METER_COLUMN = 'min-w-0 space-y-4 @4xl/main:flex @4xl/main:min-h-[100cqh] @4xl/main:flex-col';
// The chart in the trend panel, growing with it. contain:size: uPlot's canvas (sized from this box) must not count as
// content, or nothing can shrink.
export const TREND_PLOT = 'h-64 @4xl/main:h-auto @4xl/main:min-h-64 @4xl/main:max-h-160 @4xl/main:flex-1 @4xl/main:[contain:size]';
export function TrendBox({ children }: { children: ReactNode }) {
  return <div className="relative @4xl/main:flex @4xl/main:flex-1 @4xl/main:flex-col">{children}</div>;
}

// The readout's font. Sans: lighter, like the ZOYI's own screen. Neither ships a font file to the module (system fonts there).
export const READOUT_FONT: Record<DmmFont, string> = { MONO: 'font-mono font-bold', SANS: 'font-sans font-medium' };
export const UNIT_FONT: Record<DmmFont, string> = { MONO: 'font-mono font-semibold', SANS: 'font-sans font-medium' };

type Bins = ReturnType<typeof histogram>;
const TREND_KINDS = [{ id: 'line' as const, label: N_('Line') }, { id: 'hist' as const, label: N_('Histogram') }];
export type TrendKind = (typeof TREND_KINDS)[number]['id'];
const WINDOWS = [{ id: 10, label: '10s' }, { id: 60, label: '1m' }, { id: 600, label: '10m' }, { id: 3600, label: '1h' }, { id: 0, label: N_('all') }];
const BARS = uPlot.paths.bars!({ size: [0.92, 100] });

// Ordinal x over the bin values; `fmt` writes one in `unit`. The edge bins (series 2) hold everything beyond: ≤ / ≥.
export function histOpts(fmt: (v: number) => string, unit: string): Omit<uPlot.Options, 'width' | 'height'> {
  const c = colors();
  const bin = (u: uPlot, v: number) => {
    const i = u.data[0].indexOf(v), edge = u.data[2][i] != null ? (i === 0 ? '≤' : '≥') : '';
    return edge + fmt(v);
  };
  return {
    cursor: { y: false, drag: { x: false } },
    scales: { x: { time: false, distr: 2 }, y: { range: { min: { pad: 0, soft: 0, mode: 1 }, max: { pad: 0.1, soft: 0, mode: 3 } } } },
    axes: [
      { ...axis(), values: (u, ticks) => ticks.map((v) => bin(u, v)) },
      { ...axis(), size: 56 },
    ],
    series: [
      { label: t('Value'), value: (u, v) => (v == null ? '—' : `${bin(u, v)} ${unit}`) },
      { label: t('Count'), value: legendValue(String), stroke: c.accent, fill: `${c.accent}99`, paths: BARS, points: { show: false } },
      { label: t('Beyond'), value: legendValue(String), stroke: c.amber, fill: `${c.amber}b3`, paths: BARS, points: { show: false } },
    ],
  };
}

export const histData = (bins: Bins): uPlot.AlignedData =>
  [bins.map((b) => b.value), bins.map((b) => (b.kind === 'in' ? b.count : null)), bins.map((b) => (b.kind === 'in' ? null : b.count))];

// The line under the chart: n readings recorded.
export const histNote = (bins: Bins, n: number) => (bins.some((b) => b.kind !== 'in')
  ? t('{n} readings recorded, one bar per display count · amber: beyond ±100 counts.', { n: n.toLocaleString('en') })
  : t('{n} readings recorded, one bar per display count.', { n: n.toLocaleString('en') }));

// Readings a second, over the last 20 recorded.
function readingRate(r: Recording) {
  const n = r.length, k = Math.min(20, n - 1);
  const dt = k > 1 ? r.t(n - 1) - r.t(n - 1 - k) : 0;
  return dt > 0 ? k / dt : 0;
}

// The live reading as a meter's screen shows it: `digits` digits, the prefix held while it hovers at a decade
// (fmtStable); OL on an overload.
// pip: the meter's page gives the rest of its picture-in-picture (the small readout on a scope's page none).
export type MeterPip = Omit<Picture, 'reading' | 'plots'>;
export function MeterBigValue({ value, over, unit, live, digits = 6, small, pip }: { value: number | null; over: boolean; unit: string; live: boolean; digits?: number; small?: boolean; pip?: MeterPip }) {
  const prev = useRef<number | undefined>(undefined);
  const font = useDev((s) => s.dmmFont);
  let text = '—', shown = unit;
  if (over) [text, shown] = ['OL', ''];
  else if (value !== null) {
    const f = fmtStable(value, unit, digits, prev.current);
    prev.current = f.exp;
    const i = f.text.lastIndexOf(' ');
    [text, shown] = [f.text.slice(0, i), f.text.slice(i + 1)];
  }
  const tone = over ? 'text-danger' : live ? 'text-accent' : 'text-muted';
  return (
    <div className={clsx('@container flex items-end justify-center', small ? 'gap-2 py-1' : 'gap-4 py-6')}>
      <span className={clsx(READOUT_FONT[font], small ? 'text-4xl' : 'text-[length:clamp(3rem,14cqw,7rem)]', 'leading-none tabular-nums', tone)}
        style={live ? { textShadow: '0 0 28px color-mix(in srgb, var(--color-accent) var(--glow-text), transparent)' } : undefined}>
        {text}
      </span>
      <span className={clsx(small ? 'text-lg' : 'mb-2 text-3xl', 'text-muted', UNIT_FONT[font])}>{shown}</span>
      {pip && <PipOf picture={{ ...pip, reading: { text, unit: shown, tone: over ? 'danger' : pip.frozen ? 'amber' : live ? 'accent' : 'muted' } }} />}
    </div>
  );
}
// The window's line under a reading: the settings, then the recording's extremes.
export const pipFacts = (parts: string[], { n, min, max }: Pick<DmmStats, 'n' | 'min' | 'max'>, fmt: (v: number) => string): PngRow =>
  ({ parts: [...parts, ...(n ? [`min ${fmt(min)}`, `max ${fmt(max)}`] : [])], sep: '   ', color: colors().muted });
export function PipOf({ picture }: { picture: Picture }) {
  usePicture(() => picture);
  return null;
}

// No reading yet after a change (the meter settles first: `text`): shown once the wait is noticeable, so a quick change
// (DC: 0.1 s) does not flash it.
export function MeterSettling({ text }: { text: string }) {
  const [slow, setSlow] = useState(false);
  useEffect(() => { const id = setTimeout(() => setSlow(true), 700); return () => clearTimeout(id); }, []);
  return slow && <p className="mb-2 text-center text-xs text-muted">{text}</p>;
}

// A readout's details line: the label in muted, the value in mono.
export function MeterMeta({ label, value }: { label: string; value: string }) {
  return <span className="flex gap-1.5"><span className="text-muted">{label}</span><span className="font-mono text-fg">{value}</span></span>;
}

// Readings a second: of those recorded, or while armed of those watched. The caller re-renders per reading.
export function MeterRate({ rec, log, phase }: { rec: Recording; log: MeterLog; phase: LogPhase }) {
  const perSecond = readingRate(phase === 'armed' ? log.preview : rec);
  return <MeterMeta label={t('Rate')} value={perSecond ? `${perSecond.toFixed(1)}/s` : '—'} />;
}

// The manual Y range of a chart, kept per function in the panel's store (`saved`): the one of the function shown, if any.
export function manualYOf<T extends { func: string }>(saved: T | null | undefined, func: string): T | null {
  return saved?.func === func ? saved : null;
}

// The line's time window: `win` seconds (0: everything) up to now, or while `still` up to the last reading.
function useMeterWindow(rec: Recording, preview: Recording, win: number, still: boolean): Span {
  const now = useNow(!still), last = preview.last ?? rec.last;
  const end = still && last !== undefined ? last : Math.max(now, last ?? 0);
  return [win ? end - win : Math.min(rec.first ?? Infinity, preview.first ?? Infinity, end - 10), end];
}

// The trend line: the recording's readings over time, stepped, then the armed preview; the trigger levels; Y auto (never
// narrower than ±20 counts, the levels in it) or a typed range (none without setManual). still: nothing is being
// recorded (paused, full; or the logging stopped): the chart stands at the last reading and can be zoomed. `empty(shown)`: what to show over the chart (shown: it has a reading in the window, or is zoomed).
function MeterLine({ legend, win, rec, count, log, logState, still: held, unit, lsd, digits, manual, setManual, check, empty }: MeterLineProps & {
  legend: RefObject<HTMLDivElement | null>; win: number; digits: number;
}) {
  const theme = useDev((s) => s.theme);
  const { phase, trig, rev } = logState, { preview } = log, still = held || phase === 'stopped';
  const [w0, w1] = useMeterWindow(rec, preview, win, still);
  const { zoomable, zoom, setZoom, x0, x1 } = useZoom(rec, still, w0, w1);
  const trace = useMemo(() => decimate(rec, x0, x1), [count, rev, x0, x1]);
  const waiting = useMemo(() => decimate(preview, x0, x1), [count, rev, x0, x1]);
  const gaps = useRef(trace.gaps);
  gaps.current = trace.gaps;
  const fmt = (x: number) => fmtStable(x, unit, digits).text;
  const opts = useMemo(() => meterLineOpts({ legend, gaps, manual, levels: levelsOf(trig, fmt, zoomable), lsd, unit, digits, zoom: zoomable ? selectZoom(rec, setZoom) : null }), [unit, digits, theme, legend, manual?.lo, manual?.hi, trig, lsd, zoomable, rec, setZoom]);
  const [lo, hi] = windowExtent(trace.t, trace.v, x0, x1);
  const auto = () => yAuto(lo, hi, lsd);
  const shown = zoom !== null || trace.v.some((v) => v != null);
  return <>
    <TrendBox>
      <Plot opts={opts} data={withPreview([trace.t, trace.v], [waiting.t, waiting.v])} x={[x0, x1]} className={TREND_PLOT} />
      <LineNote phase={phase} start={trig.start} shown={shown} fmt={fmt} empty={empty} />
      {manual && <RangeNotes manual={manual} lo={lo} hi={hi} fmt={fmt} />}
      {zoomable && <ZoomButtons rec={rec} view={[x0, x1]} zoomed={zoom !== null} k={(w1 - w0) / (x1 - x0)} onZoom={setZoom} />}
    </TrendBox>
    {setManual && check && <ManualY manual={manual} setManual={setManual} sc={meterYScale(auto(), unit, digits, lsd)} auto={auto} check={check} />}
  </>;
}

// Over a chart without readings: the condition it waits for (at the top, clear of the preview), how to start again, or
// the panel's own reason.
function LineNote({ phase, start, shown, fmt, empty }: { phase: LogPhase; start: Cond | null; shown: boolean; fmt: (x: number) => string; empty: (shown: boolean) => ReactNode }) {
  if (phase !== 'armed' && phase !== 'stopped') return empty(shown);
  if (shown) return null;
  return phase === 'armed' && start ? <ChartNote text={waitingFor(start, fmt)} top /> : <ChartNote text={pressStart(start !== null)} />;
}

// The trend line's uPlot options, for a meter's stepped readings: X the readings' time, Y auto (never narrower than
// ±20 counts, `levels` in it) or `manual`; the axis in `unit` with 4 digits, the cursor's value with `digits`. zoom: takes a drag's span.
function meterLineOpts({ legend, gaps, manual, levels, lsd, unit, digits, zoom }: {
  legend: RefObject<HTMLDivElement | null>; gaps: RefObject<number[]>; manual: YRange | null; levels: Levels; lsd: number; unit: string; digits: number;
  zoom: ((u: uPlot) => void) | null;
}): Omit<uPlot.Options, 'width' | 'height'> {
  const fmt = (v: number, n = digits) => fmtStable(v, unit, n).text, at = levels.levels.map((l) => l.v), c = colors();
  return {
    legend: legendIn(legend),
    hooks: { draw: [gapTicks(gaps), (u) => drawLevels(u, levels)], setSelect: zoom ? [zoom] : [] },
    cursor: { y: false, drag: { x: zoom !== null, setScale: false }, dataIdx: (u, _s, near, x) => heldIdx(u.data[0], near, x) },
    scales: { x: { time: true, auto: false }, y: { range: manual ? [manual.lo, manual.hi] : (_u, mn, mx) => yAuto(Math.min(mn ?? Infinity, ...at), Math.max(mx ?? -Infinity, ...at), lsd) } },
    axes: [{ ...axis(), space: 70 }, { ...axis(), size: 80, values: (_u, ticks) => ticks.map((v) => fmt(v, 4)) }],
    series: [
      {},
      { label: t('Reading'), value: legendValue((v) => fmt(v)), stroke: c.accent, width: 1.5, paths: METER_STEPS, points: { show: false } },
      { label: t('Waiting'), value: legendValue((v) => fmt(v)), stroke: `${c.accent}73`, width: 1.5, paths: METER_STEPS, points: { show: false } },
    ],
  };
}

// The Min / Max fields' unit of the trend: the prefix of the readings shown (`[lo, hi]`: their auto range), so it
// does not move while a range is typed; decimals down to one count (`lsd`).
function meterYScale([lo, hi]: [number, number], unit: string, digits: number, lsd: number) {
  const { text, exp } = fmtStable(Math.max(Math.abs(lo), Math.abs(hi)), unit, digits), div = 10 ** exp;
  const i = text.lastIndexOf(' ');
  return { div, unit: text.slice(i + 1), dp: Math.min(6, Math.max(0, Math.round(-Math.log10(lsd / div)))) };
}

// The function buttons: each function's label, the active one marked.
export function FunctionButtons<T extends string>({ funcs, current, pick }: { funcs: readonly { id: T; label: string }[]; current: T; pick: (id: T) => void }) {
  return (
    <div className="grid grid-cols-2 gap-2">
      {funcs.map((f) => (
        <button key={f.id} onClick={() => pick(f.id)} aria-pressed={f.id === current}
          className={clsx('rounded-md border px-2 py-2 text-xs font-medium transition-colors', f.id === current ? 'border-accent bg-accent/15 text-fg' : 'border-border bg-canvas text-muted hover:text-fg')}>
          {t(f.label)}
        </button>
      ))}
    </div>
  );
}

// The trend's two views: the line (the recording, `rec`, in `unit`) and the distribution of `stats` around `center`.
// `manual` / `setManual`: the line's typed Y range (left out: auto only); `check` refuses one the meter cannot read; `empty(shown)`: what to
// show over an empty chart.
type MeterLineProps = {
  rec: Recording; count: number; log: MeterLog; logState: MeterLogState; still: boolean; unit: string; lsd: number;
  manual: YRange | null; setManual?: (r: YRange | null) => void; check?: (x: number) => string | null;
  empty: (shown: boolean) => ReactNode;
};
export function MeterTrendViews({ center, stats, digits = 6, ...line }: MeterLineProps & { center: number; stats: DmmStats; digits?: number }) {
  const { unit, count } = line;
  return <MeterTrend
    line={(legend, win) => <MeterLine key={win} legend={legend} win={win} digits={digits} {...line} />}
    hist={(legend) => <MeterDistribution legend={legend} stats={stats} center={center} unit={unit} digits={digits} count={count} />} />;
}

// The trend panel: Trend (line, with its time window, seconds, 0 all) or Distribution; the chart's legend in its header.
export function TrendPanel({ kind, setKind, win, setWin, legend, children }: {
  kind: TrendKind; setKind: (k: TrendKind) => void; win: number; setWin: (w: number) => void;
  legend: React.RefObject<HTMLDivElement | null>; children: React.ReactNode;
}) {
  return (
    // The plot's 40 rem cap plus the panel's header and controls (~8 rem): at the cap the spare space goes below Statistics.
    <Panel
      className="@4xl/main:flex @4xl/main:max-h-192 @4xl/main:flex-1 @4xl/main:flex-col"
      title={kind === 'line' ? t('Trend') : t('Distribution')}
      right={
        <div className="flex flex-wrap items-center justify-end gap-1.5">
          {/* One trace: clicking the legend must not hide it. */}
          <div ref={legend} data-kind={kind} className="head-legend dmm-legend pointer-events-none font-mono text-xs" />
          <Seg size="xs" value={kind} options={TREND_KINDS.map((k) => ({ ...k, label: t(k.label) }))} onChange={setKind} />
          {kind === 'line' && <Seg size="xs" value={win} options={WINDOWS.map((w) => ({ ...w, label: w.id === 0 ? t(w.label) : w.label }))} onChange={setWin} />}
        </div>
      }
    >
      {children}
    </Panel>
  );
}

// The trend panel with its own Line / Histogram choice and the time window every meter shares (kept: prefs.ts): `line` and `hist` draw the two (the VirtualBench's
// multimeter and the Tektronix DVM).
type Legend = RefObject<HTMLDivElement | null>;
// The readings as steps: each held until the next.
export const METER_STEPS = uPlot.paths.stepped!({ align: 1 });
function MeterTrend({ line, hist }: { line: (legend: Legend, win: number) => ReactNode; hist: (legend: Legend) => ReactNode }) {
  const [kind, setKind] = useState<TrendKind>('line');
  const win = useDev((s) => s.trendWin), setWin = (trendWin: number) => useDev.getState().set({ trendWin });
  const legend = useRef<HTMLDivElement>(null);
  return <TrendPanel {...{ kind, setKind, win, setWin, legend }}>{kind === 'line' ? line(legend, win) : hist(legend)}</TrendPanel>;
}

// One bar per display count (stats.lsd), labelled in the prefix of the most common value; centred on `center` (the
// latest reading). `count` redraws it.
function MeterDistribution({ legend, stats, center, unit, digits, count }: {
  legend: Legend; stats: DmmStats; center: number; unit: string; digits: number; count: number;
}) {
  const theme = useDev((s) => s.theme);
  const bins = useMemo(() => histogram(stats.counts, stats.lsd || 1, center), [count, stats, center]);
  const mode = bins.reduce((b, x) => (x.kind === 'in' && x.count > b.count ? x : b), { value: center, count: -1 }).value;
  const { exp, text } = fmtStable(mode, unit, digits), div = 10 ** exp, shown = text.slice(text.lastIndexOf(' ') + 1);
  const dp = Math.max(0, Math.round(-Math.log10((stats.lsd || 1) / div)));
  const opts = useMemo(() => ({ ...histOpts((v) => (v / div).toFixed(dp), shown), legend: legendIn(legend) }), [div, dp, shown, theme, legend]);
  return <>
    <TrendBox><Plot opts={opts} data={histData(bins)} className={TREND_PLOT} /></TrendBox>
    <p className="mt-3 text-[11px] text-muted">{histNote(bins, stats.n)}</p>
  </>;
}

// The statistics of the recorded readings; `extra`: more cells in the grid, `children`: below it.
export function MeterStats({ stats, fmt, extra, children }: { stats: DmmStats; fmt: (v: number) => string; extra?: ReactNode; children?: ReactNode }) {
  const n = stats.n, f = (x: number) => (n ? fmt(x) : '—');
  return (
    <Panel title={t('Statistics')}>
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 2xl:grid-cols-6">
        <Stat label={t('Average')} value={f(stats.mean)} />
        <Stat label={t('Minimum')} value={f(stats.min)} tone="text-success" />
        <Stat label={t('Maximum')} value={f(stats.max)} tone="text-danger" />
        <Stat label={t('Peak to peak')} value={f(stats.max - stats.min)} />
        <Stat label={t('Std dev σ')} value={f(stdDev(stats))} />
        <Stat label={t('Count')} value={n ? n.toLocaleString('en') : '—'} />
        {extra}
      </div>
      {children}
    </Panel>
  );
}

// ---- the line's Y axis: auto, or a range typed in the display unit (`div` a unit of it, `dp` its decimals)
type YScale = { div: number; dp: number; unit: string };
export type YRange = { lo: number; hi: number };

// Never narrower than ±20 counts (`lsd`: one count).
export const yAuto = (mn: number, mx: number, lsd: number) => uPlot.rangeNum(...spanAtLeast(mn, mx, 40 * lsd), 0.1, true) as [number, number];

// Auto Y, or Min and Max. Turning auto off starts from `auto()`, the range shown; `check` refuses a value the meter
// can't read (returning why).
export function ManualY({ manual, setManual, sc, auto, check }: {
  manual: YRange | null; setManual: (r: YRange | null) => void; sc: YScale; auto: () => [number, number]; check: (x: number) => string | null;
}) {
  // `x` is the value typed, `lo`/`hi` the range it makes.
  const setY = (x: number, lo: number, hi: number) => {
    const why = check(x);
    if (why) return why;
    if (lo >= hi) return t('Min must be below Max');
    setManual({ lo, hi });
    return null;
  };
  return (
    <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-2">
      <div className="w-36"><Toggle label={t('Auto Y')} on={!manual} onChange={(on) => {
        if (on) return setManual(null);
        const [lo, hi] = auto();
        setManual({ lo, hi });
      }} /></div>
      {manual && <YInput label={t('Min')} v={manual.lo} sc={sc} onCommit={(lo) => setY(lo, lo, manual.hi)} />}
      {manual && <YInput label={t('Max')} v={manual.hi} sc={sc} onCommit={(hi) => setY(hi, manual.lo, hi)} />}
    </div>
  );
}

// Over the plot: which side of a manual Y range cuts readings off (`lo`, `hi`: the window's extent), and how far.
export function RangeNotes({ manual, lo, hi, fmt }: { manual: YRange; lo: number; hi: number; fmt: (x: number) => string }) {
  const label = 'pointer-events-none absolute right-2 z-10 rounded border border-amber/50 bg-panel px-2 py-0.5 font-mono text-[11px] text-amber';
  return (
    <>
      {hi > manual.hi && <span className={clsx(label, 'top-1')}>{t('▲ above range: {value}', { value: fmt(hi) })}</span>}
      {lo < manual.lo && <span className={clsx(label, 'bottom-14')}>{t('▼ below range: {value}', { value: fmt(lo) })}</span>}
    </>
  );
}

// Typed in the display unit; an unparseable value, or one onCommit refuses (returning why), snaps back
// to the current one with a note. The field shows rounded text, so left untouched it commits nothing.
export function YInput({ label, v, sc, onCommit, disabled }: { label: string; v: number; sc: YScale; onCommit: (x: number) => string | null; disabled?: boolean }) {
  const shown = (v / sc.div).toFixed(sc.dp);
  const [note, setNote] = useState<string | null>(null);
  return (
    <label className="flex items-center gap-2 text-xs">
      <span className="text-muted">{label}</span>
      <input
        key={shown}
        type="number"
        step={10 ** -sc.dp}
        defaultValue={shown}
        disabled={disabled}
        onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); }}
        onBlur={(e) => {
          const x = e.target.value.trim() === '' ? NaN : +e.target.value * sc.div;
          if (e.target.validity.badInput) setNote(t('Not a number'));
          else if (e.target.value !== shown && Number.isFinite(x)) setNote(onCommit(x));
          else setNote(null);
          e.target.value = shown;
        }}
        className="w-24 rounded border border-border bg-canvas px-2 py-1 text-right font-mono disabled:opacity-40"
      />
      <span className="text-muted">{sc.unit}</span>
      {note && <span role="alert" className="text-[11px] text-danger">{note}</span>}
    </label>
  );
}

// Zoom of a stopped line view: a span inside the recording, or null for the time window. It ends when the view
// can't zoom (it records, was cleared, shows the Histogram); a window pick ends it in the caller.
export function useZoom(rec: Recording, stopped: boolean, w0: number, w1: number) {
  const zoomable = stopped && rec.length > 0;
  const [zoom, setZoom] = useState<Span | null>(null);
  useEffect(() => { if (!zoomable) setZoom(null); }, [zoomable]);
  const [x0, x1] = (zoomable && zoom) || [w0, w1];
  return { zoomable, zoom: zoomable ? zoom : null, setZoom, x0, x1 };
}

// uPlot's drag selection (mouse only) as a zoom. `setScale: false` leaves the x scale to the `x` prop; a click
// (under 2 px) selects nothing.
export const selectZoom = (rec: Recording, setZoom: (z: Span) => void) => (u: uPlot) => {
  const { left, width } = u.select;
  if (width >= 2) setZoom(fitTrendZoom([u.posToVal(left, 'x'), u.posToVal(left + width, 'x')], rec.first!, rec.last!));
  u.setSelect({ left: 0, top: 0, width: 0, height: 0 }, false);
};

// The zoom on a stopped recording without a mouse (iPad): from the zoom, or the time window shown. className: its
// left end, clear of the Y axis.
export function ZoomButtons({ rec, view, zoomed, k, onZoom, className = 'left-22' }: { rec: Recording; className?: string; view: Span; zoomed: boolean; k: number; onZoom: (z: Span | null) => void }) {
  const step = (s: ZoomStep) => onZoom(stepTrendZoom(view, s, rec.first!, rec.last!));
  return (
    <span className={clsx('absolute top-1 z-10 flex items-center gap-1', className)}>
      <Btn onClick={() => step('left')} title={t('Earlier in time')}><ChevronLeft size={13} /></Btn>
      <Btn onClick={() => step('right')} title={t('Later in time')}><ChevronRight size={13} /></Btn>
      <Btn onClick={() => step('out')} title={t('Zoom out')}>−</Btn>
      <Btn onClick={() => step('in')} title={t('Zoom in (or drag across the plot)')}>+</Btn>
      {zoomed && <Btn onClick={() => onZoom(null)} title={t('Back to the time window')}>{t('Reset')}</Btn>}
      {zoomed && <span className="font-mono text-[11px] text-muted">{t('zoom ×{k}', { k: k >= 10 ? Math.round(k) : +k.toPrecision(2) })}</span>}
    </span>
  );
}

// An amber tick at the bottom of the plot for each gap (OL, blank, pause): on a wide window a short one
// is narrower than a pixel, so the line's own break can't show it.
export const gapTicks = (gaps: RefObject<number[]>) => (u: uPlot) => {
  const { ctx, bbox } = u, dpr = devicePixelRatio, bottom = bbox.top + bbox.height;
  ctx.save();
  ctx.strokeStyle = colors().amber;
  ctx.lineWidth = Math.max(1, dpr);
  ctx.beginPath();
  for (const t of gaps.current) {
    const x = Math.round(u.valToPos(t, 'x', true));
    if (x < bbox.left || x > bbox.left + bbox.width) continue;
    ctx.moveTo(x, bottom);
    ctx.lineTo(x, bottom - 6 * dpr);
  }
  ctx.stroke();
  ctx.restore();
};

// A note in the middle of an empty chart, or at its top: what fills it.
export function ChartNote({ text, top }: { text: string; top?: boolean }) {
  return (
    <div className={clsx('pointer-events-none absolute inset-0 z-10 flex justify-center pr-3 pb-6 pl-18', top ? 'items-start pt-2' : 'items-center')}>
      <p className="rounded-md border border-border bg-panel px-3 py-2 text-center text-sm text-muted">{text}</p>
    </div>
  );
}

export function MeterEmptyNote({ shown, offered, paused, over, full }: {
  shown: boolean; offered: boolean; paused: boolean; over: boolean; full: boolean;
}) {
  if (shown) return null;
  const text = offered ? t('Restore or discard the saved recording to chart readings')
    : paused ? t('Paused: press "Resume" to chart readings and collect statistics')
    : over ? t('Overload (OL): the input is beyond the range. Readings chart again once it is back in range.')
    : full ? t('The recording is full: the trend shows its readings up to then.')
    : t("Waiting for the meter's first reading");
  return <ChartNote text={text} />;
}
