// The logic lines' readouts under a scope's plot: a row a line with its frequency, duty and pulse widths (lineMeas.ts).
import { clsx } from 'clsx';
import { fmtHz, fmtTime } from '../format';
import { t } from '../i18n';
import type { Logic } from '../lanes';
import { measureLines, type LineMeas } from '../lineMeas';
import { DIG_COLOR } from './DigLines';

const num = (v: number, fmt: (v: number) => string) => (Number.isFinite(v) ? fmt(v) : '—');

// A short pulse in a long period keeps its digits: 0.00054 %, 99.998 %.
const percent = (v: number) => `${v < 1 ? +v.toPrecision(2) : v > 99 ? +v.toFixed(3) : v.toFixed(1)} %`;

// drawn: the lines the lanes show, from the top; hint: what gives the lines more samples on this scope.
export function LineTable({ lg, drawn, label, hint }: { lg: Logic | null; drawn: number[]; label: (line: number) => string; hint: string }) {
  const all = lg ? measureLines(lg) : [], rows = drawn.flatMap((k) => all.find((m) => m.line === k) ?? []);
  if (!rows.length) return null;
  const heads = [t('Line'), t('Frequency'), t('Duty'), t('Mean high'), t('Mean low'), t('Edges')];
  return (
    <div className="mt-2 max-h-72 overflow-auto">
      <table className="w-full text-right font-mono text-xs tabular-nums">
        <thead className="sticky top-0 bg-panel text-muted">
          <tr>{heads.map((h, i) => <th key={h} className={clsx('whitespace-nowrap py-1 font-normal', i ? 'pl-3' : 'text-left')}>{h}</th>)}</tr>
        </thead>
        <tbody>{rows.map((m) => <LineRow key={m.line} m={m} name={label(m.line)} />)}</tbody>
      </table>
      {rows.some((m) => m.coarse) && <p className="mt-1.5 text-xs text-muted">{t('≈ Pulses only a sample or two long: the values are rough and shorter pulses are missed.')} {hint}</p>}
    </div>
  );
}

function LineRow({ m, name }: { m: LineMeas; name: string }) {
  const about = m.coarse ? '≈ ' : '', cells = m.level === null
    ? [num(m.freq, (v) => about + fmtHz(v)), num(m.duty, (v) => about + percent(v)), num(m.high, (v) => about + fmtTime(v)), num(m.low, (v) => about + fmtTime(v))]
    : [m.level ? t('stays high') : t('stays low'), '—', '—', '—'];
  return (
    <tr className="border-t border-border">
      <td className="py-1 text-left" style={{ color: DIG_COLOR }}>{name}</td>
      {cells.map((c, i) => <td key={i} className={clsx('whitespace-nowrap py-1 pl-3', m.level !== null && 'text-muted')}>{c}</td>)}
      <td className="py-1 pl-3 text-muted">{m.edges}</td>
    </tr>
  );
}
