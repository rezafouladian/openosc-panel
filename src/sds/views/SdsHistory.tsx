import { t } from '../../i18n';
import { HistorySteps } from '../../views/HistorySteps';
import { ChannelHistory } from '../../views/refMenu';
import { PersistPick } from '../../views/ScopePersist';
import { clearHistory, clearPersist, clearRef, freezeRef, loadRefCsv, sdsData, showHistory } from '../io';
import { useSds } from '../store';
import { setZoom } from './SdsSettings';

const get = useSds.getState;
const api = { scopeData: sdsData, clearHistory, clearRef, freezeRef, loadRefCsv };
const steps = () => get().scope.trigMode === 'STOPPED' && sdsData.history.length > 1;
const step = (d: number) => showHistory(get().back + d);

export function historyKey(e: KeyboardEvent) {
  if (e.key === 'Escape') setZoom(1, 0.5);
  if (!steps()) return;
  switch (e.code) {
    case 'Comma': step(1); break;
    case 'Period': step(-1); break;
    case 'Home': showHistory(Infinity); break;
    case 'End': showHistory(0); break;
    default: return;
  }
  e.preventDefault();
}

export function HistoryButtons() {
  const { back } = useSds();
  return steps() && <HistorySteps back={back} n={sdsData.history.length} show={showHistory} step={step}
    title={t('The captures the panel kept (the last 100 at most)')} />;
}

export const persistCount = () => sdsData.persist.records;
export function HistoryMenu() {
  const { scope, persist, set } = useSds();
  return (
    <ChannelHistory id="sds-history" ch={scope.ch} api={api}>
      <PersistPick v={persist} set={(v) => set({ persist: v })} clear={clearPersist} count={persistCount}
        hint={t('Persistence is hidden while zoomed.')}
        about={(time) => t('{time}: a trace seen once fades out over this time, one seen often stays brighter', { time })} />
    </ChannelHistory>
  );
}
