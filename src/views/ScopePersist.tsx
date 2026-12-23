// Persistence (view-only, never sent): records of the Y-T trace accumulated into a graded image (io persist grids,
// drawn by scopeCanvas). Here its section of the History menu, the chip on the plot and the PNG line.
import { Eraser } from 'lucide-react';
import { useEffect, useState } from 'react';
import { isRolling, PERSIST_INFINITE, PERSISTENCES, type Persist } from '../device';
import * as io from '../io';
import { useDev } from '../store';
import { Btn, Seg } from '../ui';
import { t } from '../i18n';

const short = (v: Persist) => (v === 0 ? t('Off') : v === PERSIST_INFINITE ? '∞' : `${v / 1000}`);
const persistText = (v: Persist) => (v === PERSIST_INFINITE ? '∞' : v < 1000 ? `${v} ms` : `${v / 1000} s`);
const ROLL = () => t('Roll draws one growing record: no persistence');
const HINT = () => t('Rare glitch: trigger on it (Pulse or Runt, Normal) with ∞, so every record that comes holds it.');
const records = (n: number) => (n === 1 ? t('1 record') : t('{n} records', { n }));

// The count, polled only while shown, itself: a Clear with no record coming (Normal, no trigger) moves no frame version.
function RecordCount({ read }: { read: () => number }) {
  const [n, setN] = useState(read);
  useEffect(() => {
    const id = setInterval(() => setN(read()), 300);
    return () => clearInterval(id);
  }, [read]);
  return <>{records(n)}</>;
}

// What a scope's persistence controls need: its setting, the record count, Clear; roll: the scope rolls (none then).
// about: a setting's title, from its time.
type PersistProps = { v: Persist; set: (v: Persist) => void; count: () => number; clear: () => void; roll?: boolean; hint: string; about: (time: string) => string };

// Picking a value keeps the menu open (a native popover closes only on Escape or a click outside).
export function PersistPick({ v, set, count, clear, roll = false, hint, about }: PersistProps) {
  return (
    <div className="space-y-1.5 px-2 py-1.5">
      <div className="flex items-baseline justify-between">
        <span className="font-semibold">{t('Persistence, s')}</span>
        {v !== 0 && <span className="text-[11px] text-muted tabular-nums"><RecordCount read={count} /></span>}
      </div>
      <Seg size="xs" className="w-full" value={v} onChange={set} options={PERSISTENCES.map((p) => ({
        id: p, label: short(p), title: roll && p ? ROLL() : p ? about(persistText(p)) : t('No persistence'), disabled: roll && p !== 0,
      }))} />
      <div className="flex items-center justify-between gap-2">
        <span className="text-[11px] text-muted">{roll ? ROLL() : hint}</span>
        <Btn onClick={clear} disabled={v === 0} title={t('Empty the persistence image')}><Eraser size={13} /> {t('Clear')}</Btn>
      </div>
    </div>
  );
}

const zoyiCount = () => io.scopeData.persist.records;

export function PersistSection() {
  const v = useDev((st) => st.persist), roll = useDev((st) => isRolling(st.scope, st.caps.scope.rollTb));
  return <PersistPick v={v} set={(persist) => useDev.getState().set({ persist })} count={zoyiCount} clear={io.clearPersist} roll={roll} hint={HINT()}
    about={(time) => t("{time}, graded as the meter's Density Mono (its default is a flat trail): a trace seen once fades out over this time", { time })} />;
}

// On the plot while persistence is on: its setting, the count and Clear without opening the menu.
export function PersistBadge({ v, zoomed, count, clear }: Pick<PersistProps, 'v' | 'count' | 'clear'> & { zoomed: boolean }) {
  if (v === 0) return null;
  return (
    <span className="pointer-events-auto ml-auto flex items-center gap-1.5 text-muted">
      <span className="tabular-nums">{t('PERSIST')} {persistText(v)} · {zoomed ? t('hidden while zoomed') : <RecordCount read={count} />}</span>
      <button onClick={clear} title={t('Clear the persistence image')} aria-label={t('Clear the persistence image')} className="rounded px-1 hover:bg-surface hover:text-fg pointer-coarse:min-w-11">
        <Eraser size={12} />
      </button>
    </span>
  );
}

export function PersistChip() {
  const v = useDev((st) => st.persist), zoomed = useDev((st) => io.heldZoom(st) !== null);
  return <PersistBadge v={v} zoomed={zoomed} count={zoyiCount} clear={io.clearPersist} />;
}

// The PNG's line for persistence `v` holding `n` records; null when off.
export const persistLine = (v: Persist, n: number) => (v ? t('persistence {time} · {records}', { time: persistText(v), records: records(n) }) : null);
export const persistPngText = () => persistLine(useDev.getState().persist, io.scopeData.persist.records);
