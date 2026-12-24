// A Bode workspace with its exports and references, for the ZOYI (Bode.tsx, BodeImpedance.tsx) and the VirtualBench
// (vb/views/VbBode.tsx): the shared layout of BodeKit.tsx, the Export menu (CSV, or the chart as PNG), the references
// R1/R2 (BodeRefs.tsx), and the Sweep workspace's chart from its result.
import { FileSpreadsheet, ImageDown } from 'lucide-react';
import { useMemo, type ReactNode } from 'react';
import { bodeResults, normalise, type BodePt } from '../bodeMath';
import type { BodeKey, RefPt } from '../bodeRefs';
import { download } from '../download';
import { fmtHz } from '../format';
import { N_, t } from '../i18n';
import type { BodeRan } from '../store';
import { colors } from '../theme';
import { BodeLayout, continuous, cursorParts, sweepSpec, type BodeCtl, type ChartNow, type ChartSpec } from './BodeKit';
import { clock, DASH_NAME, refLine, RefsMenu, type RefLine, type RefsCtl } from './BodeRefs';
import { cellText, sweepCells, sweepCsv, type Cell } from './bodeText';
import { ExportMenu, type ExportItem } from './exports';
import { savePng, type PngRow } from './png';

const asBode = (pts: RefPt[]): BodePt[] => pts.map((p) => ({ f: p.f, db: p.v, ph: p.ph }));
const asRef = (pts: BodePt[]): RefPt[] => pts.map((p) => ({ f: p.f, v: p.db, ph: p.ph }));

// A workspace's exports: the CSV's text, the file name stem (the PNG's too), its result tiles as cells (on screen and
// in the PNG), the plan its result was swept with and an optional setting the PNG names (Impedance's R).
type BodeExports = { stem: string; csv: () => string; cells: (planned: number) => Cell[]; ran?: BodeRan | null; note?: string };
// The workspace's refs: which slots (`wk`), the live result as a ref for Keep, the lines drawn, normalise offered.
type BodeCompare = { wk: BodeKey; keep: RefPt[] | null; lines: RefLine[]; norm?: boolean };
type ExportFmt = 'csv' | 'png';
const EXPORTS: ExportItem<ExportFmt>[] = [
  { fmt: 'csv', Icon: FileSpreadsheet, label: 'CSV', hint: N_('Measured points, for a spreadsheet') },
  { fmt: 'png', Icon: ImageDown, label: 'PNG', hint: N_('Chart as shown, with the settings and results') },
];

// The Sweep workspace of a gain/phase result. Normalised to R1/R2: the live result and the other ref minus it;
// results, cursors and exports follow, the Points tile keeps the measured count. `gain`: the gain series' label,
// translated; `file`: the exports' name.
export function useSweepView(o: { points: BodePt[]; ran?: BodeRan | null; refs: RefsCtl; gain: string; file: string }): { spec: ChartSpec; exports: BodeExports; compare: BodeCompare } {
  const { points, ran, gain, file } = o, { norm } = o.refs, slots = o.refs.saved.refs.points, restored = o.refs.restored.points;
  const nref = norm === null ? null : slots[norm];
  const raw = useMemo(() => continuous(points), [points]);
  const pts = useMemo(() => (nref ? continuous(normalise(raw, nref.pts)) : raw), [raw, nref]);
  const res = useMemo(() => bodeResults(pts), [pts]);
  const tag = [nref && t('normalised to R{n}', { n: norm! + 1 }), restored && t('from {time}', { time: clock(restored) })].filter(Boolean).join(' · ');
  const spec = useMemo(() => sweepSpec(pts, res, gain, tag), [pts, res, gain, tag]);
  const lines = useMemo(() => ([0, 1] as const).flatMap((i) => {
    const r = slots[i];
    return !r || i === norm ? [] : [refLine(r, i, nref ? asRef(continuous(normalise(asBode(r.pts), nref.pts))) : r.pts)];
  }), [slots, norm, nref]);
  const keep = useMemo(() => (raw.length ? asRef(raw) : null), [raw]);
  return {
    spec,
    exports: { stem: nref ? `${file}-norm-R${norm! + 1}` : file, ran, csv: () => sweepCsv(pts), cells: (planned) => sweepCells(res, points.length, planned) },
    compare: { wk: 'points', keep, lines, norm: true },
  };
}

// The chart as on screen, then the range and plan, the series in their colours, the tiles and the cursor readout.
function saveChart({ plot, cur }: ChartNow, cursors: boolean, spec: ChartSpec, exports: BodeExports, lines: RefLine[], cells: Cell[]) {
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
  if (cursors && f.length) rows.push({ parts: cursorParts(spec, cur.current).map(([k, v]) => `${k} ${v}`), sep: '   ', color: c.accent });
  savePng([u.ctx.canvas], rows, c.plot, `${exports.stem}-${Date.now()}.png`);
}

// `limits`: translated lines (the instrument's sine ceiling first). `field`: a workspace's own setting (Impedance's
// R); `below`: its lines under the tiles.
export function BodeView({ ctl, refs, spec, exports, compare, ...rest }: {
  ctl: BodeCtl; refs: RefsCtl; spec: ChartSpec; exports: BodeExports; compare: BodeCompare;
  limits: string[]; wiring: ReactNode; field?: ReactNode; below?: ReactNode; footer?: string;
}) {
  const saveCsv = () => download(`${exports.stem}-${Date.now()}.csv`, new Blob([exports.csv()], { type: 'text/csv' }));
  return (
    <BodeLayout {...rest} ctl={ctl} spec={spec} cells={exports.cells} ran={exports.ran?.n} lines={compare.lines}
      actions={(chart, cells) => <>
        <ExportMenu id="bode-export" title={t('Save the points or the chart')} wide disabled={!spec.data[0].length || ctl.sweep.running}
          items={EXPORTS.map((e) => ({ ...e, hint: t(e.hint) }))}
          onExport={(fmt) => (fmt === 'csv' ? saveCsv() : saveChart(chart, ctl.cursors, spec, exports, compare.lines, cells))} />
        <RefsMenu refs={refs} running={ctl.sweep.running} wk={compare.wk} keep={compare.keep} norm={compare.norm} />
      </>} />
  );
}
