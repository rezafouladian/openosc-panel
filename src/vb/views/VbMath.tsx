// The VirtualBench scope's MATH: two of CH1–CH4 added, subtracted or multiplied, ÷ R if wanted, as a trace of its
// own (view-only; io/scope.ts works it out): the shared controls (views/ChanMath.tsx).
import { t } from '../../i18n';
import { ChanMathFold, chanMathLabel, chanMathMissing, ChanMathPick, chanMathApi } from '../../views/ChanMath';
import { useVb, type VbState } from '../store';

const get = useVb.getState;
const api = chanMathApi(get, (s, i) => s.scope.ch[i].vdiv);

export const vbMathLabel = (s: Pick<VbState, 'math' | 'mathR'>) => chanMathLabel(s.math, s.mathR);
export const mathMissing = (s: Pick<VbState, 'math' | 'scope'>) => chanMathMissing(s.math, (i) => !!s.scope.ch[i]?.on);

export function VbMathPick() {
  return <ChanMathPick m={useVb((s) => s.math)} api={api} hint={(op) => t('{op}, worked out in the browser from the capture.', { op })} />;
}

export function VbMathFold({ open, onToggle }: { open: boolean; onToggle: () => void }) {
  const m = useVb((s) => s.math), r = useVb((s) => s.mathR), n = useVb((s) => s.info?.channels ?? 4), missing = useVb(mathMissing);
  return <ChanMathFold m={m} r={r} n={n} missing={missing} api={api} open={open} onToggle={onToggle} />;
}
