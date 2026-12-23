import { t } from '../../i18n';
import { CH_COLOR } from '../../ui';
import { ChannelHistory } from '../../views/refMenu';
import { PersistBadge, PersistPick } from '../../views/ScopePersist';
import * as vb from '../io';
import { useVb, type VbState } from '../store';

export function HistoryMenu() {
  const ch = useVb((s) => s.scope.ch), n = useVb((s) => s.info?.channels ?? 4);
  useVb((s) => s.refSeq);
  return <ChannelHistory id="vb-scope-history" ch={ch.slice(0, n)} api={vb}><Persistence /></ChannelHistory>;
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
