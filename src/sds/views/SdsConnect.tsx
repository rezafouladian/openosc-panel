// The SDS1000X-E half of the connect screen: over the network (SCPI on TCP 5025, through the bridge: a browser
// cannot open a TCP port itself) or over USB (USBTMC through WebUSB).
import { t } from '../../i18n';
import { webUsb } from '../../io/usbtmc';
import { UDEV_INSTALL } from '../../platform';
import { LinkCard } from '../../views/LinkCard';
import { connect } from '../io';
import { useSds } from '../store';

export function SdsConnect() {
  const busy = useSds((s) => s.link === 'connecting');
  return (
    <LinkCard
      storeKey="openosc-panel.sds"
      ours={(j) => j.sds === 5025} // a bridge that relays to the scopes names their port
      usbOk={!!webUsb() && isSecureContext}
      busy={busy}
      onConnect={(c) => void connect(c.via === 'usb' ? { via: 'usb' } : { via: 'net', host: c.host, bridge: c.bridge })}
      text={{
        title: t('Connect your Siglent SDS oscilloscope'),
        intro: t('SDS1000X-E series: four channels, the oscilloscope over the network or USB.'),
        host: t('Scope address (IP or host name)'),
        placeholder: '192.168.1.60',
        ownBridge: t('The bridge serving this page relays to the scope.'),
        noBridge: t('A browser cannot open the scope\'s TCP port itself. Run the bridge on this computer: npm run vb:bridge:pages (nothing to build), or npm run build, then npm run vb:bridge; and open http://localhost:8090/. Or enter the address of a bridge that is running.'),
        usb: [
          t('No bridge: the browser talks to the scope\'s USBTMC interface (WebUSB)'),
          t('Pick the scope (e.g. "SDS1204X-E") in the browser\'s list'),
        ],
        noUsb: t('This browser or page has no WebUSB: use Chrome, Edge or Opera on a desktop, from https or localhost.'),
        usbOs: {
          windows: t('Windows: the browser opens only a device on the WinUSB driver, and a VISA\'s USBTMC driver (NI-VISA\'s "USB Test and Measurement Device (IVI)", or the one Siglent\'s software installs) may hold the scope ("Access denied"). Replace it with Zadig (zadig.akeo.ie): Options → List All Devices, pick the scope, WinUSB, Replace Driver. VISA programs then cannot reach the scope over USB on this computer; Roll back driver in Device Manager undoes it.'),
          linux: t('Linux: the browser may open the scope only with a udev rule ("Access denied" without it), and the kernel\'s usbtmc driver must let go of it ("Unable to claim interface"). The panel\'s rules do both; install them, then unplug and replug the scope: {command}. Programs using /dev/usbtmc then no longer see Siglent instruments.', { command: UDEV_INSTALL }),
        },
      }}
    />
  );
}
