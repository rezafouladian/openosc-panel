// The measured voltage or current of both channels over time (io's recording), with Clear and CSV.
import { Download, Trash2 } from 'lucide-react';
import { useMemo, useRef, useState } from 'react';
import uPlot from 'uplot';
import { t } from '../../i18n';
import { axis, legendIn, legendValue, Plot } from '../../Plot';
import { decimate } from '../../recording';
import { useDev } from '../../store';
import { colors } from '../../theme';
import { Btn, Panel, Seg, useNow } from '../../ui';
import { METER_STEPS } from '../../views/meterTrend';
import * as spd from '../io';
import { useSpd } from '../store';
import { useFormat } from './useFormat';

type Kind = 'v' | 'i';
const WINDOWS = [{ id: 60, label: '1m' }, { id: 600, label: '10m' }, { id: 3600, label: '1h' }, { id: 0, label: '' }];

export function SpdTrend() {
  const [kind, setKind] = useState<Kind>('v'), [win, setWin] = useState(60);
  const count = useSpd((s) => s.count), theme = useDev((s) => s.theme), { volt, amp, dp } = useFormat();
  const legend = useRef<HTMLDivElement>(null), recs = spd.trend[kind];
  const now = useNow(), first = recs[0].first, x1 = Math.max(now, recs[0].last ?? 0), x0 = win ? x1 - win : Math.min(first ?? Infinity, x1 - 10);
  const data = useMemo(() => uPlot.join(recs.map((r) => { const { t, v } = decimate(r, x0, x1); return [t, v] as uPlot.AlignedData; })), [recs, count, x0, x1]);
  const opts = useMemo((): Omit<uPlot.Options, 'width' | 'height'> => {
    const fmt = kind === 'v' ? volt : amp, c = colors(), least = kind === 'v' ? 0.2 : 0.05; // never narrower: a steady output is not drawn as noise
    return {
      legend: legendIn(legend),
      cursor: { y: false, drag: { x: false } },
      scales: { x: { time: true, auto: false }, y: { range: (_u, lo, hi) => (lo === null || hi === null ? [0, 1] : uPlot.rangeNum(Math.min(lo, (lo + hi - least) / 2), Math.max(hi, (lo + hi + least) / 2), 0.1, true)) } },
      axes: [{ ...axis(), space: 70 }, { ...axis(), size: 72, values: (_u, ticks) => ticks.map(fmt) }],
      series: [{}, ...[0, 1].map((k): uPlot.Series => ({ label: `CH${k + 1}`, value: legendValue(fmt), stroke: c.ch[k], width: 1.5, paths: METER_STEPS, points: { show: false } }))],
    };
  }, [kind, theme, dp]);
  return (
    <Panel title={t('Trend')} right={
      <div className="flex flex-wrap items-center justify-end gap-1.5">
        <div ref={legend} className="head-legend pointer-events-none font-mono text-xs" />
        <Seg size="xs" value={kind} options={[{ id: 'v', label: t('Voltage') }, { id: 'i', label: t('Current') }]} onChange={setKind} />
        <Seg size="xs" value={win} options={WINDOWS.map((w) => ({ ...w, label: w.label || t('all') }))} onChange={setWin} />
        <Btn onClick={spd.clearTrend} disabled={!count}><Trash2 size={13} /> {t('Clear')}</Btn>
        <Btn onClick={spd.exportCsv} disabled={!count}><Download size={13} /> CSV</Btn>
      </div>
    }>
      <div className="relative">
        <Plot opts={opts} data={data} x={[x0, x1]} className="h-56" />
        {!count && <p className="pointer-events-none absolute inset-0 flex items-center justify-center text-sm text-muted">{t('Recorded while CH1 or CH2 is on')}</p>}
      </div>
      {spd.recFull() && <p className="mt-2 text-xs text-amber">{t('The recording is full: save the CSV, then Clear.')}</p>}
    </Panel>
  );
}
