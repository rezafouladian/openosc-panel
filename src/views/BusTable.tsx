// The decoded messages of the capture shown, as a table (VirtualBench, Tektronix): a row each in time order, of every
// bus or of one. With onPick a row finds its message on the plot.
import { clsx } from 'clsx';
import { useState } from 'react';
import { badText, type BusMessage } from '../busRows';
import { fmtTime } from '../format';
import { t } from '../i18n';
import { Panel, Seg } from '../ui';
import { slotOption } from './BusFold';

const CHARS = 240; // of a message's data or text shown; the CSV has it whole
const short = (s: string) => (s.length > CHARS ? `${s.slice(0, CHARS)}…` : s);

export function BusTable<M extends BusMessage>({ rows, tag, notes = [], empty, shown = 100, picked, onPick }: {
  rows: M[]; tag: (slot: number) => string; notes?: { slot: number; note: string }[]; empty: string; shown?: number;
  picked?: { slot: number; t: number } | null; onPick?: (m: M) => void;
}) {
  const [only, setOnly] = useState<number | null>(null);
  const slots = [...new Set(rows.map((r) => r.slot))].sort((a, b) => a - b), one = only !== null && slots.includes(only) ? only : null;
  const list = one === null ? rows : rows.filter((r) => r.slot === one);
  return (
    <Panel title={t('Decoded')} right={<span className="flex flex-wrap items-center justify-end gap-x-3 gap-y-1 text-xs text-muted">
      {slots.length > 1 && <Seg size="xs" value={one ?? -1} onChange={(k) => setOnly(k < 0 ? null : k)} options={[{ id: -1, label: t('All') }, ...slots.map((id) => slotOption(id, tag(id)))]} />}
      {t('messages: {n}', { n: list.length })}
    </span>}>
      {notes.map((d) => <p key={d.slot} className="mb-1.5 text-xs text-amber">{tag(d.slot)}: {d.note}</p>)}
      {!rows.length && !notes.length && <p className="text-xs text-muted">{empty}</p>}
      {list.length > 0 && (
        <div className="max-h-72 overflow-auto">
          <table className="w-full text-left font-mono text-xs">
            <thead className="sticky top-0 bg-panel text-muted">
              <tr>{[t('Time'), t('Bus'), 'ID', t('Data'), t('Text')].map((h) => <th key={h} className="py-1 pr-3 font-normal">{h}</th>)}</tr>
            </thead>
            <tbody>
              {list.slice(0, shown).map((r, i) => <MessageRow key={i} r={r} tag={tag(r.slot)} on={picked?.slot === r.slot && picked.t === r.t} onPick={onPick && (() => onPick(r))} />)}
            </tbody>
          </table>
        </div>
      )}
      {list.length > shown && <p className="mt-1.5 text-xs text-muted">{t('The first {n} are listed; the CSV export has them all.', { n: shown })}</p>}
    </Panel>
  );
}

function MessageRow({ r, tag, on, onPick }: { r: BusMessage; tag: string; on: boolean; onPick?: () => void }) {
  const time = fmtTime(r.t);
  return (
    <tr onClick={onPick} className={clsx('border-t border-border', onPick ? 'cursor-pointer align-middle hover:bg-surface' : 'align-top', on && 'bg-accent/15')}>
      <td className="whitespace-nowrap py-1 pr-3 text-muted">{onPick ? <button type="button" aria-pressed={on} title={t('Find it on the plot')}>{time}</button> : time}</td>
      <td className="whitespace-nowrap py-1 pr-3">{tag}</td>
      <td className="whitespace-nowrap py-1 pr-3 text-accent">{r.id}</td>
      <td className="py-1 pr-3 break-words">{short(r.data)}{r.bad && <span className="text-danger"> {badText(r.bad)}</span>}</td>
      <td className="py-1 break-all text-muted">{short(r.text)}</td>
    </tr>
  );
}
