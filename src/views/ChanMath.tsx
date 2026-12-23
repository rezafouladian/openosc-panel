// MATH of two of a scope's channels (VirtualBench, Tektronix, Siglent; frame.ts chMath), worked out in the browser: +, −
// or × of a choice of sources, with the ZOYI's scale and ÷ R (ScopeMath.tsx). The panels give their settings and how
// to change them.
import { Sigma } from 'lucide-react';
import { mathScaleNear, type ChMath } from '../frame';
import { t } from '../i18n';
import { Refusal, Row, SegOrSelect, Select } from '../ui';
import { Fold } from './ScopeCapture';
import { MATH_COLOR, MathScale, ohm, PerR, scaleText } from './ScopeMath';

type ChOp = Exclude<ChMath['op'], 'OFF'>;
const SYMBOL: Record<ChOp, string> = { ADD: '+', SUB: '−', MUL: '×' };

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

type Srcs = Pick<ChMath, 'a' | 'b'>;
const opLabel = (op: ChOp, m: Srcs) => `CH${m.a + 1}${SYMBOL[op]}CH${m.b + 1}`;
const opText = (m: ChMath, op: ChOp, r: number) => `${opLabel(op, m)}${m.perR ? ` ÷${ohm(r)}` : ''}`;
// Where a new operation, source, ÷ R or R starts its scale: the step nearest the first source's V/div (both's product
// for ×), ÷ R when on.
const start = (api: ChanMathApi, m: Srcs, op: ChOp, perR: boolean, r = api.r()): Pick<ChMath, 'scale' | 'offsetDiv'> => {
  const a = api.vdiv(m.a);
  return { offsetDiv: 0, scale: mathScaleNear((op === 'MUL' ? a * api.vdiv(m.b) : a) / (perR ? r : 1)) };
};

export const chanMathLabel = (m: ChMath, r: number) => (m.op === 'OFF' ? '' : `M ${opText(m, m.op, r)} ${scaleText(m)}/div`);
// What keeps MATH from showing: a source that is off.
export function chanMathMissing(m: ChMath, on: (i: number) => boolean): string | null {
  if (m.op === 'OFF') return null;
  const off = [m.a, m.b].filter((i, k, all) => all.indexOf(i) === k && !on(i));
  return off.length ? t('MATH needs {ch} on.', { ch: off.map((i) => `CH${i + 1}`).join(' and ') }) : null;
}

// The toolbar's operation pick; hint: each operation's title.
export function ChanMathPick({ m, api, hint }: { m: ChMath; api: ChanMathApi; hint: (op: string) => string }) {
  const choose = (op: ChMath['op']) => { if (op !== m.op) api.set(op === 'OFF' ? { op } : { op, ...start(api, m, op, m.perR) }); };
  return (
    <span className="flex items-center gap-1.5 text-xs text-muted" title={m.op === 'OFF' ? undefined : hint(opLabel(m.op, m))}>
      <Sigma size={13} aria-label="MATH" />
      <SegOrSelect<ChMath['op']> label="MATH" value={m.op} onChange={choose} options={[
        { id: 'OFF', label: t('Off'), title: t('No MATH trace') },
        ...(['ADD', 'SUB', 'MUL'] as const).map((id) => ({ id, label: SYMBOL[id], title: hint(opLabel(id, m)) })),
      ]} />
    </span>
  );
}

export function ChanMathFold({ m, r, n, missing, api, open, onToggle }: {
  m: ChMath; r: number; n: number; missing: string | null; api: ChanMathApi; open: boolean; onToggle: () => void;
}) {
  if (m.op === 'OFF') return null;
  const op = m.op, sources = Array.from({ length: n }, (_, i) => ({ id: i, label: `CH${i + 1}` }));
  const source = (k: 'a' | 'b') => (v: number) => api.set({ [k]: v, ...start(api, { ...m, [k]: v }, op, m.perR) });
  return (
    <Fold title="MATH" color={MATH_COLOR} summary={`${opText(m, op, r)} · ${scaleText(m)}/div · ${m.offsetDiv.toFixed(2)} div`} open={open} onToggle={onToggle}>
      <div className="space-y-3">
        <Row label={t('Sources')}>
          <span className="flex items-center gap-1.5 text-xs">
            <Select label={t('First source')} value={m.a} options={sources} onChange={source('a')} />
            <span className="text-muted">{SYMBOL[op]}</span>
            <Select label={t('Second source')} value={m.b} options={sources} onChange={source('b')} />
          </span>
        </Row>
        <Refusal text={missing} />
        <MathScale m={m} set={(p) => api.set(p as Partial<ChMath>)} />
        <PerR m={m} r={r} set={(p) => api.set(p as Partial<ChMath>)} start={(perR) => start(api, m, op, perR)}
          setR={(v) => api.setR(v, m.perR ? { ...m, ...start(api, m, op, true, v) } : undefined)} />
      </div>
    </Fold>
  );
}
