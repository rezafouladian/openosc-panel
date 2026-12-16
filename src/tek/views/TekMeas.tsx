// The Tektronix scope's readouts (views/MeasPanel.tsx), as the VirtualBench's: CH1–CH4 and MATH, from the samples read (io measureTraces), in
// the browser (the scope's own MEASUrement system is not used).
import { useCallback } from 'react';
import type { MeasKey } from '../../meas';
import { CH_COLOR } from '../../ui';
import { MeasureButton, PickDialog, PickedRows } from '../../views/MeasPanel';
import type { MeasSrc } from '../../views/ScopeMeas';
import { scopeData } from '../io';
import { MATH_KEY } from '../model';
import { mathUnit } from '../../frame';
import { MATH_COLOR } from '../../views/ScopeMath';
import { useTek } from '../store';

// Four channels and MATH, 18 readouts each: more than fit, so as many as the VirtualBench's.
const TEK_MEAS_MAX = 24;
// Phase and delay are CH2–CH4 against CH1: none for CH1 or MATH.
const has = (src: MeasSrc, k: MeasKey) => (k !== 'phase' && k !== 'delay') || (src.id > 0 && src.id < MATH_KEY);

// CH1–CH4 (as many as the model has) and MATH, each on when it has a trace.
function useSources(): MeasSrc[] {
  const ch = useTek((s) => s.scope.ch), n = useTek((s) => s.info?.channels ?? 4), m = useTek((s) => s.math);
  useTek((s) => s.frameSeq + s.mathSeq);
  return [
    ...ch.slice(0, n).map((c, i) => ({ id: i, name: `CH${i + 1}`, color: CH_COLOR[i], on: c.on && scopeData.meas.has(i) })),
    { id: MATH_KEY, name: 'M', color: MATH_COLOR, on: scopeData.math !== null, unit: mathUnit(m.op, m.perR) },
  ];
}

export function TekMeasRows() {
  const srcs = useSources(), picks = useTek((s) => s.measPicks);
  return <PickedRows srcs={srcs} meas={scopeData.meas} picks={picks} stats={scopeData.stats} />;
}

export const TekMeasureButton = () => <MeasureButton onClick={() => useTek.getState().set({ measPicking: true })} />;

// Over the plot while open (TekScope.tsx).
export function TekMeasPicker() {
  const open = useTek((s) => s.measPicking), picks = useTek((s) => s.measPicks), srcs = useSources();
  const close = useCallback(() => useTek.getState().set({ measPicking: false }), []);
  if (!open) return null;
  return <PickDialog srcs={srcs} meas={scopeData.meas} picks={picks} max={TEK_MEAS_MAX} has={has}
    onPicks={(measPicks) => useTek.getState().set({ measPicks })} onClose={close} />;
}
