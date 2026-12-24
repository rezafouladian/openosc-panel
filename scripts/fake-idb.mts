// The little of IndexedDB that src/savedRec.ts uses, in memory, for the checks: databases by name, two stores, requests
// answered in a later task, transactions complete once they are.
type Store = Map<IDBValidKey, unknown>;
const later = (f: () => void) => setTimeout(f, 0);

export function fakeIndexedDb() {
  const dbs = new Map<string, Map<string, Store>>();
  const request = (result: unknown) => {
    const r = { result, onsuccess: null as (() => void) | null, onupgradeneeded: null as (() => void) | null };
    later(() => { r.onupgradeneeded?.(); r.onsuccess?.(); });
    return r;
  };
  const open = (name: string) => {
    const old = dbs.get(name), stores = old ?? new Map<string, Store>();
    dbs.set(name, stores);
    const objectStore = (n: string) => {
      const s = stores.get(n)!;
      return {
        get: (k: IDBValidKey) => request(structuredClone(s.get(k))),
        getAll: () => request([...s.entries()].sort(([a], [b]) => Number(a) - Number(b)).map(([, v]) => structuredClone(v))),
        put: (v: unknown, k: IDBValidKey) => { s.set(k, structuredClone(v)); },
        clear: () => { s.clear(); },
      };
    };
    const db = {
      createObjectStore: (n: string) => stores.set(n, new Map()),
      transaction: () => { const tx = { objectStore, oncomplete: null as (() => void) | null }; later(() => tx.oncomplete?.()); return tx; },
      close: () => {},
    };
    const r = request(db);
    if (old) Object.defineProperty(r, 'onupgradeneeded', { set() {}, get: () => null }); // made before
    return r;
  };
  // Only what is used: the rest of the interface is not there.
  return { dbs, indexedDB: { open } as unknown as IDBFactory };
}
