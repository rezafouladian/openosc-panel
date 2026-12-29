// The scope's data outside React: the frames shown, readouts, references, the record history and its subscription.
import { avgThin, isPairOp, mathFrame, startScale, trigShift, type Frame, type Refs } from '../frame';
import { measureWithMarks, phaseDelay, powerOf, type Marks, type Meas, type MeasStat } from '../meas';
import { mathPerR, mathSet, mathShown, powerShown, type State, unitsOf, useDev } from '../store';
import { get, set } from './core';
import { isRolling, vdiv, type Unit } from '../device';
import { newPersistence } from '../persist';
import { refsFromCsv } from '../scopeCsv';

// meas: the readouts per channel (null: off), the device's own (WAV:MEAS?, firmware ≥ 0.21.9) with the
// browser's rise time and pulse widths, all the browser's before that. stats: theirs since the last reset (meas.ts addMeas).
// units: the channels' units `frames` were asked for under (unitsKey).
// fft: every sample of one channel's screen window, for the spectrum; null with FFT off.
// math: CH1 op CH2 of `frames` (null: MATH not shown, or this pass's frames don't pair); its readouts are meas[2].
// refs: the reference waveforms R1/R2 (view-only, never sent), kept for the page session, across reconnects.
// record: the record `frames` come from, what a zoom is measured against. overview: a stopped record whole, as
// min/max columns per channel (WAV:ENV?, `frames` empty when that read failed), and the geometry it was read under.
// persist: the persistence image's hit grids (persist.ts), fed by publish with each new record.
// history: the last HISTORY_N records fetched, newest last (the held record itself), trigger-relative like refs;
// hist: the one shown (store scopeHistory k ≥ 1) with its MATH and its browser readouts, null at k = 0.
// marks: where the browser measured `meas` (per channel, as meas), replaced with it: the markers of the focused readout.
export type Rec = { samples: number; interval: number; origin0: number }; // a record's geometry
export const scopeData = {
  frames: [] as Frame[], units: 'VV', math: null as Frame | null, meas: [null, null, null] as (Meas | null)[], marks: [null, null, null] as (Marks | null)[], stats: new Map<string, MeasStat>(), fft: null as Frame | null, version: 0,
  refs: [null, null] as Refs, record: null as (Rec & { seq: number }) | null, overview: null as { seq: number; key: string; frames: Frame[] } | null,
  persist: newPersistence(),
  history: [] as Frame[][], hist: null as { frames: Frame[]; math: Frame | null; meas: (Meas | null)[]; marks: (Marks | null)[] } | null,
};

// Refs are replaced, never mutated: the draw loop keys on their identity.
const withRef = (ch: 0 | 1, f: Frame | null): Refs => (ch ? [scopeData.refs[0], f] : [f, scopeData.refs[1]]);

// Trigger-relative time: an untriggered frame is shifted to its pretrigger point (Roll: one endless record, as is).
function trigRelative(f: Frame): Frame {
  const r = scopeData.record, s = get().scope;
  return r && !isRolling(s, get().caps.scope.rollTb) ? { ...f, xorig: f.xorig - trigShift(f, r.samples, s.trig.pos) } : f;
}

// A copy of the channel's trace on screen (a history frame when one is shown); false when it has none yet.
// ponytail: the live frame's columns (1024, 320 over a running Wi-Fi link); a full-rate read of the held record's
// window would keep detail when zoomed in.
export function freezeRef(ch: 0 | 1) {
  const old = scopeData.hist?.frames.find((x) => x.ch === ch), live = scopeData.frames.find((x) => x.ch === ch);
  const f = old ?? (live && trigRelative(live)); // a history frame is trigger-relative already
  if (!f) return false;
  scopeData.refs = withRef(ch, { ...f, unit: scopeData.units[ch] as Unit, volts: f.volts.slice(), lo: f.lo?.slice(), hi: f.hi?.slice() });
  return true;
}

// ponytail: 100 is a starting value (owner, 2026-12-12), no picker; the bench decides (how far back it reaches).
const HISTORY_N = 100;
// What a frame is (not where it's drawn: V/div, timebase, trigger keep the history, drawn on the current scale).
export const unitsKey = () => unitsOf(get().scope.ch).join('');
const historyKey = () => { const st = get(); return JSON.stringify([st.scope.ch.map((c) => c.on), unitsKey(), st.xy, mathShown(st) && [st.math.op, st.mathIn, st.mathPts, st.mathAc]]); };
let historyKeyNow = '';

export function clearHistory() {
  scopeData.history = [];
  showHistory(0);
}

// The fresh record of a pass, kept as it is (each fetch's arrays are new); Y-T, not Roll.
export function keepRecord(got: Frame[], fresh: boolean) {
  const key = historyKey();
  if (key !== historyKeyNow) { historyKeyNow = key; clearHistory(); }
  if (!fresh || get().xy || isRolling(get().scope, get().caps.scope.rollTb)) return;
  scopeData.history.push(got.map(trigRelative));
  if (scopeData.history.length > HISTORY_N) scopeData.history.shift();
  if (get().scopeHistory) showHistory(0); // a new record (Run, Single, the meter's own keys): back to it
}

// MATH of one pass's frames, when shown; two records, or PEAK frames: none.
export function mathOf(frames: Frame[]) {
  const st = get();
  if (!mathShown(st)) return null;
  const ms = mathSet(st), m = mathFrame(frames, ms), src = frames.find((f) => f.ch === st.mathIn);
  const thin = st.math.op === 'AVG' && !!src && avgThin(src, st.mathPts, ms.recDt);
  if (thin !== st.mathThin) set({ mathThin: thin });
  return m;
}
// MATH's readouts are clipped when a channel it uses is, or a ratio went off scale.
const mathClipped = (math: Frame, clipped: (ch: 0 | 1) => boolean | undefined) =>
  !!math.off || (isPairOp(get().math.op) ? !!(clipped(0) || clipped(1)) : !!clipped(math.ch));

// MATH's readouts from the browser, with P, S and PF of the frames it was made of while it is a power.
export function mathReadouts(math: Frame, frames: Frame[], clipped: (ch: 0 | 1) => boolean | undefined) {
  const { meas, marks } = measureWithMarks(math), st = get(), power = powerShown(st) ? powerOf(frames, unitsOf(st.scope.ch)) : null;
  // The mean of a power is P: over the screen's cut cycles it would read a second, slightly different one.
  return { meas: { ...meas, clipped: mathClipped(math, clipped), ...power, ...(power?.p && { mean: power.p }) }, marks };
}

// A history record with its MATH and the browser's readouts, measured once, never in the statistics.
function historyEntry(frames: Frame[]) {
  const math = mathOf(frames);
  const meas: (Meas | null)[] = [null, null, null], marks: (Marks | null)[] = [null, null, null];
  const a = frames.find((f) => f.ch === 0), b = frames.find((f) => f.ch === 1);
  for (const f of frames) ({ meas: meas[f.ch], marks: marks[f.ch] } = measureWithMarks(f));
  if (a && b) Object.assign(meas[1]!, phaseDelay(a, b));
  if (math) ({ meas: meas[2], marks: marks[2] } = mathReadouts(math, frames, (ch) => meas[ch]?.clipped));
  return { frames, math, meas, marks };
}

// k ≥ 1: the k-th record before the held one (the history's newest), clamped: Infinity the oldest, 0 the held one.
export function showHistory(k: number) {
  const h = scopeData.history, at = Math.max(0, Math.min(k, h.length - 1));
  scopeData.hist = at ? historyEntry(h[h.length - 1 - at]) : null;
  if (get().scopeHistory !== at) set({ scopeHistory: at });
  scopeData.version++; // the readouts poll it
}

// Steppable (buttons, keys): stopped in Y-T, not Roll, with a record before the held one.
export const historyOn = (st: State) => st.scopeStatus.stat === 'STOP' && !st.xy && !isRolling(st.scope, st.caps.scope.rollTb) && scopeData.history.length > 1;
export const onHistory = (st: State) => st.scopeHistory > 0;
export const stepHistory = (d: number) => showHistory(get().scopeHistory + d);
export const shownMeas = () => scopeData.hist?.meas ?? scopeData.meas;
export const shownMarks = () => scopeData.hist?.marks ?? scopeData.marks;

export const clearRef = (ch: 0 | 1) => { scopeData.refs = withRef(ch, null); };

// The app's own scope CSV: fills the slots it has a column for, keeps the others. `skipped`: a CH2 column
// a one-input board (ZT702S) has no channel for.
export function loadRefCsv(text: string): { error: string } | { skipped: boolean } {
  const r = refsFromCsv(text);
  if ('error' in r) return r;
  const skipped = get().caps.channels === 1 && !!r.refs[1];
  scopeData.refs = [r.refs[0] ?? scopeData.refs[0], skipped ? scopeData.refs[1] : r.refs[1] ?? scopeData.refs[1]];
  return { skipped };
}

// X-Y and MATH read samples, not PEAK pairs; MATH's readouts follow its operation.
export const traceKey = () => { const st = get(); return { ...st.scope, sweep: '', xy: st.xy, math: mathShown(st) && [st.math.op, st.mathIn, st.mathPts, st.mathAc] }; };

// MATH's settings changed so that its values jump: the scale nearest one that puts the result about where the input
// sits, the position back at 0.
export function startMath(p: Partial<State['math']>, more: Partial<Pick<State, 'mathR' | 'mathIn'>> = {}) {
  const st = { ...get(), ...more, math: { ...get().math, ...p } }, { op } = st.math, v = st.scope.ch.map(vdiv);
  set({ ...more, math: { ...st.math, ...startScale(op, v[isPairOp(op) ? 0 : st.mathIn], v[1], st.scope.tb, mathPerR(st) ? st.mathR : 1) } });
}
// A channel MATH uses changed its type, here or on the meter.
useDev.subscribe((s, was) => {
  if (s.math.op === 'OFF' || s.scope.ch === was.scope.ch) return;
  const now = unitsOf(s.scope.ch), old = unitsOf(was.scope.ch);
  if (isPairOp(s.math.op) ? now.join() !== old.join() : now[s.mathIn] !== old[s.mathIn]) startMath({});
});

// A history frame is shown only while it can step (historyOn), in the Trace (Run, Single, Roll, the meter's keys end it).
useDev.subscribe((s) => {
  if (s.scopeHistory && (!historyOn(s) || s.mode !== 'scope' || s.workspace.scope === 'decoder')) showHistory(0);
});

