// The SPD3303X panel's entry, loaded on demand (App.tsx): its connect card until a supply is connected, then the panel.
import { t } from '../../i18n';
import { ErrorNote } from '../../ui';
import { ConnectFrame, type Family } from '../../views/ConnectFrame';
import { InstrumentApp } from '../../views/InstrumentApp';
import { LinkCard } from '../../views/LinkCard';
import { connect, disconnect } from '../io';
import { useSpd } from '../store';
import { SpdSupply } from './SpdSupply';

export default function SpdRoot({ onFamily }: { onFamily: (f: Family) => void }) {
  const link = useSpd((s) => s.link), info = useSpd((s) => s.info), error = useSpd((s) => s.error);
  const setError = (text: string | null) => useSpd.getState().set({ error: text });
  if (link === 'connected') return <InstrumentApp info={info} error={error} setError={setError} onDisconnect={disconnect}><SpdSupply /></InstrumentApp>;
  return (
    <>
      <ConnectFrame family="spd" onFamily={onFamily} busy={link === 'connecting'}><SpdConnect /></ConnectFrame>
      {error && <ErrorNote text={error} onDismiss={() => setError(null)} />}
    </>
  );
}

// Over the network only: its USB (USBTMC) has not been tried.
function SpdConnect() {
  const busy = useSpd((s) => s.link === 'connecting');
  return (
    <LinkCard
      netOnly
      storeKey="openosc-panel.spd"
      ours={(j) => j.spd === 5025} // a bridge that relays to the supplies names their port
      usbOk={false}
      busy={busy}
      onConnect={(c) => void connect({ host: c.host, bridge: c.bridge })}
      text={{
        title: t('Connect your Siglent SPD power supply'),
        intro: t('SPD3303X and SPD3303X-E: both adjustable outputs, series and parallel, the timer and the fixed output. Connecting changes nothing at the supply.'),
        host: t('Supply address (IP or host name)'),
        placeholder: '192.168.1.80',
        ownBridge: t('The bridge serving this page relays to the supply.'),
        noBridge: t('A browser cannot open the supply\'s TCP port itself. Run the bridge on this computer: npm run vb:bridge:pages (nothing to build), or npm run build and npm run vb:bridge, then open http://localhost:8090/.'),
        usb: [], noUsb: '',
      }}
    />
  );
}
