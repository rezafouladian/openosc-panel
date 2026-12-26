// Installable + offline. sw.js only reads the cache; this keeps it equal to what the page just loaded,
// so superseded hashed assets are dropped on the next online visit.
import { language, subscribeLanguage } from './i18n';
import { unsavedData, useDev } from './store';

const CACHE = 'openosc-panel';
// The chosen language's file: named, as its fetch may finish after `load` (or come with a later pick).
const languageFile = () => (language() === 'en' ? [] : [new URL(`lang/${language()}.json`, document.baseURI).href]);

async function syncOfflineCache() {
  await navigator.serviceWorker.register('./sw.js');
  await document.fonts.ready;
  const urls = new Set([
    new URL('./', location.href).href,
    ...performance.getEntriesByType('resource').map((r) => r.name).filter((u) => u.startsWith(location.origin)),
    ...languageFile(),
  ]);
  const cache = await caches.open(CACHE);
  await cache.addAll([...urls]);
  // Read the language again: a pick during addAll cached its file, which this loop must not drop.
  const keep = new Set([...urls, ...languageFile()]);
  for (const req of await cache.keys()) if (!keep.has(req.url)) await cache.delete(req);
}

// Every build has a new hashed entry script, so a different one in the live index.html = new deploy.
const entryOf = (doc: Document, base: string) => {
  const src = doc.querySelector('script[type="module"][src]')?.getAttribute('src');
  return src ? new URL(src, base).href : null;
};
let offered = entryOf(document, location.href); // "Later" = don't ask again for this build

async function checkForUpdate() {
  const res = await fetch('./', { cache: 'no-store' });
  if (!res.ok) return;
  const latest = entryOf(new DOMParser().parseFromString(await res.text(), 'text/html'), res.url);
  if (latest && latest !== offered) {
    offered = latest;
    useDev.getState().set({ update: true });
  }
}

// Only the web build (Pages, installed app) can update: the single file and the module bundle inline their script
// (nothing to compare) and change only with a new download / module firmware, so they never fetch './'.
// Dev server stays uncached and never offers updates; offline/failed checks keep the current copy.
// The update check needs only fetch (Bluefy has no service worker); the offline cache needs the SW.
if (import.meta.env.MODE === 'production' && location.protocol !== 'file:') {
  if ('serviceWorker' in navigator) {
    addEventListener('load', () => void syncOfflineCache().catch(() => {}));
    subscribeLanguage(() => void caches.open(CACHE).then((c) => c.addAll(languageFile())).catch(() => {}));
  }
  const check = () => void checkForUpdate().catch(() => {});
  setInterval(check, 30 * 60_000);
  document.addEventListener('visibilitychange', () => document.visibilityState === 'visible' && check());
}

// Updates only land on the next load, so the way to lose a log is a reload or close: ask first.
addEventListener('beforeunload', (e) => {
  if (unsavedData(useDev.getState())) e.preventDefault();
});
