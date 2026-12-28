// The decoded messages of the capture shown, as a table (VirtualBench, Tektronix, SDS): a row each in time order, of every
// bus or of one, or the text they carry. With onPick a row finds its message on the plot.
import { clsx } from 'clsx';
import { useState } from 'react';
import { badText, busTexts, sinceLast, type BusMessage } from '../busRows';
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
  const [only, setOnly] = useState<number | null>(null), [asText, setAsText] = useState(false);
  const slots = [...new Set(rows.map((r) => r.slot))].sort((a, b) => a - b), one = only !== null && slots.includes(only) ? only : null;
  const list = one === null ? rows : rows.filter((r) => r.slot === one);
  const hasText = list.some((r) => r.text), textView = hasText && asText;
  return (
    <Panel title={t('Decoded')} right={<span className="flex flex-wrap items-center justify-end gap-x-3 gap-y-1 text-xs text-muted">
      {slots.length > 1 && <Seg size="xs" value={one ?? -1} onChange={(k) => setOnly(k < 0 ? null : k)} options={[{ id: -1, label: t('All') }, ...slots.map((id) => slotOption(id, tag(id)))]} />}
      {hasText && <Seg size="xs" value={textView ? 'text' : 'table'} options={[{ id: 'table', label: t('Table') }, { id: 'text', label: t('Text') }]} onChange={(v) => setAsText(v === 'text')} />}
      {t('messages: {n}', { n: list.length })}
    </span>}>
      {notes.map((d) => <p key={d.slot} className="mb-1.5 text-xs text-amber">{tag(d.slot)}: {d.note}</p>)}
      {!rows.length && !notes.length && <p className="text-xs text-muted">{empty}</p>}
      {textView ? <Texts list={list} tag={tag} named={slots.length > 1} /> : list.length > 0 && <MessageTable list={list.slice(0, shown)} {...{ tag, picked, onPick }} />}
      {!textView && list.length > shown && <p className="mt-1.5 text-xs text-muted">{t('The first {n} are listed; the CSV export has them all.', { n: shown })}</p>}
    </Panel>
  );
}

// One click selects a bus's whole text (select-all), as in the ZOYI's decoder.
function Texts({ list, tag, named }: { list: BusMessage[]; tag: (slot: number) => string; named: boolean }) {
  return busTexts(list).map(({ slot, text }) => (
    <div key={slot} className="mt-1.5 first:mt-0">
      {named && <p className="mb-0.5 font-mono text-xs text-muted">{tag(slot)}</p>}
      <pre className="max-h-72 select-all overflow-auto whitespace-pre-wrap break-all rounded border border-border bg-canvas p-2 font-mono text-xs">{text}</pre>
    </div>
  ));
}

function MessageTable<M extends BusMessage>({ list, tag, picked, onPick }: { list: M[]; tag: (slot: number) => string; picked?: { slot: number; t: number } | null; onPick?: (m: M) => void }) {
  const since = sinceLast(list);
  return (
    <div className="max-h-72 overflow-auto">
      <table className="w-full text-left font-mono text-xs">
        <thead className="sticky top-0 bg-panel text-muted">
          <tr>{[t('Time'), 'Δt', t('Bus'), 'ID', t('Data'), t('Text')].map((h) => <th key={h} className="py-1 pr-3 font-normal" title={h === 'Δt' ? t('Since the message before on the same bus, start to start') : undefined}>{h}</th>)}</tr>
        </thead>
        <tbody>
          {list.map((r, i) => <MessageRow key={i} r={r} since={since[i]} tag={tag(r.slot)} on={picked?.slot === r.slot && picked.t === r.t} onPick={onPick && (() => onPick(r))} />)}
        </tbody>
      </table>
    </div>
  );
}

function MessageRow({ r, since, tag, on, onPick }: { r: BusMessage; since: number | null; tag: string; on: boolean; onPick?: () => void }) {
  const time = fmtTime(r.t);
  return (
    <tr onClick={onPick} className={clsx('border-t border-border', onPick ? 'cursor-pointer align-middle hover:bg-surface' : 'align-top', on && 'bg-accent/15')}>
      <td className="whitespace-nowrap py-1 pr-3 text-muted">{onPick ? <button type="button" aria-pressed={on} title={t('Find it on the plot')}>{time}</button> : time}</td>
      <td className="whitespace-nowrap py-1 pr-3 text-muted">{since === null ? '' : fmtTime(since)}</td>
      <td className="whitespace-nowrap py-1 pr-3">{tag}</td>
      <td className="whitespace-nowrap py-1 pr-3 text-accent">{r.id}</td>
      <td className="py-1 pr-3 break-words">{short(r.data)}{r.bad && <span className="text-danger"> {badText(r.bad)}</span>}</td>
      <td className="py-1 break-all text-muted">{short(r.text)}</td>
    </tr>
  );
}
