// The reference waveforms' part of a scope menu, for the ZOYI's History menu (Scope.tsx) and the VirtualBench's
// History menu (vb/views/VbHistory.tsx): freeze CHn as Rn, load a CSV, clear Rn, and the hidden CSV picker.
import { useRef, type ReactNode } from 'react';
import { ChevronDown, History, Eraser, FileUp, Snowflake, type LucideIcon } from 'lucide-react';
import { t } from '../i18n';
import { ItemText, MenuItem, Menu, useToast } from '../ui';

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

type HistoryApi = {
  scopeData: { refs: readonly unknown[] }; clearHistory: () => void;
  loadRefCsv: (text: string) => { error: string } | { chans: number[] };
  freezeRef: (i: number) => boolean; clearRef: (i: number) => void;
};

export function ChannelHistory({ id, ch, api, children }: {
  id: string; ch: { on: boolean }[]; api: HistoryApi; children: ReactNode;
}) {
  const n = ch.length;
  const { toast, say } = useToast();
  const file = useRef<HTMLInputElement>(null);
  const chans = Array.from({ length: n }, (_, i) => i), refs = api.scopeData.refs;
  const load = async (f: File) => {
    const r = api.loadRefCsv(await f.text());
    say('error' in r ? `${f.name}: ${r.error}` : t('{name} loaded: {list}', { name: f.name, list: r.chans.map((i) => `R${i + 1}`).join(', ') }), 4000);
  };
  const rows = refRows({
    chans, on: (i) => ch[i].on, held: (i) => !!refs[i], csvHint: t('A scope CSV exported here: CHn → Rn'),
    freeze: (i) => { if (!api.freezeRef(i)) say(t('No CH{n} trace to freeze yet', { n: i + 1 })); },
    load: () => file.current?.click(), clear: api.clearRef,
  });
  return (
    <span className="flex items-center gap-2">
      <Menu id={id} title={t('Persistence and reference waveforms')} className="w-72 text-xs" trigger={<><History size={13} /> {t('History')} <ChevronDown size={12} /></>}>
        {children}
        <div className="mx-2 my-1 border-t border-border" />
        <MenuItem onClick={() => { api.clearHistory(); say(t('Frame history cleared')); }}>
          <ItemText Icon={Eraser} label={t('Clear frame history')} hint={t('The captures kept to step back through when stopped (the held one stays)')} />
        </MenuItem>
        <div className="mx-2 my-1 border-t border-border" />
        <div className="px-2 pt-1 font-semibold">{t('References')}</div>
        <MenuRows rows={rows} />
      </Menu>
      {toast && <span className="text-xs text-amber">{toast}</span>}
      <CsvInput input={file} onFile={(f) => void load(f)} />
    </span>
  );
}
