// The device choosers a browser puts up for navigator.serial, usb, hid and bluetooth: Electron has none, only events with
// the devices that match. One sheet for all four (picker.html). A picked USB, HID or serial device is remembered, as a
// browser does, so that the panel finds it again without asking; "Forget Allowed Devices" in the menu undoes that.
import { fileURLToPath } from 'node:url';
import { BrowserWindow, dialog, ipcMain } from 'electron';

const here = (name) => fileURLToPath(new URL(name, import.meta.url));
const hex = (v) => (v === undefined || v === '' ? '' : Number(v).toString(16).padStart(4, '0'));
const FOR = {
  serial: { title: 'Choose a serial port', empty: 'No serial port. Connect the meter by USB and turn it on.' },
  usb: { title: 'Choose a USB instrument', empty: 'No matching instrument. Connect it by USB and turn it on.' },
  hid: { title: 'Choose a USB instrument', empty: 'No matching instrument. Connect it by USB and turn it on.' },
  bluetooth: { title: 'Choose a Bluetooth device', empty: 'Searching… Turn on Bluetooth in the meter\'s settings.' },
  pin: { title: 'Enter the PIN the meter shows', pin: true },
};

// What a device of each kind is called, and what it is remembered by.
const nameOf = (d) => d.displayName || d.productName || d.name || d.deviceName || d.portName || 'Unnamed device';
const idOf = (d) => d.portId ?? d.deviceId;
function detailOf(d) {
  const ids = d.vendorId === undefined || d.vendorId === '' ? '' : `${hex(d.vendorId)}:${hex(d.productId)}`;
  return [d.manufacturerName, d.portName, d.serialNumber && `S/N ${d.serialNumber}`, ids].filter(Boolean).join(' · ');
}
// Electron lists a serial port with vendorId, productId, serialNumber and displayName or portName, but asks about it (the device
// permission handler) with vendor_id, product_id, serial_number and name. USB and HID devices have the first names in both.
// On Windows it asks with the port's instance ID alone (USB\VID_0483&PID_572A\…), which has the USB IDs in it.
function markOf(kind, d) {
  const instance = d.deviceInstanceId ?? d.device_instance_id;
  const usb = /VID_([0-9A-F]{4})&PID_([0-9A-F]{4})[^\\]*\\(.*)/i.exec(instance ?? '');
  if (usb) return [kind, usb[1].toLowerCase(), usb[2].toLowerCase(), usb[3], ''].join('|');
  const vendor = hex(d.vendorId ?? d.vendor_id), product = hex(d.productId ?? d.product_id);
  const name = instance ?? d.displayName ?? d.name ?? d.portName ?? '';
  return [kind, vendor, product, d.serialNumber ?? d.serial_number ?? '', vendor ? '' : name].join('|');
}
// A VirtualBench is four HID interfaces: one row, whichever of them stands for it.
const rowOf = (kind, d) => (kind === 'bluetooth' ? idOf(d) : kind === 'serial' ? d.portName : `${markOf(kind, d)}|${d.serialNumber ? '' : nameOf(d)}`);

// An OpenOSC meter's own USB IDs (VID, PID in src/link.ts): allowed without asking, see panel-preload.cjs.
const METER = 'serial|0483|572a|';

export function devicePickers(win, origin, store) {
  const page = win.webContents, ses = page.session;
  let allowed = new Set(store.load());
  let ask = null; // the chooser that is up: { kind, rows, answer, sheet, ready }

  const list = () => [...ask.rows.values()].map((d) => ({ id: idOf(d), name: nameOf(d), detail: detailOf(d) }));
  const show = () => { if (ask?.ready) ask.sheet.webContents.send('picker:show', { ...FOR[ask.kind], devices: list() }); };

  // The answer: a device's id (or the PIN typed), or none ('': "cancelled").
  function finish(id) {
    if (!ask) return;
    const { kind, rows, answer, sheet } = ask;
    ask = null;
    const picked = [...rows.values()].find((d) => idOf(d) === id);
    if (picked && kind !== 'bluetooth') { allowed.add(markOf(kind, picked)); store.save([...allowed]); }
    if (!sheet.isDestroyed()) sheet.destroy();
    answer(picked || kind === 'pin' ? id : '');
  }

  function open(kind, devices, answer) {
    finish('');
    const sheet = new BrowserWindow({
      parent: win, modal: true, show: false, width: 460, height: kind === 'pin' ? 190 : 360, resizable: false, minimizable: false, maximizable: false,
      webPreferences: { preload: here('./picker-preload.cjs') },
    });
    if (process.platform !== 'darwin') sheet.removeMenu();
    ask = { kind, rows: new Map(devices.map((d) => [rowOf(kind, d), d])), answer, sheet, ready: false };
    sheet.webContents.on('did-finish-load', () => { if (ask?.sheet === sheet) { ask.ready = true; show(); } });
    sheet.once('ready-to-show', () => { if (!sheet.isDestroyed()) sheet.show(); });
    sheet.on('closed', () => { if (ask?.sheet === sheet) finish(''); });
    void sheet.loadFile(here('./picker.html'));
  }
  const change = (kind, d, there) => {
    if (ask?.kind !== kind) return;
    if (there) ask.rows.set(rowOf(kind, d), d); else ask.rows.delete(rowOf(kind, d));
    show();
  };

  ses.on('select-serial-port', (e, ports, _page, answer) => { e.preventDefault(); open('serial', ports, answer); });
  ses.on('select-usb-device', (e, { deviceList }, answer) => { e.preventDefault(); open('usb', deviceList, (id) => answer(id || undefined)); });
  ses.on('select-hid-device', (e, { deviceList }, answer) => { e.preventDefault(); open('hid', deviceList, (id) => answer(id || undefined)); });
  for (const [event, there] of [['added', true], ['removed', false]]) {
    ses.on(`serial-port-${event}`, (_e, port) => change('serial', port, there));
    ses.on(`usb-device-${event}`, (_e, device) => change('usb', device, there));
    ses.on(`hid-device-${event}`, (_e, { device }) => change('hid', device, there));
  }
  // Bluetooth is a search: the event comes again with each device heard, all of them so far.
  page.on('select-bluetooth-device', (e, devices, answer) => {
    e.preventDefault();
    if (ask?.kind !== 'bluetooth') return open('bluetooth', devices, answer);
    ask.answer = answer;
    ask.rows = new Map(devices.map((d) => [rowOf('bluetooth', d), d]));
    show();
  });
  // Pairing: macOS asks for the PIN itself, on Windows and Linux the app has to.
  if (process.platform !== 'darwin') ses.setBluetoothPairingHandler(async ({ pairingKind, pin }, answer) => {
    if (pairingKind === 'providePin') return open('pin', [], (typed) => answer({ confirmed: typed !== '', pin: typed }));
    const { response } = await dialog.showMessageBox(win, { type: 'question', buttons: ['Cancel', 'Pair'], defaultId: 1, cancelId: 0, message: 'Pair with this device?', detail: pin ? `It should show the PIN ${pin}.` : undefined });
    answer({ confirmed: response === 1 });
  });
  page.on('did-start-navigation', (e) => { if (e.isMainFrame && !e.isSameDocument) finish(''); }); // who asked is gone

  ipcMain.on('picker:pick', (e, id) => { if (ask && e.sender === ask.sheet.webContents) finish(typeof id === 'string' ? id : ''); });

  // The panel's page may ask for what it uses; anything else, and any other page, gets no.
  const NEEDS = new Set(['serial', 'usb', 'hid', 'bluetooth', 'clipboard-sanitized-write', 'fullscreen', 'persistent-storage', 'screen-wake-lock', 'local-network', 'local-network-access', 'loopback-network']);
  const from = (url) => { try { return new URL(url).origin; } catch { return ''; } };
  ses.setPermissionCheckHandler((_page, permission, asking) => NEEDS.has(permission) && from(asking) === origin);
  ses.setPermissionRequestHandler((asking, permission, answer) => answer(NEEDS.has(permission) && from(asking?.getURL()) === origin));
  ses.setDevicePermissionHandler(({ deviceType, origin: asking, device }) => {
    const mark = markOf(deviceType, device);
    return from(asking) === origin && (mark.startsWith(METER) || allowed.has(mark));
  });

  return { forget() { allowed = new Set(); store.save([]); } };
}
