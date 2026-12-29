import { t } from '../../i18n';
import { shownRefs } from '../../scopeAnalysis';
import { ChannelHistory, RefLabels } from '../../views/refMenu';
import { PersistBadge, PersistPick } from '../../views/ScopePersist';
import * as vb from '../io';
import { useVb, type VbState } from '../store';
import { PhosphorPick } from './VbPhosphor';

export function HistoryMenu() {
  const ch = useVb((s) => s.scope.ch), n = useVb((s) => s.info?.channels ?? 4);
  useVb((s) => s.refSeq);
  return <ChannelHistory id="vb-scope-history" ch={ch.slice(0, n)} api={vb}><PhosphorPick /><Persistence /></ChannelHistory>;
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

export function VbRefLabels() {
  useVb((s) => s.refSeq);
  return <RefLabels refs={shownRefs(vb.scopeData.refs, useVb((s) => s.units))} />;
}
