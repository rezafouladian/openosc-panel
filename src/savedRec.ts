// A multimeter recording's copy in IndexedDB, for the ZOYI's (io/saved.ts) and the VirtualBench's (vb/io/dmm.ts):
// storage mirrors the Recording (an empty one clears it). One tab owns each (Web Lock); a failure only changes the
// save state, the recording in memory never depends on it. The owner adds its own fields to the stored meta (`meta`)
// and says when the recording changed (`changed`).
import { flushPlan, type Recording, type SavedChunk } from './recording';
import type { SaveOff, SaveState } from './store';

// What storage holds besides the chunks; `schema` other than the owner's: written by another version, not restored.
type SavedMeta<M> = M & { schema: number; length: number; valid: number; last: number };

const FLUSH_MS = 5000;

const request = <T,>(r: IDBRequest<T>) => new Promise<T>((resolve, reject) => { r.onsuccess = () => resolve(r.result); r.onerror = () => reject(r.error); });
const done = (tx: IDBTransaction) => new Promise<void>((resolve, reject) => {
  tx.oncomplete = () => resolve();
  tx.onabort = () => reject(tx.error ?? new Error('transaction aborted'));
});
const clearStores = (tx: IDBTransaction) => { tx.objectStore('chunks').clear(); tx.objectStore('meta').clear(); };

function openDb(name: string) {
  const r = indexedDB.open(name, 1);
  r.onupgradeneeded = () => { r.result.createObjectStore('chunks'); r.result.createObjectStore('meta'); };
  return request(r);
}

export function savedRecording<M extends object>(o: {
  db: string; lock: string; schema: number; rec: Recording;
  meta: () => M; // read when the recording has readings
  held: () => boolean; // a saved recording is on offer: storage is not written until it is restored or discarded
  status: (s: SaveState) => void;
  found: (m: SavedMeta<M>, known: boolean) => void; // a saved recording with readings, when storage opened
}) {
  const { rec } = o;
  let db: IDBDatabase | null = null;
  let mark = { gen: rec.gen, length: 0 }; // what storage holds; length 0 = nothing
  let writing = false, flushedAt = 0, timer = 0;
  let releaseLock: (() => void) | null = null;
  const off = (why: SaveOff) => o.status({ kind: 'off', why });
  const readMeta = (tx: IDBTransaction) => request<SavedMeta<M> | undefined>(tx.objectStore('meta').get('rec'));

  // Held for the page's lifetime; false when another tab has it.
  const holdLock = (): Promise<boolean> => {
    if (!navigator.locks) return Promise.resolve(true);
    return new Promise((resolve, reject) => {
      navigator.locks.request(o.lock, { ifAvailable: true }, (lock) => {
        resolve(!!lock);
        return lock ? new Promise<void>((r) => { releaseLock = r; }) : undefined;
      }).catch(reject);
    });
  };

  // One transaction from one moment: the chunk slices and the meta are read before any await.
  const flush = () => {
    if (!db || writing || o.held()) return;
    flushedAt = performance.now();
    const plan = flushPlan(mark, rec);
    if (!plan) return;
    const tx = db.transaction(['chunks', 'meta'], 'readwrite');
    if (plan.clear) clearStores(tx);
    if (plan.from !== null) {
      for (let k = plan.from; k < rec.chunks.length; k++) tx.objectStore('chunks').put(rec.chunk(k), k);
      const meta: SavedMeta<M> = { ...o.meta(), schema: o.schema, length: rec.length, valid: rec.valid, last: rec.last! };
      tx.objectStore('meta').put(meta, 'rec');
    }
    const next = { gen: rec.gen, length: plan.from === null ? 0 : rec.length };
    writing = true;
    done(tx).then(
      () => { mark = next; o.status(plan.from === null ? { kind: 'idle' } : { kind: 'saved', at: Date.now() }); },
      (e: unknown) => off(e instanceof DOMException && e.name === 'QuotaExceededError' ? 'full' : 'failed'), // retried next tick
    ).finally(() => { writing = false; });
  };
  const onHide = () => { if (document.visibilityState === 'hidden') flush(); };

  return {
    async start() {
      if (typeof indexedDB === 'undefined') return off('unavailable');
      if (!(await holdLock())) return off('other-tab');
      try {
        // `db` only once the offer is known: a flush before it would write over the saved recording.
        const d = await openDb(o.db);
        const m = await readMeta(d.transaction('meta'));
        mark = { gen: rec.gen, length: m?.length ?? 0 };
        if (m && m.valid > 0) o.found(m, m.schema === o.schema);
        db = d;
      } catch {
        return off('unavailable');
      }
      timer = window.setInterval(flush, FLUSH_MS);
      addEventListener('pagehide', flush);
      document.addEventListener('visibilitychange', onHide);
    },
    // Hidden, Chrome runs the interval about once a minute while readings keep coming: each one that finds the last
    // save FLUSH_MS old saves too.
    changed() { if (performance.now() - flushedAt >= FLUSH_MS) flush(); },
    // Into the recording, with a gap at its end (a crashed page never stopped: a resume must not draw across it).
    // 'incomplete' when chunks are missing; throws on a storage error.
    async restore(): Promise<SavedMeta<M> | 'incomplete' | null> {
      if (!db) return null;
      const tx = db.transaction(['chunks', 'meta']);
      const [m, chunks] = await Promise.all([readMeta(tx), request<SavedChunk[]>(tx.objectStore('chunks').getAll())]); // key order = chunk order
      if (!db) return null; // disconnected while loading
      if (!m || chunks.reduce((n, c) => n + c.t.length, 0) !== m.length) return 'incomplete';
      rec.load(chunks);
      mark = { gen: rec.gen, length: rec.length };
      rec.gap(rec.last!);
      return m;
    },
    async discard() {
      if (!db) return;
      const tx = db.transaction(['chunks', 'meta'], 'readwrite');
      clearStores(tx);
      await done(tx);
      mark = { gen: rec.gen, length: 0 };
    },
    // Vite hot reload runs the owner again: the old copy must let go of the lock, or the page would report itself
    // as another tab.
    stop() {
      if (typeof window === 'undefined') return;
      flush();
      clearInterval(timer);
      removeEventListener('pagehide', flush);
      document.removeEventListener('visibilitychange', onHide);
      db?.close();
      db = null;
      releaseLock?.();
    },
  };
}
