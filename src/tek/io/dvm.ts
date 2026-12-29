// The Tektronix DVM (option DVM, MDO3000): its readings while its page or the scope's is shown, and the panel's recording of them
// (../../recording.ts, as the other meters') for the trend, statistics and CSV.
// Live (MDO3104, 2026-12-16): ~4 readings a second whatever the scope does; a reading line ~5 ms. After a mode or
// source change the first ~70 ms answer the old mode's value, then 9.91E+37 until the first of the new one; the scope's
// history restarts ~0.8 s after. Auto range moves the source channel's V/div one step a second, and the readings
// until it settles are of a clipped input (wrong, with no qualifier).
import { errorToast } from '../../io/errors';
import { meterLog } from '../../meterLog';
import { meterSaving } from '../../meterSave';
import { Recording, REC_MAX } from '../../recording';
import { addStat, emptyStats, type DmmStats } from '../../stats';
import { dvmReadingOf, dvmReadQuery, dvmUnit, eventCode, type TekDvm, type TekDvmReading } from '../model';
import { useTek, type TekState } from '../store';
import type { TekConn } from './conn';

const get = useTek.getState;
const set = (p: Partial<TekState>) => get().set(p);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

// Every reading since the mode, source or its unit changed (or Clear), up to REC_MAX; key: those recorded; dvm: the
// DVM's settings it began with.
export const dvmTrend = { rec: new Recording(), key: '', dvm: get().dvm, stats: emptyStats() as DmmStats };
const keyOf = (d: TekDvm = get().dvm) => `${d.mode}:${d.src}:${dvmUnit(d.mode, get().units[d.src])}`;
export const dvmFull = () => dvmTrend.rec.length >= REC_MAX;
export const dvmLog = meterLog({
  rec: dvmTrend.rec, get: () => get().dvmLog, set: (s) => set({ dvmLog: s }), key: () => keyOf(), full: dvmFull, held: () => get().savedOffer !== null,
});
// Its copy in the browser, per scope (its serial). Restore puts the DVM back in the recording's mode, source and auto range.
export const dvmSaving = meterSaving<TekDvm>({
  panel: 'tek-dvm', rec: dvmTrend.rec, meta: () => ({ setup: dvmTrend.dvm, stats: dvmTrend.stats }), get, set,
  fail: errorToast('tektronix', (error) => set({ error })),
  same: (of) => keyOf(of) === keyOf(),
  restored: (m, settings) => {
    Object.assign(dvmTrend, { key: keyOf(m.setup), dvm: m.setup, stats: m.stats });
    dvmLog.restored(m);
    if (settings) get().patch('dvm', m.setup);
    set({ dvmReading: null, dvmCount: m.valid });
  },
});

// After the panel's own DVM change: readings within SETTLE_MS are the old mode's. Ranging: auto range moved the V/div
// within RANGING_MS (its readings are left out). A qualifier shown is dropped after NOTE_MS without another.
// PACE_MS: the DVM's own pace (~4 readings a second); the scope numbers no reading, so each read is one (a steady
// signal repeats its value: only a change would tell a new reading from the last).
const SETTLE_MS = 400, RANGING_MS = 1500, NOTE_MS = 1500, PACE_MS = 250;
let changedAt = -Infinity, rangedAt = -Infinity, noteAt = -Infinity, lastAt = -Infinity;
let last = { key: '', vdiv: 0 };

// Time for a reading: the scope's page takes one between captures (its own page waits for it in readDvm).
export const dvmDue = () => get().dvm.mode !== 'OFF' && performance.now() - lastAt >= PACE_MS;

export function dvmChanged() { changedAt = performance.now(); }

export function clearDvm() {
  dvmLog.clear();
  dvmTrend.stats = emptyStats();
  dvmTrend.key = keyOf();
  dvmTrend.dvm = get().dvm;
  last = { key: '', vdiv: 0 };
  set({ dvmReading: null, dvmCount: 0, dvmNote: null, dvmRanging: false, restored: null });
}

// At connection, before a reading could replace a saved recording. id: the scope's; has: the DVM option.
export async function startDvm(id: string, has: boolean) {
  clearDvm();
  if (has) await dvmSaving.start(id);
}

// The scope's qualifiers (model.ts isMeasEvent) on the readout: the last warning; "WAIT calculating" (no value yet)
// and a queue overflow say nothing the readout does not.
export function showDvmEvents(events: string[]) {
  const shown = events.filter((e) => eventCode(e) !== 2224 && eventCode(e) !== 350).at(-1);
  if (!shown) return;
  noteAt = performance.now();
  const text = shown.replace(/^\d+\s+/, '').replace(/^Measurement (warning|error), /, '');
  if (text !== get().dvmNote) set({ dvmNote: text });
}

// A pause is a gap in the recording: the line must not join across it.
export function pauseDvm(dvmPaused: boolean) {
  if (dvmPaused) dvmLog.pause();
  set({ dvmPaused, dvmRanging: false });
}

// One reading, at most every PACE_MS; false: the DVM is off or paused (nothing read). Events are read when *ESR? has any and
// passed to `report` (the DVM's qualifiers go back to showDvmEvents, the rest are errors).
export async function readDvm(c: TekConn, report: (events: string[]) => void): Promise<boolean> {
  const d = get().dvm;
  if (d.mode === 'OFF') return false;
  if (get().dvmPaused) { if (dvmTrend.key !== keyOf()) clearDvm(); return false; } // the held chart is of the old mode
  const wait = lastAt + PACE_MS - performance.now();
  if (wait > 0) await sleep(wait);
  lastAt = performance.now();
  const u = await c.query(dvmReadQuery(d));
  const r = dvmReadingOf(u, d);
  if (r.esr & 0x3c) report(await c.errors());
  if (get().dvmPaused) return true; // paused while it was on its way
  if (get().dvm === d || JSON.stringify(get().dvm) === JSON.stringify(d)) take(r); // else of the old settings
  return true;
}

// A reading of the settings now: a new recording after a mode or source change, ranging told from the V/div, the
// qualifier shown dropped once stale; recorded and shown once SETTLE_MS has passed since the panel's change.
function take(r: TekDvmReading) {
  const d = get().dvm, now = performance.now(), key = keyOf();
  if (dvmTrend.key !== key) clearDvm();
  if (last.key === key && last.vdiv !== r.vdiv && d.auto) rangedAt = now;
  const ranging = d.auto && now - rangedAt < RANGING_MS;
  if (now - noteAt > NOTE_MS && get().dvmNote) set({ dvmNote: null });
  last = { key, vdiv: r.vdiv };
  if (now - changedAt < SETTLE_MS) { if (ranging !== get().dvmRanging) set({ dvmRanging: ranging }); return; }
  const v = ranging ? null : r.v; // a clipped input's reading: neither recorded nor a trigger's
  dvmLog.take(v, true, () => record(v, r.lsd));
  set({ dvmReading: r, dvmCount: get().dvmCount + 1, dvmRanging: ranging });
}

// A reading into the recording; none (9.91E+37, or ranging) is a gap.
function record(v: number | null, lsd: number) {
  if (dvmFull()) return;
  const at = Date.now() / 1000;
  if (v === null) { dvmTrend.rec.gap(at); return; }
  dvmTrend.rec.push(at, v);
  dvmTrend.stats = addStat(dvmTrend.stats, v, lsd);
  dvmSaving.changed();
}

// The recording as CSV: time (ISO), seconds from the first, value (empty: none), and with sessions their numbers.
export function dvmCsv(unit: string): BlobPart[] {
  const r = dvmTrend.rec, laps = r.lapColumns(), out: string[] = [`time,seconds,value_${unit}${laps.head}\n`];
  const t0 = r.first ?? 0;
  for (let i = 0; i < r.length; i++) {
    const t = r.t(i), v = r.v(i);
    out.push(`${new Date(t * 1000).toISOString()},${(t - t0).toFixed(3)},${Number.isNaN(v) ? '' : v}${laps.at(i)}\n`);
  }
  return out;
}
