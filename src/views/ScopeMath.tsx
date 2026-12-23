// MATH: a third Y-T trace computed from CH1 and CH2 (view-only, never sent). The trace comes from io (scopeData.math),
// drawn by scopeCanvas; here the toolbar menu, its sidebar fold and the label text. The other scopes' MATH (ChanMath.tsx)
// shares MathScale, PerR and the texts.
import { Check, ChevronDown, Sigma } from 'lucide-react';
import { vdiv } from '../device';
import { MATH_PTS, MATH_SCALES, ONE_OPS, PAIR_OPS, isPairOp, mathScaleNear, mathUnit, perROp, type MathOp } from '../frame';
import { fmtStable, fmtVolt } from '../format';
import { mathBlocker, useDev, type State } from '../store';
import { Menu, MenuItem, Refusal, Seg, SiField, Slider, Stepper, Toggle, useOhms } from '../ui';
import { FIELD } from './BodeKit';
import { Fold, useFold } from './ScopeCapture';
import { N_, t } from '../i18n';

export const MATH_COLOR = 'var(--color-math)';
type MathView = Pick<State, 'math' | 'mathR' | 'mathIn' | 'mathPts' | 'mathAc'>;
const PAIR_LABEL: Partial<Record<MathOp, string>> = { ADD: 'CH1+CH2', SUB: 'CH1−CH2', MUL: 'CH1×CH2', DIV: 'CH1÷CH2' };
const ONE_LABEL: Partial<Record<MathOp, string>> = { INT: '∫', DIFF: 'd/dt ', AVG: 'avg' };
const ONE_NAME: Partial<Record<MathOp, string>> = { INT: N_('Integral'), DIFF: N_('Derivative'), AVG: N_('Moving average') };

// V/div, V²/div for × (a plain number: a prefix on V² reads like (mV)²), "0.5×/div" for the unitless ÷.
export const scaleText = (m: Pick<State['math'], 'op' | 'scale' | 'perR'>) => {
  const unit = mathUnit(m.op, m.perR);
  return unit === 'V²' ? `${m.scale} V²` : unit === '' ? `${m.scale}×` : unit === 'V' ? fmtVolt(m.scale) : fmtStable(m.scale, unit, 1).text;
};
export const ohm = (r: number) => fmtStable(r, 'Ω', 3).text;
const opText = (st: MathView) => {
  const { op, perR } = st.math, ac = st.mathAc ? ' AC' : '';
  if (op === 'OFF') return '';
  if (isPairOp(op)) return `${PAIR_LABEL[op]}${perR && perROp(op) ? ` ÷${ohm(st.mathR)}` : ''}${ac}`;
  return `${ONE_LABEL[op]}${op === 'AVG' ? `${st.mathPts} ` : ''}CH${st.mathIn + 1}${ac}`;
};
export const mathLabel = (st: MathView, name = 'M') => (st.math.op === 'OFF' ? '' : `${name} ${opText(st)} ${scaleText(st.math)}/div`);

const setMath = (p: Partial<State['math']>) => useDev.getState().set({ math: { ...useDev.getState().math, ...p } });

// The step nearest a scale that puts the result about where the input sits (spec: MATH starting scale), ÷ R when on.
function mathStart(op: MathOp, perR: boolean, r: number, input: 0 | 1): Pick<State['math'], 'scale' | 'offsetDiv'> {
  const { scope } = useDev.getState(), [a, b] = scope.ch.map(vdiv), v = [a, b][input];
  const x = op === 'MUL' ? a * b : op === 'DIV' ? a / b : op === 'INT' ? v * scope.tb : op === 'DIFF' ? v / scope.tb : isPairOp(op) ? a : v;
  return { offsetDiv: 0, scale: mathScaleNear(x / (perR && perROp(op) ? r : 1)) };
}

// A one-channel operation whose input is off takes the channel that is on (Input lives in the fold, shown only while on).
function choose(op: MathOp | 'OFF') {
  const { math, mathR, mathIn, scope } = useDev.getState();
  if (op === math.op) return;
  if (op === 'OFF') return setMath({ op });
  const input = !isPairOp(op) && !scope.ch[mathIn].on && scope.ch[1 - mathIn].on ? ((1 - mathIn) as 0 | 1) : mathIn;
  useDev.getState().set({ mathIn: input, math: { ...math, op, ...mathStart(op, math.perR, mathR, input) } });
}

const Mark = ({ on }: { on: boolean }) => <Check size={13} className={on ? 'text-accent' : 'invisible'} />;

const SAMPLES_HINT = N_('While on, the channels are read as samples (as X-Y): no peak glitch capture.');

export function MathControls() {
  const st = useDev((s) => s.math), mathR = useDev((s) => s.mathR), mathIn = useDev((s) => s.mathIn), mathPts = useDev((s) => s.mathPts), mathAc = useDev((s) => s.mathAc);
  const why = useDev((s) => (s.math.op === 'OFF' ? null : mathBlocker(s)));
  const caps = useDev((s) => s.caps), scope = useDev((s) => s.scope);
  const whyOf = (op: MathOp) => mathBlocker({ caps, scope, math: st, mathIn }, op);
  const on = st.op !== 'OFF', name = on ? opText({ math: st, mathR, mathIn, mathPts, mathAc }) : '';
  const item = (op: MathOp, label: string) => {
    const off = op !== st.op && whyOf(op);
    // The reason as text, not a tooltip: a touch screen shows no title.
    return (
      <MenuItem key={op} checked={st.op === op} disabled={!!off} onClick={() => choose(op)}>
        <Mark on={st.op === op} />
        <span className="flex flex-col">{label}{off && <span className="text-[11px] text-muted">{off}</span>}</span>
      </MenuItem>
    );
  };
  return (
    <span className="flex items-center gap-1.5 text-xs">
      <Menu id="scope-math" title={why ?? (on ? `MATH ${name}. ${t(SAMPLES_HINT)}` : t('A trace computed from CH1 and CH2 in the browser'))} className="w-56 text-xs"
        trigger={<><Sigma size={13} aria-label="MATH" style={on ? { color: MATH_COLOR } : undefined} /> <span className="@max-6xl/bar:sr-only" style={on ? { color: MATH_COLOR } : undefined}>{on ? `M ${name}` : 'MATH'}</span> <ChevronDown size={12} className="@max-6xl/bar:hidden" /></>}>
        <MenuItem checked={!on} onClick={() => choose('OFF')}><Mark on={!on} />{t('Off')}</MenuItem>
        <div className="px-2 pt-1.5 pb-0.5 text-[11px] text-muted">{t('Two channels')}</div>
        {PAIR_OPS.map((op) => item(op, PAIR_LABEL[op]!))}
        <div className="px-2 pt-1.5 pb-0.5 text-[11px] text-muted">{t('One channel')}</div>
        {ONE_OPS.map((op) => item(op, t(ONE_NAME[op]!)))}
      </Menu>
      {on && why && <span className="text-amber">{why}</span>}
    </span>
  );
}

export function MathFold() {
  const m = useDev((st) => st.math);
  const fold = useFold('math');
  const r = useDev((st) => st.mathR), input = useDev((st) => st.mathIn), pts = useDev((st) => st.mathPts), ac = useDev((st) => st.mathAc);
  const thin = useDev((st) => st.mathThin);
  if (m.op === 'OFF') return null;
  const op = m.op;
  return (
    <Fold title="MATH" color={MATH_COLOR} summary={`${opText({ math: m, mathR: r, mathIn: input, mathPts: pts, mathAc: ac })} · ${scaleText(m)}/div · ${m.offsetDiv.toFixed(2)} div`} {...fold}>
      <div className="space-y-3">
        {!isPairOp(op) && (
          <label className="flex items-center justify-between gap-3 text-xs">
            <span className="text-muted">{t('Input')}</span>
            <Seg value={input} options={[0, 1].map((i) => ({ id: i as 0 | 1, label: `CH${i + 1}` }))} onChange={(i) => useDev.getState().set({ mathIn: i, math: { ...m, ...mathStart(op, m.perR, r, i) } })} />
          </label>
        )}
        {op === 'AVG' && (
          <div className="space-y-1">
            <Stepper label={t('Points')} value={MATH_PTS.indexOf(pts)} count={MATH_PTS.length} display={String(pts)} color={MATH_COLOR} onChange={(k) => useDev.getState().set({ mathPts: MATH_PTS[k] })} />
            {thin && <p role="status" className="text-[11px] text-amber">{t('Points span less than one sample read: the trace follows the input. Raise Points or use a faster timebase.')}</p>}
          </div>
        )}
        <label className="flex items-center justify-between gap-3 text-xs" title={t('AC: the result less its mean on screen, as the meter\'s MATH coupling (an integral then stays level)')}>
          <span className="text-muted">{t('Coupling')}</span>
          <Seg value={ac ? 'AC' : 'DC'} options={[{ id: 'DC', label: 'DC' }, { id: 'AC', label: 'AC' }]} onChange={(c) => useDev.getState().set({ mathAc: c === 'AC' })} />
        </label>
        <MathScale m={m} set={setMath} />
        {perROp(op) && <PerR m={m} r={r} set={setMath} start={(perR) => mathStart(op, perR, r, 0)}
          setR={(v) => useDev.getState().set({ mathR: v, ...(m.perR && { math: { ...m, ...mathStart(op, true, v, 0) } }) })} />}
      </div>
    </Fold>
  );
}

type MathFields = Pick<State['math'], 'op' | 'scale' | 'offsetDiv' | 'perR'>;
type SetMath = (p: Partial<MathFields>) => void;

// The trace's scale and position.
export function MathScale({ m, set }: { m: MathFields; set: SetMath }) {
  const unit = mathUnit(m.op, m.perR);
  return (
    <>
      <Stepper label={unit === 'V' ? t('Volts/div') : `${unit || '×'}/div`} value={MATH_SCALES.indexOf(m.scale)} count={MATH_SCALES.length} display={scaleText(m)} color={MATH_COLOR} onChange={(k) => set({ scale: MATH_SCALES[k] })} />
      <Slider label={t('Position')} value={m.offsetDiv} min={-4} max={4} step={0.05} show={`${m.offsetDiv.toFixed(2)} div`} color={MATH_COLOR} onChange={(offsetDiv) => set({ offsetDiv })} />
    </>
  );
}

// ÷ R: the result over a resistance, so CH1−CH2 across a series resistor reads its current. Turning it on or off,
// or a new R while on, restarts the scale (the trace would jump by the ratio otherwise): `start`, and in `setR`.
export function PerR({ m, r, set, setR, start }: { m: MathFields; r: number; set: SetMath; setR: (r: number) => void; start: (perR: boolean) => Partial<MathFields> }) {
  const { note, commit } = useOhms(setR);
  return (
    <>
      <Toggle label={`÷ R (${mathUnit(m.op, true)})`} on={m.perR} onChange={(perR) => set({ perR, ...start(perR) })} />
      <label className="flex items-center justify-between gap-3 text-xs">
        <span className="text-muted">R</span>
        <SiField label={t('MATH resistor')} value={r} fmt={ohm} onCommit={commit} className={FIELD} />
      </label>
      <Refusal text={note} />
    </>
  );
}
