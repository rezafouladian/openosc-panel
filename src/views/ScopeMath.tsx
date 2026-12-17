// MATH: CH1 op CH2 as a third Y-T trace (view-only, never sent). The trace comes from io (scopeData.math),
// drawn by scopeCanvas; here the toolbar control, its sidebar fold and the label text. The VirtualBench scope
// (vb/views/VbMath.tsx) shows its own sources through MathOpPick, MathSettings and the label helpers.
import { Sigma } from 'lucide-react';
import { vdiv } from '../device';
import { MATH_SCALES, mathScaleNear, mathUnit, type MathOp } from '../frame';
import { fmtStable, fmtVolt } from '../format';
import { mathBlocker, useDev, type State } from '../store';
import { Refusal, SegOrSelect, SiField, Slider, Stepper, Toggle, useOhms } from '../ui';
import { FIELD } from './BodeKit';
import { Fold, useFold } from './ScopeCapture';
import { t } from '../i18n';

export const MATH_COLOR = 'var(--color-math)';
const OPS: { id: State['math']['op']; label: string }[] = [{ id: 'OFF', label: 'Off' }, { id: 'ADD', label: '+' }, { id: 'SUB', label: '−' }, { id: 'MUL', label: '×' }];
const SYMBOL: Record<MathOp, string> = { ADD: '+', SUB: '−', MUL: '×' };
// The operation on two named sources (the ZOYI's are always CH1 and CH2).
type Names = [a: string, b: string];
const ZOYI: Names = ['CH1', 'CH2'];
const opLabel = (op: MathOp, [a, b]: Names = ZOYI) => `${a}${SYMBOL[op]}${b}`;
type MathSet = State['math'];

// V/div, or V²/div for ×: a plain number there, since a prefix on V² (mV²) reads like (mV)².
export const scaleText = (m: Pick<MathSet, 'op' | 'scale' | 'perR'>) => {
  const unit = mathUnit(m.op, m.perR);
  return unit === 'V²' ? `${m.scale} V²` : unit === 'V' ? fmtVolt(m.scale) : fmtStable(m.scale, unit, 1).text;
};
const ohm = (r: number) => fmtStable(r, 'Ω', 3).text;
export const opText = (m: Pick<MathSet, 'op' | 'perR'>, r: number, names?: Names) => `${opLabel(m.op as MathOp, names)}${m.perR ? ` ÷${ohm(r)}` : ''}`;
export const mathLabel = (m: Pick<MathSet, 'op' | 'scale' | 'perR'>, r: number, name = 'M', names?: Names) => (m.op === 'OFF' ? '' : `${name} ${opText(m, r, names)} ${scaleText(m)}/div`);

const setMath = (p: Partial<State['math']>) => useDev.getState().set({ math: { ...useDev.getState().math, ...p } });

// The step nearest the first source's V/div (both's product for ×), ÷ R when on: where a new operation, ÷ R or R
// starts. a, b: the sources' V/div.
export function mathStartFor(op: MathOp, perR: boolean, r: number, a: number, b: number): Pick<MathSet, 'scale' | 'offsetDiv'> {
  return { offsetDiv: 0, scale: mathScaleNear((op === 'MUL' ? a * b : a) / (perR ? r : 1)) };
}
// A new MATH setting from the operation picked: `start` places a new operation.
export const chooseOp = (m: Pick<MathSet, 'op' | 'perR'>, op: MathSet['op'], start: (op: MathOp, perR: boolean) => Partial<MathSet>): Partial<MathSet> | null =>
  (op === m.op ? null : op === 'OFF' ? { op } : { op, ...start(op, m.perR) });

const mathStart = (op: MathOp, perR: boolean, r: number) => {
  const [a, b] = useDev.getState().scope.ch.map(vdiv);
  return mathStartFor(op, perR, r, a, b);
};

function choose(op: State['math']['op']) {
  const { math, mathR } = useDev.getState(), p = chooseOp(math, op, (o, perR) => mathStart(o, perR, mathR));
  if (p) setMath(p);
}

// The toolbar's operation pick. why: what keeps MATH off (the options grey out); hint: each operation's title.
export function MathOpPick({ op, onChoose, why = null, hint, names }: { op: MathSet['op']; onChoose: (op: MathSet['op']) => void; why?: string | null; hint: (op: string) => string; names?: Names }) {
  return (
    <span className="flex items-center gap-1.5 text-xs text-muted" title={why ?? (op === 'OFF' ? undefined : hint(opLabel(op, names)))}>
      <Sigma size={13} aria-label="MATH" />
      <SegOrSelect label="MATH" value={op} onChange={onChoose} options={OPS.map((o) => ({
        ...o,
        label: o.id === 'OFF' ? t('Off') : o.label,
        title: o.id === 'OFF' ? t('No MATH trace') : why ?? hint(opLabel(o.id, names)),
        disabled: o.id !== 'OFF' && o.id !== op && !!why,
      }))} />
      {op !== 'OFF' && why && <span className="text-amber">{why}</span>}
    </span>
  );
}

export function MathControls() {
  const op = useDev((st) => st.math.op);
  const why = useDev(mathBlocker);
  return <MathOpPick op={op} onChoose={choose} why={why} hint={(o) => t('{op}. While on, CH1 and CH2 are read as samples (as X-Y): no peak glitch capture.', { op: o })} />;
}

export function MathFold() {
  const m = useDev((st) => st.math);
  const fold = useFold('math');
  const r = useDev((st) => st.mathR);
  if (m.op === 'OFF') return null;
  return (
    <Fold title="MATH" color={MATH_COLOR} summary={`${opText(m, r)} · ${scaleText(m)}/div · ${m.offsetDiv.toFixed(2)} div`} {...fold}>
      <MathSettings m={m} r={r} set={setMath} setR={(v) => useDev.getState().set({ mathR: v, ...(m.perR && { math: { ...m, ...mathStart(m.op as MathOp, true, v) } }) })} start={(perR) => mathStart(m.op as MathOp, perR, r)} />
    </Fold>
  );
}

// The fold's body: scale, position, ÷ R. set: a MATH change; setR: a new R (restarting the scale while ÷ R is on);
// start: where the scale starts as ÷ R turns on or off.
export function MathSettings({ m, r, set, setR, start, children }: {
  m: Pick<MathSet, 'op' | 'scale' | 'offsetDiv' | 'perR'>; r: number; set: (p: Partial<MathSet>) => void; setR: (r: number) => void;
  start: (perR: boolean) => Partial<MathSet>; children?: React.ReactNode;
}) {
  const unit = mathUnit(m.op, m.perR);
  return (
    <div className="space-y-3">
      {children}
      <Stepper label={unit === 'V' ? t('Volts/div') : `${unit}/div`} value={MATH_SCALES.indexOf(m.scale)} count={MATH_SCALES.length} display={scaleText(m)} color={MATH_COLOR} onChange={(k) => set({ scale: MATH_SCALES[k] })} />
      <Slider label={t('Position')} value={m.offsetDiv} min={-4} max={4} step={0.05} show={`${m.offsetDiv.toFixed(2)} div`} color={MATH_COLOR} onChange={(offsetDiv) => set({ offsetDiv })} />
      <PerR m={m} r={r} set={set} setR={setR} start={start} />
    </div>
  );
}

// ÷ R: the result over a resistance, so CH1−CH2 across a series resistor reads its current. Turning it on or off,
// or a new R while on, restarts the scale (the trace would jump by the ratio otherwise).
function PerR({ m, r, set, setR, start }: { m: Pick<MathSet, 'op' | 'perR'>; r: number; set: (p: Partial<MathSet>) => void; setR: (r: number) => void; start: (perR: boolean) => Partial<MathSet> }) {
  const op = m.op as MathOp;
  const { note, commit } = useOhms(setR);
  return (
    <>
      <Toggle label={`÷ R (${mathUnit(op, true)})`} on={m.perR} onChange={(perR) => set({ perR, ...start(perR) })} />
      <label className="flex items-center justify-between gap-3 text-xs">
        <span className="text-muted">R</span>
        <SiField label={t('MATH resistor')} value={r} fmt={ohm} onCommit={commit} className={FIELD} />
      </label>
      <Refusal text={note} />
    </>
  );
}
