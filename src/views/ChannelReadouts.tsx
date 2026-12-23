// Browser measurements for four-channel scopes and their MATH trace.
import { useCallback } from 'react';
import type { Meas, MeasKey, MeasStat } from '../meas';
import { CH_COLOR } from '../ui';
import { MeasureButton, PickDialog, PickedRows } from './MeasPanel';
import type { MeasSrc } from './ScopeMeas';
import { MATH_KEY, type AnalysisState } from '../scopeAnalysis';
import { mathUnit, type Frame } from '../frame';
import { MATH_COLOR } from './ScopeMath';

// Four channels and MATH, 18 readouts each: more than fit, so as many as the VirtualBench's.
const MAX_PICKS = 24;
// Phase and delay are CH2–CH4 against CH1: none for CH1 or MATH.
const has = (src: MeasSrc, k: MeasKey) => (k !== 'phase' && k !== 'delay') || (src.id > 0 && src.id < MATH_KEY);

type State = AnalysisState & {
  scope: { ch: { on: boolean }[] }; info: { channels: number } | null; frameSeq: number;
  set: (p: Partial<AnalysisState>) => void;
};
type Data = { math: Frame | null; meas: Map<number, Meas>; stats: Map<string, MeasStat> };

export function channelReadouts<S extends State>(usePanel: <T>(select: (s: S) => T) => T, get: () => S, scopeData: Data) {
  // CH1–CH4 (as many as the model has) and MATH, each on when it has a trace.
  function useSources(): MeasSrc[] {
    const ch = usePanel((s) => s.scope.ch), n = usePanel((s) => s.info?.channels ?? 4), m = usePanel((s) => s.math);
    usePanel((s) => s.frameSeq + s.mathSeq);
    return [
      ...ch.slice(0, n).map((c, i) => ({ id: i, name: `CH${i + 1}`, color: CH_COLOR[i], on: c.on && scopeData.meas.has(i) })),
      { id: MATH_KEY, name: 'M', color: MATH_COLOR, on: scopeData.math !== null, unit: mathUnit(m.op, m.perR) },
    ];
  }

  function Rows() {
    const srcs = useSources(), picks = usePanel((s) => s.measPicks);
    return <PickedRows srcs={srcs} meas={scopeData.meas} picks={picks} stats={scopeData.stats} />;
  }

  const Button = () => <MeasureButton onClick={() => get().set({ measPicking: true })} />;

  // Over the plot while open.
  function Picker() {
    const open = usePanel((s) => s.measPicking), picks = usePanel((s) => s.measPicks), srcs = useSources();
    const close = useCallback(() => get().set({ measPicking: false }), []);
    if (!open) return null;
    return <PickDialog srcs={srcs} meas={scopeData.meas} picks={picks} max={MAX_PICKS} has={has}
      onPicks={(measPicks) => get().set({ measPicks })} onClose={close} />;
  }

  return { Rows, Button, Picker };
}
