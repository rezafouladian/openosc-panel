// The VirtualBench scope's MATH, a trace of its own from CH1–CH4 (view-only; io/scope.ts works it out): the shared
// controls (views/ChanMath.tsx).
import { ChanMathFold, chanMathLabel, chanMathMissing, ChanMathPick, chanMathApi } from '../../views/ChanMath';
import { useVb, type VbState } from '../store';

const get = useVb.getState;
export const vbMath = chanMathApi(get, (s) => s.scope);

export const vbMathLabel = (s: Pick<VbState, 'math' | 'mathR' | 'units'>) => chanMathLabel(s.math, s.mathR, s.units);
export const mathMissing = (s: Pick<VbState, 'math' | 'scope' | 'units'>) => chanMathMissing(s.math, (i) => !!s.scope.ch[i]?.on, s.units);

export function VbMathPick() {
  return <ChanMathPick m={useVb((s) => s.math)} r={useVb((s) => s.mathR)} u={useVb((s) => s.units)} api={vbMath} />;
}

export function VbMathFold({ open, onToggle }: { open: boolean; onToggle: () => void }) {
  const m = useVb((s) => s.math), r = useVb((s) => s.mathR), n = useVb((s) => s.info?.channels ?? 4), missing = useVb(mathMissing);
  return <ChanMathFold m={m} r={r} n={n} u={useVb((s) => s.units)} missing={missing} api={vbMath} open={open} onToggle={onToggle} />;
}
