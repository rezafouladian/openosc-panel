// The VirtualBench scope's History menu, as the ZOYI's: persistence (io/scope.ts persistRecord), the frame history's
// Clear (its steps are on the plot: VbScope.tsx HistoryButtons), then the reference
// waveforms R1–R4 (scopeData.refs: a channel's last capture frozen, or this panel's scope CSV loaded back, each drawn
// dimmed and dashed on its channel's scale).
import { ChevronDown, Eraser, History } from 'lucide-react';
import { useRef } from 'react';
import { t } from '../../i18n';
import { CH_COLOR, ItemText, Menu, MenuItem, useToast } from '../../ui';
import { CsvInput, MenuRows, refRows } from '../../views/refMenu';
import { PersistBadge, PersistPick } from '../../views/ScopePersist';
import * as vb from '../io';
import { useVb, type VbState } from '../store';

export function HistoryMenu() {
  const ch = useVb((s) => s.scope.ch), n = useVb((s) => s.info?.channels ?? 4);
  useVb((s) => s.refSeq);
  const { toast, say } = useToast();
  const file = useRef<HTMLInputElement>(null);
  const chans = Array.from({ length: n }, (_, i) => i), refs = vb.scopeData.refs;
  const load = async (f: File) => {
    const r = vb.loadRefCsv(await f.text());
    say('error' in r ? `${f.name}: ${r.error}` : t('{name} loaded: {list}', { name: f.name, list: r.chans.map((i) => `R${i + 1}`).join(', ') }), 4000);
  };
  const rows = refRows({
    chans, on: (i) => ch[i].on, held: (i) => !!refs[i], csvHint: t('A scope CSV exported here: CHn → Rn'),
    freeze: (i) => { if (!vb.freezeRef(i)) say(t('No CH{n} trace to freeze yet', { n: i + 1 })); },
    load: () => file.current?.click(), clear: vb.clearRef,
  });
  return (
    <span className="flex items-center gap-2">
      <Menu id="vb-scope-history" title={t('Persistence and reference waveforms')} className="w-72 text-xs" trigger={<><History size={13} /> {t('History')} <ChevronDown size={12} /></>}>
        <Persistence />
        <div className="mx-2 my-1 border-t border-border" />
        <MenuItem onClick={() => { vb.clearHistory(); say(t('Frame history cleared')); }}>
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

const count = () => vb.scopeData.persist.records;
const setPersist = (persist: VbState['persist']) => useVb.getState().set({ persist });

function Persistence() {
  return <PersistPick v={useVb((s) => s.persist)} set={setPersist} count={count} clear={vb.clearPersist}
    hint={t('Rare glitch: trigger on it (Pulse width, Normal sweep) with ∞, so every capture that comes holds it.')}
    about={(time) => t('{time}: a trace seen once fades out over this time, one seen often stays brighter', { time })} />;
}

// On the plot while persistence is on (Y-T): its setting, the count and Clear.
export function VbPersistChip() {
  const v = useVb((s) => (s.xy ? 0 : s.persist)), zoomed = useVb((s) => s.zoom !== null);
  return <PersistBadge v={v} zoomed={zoomed} count={count} clear={vb.clearPersist} />;
}

// The plot's label for each reference shown.
export function RefLabels() {
  useVb((s) => s.refSeq);
  return vb.scopeData.refs.map((r, i) => r && (
    <span key={`r${i}`} className="opacity-60" style={{ color: CH_COLOR[i] }} title={t("Reference on CH{n}'s scale", { n: i + 1 })}>R{i + 1}</span>
  ));
}
