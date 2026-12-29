// The Tektronix captures the views show, outside the store (frames are large): the traces and lines of the last pass
// with MATH, their readouts and statistics, the references, the persistence image, and the frame history. index.ts
// reads the passes; everything here is the panel's own, nothing goes to the scope.
import { PERSIST_INFINITE } from '../../device';
import { clamp } from '../../format';
import type { Frame } from '../../frame';
import { channelRefs, type Logic } from '../../lanes';
import { addMeas, type Marks, type Meas, type MeasStat } from '../../meas';
import { addTraces, clearPersistence, newPersistence } from '../../persist';
import { analyze, mathChanged, mathStale, updateMath } from '../../scopeAnalysis';
import type { BusDecode } from '../../serialBus';
import { decodeBuses } from '../bus';
import type { OwnMath, OwnSpectrum } from './math';
import { asSeen, interpFor, offsetDivOf, viewWindow, type TekRecord, type TekScope } from '../model';
import { useTek, type TekState } from '../store';

const get = useTek.getState;
const set = (p: Partial<TekState>) => get().set(p);

// The traces shown (one per channel on).
export type TekTrace = { ch: number; frame: Frame };
// A pass as kept in the history; overview: the whole record's traces as it was read, for the zoom's overview bar (a
// zoomed long record: the last whole read, shared by the passes after it), overviewSeq: which read.
// own: the scope's own MATH or FFT (null: off).
type Capture = { traces: TekTrace[]; logic: Logic | null; own: OwnMath | null; overview: TekTrace[]; overviewSeq: number };
// traces: what the plot draws (zoomed into a long record: its window's part alone); record: the whole record's time
// span (from the preamble), of the scope's capture also while an older one is shown (the zoom's reads go by it).
// math: MATH of the traces (null when off or a source is missing); meas: each trace's readouts (by channel, MATH's at
// MATH_KEY); stats: their statistics (by pick, `${source}:${readout}`).
// own, ownFft: the scope's own MATH and FFT of the pass (null: off, or not there yet).
// logic: the digital lines on, of the same pass (null when none is).
// refs: R1–R4, kept for the page session, across connections; history: newest last (the scope's own capture).
export const scopeData = {
  logic: null as Logic | null,
  traces: [] as TekTrace[], readMs: 0, record: null as TekRecord | null, overview: [] as TekTrace[], overviewSeq: 0,
  math: null as Frame | null, own: null as Frame | null, ownFft: null as OwnSpectrum | null, meas: new Map<number, Meas>(), marks: new Map<number, Marks>(), stats: new Map<string, MeasStat>(),
  refs: [null, null, null, null] as readonly (Frame | null)[], persist: newPersistence(4), history: [] as Capture[],
  decoded: [] as BusDecode[], // the buses that are on, of the traces and lines shown
};

// The time on screen, which MATH may follow: a zoom's move reads the capture again, stopped too.
const viewOf = () => viewWindow(get().scope, scopeData.record);
const redraw = () => set({ refSeq: get().refSeq + 1 });
export const { freezeRef, clearRef, loadRefCsv } = channelRefs(scopeData, redraw, () => get().units);
export const resetStats = () => scopeData.stats.clear();

// ---- a pass read
// Readouts (meas.ts) are of the traces read: the whole record (zoomed into a long one, the part read). CH2–CH4's phase
// and delay are against CH1, from the same pass: each channel is its own acquisition (one CURVe? each), so they hold
// for a stable triggered signal only. The statistics and persistence take each acquisition once (a stopped one read
// again for a pan is not counted twice) and only one whose preambles name the settings (`current`: the scope's waveform
// lags a change by a capture or two); a setting change starts them over, Run / Stop does not. MATH, the panel's own,
// from the same pass's traces: like phase, of two acquisitions, so it holds for a stable triggered signal (Single, or
// stopped: one acquisition, exact).
// acq: the scope's acquisition count at the pass ('0': none since a setting change, the waveform is still the last's).
let lastAcq = '', counted = '';
export function recordPass(pass: Pick<Capture, 'traces' | 'logic' | 'own'>, acq: string, current: boolean) {
  const again = acq === lastAcq || acq === '0' || !(pass.traces.length || pass.logic || pass.own); // nothing on: no capture
  lastAcq = acq;
  // The same acquisition read again (a pan or a setting while stopped) takes its own place, an older one shown stays.
  const kept = keep({ ...pass, overview: scopeData.overview, overviewSeq: scopeData.overviewSeq }, again);
  const back = kept ? get().back : 0;
  show(scopeData.history.at(-1 - back)!);
  if (back !== get().back) set({ back });
  if (!current || acq === counted) return;
  counted = acq;
  for (const [ch, m] of scopeData.meas) addMeas(scopeData.stats, ch, m);
  persistPass();
}

// Channels of two timebases, just after a change: drawn, each on its own times, and nothing worked out from them (the readouts, MATH and
// the history stay the last capture's) until the pass read next.
export const showMixed = (traces: TekTrace[]) => { scopeData.traces = traces; };
// The traces shown when they are of one capture: what an export takes.
export const wholeTraces = () => scopeData.history.at(-1 - get().back)?.traces ?? scopeData.traces;

function show(c: Capture) {
  scopeData.traces = c.traces;
  scopeData.logic = c.logic;
  scopeData.own = c.own?.frame ?? null;
  scopeData.ownFft = c.own?.spectrum ?? null;
  scopeData.overview = c.overview;
  scopeData.overviewSeq = c.overviewSeq;
  analyze(scopeData, get(), viewOf());
  decode();
}
const decode = () => { scopeData.decoded = decodeBuses(get().buses, scopeData, get().scope); };

// ---- Frame history, as the VirtualBench's: the last captures; stopped, one is shown in the scope's own one's place
// (store `back` k ≥ 1: the k-th before it), so the plot, readouts, MATH, FFT, X-Y, cursors, exports and Freeze follow
// it; the statistics and persistence stay the captures'. A pass with other channels or lines on clears it. Zoomed into
// a long record, a capture kept only the part that was read. The bytes are of the buffers (a part cut from a whole
// record keeps it, passes share an overview): one capture of 10 M points alone is over the limit and stays, alone.
const HISTORY_N = 100, HISTORY_BYTES = 64 * 2 ** 20;
const buffersOf = (c: Capture) => [...[...c.traces, ...c.overview].map((t) => t.frame.volts.buffer), ...(c.logic ? [c.logic.stamps.buffer, c.logic.lo.buffer, c.logic.hi.buffer] : []),
  ...(c.own?.frame ? [c.own.frame.volts.buffer] : []), ...(c.own?.spectrum ? [c.own.spectrum.sp.amp.buffer] : [])];
const bytesOf = (h: Capture[]) => [...new Set(h.flatMap(buffersOf))].reduce((n, b) => n + b.byteLength, 0);
const shapeOf = (c: Capture) => `${c.traces.map((t) => t.ch)} ${c.logic?.lines ?? ''} ${c.own?.expr ?? ''}`;

// True when the capture took the last one's place.
function keep(c: Capture, again: boolean) {
  const last = scopeData.history.at(-1), same = !!last && shapeOf(last) === shapeOf(c), over = same && again;
  const h = (scopeData.history = same ? scopeData.history.slice(0, over ? -1 : undefined) : []);
  h.push(c);
  while (h.length > HISTORY_N || (h.length > 1 && bytesOf(h) > HISTORY_BYTES)) h.shift();
  if (get().back > h.length - 1) set({ back: 0 });
  return over;
}

// all: the scope's own capture too.
export function clearHistory(all = false) {
  if (get().back) showHistory(0);
  scopeData.history = all ? [] : scopeData.history.slice(-1);
}
// k ≥ 1: the k-th capture before the scope's own, clamped (Infinity: the oldest); 0 its own.
export function showHistory(k: number) {
  const h = scopeData.history, back = clamp(k, 0, Math.max(0, h.length - 1));
  if (!h.length || back === get().back) return;
  show(h[h.length - 1 - back]);
  set({ back, mathSeq: get().mathSeq + 1 });
}
// Steppable: stopped, with a capture before the scope's own.
export const historyOn = (s: TekState) => s.scope.run === 'STOP' && scopeData.history.length > 1;

// ---- Persistence (persist.ts), over the time the plot shows (zoomed too: the scope's zoom runs live). Its clock runs
// only between the captures of one run, so a Stop ages nothing. Not in X-Y, where the image isn't shown.
let lastAt = NaN;
export function clearPersist() {
  lastAt = NaN;
  if (!scopeData.persist.records) return;
  clearPersistence(scopeData.persist);
  redraw();
}
function persistPass() {
  const { scope, interp, persist, xy } = get();
  if (!persist || xy) return;
  const now = performance.now(), dt = Number.isFinite(lastAt) ? now - lastAt : 0;
  lastAt = now;
  const traces = scopeData.traces.map(({ ch, frame }) => ({ k: ch, f: frame, vd: scope.ch[ch].scale, offsetDiv: offsetDivOf(asSeen(scope.ch[ch])) }));
  addTraces(scopeData.persist, traces, viewOf(), interpFor(scope.acqMode, interp), dt, persist === PERSIST_INFINITE ? Infinity : persist, true);
}

// Another connection: only the references stay.
export function dropCaptures() {
  lastAcq = counted = '';
  Object.assign(scopeData, { traces: [], logic: null, math: null, own: null, ownFft: null, meas: new Map(), marks: new Map(), history: [], decoded: [] });
  resetStats();
  clearPersist();
}

const settingsOf = ({ run: _, ...rest }: TekScope) => JSON.stringify(rest);
useTek.subscribe((s, prev) => {
  const changed = s.scope !== prev.scope && settingsOf(s.scope) !== settingsOf(prev.scope);
  if (changed && s.scope.ch.some((c, k) => c.inv !== prev.scope.ch[k]?.inv)) clearHistory(true); // their volts are the other way up
  if (changed || mathChanged(s, prev)) resetStats();
  if (s.scope.run !== prev.scope.run) lastAt = NaN;
  if (s.buses !== prev.buses) { decode(); set({ mathSeq: s.mathSeq + 1 }); }
  if (changed || s.persist !== prev.persist || s.interp !== prev.interp) clearPersist();
  if (s.back && s.scope.run !== 'STOP') showHistory(0);
  // A stopped scope shows MATH's change at once too: worked out again from the traces held.
  if (mathStale(s, prev, false)) { updateMath(scopeData, s, viewOf()); set({ mathSeq: s.mathSeq + 1 }); }
});
