// The SDM3055 half of the connect screen: over the network (SCPI on TCP 5025, through the bridge: a browser cannot
// open a TCP port itself) or over USB (USBTMC through WebUSB; not yet tried on the meter).
import { t } from '../../i18n';
import { webUsb } from '../../io/usbtmc';
import { UDEV_INSTALL } from '../../platform';
import { LinkCard } from '../../views/LinkCard';
import { connect } from '../io';
import { useSdm } from '../store';

export function SdmConnect() {
  const busy = useSdm((s) => s.link === 'connecting');
  return (
    <LinkCard
      storeKey="openosc-panel.sdm"
      ours={(j) => j.sdm === 5025} // a bridge that relays to the meters names their port
      usbOk={!!webUsb() && isSecureContext}
      busy={busy}
      onConnect={(c) => void connect(c.via === 'usb' ? { via: 'usb' } : { via: 'net', host: c.host, bridge: c.bridge })}
      text={{
        title: t('Connect your Siglent SDM multimeter'),
        intro: t('SDM3055: DC / AC voltage and current, resistance, capacitance, frequency, continuity, diode and temperature.'),
        host: t('Multimeter address (IP or host name)'),
        placeholder: '192.168.1.70',
        ownBridge: t('The bridge serving this page relays to the multimeter.'),
        noBridge: t('A browser cannot open the multimeter\'s TCP port itself. Run the bridge on this computer: npm run vb:bridge:pages (nothing to build), or npm run build, then npm run vb:bridge; and open http://localhost:8090/. Or enter the address of a bridge that is running.'),
        usb: [
          t('No bridge: the browser talks to the multimeter\'s USBTMC interface (WebUSB)'),
          t('Pick the multimeter (e.g. "SDM3055") in the browser\'s list'),
        ],
        noUsb: t('This browser or page has no WebUSB: use Chrome, Edge or Opera on a desktop, from https or localhost.'),
        usbOs: {
          windows: t('Windows: the browser opens only a device on the WinUSB driver, and a VISA\'s USBTMC driver (NI-VISA\'s "USB Test and Measurement Device (IVI)", or the one Siglent\'s software installs) may hold the multimeter ("Access denied"). Replace it with Zadig (zadig.akeo.ie): Options → List All Devices, pick the multimeter, WinUSB, Replace Driver. VISA programs then cannot reach the multimeter over USB on this computer; Roll back driver in Device Manager undoes it.'),
          linux: t('Linux: the browser may open the multimeter only with a udev rule ("Access denied" without it), and the kernel\'s usbtmc driver must let go of it ("Unable to claim interface"). The panel\'s rules do both; install them, then unplug and replug the multimeter: {command}. Programs using /dev/usbtmc then no longer see Siglent instruments.', { command: UDEV_INSTALL }),
        },
      }}
    />
  );
}
