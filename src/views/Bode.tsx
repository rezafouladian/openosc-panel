// The ZOYI's Bode workspaces (Sweep here, Impedance in BodeImpedance.tsx) on the shared view in BodeKit.tsx: the
// meter's sweep state, sine ceiling, timing and the io sweep, the exports and the references R1/R2 (BodeRefs.tsx).
import { FileSpreadsheet, ImageDown } from 'lucide-react';
import { useMemo, type ReactNode } from 'react';
import { bodeResults, normalise, type BodePt } from '../bodeMath';
import type { BodeKey, RefPt } from '../bodeRefs';
import { fmtHz } from '../format';
import * as io from '../io';
import { N_, t } from '../i18n';
import { useDev, type BodeRan } from '../store';
import { colors } from '../theme';
import { BodeLayout, continuous, cursorParts, sweepSpec, SweepWiring, type BodeCtl, type ChartNow, type ChartSpec } from './BodeKit';
import { clock, DASH_NAME, refLine, RefsMenu, type RefLine } from './BodeRefs';
import { cellText, sweepCells, sweepCsv, type Cell } from './bodeText';
import { ExportMenu, type ExportItem } from './exports';
import { savePng, type PngRow } from './png';
import { bodeSineMax, bodeSineText, bodeTime, useDevice } from './screens';

const asBode = (pts: RefPt[]): BodePt[] => pts.map((p) => ({ f: p.f, db: p.v, ph: p.ph }));
const asRef = (pts: BodePt[]): RefPt[] => pts.map((p) => ({ f: p.f, v: p.db, ph: p.ph }));

// Normalised to R1/R2: the live result and the other ref minus it; results, cursors and exports follow, the Points
// tile keeps the measured count.
export function Bode() {
  const points = useDev((s) => s.bode.points), ran = useDev((s) => s.bode.ran.points), restored = useDev((s) => s.bodeRestored.points);
  const slots = useDev((s) => s.bodeSaved.refs.points), norm = useDev((s) => s.bodeNorm);
  const nref = norm === null ? null : slots[norm];
  const raw = useMemo(() => continuous(points), [points]);
  const pts = useMemo(() => (nref ? continuous(normalise(raw, nref.pts)) : raw), [raw, nref]);
  const res = useMemo(() => bodeResults(pts), [pts]);
  const tag = [nref && t('normalised to R{n}', { n: norm! + 1 }), restored && t('from {time}', { time: clock(restored) })].filter(Boolean).join(' · ');
  const spec = useMemo(() => sweepSpec(pts, res, t('Gain CH2/CH1'), tag), [pts, res, tag]);
  const lines = useMemo(() => ([0, 1] as const).flatMap((i) => {
    const r = slots[i];
    return !r || i === norm ? [] : [refLine(r, i, nref ? asRef(continuous(normalise(asBode(r.pts), nref.pts))) : r.pts)];
  }), [slots, norm, nref]);
  const keep = useMemo(() => (raw.length ? asRef(raw) : null), [raw]);
  const stem = nref ? `bode-norm-R${norm! + 1}` : 'bode';
  return (
    <BodeView spec={spec} exports={{ stem, ran, csv: () => io.downloadCsv(stem, [sweepCsv(pts)]), cells: (planned) => sweepCells(res, points.length, planned) }}
      compare={{ wk: 'points', keep, lines, norm: true }} wiring={<SweepWiring />} limits={SWEEP_LIMITS} />
  );
}

// A workspace's exports: the CSV, the file name stem (the PNG's too), its result tiles as cells (on screen and in the
// PNG), the plan its result was swept with and an optional setting the PNG names (Impedance's R).
type BodeExports = { stem: string; csv: () => void; cells: (planned: number) => Cell[]; ran?: BodeRan; note?: string };
// The workspace's refs: which slots (`wk`), the live result as a ref for Keep, the lines drawn, normalise offered.
type BodeCompare = { wk: BodeKey; keep: RefPt[] | null; lines: RefLine[]; norm?: boolean };
type ExportFmt = 'csv' | 'png';
const EXPORTS: ExportItem<ExportFmt>[] = [
  { fmt: 'csv', Icon: FileSpreadsheet, label: 'CSV', hint: N_('Measured points, for a spreadsheet') },
  { fmt: 'png', Icon: ImageDown, label: 'PNG', hint: N_('Chart as shown, with the settings and results') },
];

// The meter's side of the shared view: its sweep, its sine ceiling (same as io.bodeSweep's), its timing.
function useZoyiBode(): { ctl: BodeCtl; sineLine: string } {
  const sweep = useDev((s) => s.bode), patch = useDev((s) => s.patch), set = useDev((s) => s.set);
  const dev = useDevice(), via = useDev((s) => s.via), amp = useDev((s) => s.gen.amp), cursors = useDev((s) => s.bodeCursors);
  return {
    ctl: {
      sweep, set: (p) => patch('bode', p), sineMax: bodeSineMax(dev, amp), eta: (plan) => bodeTime(dev, plan, via),
      run: () => void io.bodeSweep(), stop: io.bodeStop, cursors, setCursors: (bodeCursors) => set({ bodeCursors }),
    },
    sineLine: bodeSineText(dev, amp),
  };
}

// The chart as on screen, then the range and plan, the series in their colours, the tiles and the cursor readout.
function saveChart({ plot, cur }: ChartNow, spec: ChartSpec, exports: BodeExports, lines: RefLine[], cells: Cell[]) {
  const u = plot.current;
  if (!u) return;
  const c = colors(), f = spec.data[0];
  // The plan the shown result was swept with, not the settings now; without one (none recorded), what was measured.
  const r = exports.ran ?? { start: f[0], stop: f[f.length - 1], n: f.length, ppd: null };
  const rows: PngRow[] = [
    { parts: [`${t(spec.title)}${spec.tag ? ` · ${spec.tag}` : ''}`, `${fmtHz(r.start, true)} – ${fmtHz(r.stop, true)}`, r.ppd ? t('{n} points / decade', { n: r.ppd }) : t('{n} points', { n: r.n }), ...(exports.note ? [exports.note] : [])], sep: ' · ', color: c.muted },
    ...spec.series().map((s) => ({ parts: [String(s.label)], sep: ' ', color: String(s.stroke) })),
    { parts: cells.map(cellText), sep: '   ', color: c.axis },
  ];
  if (lines.length) rows.push({ parts: lines.map((l) => `R${l.i + 1} (${t(DASH_NAME[l.i])}) · ${l.source}`), sep: '   ', color: c.muted });
  if (useDev.getState().bodeCursors && f.length) rows.push({ parts: cursorParts(spec, cur.current).map(([k, v]) => `${k} ${v}`), sep: '   ', color: c.accent });
  savePng([u.ctx.canvas], rows, c.plot, `${exports.stem}-${Date.now()}.png`);
}

// Both ZOYI workspaces: the shared layout with the meter's ceiling first in the limits, the exports and references,
// and its Remote note. `limits`: N_() texts, translated here. `field`: a workspace's own setting (Impedance's R);
// `below`: its lines under the tiles.
export function BodeView({ spec, exports, compare, limits, wiring, field, below }: {
  spec: ChartSpec; exports: BodeExports; compare: BodeCompare; limits: string[]; wiring: ReactNode; field?: ReactNode; below?: ReactNode;
}) {
  const { ctl, sineLine } = useZoyiBode();
  return (
    <BodeLayout ctl={ctl} spec={spec} cells={exports.cells} ran={exports.ran?.n} lines={compare.lines} limits={[sineLine, ...limits.map((l) => t(l))]}
      wiring={wiring} field={field} below={below}
      footer={t("The device's own Bode analyzer can't run in Remote; this sweep drives the generator and scope from the browser.")}
      actions={(chart, cells) => <>
        <ExportMenu id="bode-export" title={t('Save the points or the chart')} wide disabled={!spec.data[0].length || ctl.sweep.running}
          items={EXPORTS.map((e) => ({ ...e, hint: t(e.hint) }))}
          onExport={(fmt) => (fmt === 'csv' ? exports.csv() : saveChart(chart, spec, exports, compare.lines, cells))} />
        <RefsMenu wk={compare.wk} keep={compare.keep} norm={compare.norm} />
      </>} />
  );
}

// Measured on a ZT703S (0.21.14) with both probes on the generator and on an RC low-pass.
const SWEEP_LIMITS = [
  N_('About ±0.5 dB and ±1° down to −40 dB; the device\'s Scope calibration → Gain → Match to other channel improves it.'),
  N_('AC coupled: no DC gain. 1 Hz takes about 20 s per point.'),
  N_('Margins assume CH2/CH1 is an open-loop gain: meaningless for a filter.'),
  N_('A narrow peak can fall between points: raise points / decade.'),
];
