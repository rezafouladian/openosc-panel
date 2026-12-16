// MATH of two of a scope's channels (VirtualBench, Tektronix; frame.ts chMath), worked out in the browser: the ZOYI's
// controls (ScopeMath.tsx) with a choice of sources. The panels give their settings and how to change them.
import type { ChMath, MathOp } from '../frame';
import { t } from '../i18n';
import { Refusal, Row, Select } from '../ui';
import { Fold } from './ScopeCapture';
import { chooseOp, MATH_COLOR, mathLabel, MathOpPick, MathSettings, mathStartFor, opText, scaleText } from './ScopeMath';

// The panel's: MATH and its ÷ R now, and the channels' V/div (where a new operation starts its scale).
type ChanMathApi = {
  math: () => ChMath; r: () => number; vdiv: (i: number) => number;
  set: (p: Partial<ChMath>) => void; setR: (r: number, math?: ChMath) => void;
};
// For a panel's store holding `math` and `mathR`; vdiv: a channel's V/div there.
type MathStore = { math: ChMath; mathR: number; set: (p: { math?: ChMath; mathR?: number }) => void };
export const chanMathApi = <S extends MathStore>(get: () => S, vdiv: (s: S, i: number) => number): ChanMathApi => ({
  math: () => get().math, r: () => get().mathR, vdiv: (i) => vdiv(get(), i),
  set: (p) => get().set({ math: { ...get().math, ...p } }),
  setR: (mathR, math) => get().set({ mathR, ...(math && { math }) }),
});

const names = (m: Pick<ChMath, 'a' | 'b'>): [string, string] => [`CH${m.a + 1}`, `CH${m.b + 1}`];
// Where a new operation, source, ÷ R or R starts its scale: by the sources' V/div.
const start = (api: ChanMathApi, m: Pick<ChMath, 'a' | 'b'>, op: MathOp, perR: boolean, r = api.r()) => mathStartFor(op, perR, r, api.vdiv(m.a), api.vdiv(m.b));

export const chanMathLabel = (m: ChMath, r: number) => mathLabel(m, r, 'M', names(m));
// What keeps MATH from showing: a source that is off.
export function chanMathMissing(m: ChMath, on: (i: number) => boolean): string | null {
  if (m.op === 'OFF') return null;
  const off = [m.a, m.b].filter((i, k, all) => all.indexOf(i) === k && !on(i));
  return off.length ? t('MATH needs {ch} on.', { ch: off.map((i) => `CH${i + 1}`).join(' and ') }) : null;
}

export function ChanMathPick({ m, api, hint }: { m: ChMath; api: ChanMathApi; hint: (op: string) => string }) {
  const choose = (op: ChMath['op']) => { const p = chooseOp(m, op, (o, perR) => start(api, m, o, perR)); if (p) api.set(p); };
  return <MathOpPick op={m.op} onChoose={choose} names={names(m)} hint={hint} />;
}

export function ChanMathFold({ m, r, n, missing, api, open, onToggle }: {
  m: ChMath; r: number; n: number; missing: string | null; api: ChanMathApi; open: boolean; onToggle: () => void;
}) {
  if (m.op === 'OFF') return null;
  const op = m.op, sources = Array.from({ length: n }, (_, i) => ({ id: i, label: `CH${i + 1}` }));
  const source = (k: 'a' | 'b') => (v: number) => api.set({ [k]: v, ...start(api, { ...m, [k]: v }, op, m.perR) });
  return (
    <Fold title="MATH" color={MATH_COLOR} summary={`${opText(m, r, names(m))} · ${scaleText(m)}/div · ${m.offsetDiv.toFixed(2)} div`} open={open} onToggle={onToggle}>
      <MathSettings m={m} r={r} set={api.set} start={(perR) => start(api, m, op, perR)}
        setR={(v) => api.setR(v, m.perR ? { ...m, ...start(api, m, op, true, v) } : undefined)}>
        <Row label={t('Sources')}>
          <span className="flex items-center gap-1.5 text-xs">
            <Select label={t('First source')} value={m.a} options={sources} onChange={source('a')} />
            <span className="text-muted">{op === 'ADD' ? '+' : op === 'SUB' ? '−' : '×'}</span>
            <Select label={t('Second source')} value={m.b} options={sources} onChange={source('b')} />
          </span>
        </Row>
        <Refusal text={missing} />
      </MathSettings>
    </Fold>
  );
}
