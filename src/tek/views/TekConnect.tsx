// The Tektronix half of the connect screen: over the network (VXI-11, else the scope's socket server, TCP 4000, through
// the bridge: a browser cannot open a TCP port itself) or over USB (USBTMC through WebUSB).
import { t } from '../../i18n';
import { LinkCard } from '../../views/LinkCard';
import { connect } from '../io';
import { webUsb } from '../io/usbtmc';
import { useTek } from '../store';

export function TekConnect() {
  const busy = useTek((s) => s.link === 'connecting');
  return (
    <LinkCard
      storeKey="openosc-panel.tektronix"
      ours={(j) => j.tek === 4000} // a bridge that relays to scopes names their port
      usbOk={!!webUsb() && isSecureContext}
      busy={busy}
      // VXI-11: the socket server when the scope (or the bridge) has none; the socket server: only it.
      protocols={[
        { id: 'vxi11', label: 'VXI-11', note: t('Goes on after a query the scope leaves unanswered, and needs nothing turned on at the scope. A scope without VXI-11 is reached through its socket server.') },
        { id: 'socket', label: t('Socket server'), note: t('About 15 % more frames a second with short records. Turn it on at the scope: Utility → I/O → Socket Server, port 4000. A query the scope leaves unanswered ends the connection.') },
      ]}
      onConnect={(c) => void connect(c.via === 'usb' ? { via: 'usb' } : { via: 'net', host: c.host, bridge: c.bridge, net: c.proto === 'socket' ? 'socket' : undefined })}
      text={{
        title: t('Connect your Tektronix scope'),
        intro: t('MDO3000, MDO4000 or MSO/DPO4000B: the oscilloscope, over the network or USB.'),
        host: t('Scope address (IP or host name)'),
        placeholder: '192.168.1.60',
        ownBridge: t('The bridge serving this page relays to the scope.'),
        noBridge: t('A browser cannot open the scope\'s TCP port itself. Run the bridge on this computer: npm run vb:bridge:pages (nothing to build), or npm run build, then npm run vb:bridge; and open http://localhost:8090/. Or enter the address of a bridge that is running.'),
        usb: [
          t('No bridge: the browser talks to the scope\'s USBTMC interface (WebUSB)'),
          t('Pick the scope (e.g. "MDO3104") in the browser\'s list'),
          t('On Windows the scope needs the WinUSB driver: a VISA\'s own USB driver keeps it from the browser'),
        ],
        noUsb: t('This browser or page has no WebUSB: use Chrome, Edge or Opera on a desktop, from https or localhost.'),
      }}
    />
  );
}
