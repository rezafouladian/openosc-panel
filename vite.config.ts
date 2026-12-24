import { defineConfig, loadEnv, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { viteSingleFile } from 'vite-plugin-singlefile';
import { attachBridge, HELLO } from './scripts/vb-bridge.mjs';

// Relative asset URLs: the same build works at / (dev, preview) and at /openosc-panel/ on GitHub Pages.
// `--mode single`: dist/single/openosc-panel.html with JS, CSS and fonts inlined, runs from file:// (no PWA files).
// `--mode bundle`: the same page without web fonts in dist/bundle, for the Wireless Module (scripts/bundle.mjs).
const single = viteSingleFile({ outputFileName: 'openosc-panel.html' });

// The woff2 files don't fit the module's flash: the font imports become empty CSS and --font-sans /
// --font-mono fall back to the system fonts (index.css).
const NO_FONTS = '\0no-fonts.css';
const noFonts: Plugin = {
  name: 'no-fonts',
  enforce: 'pre',
  resolveId: (id) => (id.startsWith('@fontsource-variable/') ? NO_FONTS : null),
  load: (id) => (id === NO_FONTS ? '' : null),
};

// Each lucide icon element carries a random `key` (~1.1 KB gzipped in all) that React only reads in dev warnings.
const lucideKeys: Plugin = {
  name: 'lucide-keys',
  apply: 'build',
  transform: (code, id) => (id.includes('/lucide-react/dist/esm/icons/') ? code.replace(/,\s*key: "\w+"/g, '') : null),
};

// Languages (src/i18n/lang/<id>.json): the web build publishes each as lang/<id>.json, which the app and the module's
// page fetch (src/i18n/loader.ts); the single file has them all inside instead (loader-inline.ts, reached only when MODE is 'single').
type Fs = { readdirSync(dir: URL): string[]; readFileSync(file: URL): Uint8Array };
const { readdirSync, readFileSync } = (globalThis as unknown as { process: { getBuiltinModule(id: 'node:fs'): Fs } }).process.getBuiltinModule('node:fs'); // no @types/node here
const LANG_DIR = new URL('./src/i18n/lang/', import.meta.url);
const languageFiles: Plugin = {
  name: 'language-files',
  generateBundle() {
    for (const f of readdirSync(LANG_DIR).filter((n) => n.endsWith('.json'))) {
      this.emitFile({ type: 'asset', fileName: `lang/${f}`, source: readFileSync(new URL(f, LANG_DIR)) });
    }
  },
  // `npm run dev` emits no bundle: serve the same files there, or a language pick falls back to English.
  configureServer(server) {
    server.middlewares.use('/lang/', (req, res, next) => {
      const f = (req as { url?: string }).url?.slice(1).split('?')[0] ?? ''; // no @types/node here
      if (!readdirSync(LANG_DIR).includes(f) || !f.endsWith('.json')) return next(); // only the listed files: no path from the URL
      res.setHeader('Content-Type', 'application/json');
      res.end(readFileSync(new URL(f, LANG_DIR)));
    });
  },
};

// The Wireless Module's page leaves the VirtualBench and Tektronix panels out (src/views/ConnectFrame.tsx VB_BUILT_IN): their import
// resolves to an empty module, so the build never sees that graph. Dropping the import after the fact is not enough:
// a dynamic import makes every module it shares with the page lazily initialized, ~4.7 kB gzipped (measured).
const VB_OFF = '\0vb-off';
const noVb: Plugin = {
  name: 'no-vb',
  enforce: 'pre',
  resolveId: (id) => (id === './vb/views/VbRoot' || id === './tek/views/TekRoot' || id === './sdm/views/SdmRoot' || id === './sds/views/SdsRoot' || id === './spd/views/SpdRoot' ? VB_OFF : null),
  load: (id) => (id === VB_OFF ? 'export default () => null;' : null),
};

// Debugging only (`npm run dev`, no build has it): the module refuses a WebSocket from http://localhost (403), so
// /scpi is proxied to it with the Origin it accepts. `OPENOSC_HOST=192.168.4.1 npm run dev` for another address.
// Node's lookup of openosc.local waits ~5 s for an IPv6 answer the module never sends (measured), longer than
// the panel's 4 s open timeout: its IPv4 is resolved once, at start (restart the dev server if the module was off).
type Dns = { promises: { lookup(host: string, options: { family: 4 }): Promise<{ address: string }> } };
const node = globalThis as unknown as { process: { getBuiltinModule(id: 'node:dns'): Dns } }; // no @types/node here

async function moduleProxy(mode: string) {
  const host = loadEnv(mode, '.', 'OPENOSC_').OPENOSC_HOST || 'openosc.local';
  const ip = await node.process.getBuiltinModule('node:dns').promises.lookup(host, { family: 4 }).then((r) => r.address, () => host);
  return { '/scpi': { target: `http://${ip}:5026`, ws: true, headers: { origin: `http://${host}` } } };
}

// The VirtualBench bridge (scripts/vb-bridge.mjs) on the dev and preview servers: /vb relays a WebSocket to a
// VirtualBench's TCP 9090, /vb/hello tells the panel it is there.
type Hello = { middlewares: { use(path: string, fn: (req: unknown, res: { setHeader(k: string, v: string): void; end(s: string): void }) => void): void }; httpServer: unknown };
const withBridge = (server: Hello) => {
  if (server.httpServer) attachBridge(server.httpServer as never, { log: (m) => console.log(`[vb-bridge] ${m}`) });
  server.middlewares.use('/vb/hello', (_req, res) => { res.setHeader('Content-Type', 'application/json'); res.end(HELLO); });
};
const vbBridge: Plugin = { name: 'vb-bridge', configureServer: (s) => withBridge(s as never), configurePreviewServer: (s) => withBridge(s as never) };

export default defineConfig(async ({ mode, command }) => {
  const oneFile = mode === 'single' || mode === 'bundle';
  return {
    base: './',
    server: command === 'serve' ? { proxy: await moduleProxy(mode) } : {},
    define: { __PANEL_REMOTE__: mode === 'bundle' },
    plugins: [react(), tailwindcss(), lucideKeys, oneFile && single, mode === 'bundle' && noFonts, mode === 'bundle' && noVb, !oneFile && languageFiles, vbBridge],
    build: oneFile ? { outDir: `dist/${mode}`, copyPublicDir: false } : {},
  };
});
