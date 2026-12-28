// A power supply's measured voltages or currents over time (../supplyRec.ts), with Clear and CSV (Siglent SPD, VirtualBench).
import { Download, Trash2 } from 'lucide-react';
import { useMemo, useRef, useState } from 'react';
import uPlot from 'uplot';
import { download } from '../download';
import { t } from '../i18n';
import { axis, legendIn, legendValue, Plot } from '../Plot';
import { decimate } from '../recording';
import { useDev } from '../store';
import type { SupplyRec } from '../supplyRec';
import { colors } from '../theme';
import { Btn, Panel, Seg, useNow } from '../ui';
import { METER_STEPS } from './meterTrend';

type Kind = 'v' | 'i';
const WINDOWS = [{ id: 60, label: '1m' }, { id: 600, label: '10m' }, { id: 3600, label: '1h' }, { id: 0, label: '' }];
const ALL = -1;

type Props = {
  rec: SupplyRec; count: number; file: string; empty: string;
  labels: readonly string[]; fmt: Record<Kind, (x: number) => string>; // kept the same object: another one draws the plot anew
  least: Record<Kind, number>; // the axis is never narrower: a steady output is not drawn as noise
  pick?: boolean; // one output alone may be shown: for outputs whose levels are far apart
};

export function SupplyTrend({ rec, count, file, empty, labels, fmt, least, pick }: Props) {
  const [kind, setKind] = useState<Kind>('v'), [win, setWin] = useState(60), [one, setOne] = useState(ALL);
  const theme = useDev((s) => s.theme), legend = useRef<HTMLDivElement>(null), span = least[kind];
  const now = useNow(), { first, last } = rec.v[0], x1 = Math.max(now, last ?? 0), x0 = win ? x1 - win : Math.min(first ?? Infinity, x1 - 10);
  const shown = useMemo(() => labels.flatMap((_, k) => (one === ALL || one === k ? [k] : [])), [labels, one]);
  const data = useMemo(() => uPlot.join(shown.map((k) => { const { t, v } = decimate(rec[kind][k], x0, x1); return [t, v] as uPlot.AlignedData; })), [rec, kind, shown, count, x0, x1]);
  const opts = useMemo((): Omit<uPlot.Options, 'width' | 'height'> => {
    const c = colors();
    return {
      legend: legendIn(legend),
      cursor: { y: false, drag: { x: false } },
      scales: { x: { time: true, auto: false }, y: { range: (_u, lo, hi) => (lo === null || hi === null ? [0, 1] : uPlot.rangeNum(Math.min(lo, (lo + hi - span) / 2), Math.max(hi, (lo + hi + span) / 2), 0.1, true)) } },
      axes: [{ ...axis(), space: 70 }, { ...axis(), size: 72, values: (_u, ticks) => ticks.map(fmt[kind]) }],
      series: [{}, ...shown.map((k): uPlot.Series => ({ label: labels[k], value: legendValue(fmt[kind]), stroke: c.ch[k], width: 1.5, paths: METER_STEPS, points: { show: false } }))],
    };
  }, [kind, theme, fmt, labels, shown, span]);
  const save = () => download(`${file}-${Date.now()}.csv`, new Blob([rec.csvRows().join('\n'), '\n'], { type: 'text/csv' }));
  return (
    <Panel title={t('Trend')} right={
      <div className="flex flex-wrap items-center justify-end gap-1.5">
        <div ref={legend} className="head-legend pointer-events-none font-mono text-xs" />
        {pick && <Seg size="xs" value={one} options={[{ id: ALL, label: t('All') }, ...labels.map((label, id) => ({ id, label }))]} onChange={setOne} />}
        <Seg size="xs" value={kind} options={[{ id: 'v', label: t('Voltage') }, { id: 'i', label: t('Current') }]} onChange={setKind} />
        <Seg size="xs" value={win} options={WINDOWS.map((w) => ({ ...w, label: w.label || t('all') }))} onChange={setWin} />
        <Btn onClick={() => rec.clear()} disabled={!count}><Trash2 size={13} /> {t('Clear')}</Btn>
        <Btn onClick={save} disabled={!count}><Download size={13} /> CSV</Btn>
      </div>
    }>
      <div className="relative">
        <Plot opts={opts} data={data} x={[x0, x1]} className="h-56" />
        {!count && <p className="pointer-events-none absolute inset-0 flex items-center justify-center text-sm text-muted">{empty}</p>}
      </div>
      {rec.full && <p className="mt-2 text-xs text-amber">{t('The recording is full: save the CSV, then Clear.')}</p>}
    </Panel>
  );
}
