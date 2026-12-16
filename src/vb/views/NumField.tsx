// A typed value with its unit (SI prefixes: "400u", "1.5 ms") on a sidebar row, kept to [lo, hi]: a note when it is
// out of range or not a number (shown by the caller's Refusal). The generator's levels, the trigger's pulse widths.
import { clamp, parseSI } from '../../format';
import { t } from '../../i18n';
import { Row, SiField } from '../../ui';

const FIELD = 'w-28 rounded-md border border-border bg-canvas px-2 py-1 text-right font-mono text-sm outline-none focus:border-accent';

export function NumField({ label, value, unit, lo, hi, fmt, onSet, setNote }: {
  label: string; value: number; unit: string; lo: number; hi: number; fmt: (v: number) => string; onSet: (v: number) => void; setNote: (n: string | null) => void;
}) {
  const commit = (text: string) => {
    const v = parseSI(text, unit);
    if (v === null) return setNote(t('"{text}" is not a number.', { text: text.trim() }));
    setNote(v < lo || v > hi ? t('{label} is limited to {lo} … {hi}.', { label, lo: fmt(lo), hi: fmt(hi) }) : null);
    onSet(clamp(v, lo, hi));
  };
  return <Row label={label}><SiField label={label} value={value} fmt={fmt} onCommit={commit} className={FIELD} /></Row>;
}
