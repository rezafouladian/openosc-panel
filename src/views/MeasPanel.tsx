// The readouts under a scope's plot, for the panels that measure in the browser (VirtualBench, Tektronix): the chosen
// ones a row each with their statistics, and the picker with every readout of every source. Picks are
// `${source id}:${readout}` (meas.ts MEAS_KEYS), kept in the picker's order. The ZOYI's own table is ScopeMeas.tsx.
import { ListChecks, RotateCcw } from 'lucide-react';
import { MEAS_KEYS, type Meas, type MeasKey, type MeasStat } from '../meas';
import { N_, t } from '../i18n';
import { Btn } from '../ui';
import { coarseWidth, MeasPickDialog, MeasRows, type MarkFocus, type MeasRow, type MeasSrc } from './ScopeMeas';
import { MEAS_GROUPS } from './screens';

type Readouts = { srcs: MeasSrc[]; meas: Map<number, Meas>; picks: string[] };
const pickOf = (src: MeasSrc, k: MeasKey) => `${src.id}:${k}`;
const valueOf = (meas: Map<number, Meas>) => (src: MeasSrc, k: MeasKey) => meas.get(src.id)?.[k] ?? NaN;

export function PickedRows({ srcs, meas, picks, stats, focus }: Readouts & { stats: Map<string, MeasStat>; focus: MarkFocus }) {
  const value = valueOf(meas);
  const rows = picks.flatMap((p): MeasRow[] => {
    const [id, k] = p.split(':') as [string, MeasKey], src = srcs.find((x) => x.id === +id);
    if (!src?.on) return [];
    const v = value(src, k), coarse = coarseWidth(k, v, meas.get(src.id)?.pt ?? NaN);
    return [{ src, k, v, st: stats.get(p), approx: coarse !== null, ...(coarse ? { hint: coarse } : {}) }];
  });
  if (!rows.length) return <p className="text-xs text-muted">{srcs.some((x) => x.on) ? t('No readout chosen for a channel that is on: pick some with Measure.') : t('No channel on screen.')}</p>;
  return <div className="overflow-x-auto"><MeasRows rows={rows} focus={focus} /></div>;
}

export function MeasureButton({ onClick }: { onClick: () => void }) {
  return <Btn onClick={onClick} title={t('Choose the readouts shown here (all of them, with their current values)')}><ListChecks size={13} /> {t('Measure')}</Btn>;
}

// A source the ADC clipped in this capture (CH1, M…): its levels stay out of the statistics (meas.ts addMeas).
export function ClipNote({ name }: { name: string }) {
  return <p className="mb-1.5 text-xs text-danger"><b>{name} {t('CLIP')}</b>{t(': the ADC clipped. Levels, rise time, pulse widths, phase and delay read wrong and stay out of the statistics.')}</p>;
}

export function ResetStatsButton({ onClick }: { onClick: () => void }) {
  return <Btn onClick={onClick} title={t('Restart min, max, mean, σ and n (a setting change does it too)')}><RotateCcw size={13} /> {t('Reset stats')}</Btn>;
}

// Over the plot while open: the trace stays in view around it. has: whether a source has a readout (phase and delay
// are against CH1).
export function PickDialog({ srcs, meas, picks, max, has, onPicks, onClose }: Readouts & {
  max: number; has: (src: MeasSrc, k: MeasKey) => boolean; onPicks: (picks: string[]) => void; onClose: () => void;
}) {
  const toggle = (src: MeasSrc, k: MeasKey) => {
    const p = pickOf(src, k), next = picks.includes(p) ? picks.filter((x) => x !== p) : [...picks, p];
    // In the picker's order: source by source, readouts as listed.
    onPicks(srcs.flatMap((s) => MEAS_KEYS.map((key) => pickOf(s, key))).filter((x) => next.includes(x)));
  };
  const groups = (src: MeasSrc) => MEAS_GROUPS.map((g) => ({ l: g.kinds.some((k) => k === 'phase') ? N_('Against CH1') : g.l, tiles: MEAS_KEYS.filter((k) => (g.kinds as readonly string[]).includes(k) && has(src, k)).map((k) => ({ k })) })).filter((g) => g.tiles.length);
  return <MeasPickDialog srcs={srcs} groups={groups} count={picks.length} max={max} onClose={onClose} toggle={toggle}
    picked={(src, k) => picks.includes(pickOf(src, k))} value={valueOf(meas)} />;
}
