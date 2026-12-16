// The reference waveforms' part of a scope menu, for the ZOYI's History menu (Scope.tsx) and the VirtualBench's
// History menu (vb/views/VbHistory.tsx): freeze CHn as Rn, load a CSV, clear Rn, and the hidden CSV picker.
import { Eraser, FileUp, Snowflake, type LucideIcon } from 'lucide-react';
import { t } from '../i18n';
import { ItemText, MenuItem } from '../ui';

type Row = { Icon: LucideIcon; label: string; hint: string; off: boolean; act: () => void };

// chans: the channels offered (0-based); on: which are on; held: which have a reference.
export function refRows({ chans, on, held, csvHint, freeze, load, clear }: {
  chans: readonly number[]; on: (i: number) => boolean; held: (i: number) => boolean; csvHint: string;
  freeze: (i: number) => void; load: () => void; clear: (i: number) => void;
}): Row[] {
  return [
    ...chans.map((i) => ({ Icon: Snowflake, label: t('Freeze CH{n} as R{n}', { n: i + 1 }), hint: t('The CH{n} trace on screen', { n: i + 1 }), off: !on(i), act: () => freeze(i) })),
    { Icon: FileUp, label: t('Load CSV…'), hint: csvHint, off: false, act: load },
    ...chans.map((i) => ({ Icon: Eraser, label: t('Clear R{n}', { n: i + 1 }), hint: '', off: !held(i), act: () => clear(i) })),
  ];
}

export function MenuRows({ rows }: { rows: Row[] }) {
  return rows.map(({ Icon, label, hint, off, act }) => (
    <MenuItem key={label} disabled={off} onClick={act}>
      <ItemText Icon={Icon} label={label} hint={hint} />
    </MenuItem>
  ));
}

// The file picker a "Load CSV…" row opens: `input` is its ref, onFile gets the file picked.
export function CsvInput({ input, onFile }: { input: React.RefObject<HTMLInputElement | null>; onFile: (f: File) => void }) {
  return <input ref={input} type="file" accept=".csv,text/csv" hidden onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) onFile(f); }} />;
}
