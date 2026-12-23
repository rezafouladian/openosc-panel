// The multimeter's trend panel parts shared by the ZOYI's (views/DmmTrend.tsx) and the VirtualBench's (vb/views/VbDmm.tsx):
// the panel and its Line / Histogram switch, the line's manual Y range, gap ticks and notes, and the distribution view: one bar per display
// count of the recorded readings (stats.ts histogram), centred on the most common, with the readings beyond ±100 counts
// collected in amber edge bars.
import { clsx } from 'clsx';
import { useMemo, useRef, useState, type ReactNode, type RefObject } from 'react';
import uPlot from 'uplot';
import { fmtStable } from '../format';
import { N_, t } from '../i18n';
import { axis, legendIn, legendValue, Plot } from '../Plot';
import { histogram, heldIdx, spanAtLeast, stdDev, windowExtent, type DmmStats } from '../stats';
import { decimate, type Recording } from '../recording';
import { useDev } from '../store';
import { colors } from '../theme';
import { Panel, Seg, Stat, Toggle, useNow } from '../ui';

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
export function readingRate(r: Recording) {
  const n = r.length, k = Math.min(20, n - 1);
  const dt = k > 1 ? r.t(n - 1) - r.t(n - 1 - k) : 0;
  return dt > 0 ? k / dt : 0;
}

// The live reading as a meter's screen shows it: `digits` digits, the prefix held while it hovers at a decade
// (fmtStable); OL on an overload.
export function MeterBigValue({ value, over, unit, live, digits = 6 }: { value: number | null; over: boolean; unit: string; live: boolean; digits?: number }) {
  const prev = useRef<number | undefined>(undefined);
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
    <div className="@container flex items-end justify-center gap-4 py-6">
      <span className={clsx('font-mono text-[length:clamp(3rem,14cqw,7rem)] leading-none font-bold tabular-nums', tone)}
        style={live ? { textShadow: '0 0 28px color-mix(in srgb, var(--color-accent) var(--glow-text), transparent)' } : undefined}>
        {text}
      </span>
      <span className="mb-2 font-mono text-3xl font-semibold text-muted">{shown}</span>
    </div>
  );
}

// A readout's details line: the label in muted, the value in mono.
export function MeterMeta({ label, value }: { label: string; value: string }) {
  return <span className="flex gap-1.5"><span className="text-muted">{label}</span><span className="font-mono text-fg">{value}</span></span>;
}

// The manual Y range of a chart, kept per function in the panel's store (`saved`): the one of the function shown, if any.
export function manualYOf<T extends { func: string }>(saved: T | null | undefined, func: string): T | null {
  return saved?.func === func ? saved : null;
}

// The trend line: the recording's readings over time, stepped; Y auto (never narrower than ±20 counts) or a typed
// range. `empty(shown)`: what to show over the chart (shown: it has a reading in the window).
function MeterLine({ legend, win, rec, count, unit, lsd, manual, setManual, check, empty }: {
  legend: RefObject<HTMLDivElement | null>; win: number; rec: Recording; count: number; unit: string; lsd: number;
  manual: YRange | null; setManual: (r: YRange | null) => void; check: (x: number) => string | null;
  empty: (shown: boolean) => ReactNode;
}) {
  const theme = useDev((s) => s.theme);
  const now = useNow();
  const x1 = Math.max(now, rec.last ?? 0), x0 = win ? x1 - win : (rec.first ?? x1 - 10);
  const trace = useMemo(() => decimate(rec, x0, x1), [count, x0, x1]);
  const gaps = useRef(trace.gaps);
  gaps.current = trace.gaps;
  const opts = useMemo(() => meterLineOpts({ legend, gaps, manual, lsd, unit }), [unit, theme, legend, manual?.lo, manual?.hi, lsd]);
  const [lo, hi] = windowExtent(trace.t, trace.v, x0, x1);
  const auto = () => yAuto(lo, hi, lsd);
  return <>
    <div className="relative">
      <Plot opts={opts} data={[trace.t, trace.v]} x={[x0, x1]} className="h-64" />
      {empty(trace.v.some((v) => v != null))}
      {manual && <RangeNotes manual={manual} lo={lo} hi={hi} fmt={(x) => fmtStable(x, unit, 6).text} />}
    </div>
    <ManualY manual={manual} setManual={setManual} sc={meterYScale(auto(), unit, 6, lsd)} auto={auto} check={check} />
  </>;
}

// The trend line's uPlot options, for a meter's stepped readings: X the readings' time, Y auto (never narrower than
// ±20 counts) or `manual`; the axis in `unit` with 4 digits, the cursor's value with 6.
function meterLineOpts({ legend, gaps, manual, lsd, unit }: {
  legend: RefObject<HTMLDivElement | null>; gaps: RefObject<number[]>; manual: YRange | null; lsd: number; unit: string;
}): Omit<uPlot.Options, 'width' | 'height'> {
  const fmt = (v: number, digits = 6) => fmtStable(v, unit, digits).text;
  return {
    legend: legendIn(legend),
    hooks: { draw: [gapTicks(gaps)] },
    cursor: { y: false, drag: { x: false }, dataIdx: (u, _s, near, x) => heldIdx(u.data[0], near, x) },
    scales: { x: { time: true, auto: false }, y: { range: manual ? [manual.lo, manual.hi] : (_u, mn, mx) => yAuto(mn, mx, lsd) } },
    axes: [{ ...axis(), space: 70 }, { ...axis(), size: 80, values: (_u, ticks) => ticks.map((v) => fmt(v, 4)) }],
    series: [{}, { label: t('Reading'), value: legendValue((v) => fmt(v)), stroke: colors().accent, width: 1.5, paths: METER_STEPS, points: { show: false } }],
  };
}

// The Min / Max fields' unit of the trend: the prefix of the readings shown (`[lo, hi]`: their auto range), so it
// does not move while a range is typed; decimals down to one count (`lsd`).
function meterYScale([lo, hi]: [number, number], unit: string, digits: number, lsd: number) {
  const { text, exp } = fmtStable(Math.max(Math.abs(lo), Math.abs(hi)), unit, digits), div = 10 ** exp;
  const i = text.lastIndexOf(' ');
  return { div, unit: text.slice(i + 1), dp: Math.min(6, Math.max(0, Math.round(-Math.log10(lsd / div)))) };
}

// The readout's state badges, each panel's own state: AUTO, REL Δ, PAUSED, LIVE.
export function MeterBadges({ auto, rel, paused, live }: { auto?: boolean; rel?: boolean; paused?: boolean; live?: boolean }) {
  const badge = 'rounded border px-1.5 py-0.5';
  return (
    <div className="flex gap-1.5 text-xs font-semibold">
      {auto && <span className={`${badge} border-border text-muted`}>{t('AUTO')}</span>}
      {rel && <span className={`${badge} border-accent/50 text-accent`}>REL Δ</span>}
      {paused && <span className={`${badge} border-amber/50 text-amber`}>{t('PAUSED')}</span>}
      {live && <span className={`${badge} border-success/50 text-success`}>{t('LIVE')}</span>}
    </div>
  );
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
// `manual` / `setManual`: the line's typed Y range; `check` refuses one the meter cannot read; `empty(shown)`: what to
// show over an empty chart.
export function MeterTrendViews({ rec, count, unit, center, stats, lsd, manual, setManual, check, empty, digits = 6 }: {
  rec: Recording; count: number; unit: string; center: number; stats: DmmStats; lsd: number;
  manual: YRange | null; setManual: (r: YRange | null) => void; check: (x: number) => string | null;
  empty: (shown: boolean) => ReactNode; digits?: number;
}) {
  return <MeterTrend
    line={(legend, win) => <MeterLine legend={legend} win={win} rec={rec} count={count} unit={unit} lsd={lsd} manual={manual} setManual={setManual} check={check} empty={empty} />}
    hist={(legend) => <MeterDistribution legend={legend} stats={stats} center={center} unit={unit} digits={digits} count={count} />} />;
}

// The trend panel: Trend (line, with its time window, seconds, 0 all) or Distribution; the chart's legend in its header.
export function TrendPanel({ kind, setKind, win, setWin, legend, className, children }: {
  kind: TrendKind; setKind: (k: TrendKind) => void; win: number; setWin: (w: number) => void;
  legend: React.RefObject<HTMLDivElement | null>; className?: string; children: React.ReactNode;
}) {
  return (
    <Panel
      className={className}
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

// The trend panel with its own Line / Histogram and window choice: `line` and `hist` draw the two (the VirtualBench's
// multimeter and the Tektronix DVM).
type Legend = RefObject<HTMLDivElement | null>;
// The readings as steps: each held until the next.
export const METER_STEPS = uPlot.paths.stepped!({ align: 1 });
export function MeterTrend({ line, hist }: { line: (legend: Legend, win: number) => ReactNode; hist: (legend: Legend) => ReactNode }) {
  const [kind, setKind] = useState<TrendKind>('line');
  const [win, setWin] = useState(60);
  const legend = useRef<HTMLDivElement>(null);
  return <TrendPanel {...{ kind, setKind, win, setWin, legend }}>{kind === 'line' ? line(legend, win) : hist(legend)}</TrendPanel>;
}

// One bar per display count (stats.lsd), labelled in the prefix of the most common value; centred on `center` (the
// latest reading). `count` redraws it.
export function MeterDistribution({ legend, stats, center, unit, digits, count }: {
  legend: Legend; stats: DmmStats; center: number; unit: string; digits: number; count: number;
}) {
  const theme = useDev((s) => s.theme);
  const bins = useMemo(() => histogram(stats.counts, stats.lsd || 1, center), [count, stats, center]);
  const mode = bins.reduce((b, x) => (x.kind === 'in' && x.count > b.count ? x : b), { value: center, count: -1 }).value;
  const { exp, text } = fmtStable(mode, unit, digits), div = 10 ** exp, shown = text.slice(text.lastIndexOf(' ') + 1);
  const dp = Math.max(0, Math.round(-Math.log10((stats.lsd || 1) / div)));
  const opts = useMemo(() => ({ ...histOpts((v) => (v / div).toFixed(dp), shown), legend: legendIn(legend) }), [div, dp, shown, theme, legend]);
  return <>
    <Plot opts={opts} data={histData(bins)} className="h-64" />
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
