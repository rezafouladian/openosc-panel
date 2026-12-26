// OpenOSC Panel as a desktop app: the built panel (dist/) in a window of its own, served by a server inside the app that
// is the instrument bridge too (scripts/vb-bridge.mjs), so nothing else has to run. The panel itself is the web build,
// unchanged: it finds the bridge as on a page `npm run bridge` serves. The device choosers a browser has are in pickers.mjs.
import { EventEmitter } from 'node:events';
import { readFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { app, BrowserWindow, dialog, Menu, screen, shell } from 'electron';
import { attachBridge, serveStatic } from '../scripts/vb-bridge.mjs';
import { devicePickers } from './pickers.mjs';

// A fixed port: the page's origin, which its saved settings and recordings belong to, has the port in it.
const PORT = +(process.env.OPENOSC_PORT ?? 18090);
const HOST = `127.0.0.1:${PORT}`, ORIGIN = `http://${HOST}`;
const DIST = fileURLToPath(new URL('../dist', import.meta.url));
const TITLE = 'OpenOSC Panel';
const mac = process.platform === 'darwin';

// Loopback only, and only for requests that name it: a website whose own name resolves to 127.0.0.1 gets nothing.
function serve() {
  const ours = (req) => req.headers.host === HOST;
  const server = createServer((req, res) => {
    // No offline cache in the app: the files are here, and an old copy must not outlive an update.
    if (!ours(req) || req.url === '/sw.js') { res.writeHead(ours(req) ? 404 : 403); return res.end(); }
    serveStatic(DIST, req, res);
  });
  const bridge = new EventEmitter();
  attachBridge(bridge, { log: (m) => console.log(`[bridge] ${m}`) });
  server.on('upgrade', (req, socket, head) => { if (ours(req)) bridge.emit('upgrade', req, socket, head); else socket.destroy(); });
  return new Promise((ok, fail) => { server.on('error', fail); server.listen(PORT, '127.0.0.1', ok); });
}

// ---------------------------------------------------------------- the window
const saved = (name) => join(app.getPath('userData'), name);
function load(name, fallback) { try { return JSON.parse(readFileSync(saved(name), 'utf8')); } catch { return fallback; } }
function save(name, value) { try { writeFileSync(saved(name), JSON.stringify(value)); } catch (e) { console.error(`${name}: ${e.message}`); } }

// Where it was, if a screen still shows that place.
function lastBounds() {
  const b = load('window.json', null);
  if (!b) return { width: 1440, height: 900 };
  const { workArea: w } = screen.getDisplayMatching(b);
  const seen = b.x < w.x + w.width - 100 && b.x + b.width > w.x + 100 && b.y >= w.y && b.y < w.y + w.height - 50;
  return seen ? b : { width: b.width, height: b.height };
}

const isWeb = (url) => /^https:\/\//.test(url);
let win = null, pickers = null, quitting = false;

function openWindow() {
  win = new BrowserWindow({
    ...lastBounds(), minWidth: 380, minHeight: 480, title: TITLE, backgroundColor: '#0d1117',
    ...(process.platform === 'linux' && { icon: join(DIST, 'icon-512.png') }), // the others have it in the program
    webPreferences: {
      preload: fileURLToPath(new URL('./panel-preload.cjs', import.meta.url)),
      backgroundThrottling: false, // a recording goes on while the window is hidden
    },
  });
  const page = win.webContents;
  pickers = devicePickers(win, ORIGIN, { load: () => load('devices.json', []), save: (list) => save('devices.json', list) });
  page.setWindowOpenHandler(({ url }) => { if (isWeb(url)) void shell.openExternal(url); return { action: 'deny' }; });
  page.on('will-navigate', (e) => { if (new URL(e.url).origin !== ORIGIN) { e.preventDefault(); if (isWeb(e.url)) void shell.openExternal(e.url); } });
  // The page asks before a recording is lost (beforeunload). A browser puts the question; here the window would just stay.
  page.on('will-prevent-unload', (e) => {
    const leave = dialog.showMessageBoxSync(win, {
      type: 'warning', buttons: ['Stay', 'Discard'], defaultId: 0, cancelId: 0,
      message: 'Discard the unsaved recording?', detail: 'Its readings have not been exported.',
    });
    if (leave === 1) e.preventDefault(); else quitting = false;
  });
  // The page's process ended by itself: while quitting nothing is left to wait for, else offer to start the page again.
  page.on('render-process-gone', async (_e, { reason }) => {
    if (quitting) return win?.destroy();
    const { response } = await dialog.showMessageBox(win, { type: 'error', buttons: ['Reload', 'Quit'], defaultId: 0, cancelId: 1, message: 'The panel stopped unexpectedly.', detail: `Reason: ${reason}. Reload starts it again; recordings saved so far are offered back.` });
    if (response === 0) page.reload(); else app.exit(0);
  });
  win.on('close', () => save('window.json', win.getNormalBounds()));
  win.on('closed', () => { win = null; });
  void win.loadURL(`${ORIGIN}/`);
}

const line = { type: 'separator' };
function menu() {
  const forget = {
    label: 'Forget Allowed Devices…',
    click: async () => {
      const { response } = await dialog.showMessageBox({ type: 'question', buttons: ['Cancel', 'Forget'], defaultId: 1, cancelId: 0, message: 'Forget the allowed devices?', detail: 'The next USB or serial connection asks which device to use again.' });
      if (response === 1) pickers?.forget();
    },
  };
  const own = mac
    ? { role: 'appMenu', submenu: [{ role: 'about' }, line, forget, line, { role: 'services' }, line, { role: 'hide' }, { role: 'hideOthers' }, { role: 'unhide' }, line, { role: 'quit' }] }
    : { label: 'File', submenu: [forget, line, { role: 'quit' }] };
  Menu.setApplicationMenu(Menu.buildFromTemplate([own, { role: 'editMenu' }, { role: 'viewMenu' }, { role: 'windowMenu' }]));
}

async function start() {
  menu();
  try { await serve(); } catch (e) {
    dialog.showErrorBox(`${TITLE} cannot start`, e.code === 'EADDRINUSE' ? `Another program uses port ${PORT} on this computer. Close it and open ${TITLE} again.` : e.message);
    return app.exit(1);
  }
  openWindow();
}

app.setName(TITLE);
app.setAppUserModelId('io.github.openosc-panel'); // Windows: its own taskbar button
if (process.platform === 'linux') app.commandLine.appendSwitch('enable-features', 'WebBluetooth'); // Chromium has it off there
app.on('before-quit', () => { quitting = true; });
app.on('window-all-closed', () => app.quit()); // also on a Mac: the window is the app
if (app.requestSingleInstanceLock()) {
  app.on('second-instance', () => { if (win?.isMinimized()) win.restore(); win?.focus(); });
  void app.whenReady().then(start);
} else app.quit();
