// The Bode view's parts that know no instrument: the sweep settings panel, the gain/phase chart with its A/B
// cursors and references, the result tiles, the wiring sketch. An instrument's view (the ZOYI's Bode.tsx, the
// VirtualBench's VbBode.tsx, both through BodeView.tsx) gives them its sweep state and actions through `BodeCtl`; the
// maths is bodeMath.ts, the plan bodeSweepPlan (device.ts).
import { Loader2, Play, Square } from 'lucide-react';
import { clsx } from 'clsx';
import { useEffect, useMemo, useReducer, useRef, useState, type ReactNode, type RefObject } from 'react';
import uPlot from 'uplot';
import { BODE_COUNTS, BODE_PPD, BODE_STARTS, bodeRangeError, bodeSlow, bodeSweepPlan } from '../device';
import { fmtHz, parseHz } from '../format';
import { unwrapPhase, wrap180, type BodePt, type BodeResults } from '../bodeMath';
import { spanAtLeast } from '../stats';
import { N_, t } from '../i18n';
import { axis, bindPair, drawMarks, legendIn, legendValue, Plot, type Mark } from '../Plot';
import { useDev, type Theme } from '../store';
import { colors } from '../theme';
import { Btn, Panel, Refusal, Row, Seg, Select, SIDE, SiField, SPLIT, Stat, useNow } from '../ui';
import { drawRefs, RefChips, widenScales, type RefLine } from './BodeRefs';
import type { Cell } from './bodeText';

// What the chart shows: y scales, axes and series (built when the theme or cursors change), the data (x first), the
// dotted marks (f0/f1/f2, a resonance) and a cursor's readout text. Sweep's is sweepSpec, Impedance's in
// BodeImpedance.tsx. vScale: the value's y scale (the references' too); tag: what else the title says.
export type ChartSpec = {
  id: string; title: string; tag?: string; vScale: string; scales: uPlot.Scales; axes: () => uPlot.Axis[]; series: () => uPlot.Series[];
  data: uPlot.AlignedData; marks: { f: number | null | undefined; label: string }[];
  point: (i: number) => string; delta?: (a: number, b: number) => string;
  hover?: string; // set: with cursors off, a line under the chart reads `point` of the hovered point, else this
};

// A sweep's settings (what the plan is built from) and its progress, as an instrument's store keeps them.
type SweepSettings = { start: number; stop: number; custom: boolean; ppd: number; count: number };
type SweepState = SweepSettings & { running: boolean; stopping: boolean; progress: number; at: number | null };

// What the shared view needs of an instrument: its sweep, where Stop may go (the generator's sine ceiling), how long
// a plan takes, and how to run and stop one. `cursors`: the chart's A/B lines, kept in the instrument's store.
export type BodeCtl = {
  sweep: SweepState; set: (p: Partial<SweepSettings>) => void;
  sineMax: number; eta: (plan: number[]) => number;
  run: () => void; stop: () => void;
  cursors: boolean; setCursors: (on: boolean) => void;
};

// The chart as it is on screen: its plot (null: none) and the cursors' points, for a workspace's PNG.
export type ChartNow = { plot: RefObject<uPlot | null>; cur: RefObject<Cur> };
const NO_REFS: RefLine[] = [];

// The layout every Bode workspace shares: chart, results, the sweep settings, limits and wiring. `cells`: the result
// tiles, given the planned point count: `ran`'s (the plan the result was swept with), else the one set now. `lines`:
// the references drawn. `limits`: translated lines (the instrument's sine ceiling first). `field`: a workspace's own
// setting under the sweep's (Impedance's R); `below`: its lines under the tiles. `actions`: under Run (exports,
// references). `footer`: a note under the panels.
export function BodeLayout({ ctl, spec, cells: cellsOf, ran, lines = NO_REFS, limits, wiring, field, below, footer, actions }: {
  ctl: BodeCtl; spec: ChartSpec; cells: (planned: number) => Cell[]; ran?: number; lines?: RefLine[]; limits: string[]; wiring: ReactNode;
  field?: ReactNode; below?: ReactNode; footer?: string; actions: (chart: ChartNow, cells: Cell[]) => ReactNode;
}) {
  const { sweep: b, set, sineMax } = ctl;
  const { start, stop, custom, ppd, count } = b;
  const plan = useMemo(() => bodeSweepPlan({ start, stop, custom, ppd, count }, sineMax), [start, stop, custom, ppd, count, sineMax]);
  const plot = useRef<uPlot | null>(null); // set by ResponseChart while its chart exists
  const cur = useRef<Cur>({ a: 0, b: Math.max(0, spec.data[0].length - 1), drag: null }); // A first, B last
  const cells = cellsOf(ran ?? plan.length);

  const startOpts = BODE_STARTS.map((f) => ({ id: f, label: fmtHz(f, true) }));
  const stopOpts = stopList(sineMax);
  const [note, setNote] = useState<string | null>(null);
  // Checked live too: the ceiling can move under a custom Stop (on the ZT706S a higher amplitude lowers it).
  const rangeError = bodeRangeError(b.start, Math.min(b.stop, sineMax));

  // A typed end that would break the range is refused (the field shows the old value again); a Stop
  // over the ceiling is capped to it.
  const commitEnd = (end: 'start' | 'stop', text: string) => {
    const typed = parseHz(text);
    if (typed === null) return setNote(t('"{text}" is not a frequency: try 25, 2.5k or 150 kHz.', { text: text.trim() }));
    const f = end === 'stop' ? Math.min(typed, sineMax) : typed;
    const next = { start: b.start, stop: b.stop, [end]: f };
    const bad = bodeRangeError(next.start, Math.min(next.stop, sineMax));
    setNote(bad ?? (f < typed ? t('Stop is limited to {max}, the sine ceiling.', { max: fmtHz(sineMax) }) : null));
    if (!bad) set({ [end]: f });
  };
  // Back to presets: the preset at or under Start and the stop at or over Stop, so the span only widens.
  const pickRange = (custom: boolean) => {
    setNote(null);
    if (custom) return set({ custom });
    const start = startOpts.findLast((o) => o.id <= b.start)?.id ?? startOpts[0].id;
    set({ custom, start, stop: stopOpts.find((o) => o.id >= b.stop)?.id ?? sineMax });
  };

  return (
    <div className={`${SPLIT} @[77rem]/main:grid-cols-[1fr_320px]`}>
      <div className="min-w-0 space-y-4">
        <ResponseChart spec={spec} ctl={ctl} lines={lines} plot={plot} cur={cur} />
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          {cells.map((c) => <Stat key={c.label} label={c.label} value={c.value} tone={c.tone} />)}
        </div>
        {below}
      </div>

      <aside className={`space-y-4 ${SIDE}`}>
        <Panel title={t("Sweep")}>
          <div className="space-y-3">
            {/* A sweep runs the plan it started with: Stop it to change the plan. */}
            <fieldset disabled={b.running} className="space-y-3 disabled:opacity-40">
              <Row label={t('Range')}><Seg size="xs" value={b.custom ? 'CUSTOM' : 'PRESET'} options={[{ id: 'PRESET', label: t('Presets') }, { id: 'CUSTOM', label: t('Custom') }]} onChange={(v) => pickRange(v === 'CUSTOM')} /></Row>
              {b.custom ? (
                <>
                  <Row label={t("Start")}><SiField label={t("Start frequency")} value={b.start} fmt={fmtHz} onCommit={(t) => commitEnd('start', t)} className={FIELD} /></Row>
                  <Row label={t("Stop")}><SiField label={t("Stop frequency")} value={b.stop} fmt={fmtHz} onCommit={(t) => commitEnd('stop', t)} className={FIELD} /></Row>
                </>
              ) : (
                <>
                  <Row label={t('Start')}><Select label={t('Start frequency')} value={b.start} options={startOpts} onChange={(start) => set({ start })} /></Row>
                  <Row label={t('Stop')}><Select label={t('Stop frequency')} value={b.stop} options={stopOpts} onChange={(stop) => set({ stop })} /></Row>
                </>
              )}
              <Refusal text={note ?? rangeError} />
              {b.custom
                ? <Row label={t("Points")}><Select label={t("Points in the range")} value={b.count} options={BODE_COUNTS.map((n) => ({ id: n, label: String(n) }))} onChange={(count) => set({ count })} /></Row>
                : <Row label={t("Points / decade")}><Select label={t("Points per decade")} value={b.ppd} options={BODE_PPD.map((n) => ({ id: n, label: String(n) }))} onChange={(ppd) => set({ ppd })} /></Row>}
              {field}
            </fieldset>
            <Row label={t('Est. time')}><span className="font-mono">~{etaText(ctl.eta(plan))}</span></Row>
            <RunButton ctl={ctl} blocked={rangeError !== null} />
            {actions({ plot, cur }, cells)}
          </div>
        </Panel>

        <Panel title={t('Accuracy and limits')}>
          <ul className="list-disc space-y-1 pl-4 text-[11px] text-muted">
            {limits.map((line) => <li key={line}>{line}</li>)}
          </ul>
        </Panel>

        <Panel title={t("Wiring")}>{wiring}</Panel>

        {footer && <p className="px-1 text-[11px] text-muted">{footer}</p>}
      </aside>
    </div>
  );
}

export const FIELD = 'w-28 rounded-md border border-border bg-canvas px-2 py-1 text-right font-mono text-xs tabular-nums outline-none focus:border-accent';

// Generator → DUT, the input channel on the DUT's input and the output channel on its output. The names are the
// instrument's (the ZOYI's GEN, CH1, CH2).
export function SweepWiring({ gen = 'GEN', inp = 'CH1', out = 'CH2' }: { gen?: string; inp?: string; out?: string }) {
  return (
    <svg viewBox="0 0 280 120" className="w-full text-muted" fill="none" stroke="currentColor" strokeWidth="1.5">
      <rect x="8" y="42" width="56" height="36" rx="4" />
      <text x="36" y="64" textAnchor="middle" fill="currentColor" stroke="none" fontSize="11">{gen}</text>
      <rect x="130" y="42" width="56" height="36" rx="4" className="stroke-accent" />
      <text x="158" y="64" textAnchor="middle" className="fill-accent" stroke="none" fontSize="11">DUT</text>
      <path d="M64 60 H130" />
      <path d="M96 60 V20 H244" className="stroke-ch1" />
      <path d="M186 60 H244" className="stroke-ch2" />
      <circle cx="96" cy="60" r="3" fill="currentColor" />
      <text x="250" y="24" className="fill-ch1" stroke="none" fontSize="11">{inp}</text>
      <text x="250" y="64" className="fill-ch2" stroke="none" fontSize="11">{out}</text>
      <text x="8" y="108" fill="currentColor" stroke="none" fontSize="10">{t('{inp} = DUT input · {out} = DUT output', { inp, out })}</text>
    </svg>
  );
}

// Stopping takes a moment: the point in progress ends, then the generator and scope are restored.
function RunButton({ ctl, blocked }: { ctl: BodeCtl; blocked: boolean }) {
  const { running, stopping } = ctl.sweep;
  if (!running) return <Btn tone="accent" className="w-full py-2" disabled={blocked} onClick={ctl.run}><Play size={13} /> {t('Run sweep')}</Btn>;
  return (
    <Btn tone="danger" className="w-full py-2" disabled={stopping} onClick={ctl.stop}>
      <Square size={13} /> {stopping ? t('Stopping…') : t('Stop sweep')}
    </Btn>
  );
}

// A/B cursor lines as point indices (a line keeps its point as the sweep appends), clamped when read.
type Cur = { a: number; b: number; drag: 'a' | 'b' | null };
const at = (i: number, n: number) => Math.min(i, n - 1);
// uPlot's posToIdx snaps a dragged line to the nearest measured point.
const bindIdx = (u: uPlot, cur: Cur, moved: () => void) =>
  bindPair(u, cur, (k) => u.valToPos(u.data[0][at(cur[k], u.data[0].length)], 'x'), (k, x) => { cur[k] = u.posToIdx(x); }, moved);

// The x window of the plot just destroyed. A theme change rebuilds the plot for its colours, so only
// that rebuild takes a drag-zoom over; toggling the cursors still starts from the full range.
type Zoom = { theme: Theme; min?: number; max?: number };
function restoreZoom(u: uPlot, z: Zoom | null, theme: Theme) {
  if (z && z.theme !== theme && z.min != null && z.max != null) u.setScale('x', { min: z.min, max: z.max });
}

// The gain/phase chart. uPlot's live legend sits in the panel header: the hovered point's values.
// f0/f1/f2 tags and the A/B lines are painted by uPlot's draw hook; A/B are dragged on uPlot's overlay.
function ResponseChart({ spec, ctl, lines, plot, cur }: { spec: ChartSpec; ctl: BodeCtl; lines: RefLine[] } & ChartNow) {
  const legend = useRef<HTMLDivElement>(null);
  const { cursors, setCursors, sweep } = ctl;
  const theme = useDev((s) => s.theme); // the app's theme, whichever instrument
  const zoom = useRef<Zoom | null>(null);
  const n = spec.data[0].length;
  const marks = useRef(spec.marks); // read by the draw hook, so new results need no plot rebuild
  const onMove = useRef(() => {}); // the readout re-renders on a drag (set by CursorReadout)
  const hover = useRef<HTMLDivElement>(null), latest = useRef(spec); // hover text: written by uPlot, no React render
  useEffect(() => { latest.current = spec; }, [spec]);
  useEffect(() => { marks.current = spec.marks; plot.current?.redraw(false); }, [spec.marks]);
  const refs = useRef(lines); // read by the draw hook and the y ranges: new refs rescale without a plot rebuild
  useEffect(() => { refs.current = lines; const u = plot.current; if (u) u.setData(u.data); }, [lines]);
  const toggle = (on: boolean) => {
    cur.current = { a: 0, b: Math.max(0, n - 1), drag: null };
    setCursors(on);
  };
  const labels = spec.series().map((x) => x.label).join('\n'); // a new label (the channels picked, the language) rebuilds
  const opts = useMemo<Omit<uPlot.Options, 'width' | 'height'>>(() => ({
    legend: legendIn(legend),
    cursor: { y: false, drag: { x: !cursors } }, // with cursors on, a drag moves a line instead of zooming
    hooks: {
      ready: [(u) => { plot.current = u; restoreZoom(u, zoom.current, theme); if (cursors) bindIdx(u, cur.current, () => onMove.current()); }],
      draw: [(u) => drawRefs(u, refs.current, spec.vScale), (u) => drawMarks(u, [...marks.current.map((m) => ({ x: m.f, label: m.label })), ...cursorMarks(u, cursors ? cur.current : null)])],
      setCursor: [(u) => {
        const s = latest.current, i = u.cursor.idx;
        if (hover.current) hover.current.textContent = i == null ? (s.hover ?? '') : s.point(i);
      }],
      destroy: [(u) => { zoom.current = { theme, min: u.scales.x.min, max: u.scales.x.max }; plot.current = null; }],
    },
    scales: widenScales({ x: { time: false, distr: 3, log: 10 }, ...spec.scales }, spec.vScale, refs),
    axes: [{ ...axis(), values: (_u, t) => t.map((v) => (v == null ? '' : fmtHz(v, true))) }, ...spec.axes()],
    series: [{ label: 'f', value: legendValue(fmtHz) }, ...spec.series()],
  }), [cursors, theme, spec.id, labels]); // a spec's axes and series depend on the theme and their labels only
  const right = (
    <div className="flex flex-wrap items-center justify-end gap-3">
      <RefChips lines={lines} />
      <div ref={legend} className="head-legend font-mono text-xs" />
      <Seg size="xs" value={cursors ? 'ON' : 'OFF'} options={[{ id: 'OFF', label: t('No cursors') }, { id: 'ON', label: t('Cursors A B') }]} onChange={(v) => toggle(v === 'ON')} />
    </div>
  );
  const slow = sweep.running && sweep.at !== null && bodeSlow(sweep.at) ? sweep.at : null;
  return (
    <Panel title={spec.tag ? `${t(spec.title)} · ${spec.tag}` : t(spec.title)} right={right}>
      <Plot opts={opts} data={spec.data} className={clsx('h-[clamp(300px,52vh,620px)]', cursors && 'cursor-ew-resize')} />
      {cursors && <CursorReadout spec={spec} cur={cur} onMove={onMove} />}
      {!cursors && spec.hover && <div ref={hover} className="mt-2 font-mono text-xs tabular-nums text-muted">{spec.hover}</div>}
      {sweep.running && (
        <div className="mt-3 h-1 overflow-hidden rounded-full bg-surface">
          <div className="h-full bg-accent transition-all" style={{ width: `${sweep.progress * 100}%` }} />
        </div>
      )}
      {slow !== null && <SlowPoint key={slow} f={slow} eta={ctl.eta([slow])} />}
    </Panel>
  );
}

// A ≤ 10 Hz point takes seconds with nothing else on screen moving: the count shows the sweep is alive.
// Keyed on the frequency, so each point counts from 0.
function SlowPoint({ f, eta }: { f: number; eta: number }) {
  const now = useNow(), [t0] = useState(now);
  return (
    <p className="mt-2 flex items-center gap-1.5 text-xs text-muted">
      <Loader2 size={12} className="animate-spin" />
      {t('Measuring {f} · slow signal: {s} s of ~{eta}', { f: fmtHz(f, true), s: Math.floor(now - t0), eta: etaText(eta) })}
    </p>
  );
}

const cursorMarks = (u: uPlot, cur: Cur | null): Mark[] => {
  const f = u.data[0], n = f.length;
  return cur && n ? [{ x: f[at(cur.a, n)], label: 'A', solid: true }, { x: f[at(cur.b, n)], label: 'B', solid: true }] : [];
};

// A, B and, where the spec has one, B − A. Re-renders on a drag tick only.
function CursorReadout({ spec, cur, onMove }: { spec: ChartSpec; cur: RefObject<Cur>; onMove: RefObject<() => void> }) {
  const [, tick] = useReducer((n: number) => n + 1, 0);
  useEffect(() => { onMove.current = tick; }, [onMove]);
  if (!spec.data[0].length) return null;
  return (
    <div className="mt-2 flex flex-wrap gap-x-5 gap-y-1 font-mono text-xs tabular-nums">
      {cursorParts(spec, cur.current).map(([k, v]) => <span key={k}><b className={k === 'A' || k === 'B' ? 'text-accent' : 'text-muted'}>{k}</b> {v}</span>)}
    </div>
  );
}

// A, B and, where the spec has one, B − A: the readout under the chart and the PNG's cursor row. Needs a point.
export function cursorParts(spec: ChartSpec, cur: Cur): [string, string][] {
  const n = spec.data[0].length, a = at(cur.a, n), b = at(cur.b, n);
  const parts: [string, string][] = [['A', spec.point(a)], ['B', spec.point(b)]];
  if (spec.delta) parts.push(['Δ B−A', spec.delta(a, b)]);
  return parts;
}

const sign = (v: number) => (v < 0 ? '-' : '+');
const signed = (v: number) => `${sign(v)}${Math.abs(v).toFixed(1)}`;

// The phase half of both Bode charts (scale 'ph', right axis, dashed CH2 colour); spread into a spec.
export const PHASE = {
  scales: { ph: { range: (_u, mn, mx) => spanAtLeast(mn, mx, 90) } } satisfies uPlot.Scales,
  axis: (): uPlot.Axis => ({ ...axis(), scale: 'ph', side: 1, size: 48, grid: { show: false }, values: (_u, t) => t.map((v) => (v == null ? '' : `${v}°`)) }),
  series: (): uPlot.Series => ({ label: t('Phase'), scale: 'ph', stroke: colors().ch[1], width: 1.5, dash: [6, 4], points: { size: 3 }, value: legendValue((v) => `${v.toFixed(1)}°`) }),
};

// Gain and phase; f0/f1/f2 marked; the B − A difference is the meter's BodeDelta (phase difference wrapped).
// `gain`: the gain series' label, translated (the ZOYI's "Gain CH2/CH1").
export const sweepSpec = (pts: BodePt[], res: BodeResults, gain: string, tag = ''): ChartSpec => ({
  id: 'sweep', title: N_('Frequency response'), tag, vScale: 'db',
  scales: { db: { range: (_u, mn, mx) => spanAtLeast(mn, mx, 6) }, ...PHASE.scales },
  axes: () => [{ ...axis(), scale: 'db', size: 64, values: (_u, t) => t.map((v) => (v == null ? '' : `${v} dB`)) }, PHASE.axis()],
  series: () => [
    { label: gain, scale: 'db', stroke: colors().ch[0], width: 2, points: { size: 4 }, value: legendValue((v) => `${v.toFixed(2)} dB`) },
    PHASE.series(),
  ],
  data: [pts.map((p) => p.f), pts.map((p) => p.db), pts.map((p) => p.ph)],
  marks: [{ f: res.centre?.f, label: 'f0' }, { f: res.f1, label: 'f1' }, { f: res.f2, label: 'f2' }],
  point: (i) => `${fmtHz(pts[i].f, true)} · ${pts[i].db.toFixed(2)} dB · ${pts[i].ph.toFixed(1)}°`,
  delta: (i, j) => {
    const a = pts[i], b = pts[j], df = b.f - a.f;
    return `${sign(df)}${fmtHz(Math.abs(df), true)} · ${sign(b.db - a.db)}${Math.abs(b.db - a.db).toFixed(2)} dB · ${signed(wrap180(b.ph - a.ph))}°`;
  },
});

// Round stops below the sine ceiling, then the ceiling itself, so the highest frequency is selectable.
const stopList = (max: number) =>
  [...[1000, 10_000, 100_000, 300_000, 1e6, 3e6].filter((f) => f < max), max].map((f) => ({ id: f, label: f === max ? t('{f} (max)', { f: fmtHz(f, true) }) : fmtHz(f, true) }));

const etaText = (s: number) => (s < 90 ? `${Math.ceil(s)} s` : `${Math.ceil(s / 60)} min`);

// Phase continuous across points everywhere it's shown or exported (stored wrapped, as measured).
// Sorted by measured frequency first: the generator rounds each request to its timer (~0.02 % steps at
// 40 kHz on a ZT703S), so on a narrow custom span neighbours can swap or coincide, and uPlot needs x in order.
export function continuous(points: BodePt[]): BodePt[] {
  const sorted = points.toSorted((a, b) => a.f - b.f);
  const ph = unwrapPhase(sorted.map((p) => p.ph));
  return sorted.map((p, i) => ({ ...p, ph: ph[i] }));
}
