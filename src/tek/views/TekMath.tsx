// The Tektronix scope's MATH: the panel's own of CH1–CH4, worked out in the browser from the traces read (io
// measureTraces), or the scope's (src/tek/math.ts), an expression of one acquisition; the shared controls
// (views/ChanMath.tsx).
import type { ChMath } from '../../frame';
import { t } from '../../i18n';
import { Row, Seg } from '../../ui';
import { ChanMathFold, chanMathLabel, chanMathMissing, ChanMathPick, chanMathApi, chanMathStart, type ChanMathApi } from '../../views/ChanMath';
import { asExpr, EXPR_MAX, exprOf, fftOn, opOf, type TekMathSet } from '../math';
import { useTek, type TekState } from '../store';

const get = useTek.getState;
const panel = chanMathApi(get, (s) => ({ tdiv: s.scope.zoom.on ? s.scope.zoom.scale : s.scope.tdiv, ch: s.scope.ch.map((c) => ({ on: c.on, vdiv: c.scale })) }));
export const patchTekMath = (p: Partial<TekMathSet>) => get().patch('scope', { math: { ...get().scope.math, ...p } });

// Worked out in the browser again: the operation it was, at a scale of its own (none: off).
export function mathToPanel(m: ChMath = get().math) {
  const { own, ...rest } = m;
  if (own && m.op !== 'OFF') Object.assign(rest, opOf(own.expr) || m !== get().math ? chanMathStart(panel, m, m.op, m.perR) : { op: 'OFF' });
  get().set({ math: rest });
  patchTekMath({ on: false });
}
// By the scope: the expression of the operation chosen.
function toScope() {
  const expr = exprOf(get().math);
  if (expr) patchTekMath({ on: true, fft: false, expr });
}
// While the scope's is on, another operation or source is another expression for it (the panel's where it has none); the
// scale and position are the panel's either way.
export const tekMath: ChanMathApi = {
  ...panel,
  set: (p) => {
    const m = { ...get().math, ...p };
    if (!get().math.own || !('op' in p || 'a' in p || 'b' in p)) return panel.set(p);
    const expr = m.op === 'OFF' ? null : exprOf(m);
    if (expr) patchTekMath({ expr }); else mathToPanel(m);
  },
};
const custom = (m: ChMath) => !!m.own && !opOf(m.own.expr);

export const tekMathLabel = (s: Pick<TekState, 'math' | 'mathR' | 'units'>) => chanMathLabel(s.math, s.mathR, s.units);
export const tekMathMissing = (s: Pick<TekState, 'math' | 'scope' | 'units'>) => chanMathMissing(s.math, (i) => !!s.scope.ch[i]?.on, s.units);

export function TekMathPick() {
  const m = useTek((s) => s.math);
  return <ChanMathPick m={m} r={useTek((s) => s.mathR)} u={useTek((s) => s.units)} api={tekMath} other={custom(m)} apart />;
}

export function TekMathFold({ open, onToggle }: { open: boolean; onToggle: () => void }) {
  const m = useTek((s) => s.math), r = useTek((s) => s.mathR), n = useTek((s) => s.info?.channels ?? 4), missing = useTek(tekMathMissing);
  return <ChanMathFold m={m} r={r} n={n} u={useTek((s) => s.units)} missing={missing} api={tekMath} engine={<Engine m={m} />} open={open} onToggle={onToggle} />;
}

// Who works it out, and the scope's expression.
function Engine({ m }: { m: ChMath }) {
  const fft = useTek((s) => fftOn(s.scope.math)), none = !m.own && !exprOf(m);
  const busy = fft ? ` ${t('It has one MATH: its FFT then ends.')}` : '';
  return (
    <>
      <Row label={t('Worked out by')}>
        <Seg size="xs" value={m.own ? 'SCOPE' : 'PANEL'} onChange={(x) => (x === 'SCOPE' ? toScope() : mathToPanel())} options={[
          { id: 'PANEL', label: t('Panel'), title: t('The panel computes it from the samples read') },
          { id: 'SCOPE', label: t('Scope'), disabled: none, title: none ? t('The scope has no moving average') : `${t('The scope computes it of one acquisition, and takes expressions.')}${busy}` },
        ]} />
      </Row>
      {m.own && <Expression expr={m.own.expr} />}
    </>
  );
}

// The expression as the scope answers it; one it refuses goes back to the last (its event says why).
function Expression({ expr }: { expr: string }) {
  const commit = (el: HTMLInputElement) => {
    const next = asExpr(el.value);
    el.value = next || expr;
    if (next && next !== expr) patchTekMath({ expr: next });
  };
  // Committed on Enter or on leaving the field, Escape puts it back.
  return (
    <label className="block space-y-1 text-xs">
      <span className="text-muted">{t('Expression')}</span>
      <input key={expr} defaultValue={expr} maxLength={EXPR_MAX} spellCheck={false} aria-label={t('MATH expression')}
        className="w-full rounded-md border border-border bg-canvas px-2 py-1 font-mono text-xs text-fg outline-none focus:border-accent"
        onBlur={(e) => commit(e.currentTarget)}
        onKeyDown={(e) => {
          if (e.key === 'Escape') e.currentTarget.value = expr;
          if (e.key === 'Enter' || e.key === 'Escape') e.currentTarget.blur();
        }} />
      <span className="block text-[11px] text-muted">{t('CH1–CH4 and REF1–REF4 with + − * / < > and ABS( ), SQRT( ), LOG( ), EXP( ), INTG( ), DIFF( ); a measurement as a number: CH1-MEAN(CH1).')}</span>
    </label>
  );
}
