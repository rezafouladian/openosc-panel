// The scopes' Digital folds' parts (VirtualBench, Tektronix): a front-panel group of lines with its on/off buttons, and
// a threshold's slider with the logic families' presets.
import { clsx } from 'clsx';
import { fmtVolt } from '../format';
import { t } from '../i18n';
import { THRESHOLD_PRESETS } from '../lanes';
import { Row, Seg, Select, Slider } from '../ui';

export const DIG_COLOR = 'var(--color-dig)';

// Lines a..b−1: all on or off at once (the name's box), or one by one. `short`: a line's button text; `onSet`: lines
// turned on or off.
export function LineGroup({ name, a, b, on, hidden, label, short, onSet }: {
  hidden?: boolean[]; // off here, but still read by a bus decoder
  name: string; a: number; b: number; on: boolean[]; label: (k: number) => string; short: (k: number) => string; onSet: (lines: number[], v: boolean) => void;
}) {
  const ks = Array.from({ length: b - a }, (_, i) => a + i), all = ks.every((k) => on[k]);
  return (
    <div className="flex items-center gap-2">
      <label className="flex w-20 shrink-0 items-center gap-1.5 font-mono text-[11px] text-muted">
        <input type="checkbox" checked={all} onChange={(e) => onSet(ks, e.target.checked)} aria-label={t('{name} on', { name })} style={{ accentColor: DIG_COLOR }} />
        {name}
      </label>
      <div className="flex flex-wrap gap-1">
        {ks.map((k) => (
          <button key={k} onClick={() => onSet([k], !on[k])} aria-pressed={on[k]} title={hidden?.[k] ? t('{line}: hidden, still decoded', { line: label(k) }) : label(k)}
            className={clsx('h-5 min-w-6 rounded border px-1 font-mono text-[10px]', on[k] ? 'border-transparent text-on-channel' : 'border-border text-muted hover:text-fg')}
            style={on[k] ? { background: DIG_COLOR } : hidden?.[k] ? { borderColor: DIG_COLOR, color: DIG_COLOR } : undefined}>
            {short(k)}
          </button>
        ))}
      </div>
    </div>
  );
}

// What the groups show, of the lines on at the instrument and those the lanes draw: `away` are hidden.
export function lineButtons(on: boolean[], drawn: number[]) {
  const shown = on.map((_, k) => drawn.includes(k)), hidden = on.map((x, k) => x && !shown[k]);
  return { drawn, on: shown, hidden, away: hidden.filter(Boolean).length };
}
export const awayText = (n: number) => (n ? ` · ${t('{n} hidden', { n })}` : '');
export const HiddenNote = ({ n }: { n: number }) => n > 0 && <p className="text-xs text-muted">{t('Outlined: hidden, still captured for a bus decoder.')}</p>;

// A threshold slid within `min`–`max`, or one of the presets. `label`: the slider's (e.g. which lines it is for).
export function ThresholdControls({ value, min, max, label, onChange }: { value: number; min: number; max: number; label: string; onChange: (v: number) => void }) {
  const preset = THRESHOLD_PRESETS.find((p) => Math.abs(p.v - value) < 1e-6);
  return (
    <>
      <Slider label={label} value={value} min={min} max={max} step={0.05} show={fmtVolt(value)} onChange={onChange} color={DIG_COLOR} />
      <Row label={t('Logic family')}>
        <Seg size="xs" value={preset?.v ?? NaN} onChange={onChange} options={THRESHOLD_PRESETS.map((p) => ({ id: p.v, label: p.label, title: t('Threshold {v}', { v: fmtVolt(p.v) }) }))} />
      </Row>
    </>
  );
}

// A bus's own lines on the lanes, or its words alone. drawn: the lines the lanes show.
export function LineTraces({ lines, drawn, show }: { lines: number[]; drawn: number[]; show: (lines: number[], v: boolean) => void }) {
  return lines.length > 0 && (
    <Row label={t('Line traces')}>
      <Seg size="xs" value={lines.some((k) => drawn.includes(k)) ? 'on' : 'off'} onChange={(v) => show(lines, v === 'on')}
        options={[{ id: 'on', label: t('Shown') }, { id: 'off', label: t('Hidden'), title: t('The bus goes on decoding') }]} />
    </Row>
  );
}

// Which line triggers; one that is off says so.
export function TriggerLine({ label, line, on, name, onChange }: { label: string; line: number; on: boolean[]; name: (k: number) => string; onChange: (k: number) => void }) {
  return (
    <Row label={label}>
      <Select label={t('Trigger line')} value={line} onChange={onChange} options={on.map((v, k) => ({ id: k, label: v ? name(k) : t('{line} (off)', { line: name(k) }) }))} />
    </Row>
  );
}
