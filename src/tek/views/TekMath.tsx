// The Tektronix scope's MATH, the panel's own: of CH1–CH4, worked out in the browser from the traces read (io
// measureTraces); the shared controls (views/ChanMath.tsx). The scope's own
// MATH (MATH:DEFine, FFT, advanced expressions) is not used.
import { ChanMathFold, chanMathLabel, chanMathMissing, ChanMathPick, chanMathApi } from '../../views/ChanMath';
import { useTek, type TekState } from '../store';

const get = useTek.getState;
const api = chanMathApi(get, (s) => ({ tdiv: s.scope.zoom.on ? s.scope.zoom.scale : s.scope.tdiv, ch: s.scope.ch.map((c) => ({ on: c.on, vdiv: c.scale })) }));

export const tekMathLabel = (s: Pick<TekState, 'math' | 'mathR'>) => chanMathLabel(s.math, s.mathR);
export const tekMathMissing = (s: Pick<TekState, 'math' | 'scope'>) => chanMathMissing(s.math, (i) => !!s.scope.ch[i]?.on);

export function TekMathPick() {
  return <ChanMathPick m={useTek((s) => s.math)} r={useTek((s) => s.mathR)} api={api} apart />;
}

export function TekMathFold({ open, onToggle }: { open: boolean; onToggle: () => void }) {
  const m = useTek((s) => s.math), r = useTek((s) => s.mathR), n = useTek((s) => s.info?.channels ?? 4), missing = useTek(tekMathMissing);
  return <ChanMathFold m={m} r={r} n={n} missing={missing} api={api} open={open} onToggle={onToggle} />;
}
