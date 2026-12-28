// The SDS1000X-E panel's entry, loaded on demand (App.tsx): its connect card until a scope is connected, then the panel.
import { ConnectFrame, type Family } from '../../views/ConnectFrame';
import { InstrumentApp } from '../../views/InstrumentApp';
import { ErrorNote } from '../../ui';
import { disconnect } from '../io';
import { useSds } from '../store';
import { SdsConnect } from './SdsConnect';
import { SdsScopeView } from './SdsScope';

const frames = () => useSds.getState().frameSeq;

export default function SdsRoot({ onFamily }: { onFamily: (f: Family) => void }) {
  const link = useSds((s) => s.link), info = useSds((s) => s.info), error = useSds((s) => s.error);
  const setError = (text: string | null) => useSds.getState().set({ error: text });
  if (link === 'connected') {
    return <InstrumentApp frames={frames} info={info} error={error} setError={setError} onDisconnect={disconnect}><SdsScopeView /></InstrumentApp>;
  }
  return (
    <>
      <ConnectFrame family="sds" onFamily={onFamily} busy={link === 'connecting'}><SdsConnect /></ConnectFrame>
      {error && <ErrorNote text={error} onDismiss={() => setError(null)} />}
    </>
  );
}
