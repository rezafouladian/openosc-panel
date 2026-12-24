// The ZOYI's Bode workspaces (Sweep here, Impedance in BodeImpedance.tsx) on the shared view (BodeView.tsx): the
// meter's sweep state, sine ceiling, timing and the io sweep.
import type { ComponentProps } from 'react';
import { bodeKept } from '../bodeSaved';
import * as io from '../io';
import { N_, t } from '../i18n';
import { useDev } from '../store';
import { SweepWiring, type BodeCtl } from './BodeKit';
import type { RefsCtl } from './BodeRefs';
import { BodeView, useSweepView } from './BodeView';
import { bodeSineMax, bodeSineText, bodeTime, useDevice } from './screens';

export function Bode() {
  const points = useDev((s) => s.bode.points), ran = useDev((s) => s.bode.ran.points);
  const view = useSweepView({ points, ran, refs: useZoyiRefs(), gain: t('Gain CH2/CH1'), file: 'bode' });
  return <ZoyiBodeView {...view} wiring={<SweepWiring />} limits={SWEEP_LIMITS} />;
}

function useZoyiRefs(): RefsCtl {
  return { saved: useDev((s) => s.bodeSaved), norm: useDev((s) => s.bodeNorm), restored: useDev((s) => s.bodeRestored), keeper: bodeKept };
}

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

// Both ZOYI workspaces: the shared view with the meter's ceiling first in the limits, and its Remote note.
// `limits`: N_() texts, translated here.
export function ZoyiBodeView({ limits, ...view }: Omit<ComponentProps<typeof BodeView>, 'ctl' | 'refs' | 'footer'>) {
  const { ctl, sineLine } = useZoyiBode();
  return (
    <BodeView {...view} ctl={ctl} refs={useZoyiRefs()} limits={[sineLine, ...limits.map((l) => t(l))]}
      footer={t("The device's own Bode analyzer can't run in Remote; this sweep drives the generator and scope from the browser.")} />
  );
}

// Measured on a ZT703S (0.21.14) with both probes on the generator and on an RC low-pass.
const SWEEP_LIMITS = [
  N_('About ±0.5 dB and ±1° down to −40 dB; the device\'s Scope calibration → Gain → Match to other channel improves it.'),
  N_('AC coupled: no DC gain. 1 Hz takes about 20 s per point.'),
  N_('Margins assume CH2/CH1 is an open-loop gain: meaningless for a filter.'),
  N_('A narrow peak can fall between points: raise points / decade.'),
];
