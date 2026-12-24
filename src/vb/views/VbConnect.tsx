// The VirtualBench half of the connect screen: over the network through the bridge (a browser cannot open TCP 9090
// itself), or over USB with WebHID (no driver).
import { t } from '../../i18n';
import { UDEV_INSTALL } from '../../platform';
import { LinkCard } from '../../views/LinkCard';
import * as vb from '../io';
import { useVb } from '../store';

export function VbConnect() {
  const busy = useVb((s) => s.link === 'connecting');
  return (
    <LinkCard
      storeKey="openosc-panel.virtualbench"
      ours={(j) => j.bridge === 'virtualbench' && j.vb !== false} // false: a bridge run with --only tek
      usbOk={!!vb.hid() && isSecureContext}
      busy={busy}
      onConnect={(c) => void vb.connect(c.via === 'usb' ? { via: 'usb' } : { via: 'net', host: c.host, bridge: c.bridge })}
      text={{
        title: t('Connect your NI VirtualBench'),
        intro: t('VB-8012, VB-8034 or VB-8054, or Digilent Analog Discovery Pro ADP5250, ADP5470 or ADP5490: multimeter, oscilloscope, function generator, power supply and digital I/O.'),
        host: t('VirtualBench address (IP or host name)'),
        placeholder: '192.168.1.50',
        ownBridge: t('The bridge serving this page relays to the VirtualBench (TCP 9090).'),
        noBridge: t('A browser cannot open the VirtualBench\'s TCP port itself. Run the bridge on this computer: npm run vb:bridge:pages (nothing to build), or npm run build, then npm run vb:bridge; and open http://localhost:8090/. Or enter the address of a bridge that is running.'),
        usb: [t('No driver: the browser talks to the VirtualBench\'s HID interface (WebHID)'), t('Pick the "NI VB-80xx" or Digilent ADP entry in the browser\'s list'), t('USB is slower than Ethernet: the scope reads fewer points per frame')],
        noUsb: t('This browser or page has no WebHID: use Chrome, Edge or Opera on a desktop, from https or localhost.'),
        usbOs: {
          windows: t('Windows: NI\'s driver (from the VirtualBench software or WaveForms) keeps the VirtualBench out of the browser\'s list. In Device Manager, under VirtualBench Devices, switch each "Interface 1–4 of 4" to "USB Input Device" (Update driver → Browse my computer → Let me pick). NI\'s own apps then cannot reach it over USB on this computer; Roll back driver undoes it.'),
          linux: t('Linux: the browser may open the VirtualBench only with a udev rule ("Failed to open the device" without it). Install the panel\'s rules, then unplug and replug the VirtualBench: {command}', { command: UDEV_INSTALL }),
        },
      }}
    />
  );
}
