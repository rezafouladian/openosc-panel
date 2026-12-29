// MATH of a scope's channels (VirtualBench, Tektronix, Siglent; frame.ts chMath), worked out in the browser: the ZOYI's
// operations (ScopeMath.tsx, whose menu and controls these are) on a choice of sources. The panels give their settings
// and how to change them.
import type { Unit } from '../device';
import { chAcOn, chMathUnit, chPerR, isPairOp, mathInputs, startScale, unlikeSum, type ChMath, type MathOp } from '../frame';
import { t } from '../i18n';
import { Refusal, Row, Select } from '../ui';
import { Fold } from './ScopeCapture';
import { MATH_COLOR, MathCoupling, MathMenu, MathPoints, MathScale, mathText, PAIR_SYMBOL, PerR, scaleText } from './ScopeMath';

// The panel's: MATH and its ÷ R now, and the channels and time/div (where a new operation starts its scale).
type Axes = { tdiv: number; ch: { on: boolean; vdiv: number }[] };
export type ChanMathApi = {
  math: () => ChMath; r: () => number; units: () => readonly Unit[]; axes: () => Axes;
  set: (p: Partial<ChMath>) => void; setR: (r: number, math?: ChMath) => void;
  setUnit: (ch: number, unit: Unit) => void; // a channel's type (views/ChannelType.tsx)
};
// For a panel's store holding `math` and `mathR`; axes: its time/div and channels.
type MathStore = { math: ChMath; mathR: number; units: Unit[]; set: (p: { math?: ChMath; mathR?: number; units?: Unit[] }) => void };
export const chanMathApi = <S extends MathStore>(get: () => S, axes: (s: S) => Axes): ChanMathApi => ({
  math: () => get().math, r: () => get().mathR, units: () => get().units, axes: () => axes(get()),
  set: (p) => get().set({ math: { ...get().math, ...p } }),
  setR: (mathR, math) => get().set({ mathR, ...(math && { math }) }),
  // The values stay, but for a ÷ R that starts or ends with it (volts only): MATH then starts its scale again.
  setUnit: (ch, unit) => {
    const { math: m, mathR, units: was } = get(), units = was.map((u, k) => (k === ch ? unit : u)), r = chPerR(m, units);
    get().set({ units, ...(r !== chPerR(m, was) && { math: { ...m, ...scaleOf(axes(get()), m, m.op, r ? mathR : 1) } }) });
  },
});

type Srcs = Pick<ChMath, 'a' | 'b'>;
// Where a new operation, source, ÷ R or R starts its scale.
export const chanMathStart = (api: ChanMathApi, { a, b }: Srcs, op: MathOp, perR: boolean, r = api.r()) =>
  scaleOf(api.axes(), { a, b }, op, chPerR({ op, a, b, perR }, api.units()) ? r : 1);
const scaleOf = ({ ch, tdiv }: Axes, { a, b }: Srcs, op: ChMath['op'], r: number) => startScale(op, ch[a].vdiv, ch[b].vdiv, tdiv, r);
// The sources of an operation picked: a one-channel one whose input is off takes the first channel on; two-channel after
// a one-channel one that left both the same: another second one, on if any is.
function sourcesFor(op: MathOp, m: ChMath, ch: Axes['ch']): Srcs {
  const first = (not: number) => ch.findIndex((c, i) => c.on && i !== not);
  if (!isPairOp(op)) return { a: ch[m.a].on ? m.a : Math.max(0, first(-1)), b: m.b };
  if ((m.op !== 'OFF' && isPairOp(m.op)) || m.a !== m.b) return { a: m.a, b: m.b };
  const b = first(m.a);
  return { a: m.a, b: b >= 0 ? b : m.a ? 0 : 1 };
}

type U = readonly Unit[]; // the channels', V or A
const textOf = (m: ChMath, r: number, u: U) => mathText({ ...m, perR: chPerR(m, u), ac: chAcOn(m, u) }, r);
export const chanMathLabel = (m: ChMath, r: number, u: U) => (m.op === 'OFF' ? '' : `M ${textOf(m, r, u)} ${scaleText(m.scale, chMathUnit(m, u))}/div`);
// What keeps MATH from showing: volts and amperes to add, or a source that is off.
export function chanMathMissing(m: ChMath, on: (i: number) => boolean, u: U): string | null {
  if (m.op === 'OFF') return null;
  if (unlikeSum(m, u)) return t("V and A can't be added");
  const off = mathInputs(m).filter((i, k, all) => all.indexOf(i) === k && !on(i));
  return off.length ? t('MATH needs {ch} on.', { ch: off.map((i) => `CH${i + 1}`).join(' and ') }) : null;
}

// The toolbar's operation pick. apart: the scope's channels are read an acquisition each, so an operation of two holds
// for a signal that repeats. other: the instrument's own MATH is none of the operations.
export function ChanMathPick({ m, r, u, api, apart, other }: { m: ChMath; r: number; u: U; api: ChanMathApi; apart?: boolean; other?: boolean }) {
  const choose = (op: ChMath['op']) => {
    if (op === m.op && !other) return;
    if (op === 'OFF') return api.set({ op });
    const srcs = sourcesFor(op, m, api.axes().ch);
    api.set({ op, ...srcs, ...chanMathStart(api, srcs, op, m.perR) });
  };
  const name = textOf(m, r, u);
  return <MathMenu op={m.op} other={other} srcs={m} name={name} choose={choose} title={m.op === 'OFF' ? t('A trace computed from the channels in the browser')
    : m.own ? t('{op}, worked out by the scope, of one acquisition.', { op: m.own.expr }) : apart && isPairOp(m.op) ? t('{op}, worked out in the browser: each channel is its own acquisition, so a stable triggered signal (or Single).', { op: name })
      : t('{op}, worked out in the browser from the capture.', { op: name })} />;
}

// engine: a choice of who works it out, with what is the instrument's own when it does (m.own).
export function ChanMathFold({ m, r, u, n, missing, api, engine, open, onToggle }: {
  m: ChMath; r: number; u: U; n: number; missing: string | null; api: ChanMathApi; engine?: React.ReactNode; open: boolean; onToggle: () => void;
}) {
  if (m.op === 'OFF') return null;
  const op = m.op, own = !!m.own, unit = chMathUnit(m, u), sources = Array.from({ length: n }, (_, i) => ({ id: i, label: `CH${i + 1}` }));
  const source = (k: 'a' | 'b') => (v: number) => api.set({ [k]: v, ...chanMathStart(api, { ...m, [k]: v }, op, m.perR) });
  const set = (p: Partial<ChMath>) => api.set(p);
  return (
    <Fold title="MATH" color={MATH_COLOR} summary={`${textOf(m, r, u)} · ${scaleText(m.scale, unit)}/div · ${m.offsetDiv.toFixed(2)} div`} open={open} onToggle={onToggle}>
      <div className="space-y-3">
        {engine}
        {own ? null : isPairOp(op) ? (
          <Row label={t('Sources')}>
            <span className="flex items-center gap-1.5 text-xs">
              <Select label={t('First source')} value={m.a} options={sources} onChange={source('a')} />
              <span className="text-muted">{PAIR_SYMBOL[op]}</span>
              <Select label={t('Second source')} value={m.b} options={sources} onChange={source('b')} />
            </span>
          </Row>
        ) : <Row label={t('Input')}><Select label={t('Input')} value={m.a} options={sources} onChange={source('a')} /></Row>}
        <Refusal text={missing} />
        {op === 'AVG' && !own && <MathPoints pts={m.pts} set={(pts) => set({ pts })} />}
        {!own && unit !== 'W' && <MathCoupling ac={m.ac} set={(ac) => set({ ac })} title={t('AC: the result less its mean on screen (an integral then stays level)')} />}
        <MathScale m={m} unit={unit} set={set} />
        {chPerR({ ...m, perR: true }, u) && <PerR m={m} r={r} onToggle={(perR) => set({ perR, ...chanMathStart(api, m, op, perR) })}
          setR={(v) => api.setR(v, m.perR ? { ...m, ...chanMathStart(api, m, op, true, v) } : undefined)} />}
      </div>
    </Fold>
  );
}
