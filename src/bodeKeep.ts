// The Bode references (R1/R2) and the last finished sweeps of one instrument: kept in its store's `BodeKept` fields and
// in the browser (one localStorage key, a few KB), read at `start` and written whenever `bodeSaved` changes. A write
// that fails says so and the copy in memory stays. Two tabs: the last write wins. The ZOYI's is bodeSaved.ts, the
// VirtualBench's and the Tektronix's in bodeSweep.ts.
import type { BodePt } from './bodeMath';
import { parseSaved, refFromCsv, refPts, savedJson, type BodeKept, type BodeKey, type LastSweep, type RefPt, type Slots } from './bodeRefs';
import { t } from './i18n';
import type { BodeRan } from './store';

// A result as the instrument's store holds it; r: Impedance's resistor.
type Live = { running: boolean; pts: BodePt[]; ran?: BodeRan | null; r?: number };
export type BodeKeeper = ReturnType<typeof bodeKeep>;

export function bodeKeep<S extends BodeKept>(o: {
  store: { getState: () => S; setState: (p: Partial<BodeKept>) => void; subscribe: (f: (s: S, prev: S) => void) => unknown };
  storage: string; // the localStorage key
  swept: (s: S) => BodeKey; // the result a sweep fills
  live: (s: S, key: BodeKey) => Live;
  show: (key: BodeKey, last: LastSweep) => void; // a kept sweep back as the live result
  fail: (why: string) => void;
}) {
  const { getState: get, setState: set } = o.store;
  let started = false;

  const setSlot = (key: BodeKey, i: 0 | 1, ref: Slots[number]) => {
    const s = get().bodeSaved, slots: Slots = [...s.refs[key]];
    slots[i] = ref;
    set({ bodeSaved: { ...s, refs: { ...s.refs, [key]: slots } } });
  };
  const write = (s: S) => {
    try {
      localStorage.setItem(o.storage, savedJson(s.bodeSaved));
      if (s.bodeUnstored) set({ bodeUnstored: false });
    } catch {
      set({ bodeUnstored: true });
      o.fail(t('Bode references and the last sweep could not be stored: they last until the page is reloaded.'));
    }
  };
  // A sweep's first change of the result: no longer a restored one. It ended: kept, if it has a point and is not the one
  // kept already (a sweep refused before its first point leaves it as it was). A lost link may clear the result in the
  // same step (the VirtualBench's), so then the points it had just before.
  const swept = (s: S, prev: S) => {
    const key = o.swept(s), now = o.live(s, key), was = o.live(prev, key);
    if (now.running && now.pts !== was.pts && s.bodeRestored[key]) {
      const { [key]: _, ...rest } = s.bodeRestored;
      return set({ bodeRestored: rest });
    }
    if (now.running || !was.running) return;
    const { pts, ran, r } = now.pts.length ? now : was;
    if (!pts.length || pts === s.bodeSaved.last[key]?.pts) return;
    const last: LastSweep = { pts, ...(ran ? { ran } : {}), time: Date.now(), ...(r ? { r } : {}) };
    set({ bodeSaved: { ...s.bodeSaved, last: { ...s.bodeSaved.last, [key]: last } } });
  };

  return {
    // The live result before any normalising: gain in Sweep, |Z| (current R) in Impedance. Cleaned like a loaded file.
    keep(key: BodeKey, i: 0 | 1, pts: RefPt[]) {
      const ok = refPts(key, pts);
      if (ok) setSlot(key, i, { pts: ok, source: { time: Date.now() } });
    },
    // This app's CSV of the workspace; another file leaves the slot and says why.
    load(key: BodeKey, i: 0 | 1, file: string, text: string) {
      const r = refFromCsv(key, text);
      if ('error' in r) return o.fail(r.error);
      setSlot(key, i, { pts: r.pts, source: { file } });
    },
    clear(key: BodeKey, i: 0 | 1) {
      setSlot(key, i, null);
      if (key === 'points' && get().bodeNorm === i) set({ bodeNorm: null });
    },
    // Sweep shown minus R1/R2; the slot it is on already: as measured again.
    normalise: (i: 0 | 1) => set({ bodeNorm: get().bodeNorm === i ? null : i }),
    // The kept sweep back as the live result, with its plan and (Impedance) the R it was measured with.
    restore(key: BodeKey) {
      const s = get(), last = s.bodeSaved.last[key];
      if (!last || o.live(s, key).running) return;
      o.show(key, last);
      set({ bodeRestored: { ...s.bodeRestored, [key]: last.time } });
    },
    // What the browser holds, then every change written; once.
    start() {
      if (started) return;
      started = true;
      let raw: string | null = null;
      try { raw = localStorage.getItem(o.storage); } catch { /* nothing kept */ }
      set({ bodeSaved: parseSaved(raw) });
      o.store.subscribe((s, prev) => {
        if (s.bodeSaved !== prev.bodeSaved) write(s);
        swept(s, prev);
      });
    },
  };
}
