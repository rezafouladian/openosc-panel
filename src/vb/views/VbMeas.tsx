// The VirtualBench scope's readouts (views/MeasPanel.tsx), as the ZOYI's: CH1–CH4 and MATH, all from the capture's
// samples in the browser.
import { useCallback } from 'react';
import { mathUnit } from '../../frame';
import type { MeasKey } from '../../meas';
import { CH_COLOR } from '../../ui';
import { MeasureButton, PickDialog, PickedRows } from '../../views/MeasPanel';
import { MATH_COLOR } from '../../views/ScopeMath';
import type { MeasSrc } from '../../views/ScopeMeas';
import * as vb from '../io';
import { useVb } from '../store';

// More than the ZOYI's 8: four channels and MATH (a source that is off keeps its picks, which count).
const VB_MEAS_MAX = 24;
// Phase and delay are CH2–CH4 against CH1: none for CH1 or MATH.
const has = (src: MeasSrc, k: MeasKey) => (k !== 'phase' && k !== 'delay') || (src.id > 0 && src.id < vb.MATH_KEY);

// CH1–CH4 (as many as the model has) and MATH, each on when it has a trace.
function useSources(): MeasSrc[] {
  const ch = useVb((s) => s.scope.ch), n = useVb((s) => s.info?.channels ?? 4), m = useVb((s) => s.math);
  useVb((s) => s.frameSeq + s.mathSeq);
  return [
    ...ch.slice(0, n).map((c, i) => ({ id: i, name: `CH${i + 1}`, color: CH_COLOR[i], on: c.on && vb.scopeData.meas.has(i) })),
    { id: vb.MATH_KEY, name: 'M', color: MATH_COLOR, on: vb.scopeData.math !== null, unit: mathUnit(m.op, m.perR) },
  ];
}

export function VbMeasRows() {
  const srcs = useSources(), picks = useVb((s) => s.measPicks);
  return <PickedRows srcs={srcs} meas={vb.scopeData.meas} picks={picks} stats={vb.scopeData.stats} />;
}

export const VbMeasureButton = () => <MeasureButton onClick={() => useVb.getState().set({ measPicking: true })} />;

// Over the plot while open (VbScope.tsx): the trace stays in view around it.
export function VbMeasPicker() {
  const open = useVb((s) => s.measPicking), picks = useVb((s) => s.measPicks), srcs = useSources();
  const close = useCallback(() => useVb.getState().set({ measPicking: false }), []);
  if (!open) return null;
  return <PickDialog srcs={srcs} meas={vb.scopeData.meas} picks={picks} max={VB_MEAS_MAX} has={has}
    onPicks={(measPicks) => useVb.getState().set({ measPicks })} onClose={close} />;
}
