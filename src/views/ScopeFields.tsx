// The four-channel scopes' sidebar fields that take a typed value beside their steps: volts/div and time/div
// (StepField), the trigger level (LevelField), and a plain one's class and parser.
import type { Unit } from '../device';
import { clamp, fmtTime, fmtVolt, nearest, parseSI, stepIn } from '../format';
import { t } from '../i18n';
import { Row, SiField, Stepper } from '../ui';

export const FIELD = 'w-28 rounded-md border border-border bg-canvas px-2 py-1 text-right font-mono text-xs text-fg outline-none focus:border-accent';
// A typed value in `unit` ("400u", "1.5 ms"), applied when it reads as a number.
export const typed = (unit: string, apply: (v: number) => void) => (text: string) => {
  const v = parseSI(text, unit);
  if (v !== null && Number.isFinite(v)) apply(v);
};

const same = (a: number, b: number) => Math.abs(a / b - 1) < 1e-6;
// ‹ › through `steps`, and a value typed between them, kept to their ends. snap: the instrument has only the steps, so
// a typed value goes to the nearest.
export function StepField({ label, value, steps, unit, color, snap, onChange }: {
  label: string; value: number; steps: readonly number[]; unit: Unit | 's'; color?: string; snap?: boolean; onChange: (v: number) => void;
}) {
  const set = (v: number) => { const x = clamp(v, steps[0], steps.at(-1)!); onChange(snap ? nearest(steps, x) : x); };
  const input = <SiField className="w-21 bg-transparent py-1 text-center outline-accent" label={label} value={value} fmt={unit === 's' ? fmtTime : (v) => fmtVolt(v, unit)} onCommit={typed(unit, set)} />;
  const at = steps.findIndex((x) => same(x, value)), index = at >= 0 ? at : steps.filter((x) => x < value).length;
  return <Stepper label={label} count={steps.length + (at >= 0 ? 0 : 1)} color={color} display={input} value={index} onChange={(k) => onChange(stepIn(steps, value, k < index ? -1 : 1))} />;
}

// The trigger level, typed or slid across its source's screen; a double click on the slider: 0.
export function LevelField({ label = t('Level'), unit, value, min, max, step, color, onChange }: { unit: Unit; label?: string; value: number; min: number; max: number; step: number; color: string; onChange: (v: number) => void }) {
  return (
    <div className="space-y-1">
      <Row label={label}><SiField className={FIELD} label={`${t('Trigger')}: ${label}`} value={value} fmt={(v) => fmtVolt(v, unit)} onCommit={typed(unit, onChange)} /></Row>
      <input type="range" aria-label={`${t('Trigger')}: ${label}`} min={min} max={max} step={step} value={clamp(value, min, max)}
        onChange={(e) => onChange(+e.target.value)} onDoubleClick={() => onChange(clamp(0, min, max))} className="w-full" style={{ accentColor: color }} />
    </div>
  );
}
