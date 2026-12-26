// Chromium looks for Bluetooth serial ports too whenever a page asks for a new port (requestPort), and macOS then asks to
// allow Bluetooth, for a meter on a cable. Ports that are allowed already (getPorts) come without that, and pickers.mjs allows
// a meter by its USB IDs: so a request for the meter's port is answered from those. "Show all serial ports" (no filter) still
// asks Chromium. (CommonJS: a sandboxed preload cannot be a module.)
const { contextBridge } = require('electron');

contextBridge.executeInMainWorld({
  func: () => {
    const { serial } = navigator;
    if (!serial) return;
    const ask = serial.requestPort.bind(serial);
    serial.requestPort = async (options) => {
      const wanted = options?.filters ?? [];
      if (!wanted.length) return ask(options);
      const found = (await serial.getPorts()).find((p) => wanted.some((f) => f.usbVendorId === p.getInfo().usbVendorId));
      if (!found) throw new Error('no meter found on USB. Connect its cable, turn it on, and try again');
      return found;
    };
  },
});
