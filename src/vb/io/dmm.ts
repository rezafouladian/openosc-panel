// VirtualBench multimeter: configuration, the reading loop, and the panel's recording (../../recording.ts, as the
// ZOYI multimeter's) for the trend, statistics and CSV. The DMM measures on its own; LCI_DMM_Read returns its latest
// reading.
import { meterLog } from '../../meterLog';
import { Recording, REC_MAX, type SavedLaps } from '../../recording';
import { t } from '../../i18n';
import { savedRecording } from '../../savedRec';
import { addStat, emptyStats, type DmmStats } from '../../stats';
import { dmmFuncOf, dmmLsd, dmmSpec, isCurrent, leastRange, nearestRange, type VbDmmFunc, type VbJack } from '../model';
import { ENUMS } from '../schema';
import type { VbState } from '../store';
import { configure, conns, download, errText, fail, get, handles, initArgs, remote, set, sleep } from './core';

type Dmm = VbState['dmm'];

export async function openDmm() {
  const r = await conns.dmm!.call<{ InstrumentHandleOut: number }>('LCI_DMM_Initialize', initArgs());
  handles.dmm = r.InstrumentHandleOut;
  await readDmmCfg(true);
}

// `opening`: at connection. The current input is read in a current function, and then too (DC current's); in between the
// panel's carries over from one current function to the other: the lead stays where it is.
async function readDmmCfg(opening = false) {
  const c = conns.dmm!, h = handles.dmm;
  const m = await c.call<{ Function: number; AutoRange: boolean; Range: number }>('LCI_DMM_QueryMeasurement', { InstrumentHandle: h });
  const func = dmmFuncOf(m.Function);
  const hiZ = func === 'DCV' ? (await c.call<number>('LCI_DMM_QueryDCVoltage', { InstrumentHandle: h })) === ENUMS.LCI_DMM_InputResistance.k10GOhm : get().dmm.hiZ;
  const jack = isCurrent(func) || opening ? await readJack(func === 'ACI' ? 'LCI_DMM_QueryACCurrent' : 'LCI_DMM_QueryDCCurrent') : get().dmm.jack;
  const ranges = dmmSpec(func).ranges;
  sentFunc = func;
  remote('dmm', { func, auto: m.AutoRange, range: ranges.length ? nearestRange(ranges, m.Range) : 0, hiZ, jack });
}

async function readJack(method: 'LCI_DMM_QueryACCurrent' | 'LCI_DMM_QueryDCCurrent'): Promise<VbJack> {
  return (await conns.dmm!.call<number>(method, { InstrumentHandle: handles.dmm })) === ENUMS.LCI_DMM_CurrentTerminal.High ? 'A' : 'mA';
}

// The function first, on its own: its ranges differ, and a function change resets the range on the device. A Read
// queued after it is of the new function (one connection, answered in order): `sentFunc` tags it so.
async function setFunction(from: VbDmmFunc, to: VbDmmFunc) {
  sentFunc = to;
  if (!(await configure(conns.dmm, 'LCI_DMM_ConfigureMeasurement', { InstrumentHandle: handles.dmm, Function: dmmSpec(to).lci }))) {
    sentFunc = from;
    return false;
  }
  if (trend.func !== to) clearTrend(); // a restored recording of this function stays
  return true;
}

// The input of DC volts (its resistance) and of current (its jack), sent with the function too.
async function flushInput(a: Dmm, b: Dmm) {
  const h = handles.dmm, conn = conns.dmm, moved = a.func !== b.func;
  if (b.func === 'DCV' && (moved || a.hiZ !== b.hiZ)) {
    await configure(conn, 'LCI_DMM_ConfigureDCVoltage', { InstrumentHandle: h, InputResistance: b.hiZ ? 'k10GOhm' : 'k10MOhm' });
  }
  if (isCurrent(b.func) && (moved || a.jack !== b.jack)) {
    await configure(conn, b.func === 'DCI' ? 'LCI_DMM_ConfigureDCCurrent' : 'LCI_DMM_ConfigureACCurrent', { InstrumentHandle: h, AutoRangeTerminal: b.jack === 'A' ? 'High' : 'Low' });
  }
}

export async function flushDmm(a: Dmm, b: Dmm) {
  const h = handles.dmm, conn = conns.dmm, spec = dmmSpec(b.func);
  if (h < 0) return;
  if (a.func !== b.func && !(await setFunction(a.func, b.func))) return;
  if (spec.ranges.length && (a.func !== b.func || a.auto !== b.auto || a.range !== b.range)) {
    await configure(conn, 'LCI_DMM_ConfigureMeasurement', { InstrumentHandle: h, AutoRange: b.auto, ...(b.auto ? {} : { ManualRange: b.range }) });
  }
  await flushInput(a, b);
  await readDmmCfg().catch((e) => fail(errText(e)));
}

// ---- the recording: every reading since the function changed (or Clear), up to REC_MAX entries (readings and gaps);
// then the trend, statistics and CSV stop, and readings still show
export const trend = { rec: new Recording(), func: 'DCV' as VbDmmFunc, stats: emptyStats() as DmmStats };
// The function of the last ConfigureMeasurement sent (or read back): what a Read issued now measures.
let sentFunc: VbDmmFunc | null = null;

export const recFull = () => trend.rec.length >= REC_MAX;
export const dmmLog = meterLog({
  rec: trend.rec, get: () => get().dmmLog, set: (s) => set({ dmmLog: s }),
  key: () => get().dmm.func, full: recFull, held: () => get().savedOffer !== null,
});

export function clearTrend() {
  dmmLog.clear();
  trend.stats = emptyStats();
  trend.func = get().dmm.func;
  set({ dmmCount: 0, reading: null, restored: null });
}

// Overload: the daemon reports ±infinity or NaN (NI's convention; not seen live, the meter's inputs were open). An
// overload is a gap in the recording.
// A reading of another function than the panel's (a Read sent before a change) is dropped. While a saved recording is
// on offer, readings show and are not recorded (as the ZOYI's: Restore or Discard first).
function push(v: number, func: VbDmmFunc | null) {
  if (func !== get().dmm.func) return;
  const over = !Number.isFinite(v) || Math.abs(v) > 1e30;
  const at = Date.now() / 1000;
  if (trend.func !== func) clearTrend();
  dmmLog.take(over ? null : v, true, () => {
    if (recFull()) return;
    if (over) trend.rec.gap(at);
    else {
      trend.rec.push(at, v);
      const d = get().dmm;
      trend.stats = addStat(trend.stats, v, dmmLsd(d.func, v, leastRange(d)));
    }
    saved.changed();
  });
  set({ reading: { v, at, over }, dmmCount: get().dmmCount + 1 });
}

// ---- the recording's copy in IndexedDB (../../savedRec.ts), its own database: kept across reloads, offered back on
// the next connection. Restore puts the meter back in the recording's function and range, and readings carry on into it.
type Saved = { func: VbDmmFunc; dmm: Dmm; stats: DmmStats } & SavedLaps;
const saved = savedRecording<Saved>({
  db: 'openosc-panel-vb', lock: 'openosc-panel:vb-dmm-recording', schema: 1, rec: trend.rec,
  meta: () => ({ func: trend.func, dmm: get().dmm, stats: trend.stats, ...trend.rec.savedLaps() }),
  held: () => get().savedOffer !== null,
  status: (saveState) => set({ saveState }),
  found: (m, known) => set({ savedOffer: { func: m.func, valid: m.valid, last: m.last, known } }),
});
// Once, at the first connection, before any reading: a saved recording is offered before one could replace it.
let saving: Promise<void> | null = null;
export const startSaving = () => (saving ??= saved.start());

// `settings`: put the meter back in the recording's function and range (Restore pressed); the automatic restore leaves
// the meter as it is.
export async function restoreDmm(settings = true) {
  if (!get().savedOffer?.known) return;
  try {
    const m = await saved.restore();
    if (m === 'incomplete') return fail(t('The saved recording is incomplete and cannot be restored. Discard it to start a new one.'));
    if (!m) return;
    trend.func = m.func;
    trend.stats = m.stats;
    dmmLog.restored(m);
    const d = get().dmm, was = { ...d, ...m.dmm }; // one saved before `jack` has none
    if (settings && JSON.stringify(was) !== JSON.stringify(d)) get().patch('dmm', was);
    set({ savedOffer: null, dmmCount: trend.rec.valid, reading: null, restored: { valid: m.valid, last: m.last } });
  } catch (e) {
    fail(t('Restore failed: {error}', { error: errText(e) }));
  }
}

// At connection: a saved recording of the function the meter is in carries on without asking; one of another
// function is offered (Restore would switch the meter).
export async function autoRestore() {
  const o = get().savedOffer;
  if (handles.dmm >= 0 && o?.known && o.func === get().dmm.func) await restoreDmm(false);
}

export async function discardDmm() {
  try {
    await saved.discard();
    set({ savedOffer: null });
  } catch (e) {
    fail(t('Discard failed: {error}', { error: errText(e) }));
  }
}

import.meta.hot?.dispose(() => saved.stop());

// A pause is a gap too: the line must not join across it.
export function pauseDmm(paused: boolean) {
  if (paused) dmmLog.pause();
  set({ dmmPaused: paused });
}

// The pause between reads: the daemon answers at once with its latest value, which changes a few times a second.
const READ_MS = 150;
// A Read waits for the meter's first reading after a change (live VB-8034: to AC volts on auto range 5.2 s, manual
// 1.8 s; DC 0.1–0.5 s): longer than the usual call limit, still under the 15 s of silence that loses the link.
const READ_LIMIT_MS = 12_000;

// Reads while `alive()`; a failed read is reported once and retried more slowly.
export async function dmmLoop(alive: () => boolean) {
  let failed = false;
  while (alive()) {
    const started = performance.now();
    if (handles.dmm >= 0 && !get().dmmPaused) {
      try {
        const func = sentFunc;
        const r = await conns.dmm!.call<{ Measurement: number }>('LCI_DMM_Read', { InstrumentHandle: handles.dmm }, READ_LIMIT_MS);
        push(r.Measurement, func);
        failed = false;
      } catch (e) {
        if (!alive()) return;
        if (!failed) fail(errText(e));
        failed = true;
        await sleep(1000);
      }
    }
    await sleep(Math.max(20, READ_MS - (performance.now() - started)));
  }
}

export function exportDmmCsv() {
  download(`virtualbench-dmm-${Date.now()}.csv`, new Blob(trend.rec.csvParts(trend.func, dmmSpec(trend.func).unit), { type: 'text/csv' }));
}
