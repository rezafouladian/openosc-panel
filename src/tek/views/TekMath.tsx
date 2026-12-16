// The Tektronix scope's MATH, the panel's own: two of CH1–CH4 added, subtracted or multiplied, ÷ R if wanted, worked
// out in the browser from the traces read (io measureTraces); the shared controls (views/ChanMath.tsx). The scope's own
// MATH (MATH:DEFine, FFT, advanced expressions) is not used.
import { t } from '../../i18n';
import { ChanMathFold, chanMathLabel, chanMathMissing, ChanMathPick, chanMathApi } from '../../views/ChanMath';
import { useTek, type TekState } from '../store';

const get = useTek.getState;
const api = chanMathApi(get, (s, i) => s.scope.ch[i].scale);

export const tekMathLabel = (s: Pick<TekState, 'math' | 'mathR'>) => chanMathLabel(s.math, s.mathR);
export const tekMathMissing = (s: Pick<TekState, 'math' | 'scope'>) => chanMathMissing(s.math, (i) => !!s.scope.ch[i]?.on);

export function TekMathPick() {
  return <ChanMathPick m={useTek((s) => s.math)} api={api}
    hint={(op) => t('{op}, worked out in the browser: each channel is its own acquisition, so a stable triggered signal (or Single).', { op })} />;
}

export function TekMathFold({ open, onToggle }: { open: boolean; onToggle: () => void }) {
  const m = useTek((s) => s.math), r = useTek((s) => s.mathR), n = useTek((s) => s.info?.channels ?? 4), missing = useTek(tekMathMissing);
  return <ChanMathFold m={m} r={r} n={n} missing={missing} api={api} open={open} onToggle={onToggle} />;
}
