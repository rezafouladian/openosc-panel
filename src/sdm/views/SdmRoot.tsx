// The SDM3055 panel's entry, loaded on demand (App.tsx): its connect card until a meter is connected, then the panel.
import { ConnectFrame, type Family } from '../../views/ConnectFrame';
import { InstrumentApp } from '../../views/InstrumentApp';
import { ErrorNote } from '../../ui';
import { disconnect } from '../io';
import { useSdm } from '../store';
import { SdmConnect } from './SdmConnect';
import { SdmDmm } from './SdmDmm';

export default function SdmRoot({ onFamily }: { onFamily: (f: Family) => void }) {
  const link = useSdm((s) => s.link), info = useSdm((s) => s.info), error = useSdm((s) => s.error);
  const dismiss = () => useSdm.getState().set({ error: null });
  if (link === 'connected') {
    return <InstrumentApp meter info={info} error={error} onDismissError={dismiss} onDisconnect={disconnect}><SdmDmm /></InstrumentApp>;
  }
  return (
    <>
      <ConnectFrame family="sdm" onFamily={onFamily} busy={link === 'connecting'}><SdmConnect /></ConnectFrame>
      {error && <ErrorNote text={error} onDismiss={dismiss} />}
    </>
  );
}
