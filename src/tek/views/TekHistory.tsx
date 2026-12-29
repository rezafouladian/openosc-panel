// The Tektronix scope's History menu (persistence, references, the frame history: io/captures.ts), its steps on the
// stopped plot and their keys.
import { t } from '../../i18n';
import { historyKey, HistorySteps } from '../../views/HistorySteps';
import { shownRefs } from '../../scopeAnalysis';
import { ChannelHistory, RefLabels } from '../../views/refMenu';
import { PersistBadge, PersistPick } from '../../views/ScopePersist';
import * as io from '../io';
import { useTek } from '../store';

const get = useTek.getState;
const count = () => io.scopeData.persist.records;

export function TekHistoryMenu() {
  const ch = useTek((s) => s.scope.ch), n = useTek((s) => s.info?.channels ?? 4), persist = useTek((s) => s.persist);
  useTek((s) => s.refSeq);
  return (
    <ChannelHistory id="tek-scope-history" ch={ch.slice(0, n)} api={io}>
      <PersistPick v={persist} set={(v) => get().set({ persist: v })} count={count} clear={io.clearPersist}
        hint={t('Rare glitch: Normal sweep with ∞ keeps every capture that comes.')}
        about={(time) => t('{time}: a trace seen once fades out over this time, one seen often stays brighter', { time })} />
    </ChannelHistory>
  );
}

// On the plot, in Y-T: the references shown, and persistence while on.
export function TekViewLabels() {
  useTek((s) => s.refSeq);
  const v = useTek((s) => s.persist);
  return <><RefLabels refs={shownRefs(io.scopeData.refs, useTek((s) => s.units))} /><PersistBadge v={v} zoomed={false} count={count} clear={io.clearPersist} /></>;
}

export function TekHistorySteps() {
  const on = useTek(io.historyOn), back = useTek((s) => s.back);
  useTek((s) => s.frameSeq); // the history's length lives in io
  if (!on) return null;
  return <HistorySteps back={back} n={io.scopeData.history.length} show={io.showHistory} step={(d) => io.showHistory(get().back + d)}
    title={t('The captures the panel kept (the last 100 at most)')} />;
}

// Esc: the scope's zoom off; the history keys while stepping.
export function otherKey(e: KeyboardEvent) {
  const s = get();
  if (e.key === 'Escape' && s.scope.zoom.on) s.patch('scope', { zoom: { ...s.scope.zoom, on: false } });
  if (io.historyOn(s)) historyKey(e, s.back, io.showHistory);
}
