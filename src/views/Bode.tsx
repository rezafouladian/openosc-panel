// The ZOYI's Bode workspaces (Sweep here, Impedance in BodeImpedance.tsx) on the shared view in BodeKit.tsx: the
// meter's sweep state, sine ceiling, timing and the io sweep.
import { useMemo, type ReactNode } from 'react';
import { bodeEta, bodeMaxHz } from '../device';
import { fmtHz } from '../format';
import { bodeResults, type BodePt } from '../bodeMath';
import * as io from '../io';
import { N_, t } from '../i18n';
import { useDev } from '../store';
import { bodeCsv, BodeLayout, continuous, Results, sweepSpec, SweepWiring, type BodeCtl, type ChartSpec } from './BodeKit';

export function Bode() {
  const points = useDev((s) => s.bode.points);
  const pts = useMemo(() => continuous(points), [points]);
  const res = useMemo(() => bodeResults(pts), [pts]);
  const spec = useMemo(() => sweepSpec(pts, res, t('Gain CH2/CH1')), [pts, res]);
  return (
    <BodeView spec={spec} onExport={() => exportCsv(pts)} wiring={<SweepWiring />}
      results={(planned) => <Results pts={pts} res={res} planned={planned} />} limits={SWEEP_LIMITS} />
  );
}

// The meter's side of the shared view: its sweep, its sine ceiling (same as io.bodeSweep's), its timing.
function useZoyiBode(): { ctl: BodeCtl; sineLine: string } {
  const sweep = useDev((s) => s.bode), patch = useDev((s) => s.patch), set = useDev((s) => s.set);
  const model = useDev((s) => s.model), via = useDev((s) => s.via), tone = useDev((s) => s.tone);
  const amp = useDev((s) => s.gen.amp), fw = useDev((s) => s.idn?.fw), cursors = useDev((s) => s.bodeCursors);
  const sineMax = bodeMaxHz(model, amp, fw);
  return {
    ctl: {
      sweep, set: (p) => patch('bode', p), sineMax, eta: (plan) => bodeEta(plan, model, via, tone),
      run: () => void io.bodeSweep(), stop: io.bodeStop, cursors, setCursors: (bodeCursors) => set({ bodeCursors }),
    },
    sineLine: model === 'ZT706S' ? t('Sine, up to {top} at {amp} V.', { top: fmtHz(sineMax, true), amp: amp.toFixed(1) }) : t('Sine, up to {top}.', { top: fmtHz(sineMax, true) }),
  };
}

// Both ZOYI workspaces: the shared layout with the meter's ceiling first in the limits, and its Remote note.
// `limits`: N_() texts, translated here. `field`: a workspace's own setting (Impedance's R).
export function BodeView({ spec, results, limits, wiring, field, onExport }: {
  spec: ChartSpec; results: (planned: number) => ReactNode; limits: string[]; wiring: ReactNode; field?: ReactNode; onExport: () => void;
}) {
  const { ctl, sineLine } = useZoyiBode();
  return (
    <BodeLayout ctl={ctl} spec={spec} results={results} limits={[sineLine, ...limits.map((l) => t(l))]} wiring={wiring} field={field}
      footer={t("The device's own Bode analyzer can't run in Remote; this sweep drives the generator and scope from the browser.")} onExport={onExport} />
  );
}

// Measured on a ZT703S (0.21.14) with both probes on the generator and on an RC low-pass.
const SWEEP_LIMITS = [
  N_('About ±0.5 dB and ±1° down to −40 dB; the device\'s Scope calibration → Gain → Match to other channel improves it.'),
  N_('AC coupled: no DC gain. 1 Hz takes about 20 s per point.'),
  N_('Margins assume CH2/CH1 is an open-loop gain: meaningless for a filter.'),
  N_('A narrow peak can fall between points: raise points / decade.'),
];

const exportCsv = (pts: BodePt[]) => io.downloadCsv('bode', [bodeCsv(pts)]);
