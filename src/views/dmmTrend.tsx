// The multimeter's trend panel parts shared by the ZOYI's (views/Dmm.tsx) and the VirtualBench's (vb/views/VbDmm.tsx):
// the panel and its Line / Histogram switch, the line's manual Y range, gap ticks and notes, and the distribution view: one bar per display
// count of the recorded readings (stats.ts histogram), centred on the most common, with the readings beyond ±100 counts
// collected in amber edge bars.
import { clsx } from 'clsx';
import { useMemo, useRef, useState, type ReactNode, type RefObject } from 'react';
import uPlot from 'uplot';
import { fmtStable } from '../format';
import { N_, t } from '../i18n';
import { axis, legendIn, legendValue, Plot } from '../Plot';
import { histogram, spanAtLeast, stdDev, type DmmStats } from '../stats';
import { useDev } from '../store';
import { colors } from '../theme';
import { Panel, Seg, Stat, Toggle } from '../ui';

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

// The trend panel: Trend (line, with its time window, seconds, 0 all) or Distribution; the chart's legend in its header.
export function TrendPanel({ kind, setKind, win, setWin, legend, children }: {
  kind: TrendKind; setKind: (k: TrendKind) => void; win: number; setWin: (w: number) => void;
  legend: React.RefObject<HTMLDivElement | null>; children: React.ReactNode;
}) {
  return (
    <Panel
      title={kind === 'line' ? t('Trend') : t('Distribution')}
      right={
        <div className="flex flex-wrap items-center justify-end gap-1.5">
          {/* One trace: clicking the legend must not hide it. */}
          <div ref={legend} className="head-legend dmm-legend pointer-events-none font-mono text-xs" />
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

// A note in the middle of an empty chart: what fills it.
export function ChartNote({ text }: { text: string }) {
  return (
    <div className="pointer-events-none absolute inset-0 z-10 flex items-center justify-center pr-3 pb-6 pl-18">
      <p className="rounded-md border border-border bg-panel px-3 py-2 text-center text-sm text-muted">{text}</p>
    </div>
  );
}
