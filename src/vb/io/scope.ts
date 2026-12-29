// VirtualBench oscilloscope (analog channels, and the digital lines that come in the same acquisition: io/logic.ts):
// configuration and the acquisition loop. The daemon refuses a
// configuration change while it acquires, so a change stops it first and the loop arms it again.
// One acquisition: LCI_MSO_Run → LCI_MSO_Read, which the daemon holds until the acquisition completes (the whole
// record, sized by the panel to suit the link: model.ts pickRate). Auto fires soon after the record (autoTimeout)
// rather than after the daemon's ~0.5 s. Deep memory (../deep.ts, ./deep.ts): the record fills the memory, Run →
// status polls → a zoom read of the window and the thumbnail, and the lines' own zoom read.
import { PERSIST_INFINITE } from '../../device';
import { channelRefs } from '../../lanes';
import { clamp } from '../../format';
import type { Frame } from '../../frame';
import { analyze, CLAMPS, mathChanged, mathStale, updateMath } from '../../scopeAnalysis';
import { addTraces, clearPersistence, newPersistence } from '../../persist';
import { addMeas, type Marks, type Meas, type MeasStat } from '../../meas';
import { BW_LIMIT, CHANNEL_NAMES, clamped, clampOf, DIVS_X, hwProbe, MIN_PRETRIGGER, deepRescale, deepWindow, nextTdiv, nextVbZoom, pickRate, PROBES, rangeFor, readLogic, readTraces, scopeCsv, screenWindow, viewOn, TARGET_POINTS, TDIVS, VDIVS, type ScopeRead, type VbLogic, type VbRefs, type VbTrace, type VbZoomAct } from '../model';
import { remember, remembered } from '../../viewPrefs';
import { messagesCsv } from '../../busRows';
import { withParallel, type VbDecoded } from '../bus';
import { busTag, serialMessages, type BusDecode } from '../../serialBus';
import { decodeVbSerial, kindAt } from '../serial';
import { vbMessages } from '../busRows';
import { deepRate, mainRead, readThumb, THUMB_POINTS, zoomScopeArgs, type VbThumb } from '../deep';
import type { VbPhosphor } from '../phosphor';
import { completed, zoomReadScope } from './deep';
import { ENUMS } from '../schema';
import { VbError } from '../thrift';
import { useVb, type VbChannel, type VbScope, type VbState } from '../store';
import type { VbConn } from './conn';
import { configure, conns, download, errText, fail, get, handles, initArgs, remote, set, sleep } from './core';
import { readDevFft } from './fft';
import { phosphorOn, readPhosphor } from './phosphor';
import { anyDigital, configureBuses, configureDigital, configureTrigger, deviceTrig, fitDigital, readBuses, readDecoded, readDeepLogic, readDigital, readTrigger } from './logic';

const REASON = ENUMS.LCI_MSO_TriggerReason;
const NO_CHANNEL = -375958;
const NOT_RUNNING = -375909; // MSO_Read on a stopped scope
const READ_MS = 30_000; // a slow timebase's record over USB takes seconds

// What the views draw: the last acquisition's traces (one per enabled channel), MATH of two of them, their
// measurements (MATH's at MATH_KEY), and its lines.
// history: the frame history (keepCapture), newest last.
// refs: R1–R4 (model.ts VbRefs), view-only, kept for the page session across reconnects; replaced, never mutated.
// persist: the persistence image's hit grids (persist.ts), one a channel, fed by record.
export const scopeData = {
  captures: 0, // captures recorded (not a stopped one shown again): the status bar's frames/s
  traces: [] as VbTrace[], math: null as Frame | null, meas: new Map<number, Meas>(), marks: new Map<number, Marks>(), stats: new Map<string, MeasStat>(), logic: null as VbLogic | null,
  buses: null as VbDecoded[] | null, decoded: [] as BusDecode[], // the device's bus decoders, and the panel's own (serial.ts)
  thumb: null as VbThumb | null, // thumb: deep memory's whole record (the overview bar)
  phos: null as VbPhosphor | null, // the device's phosphor image
  refs: [null, null, null, null] as VbRefs, persist: newPersistence(4), history: [] as Capture[],
};
// The overview bar's width in device pixels (VbOverview sets it): the thumbnail's buckets, so a bucket is a pixel.
export const deepBar = { buckets: THUMB_POINTS };
type Capture = { traces: VbTrace[]; logic: VbLogic | null; buses: VbDecoded[] | null; thumb: VbThumb | null; phos: VbPhosphor | null };
type Read = Omit<Capture, 'traces'> & { r: ScopeRead }; // a capture as read

// Deep memory is on: asked for, and its event session open.
export const deepOf = (s: VbState) => s.scope.deep && s.deepOk;

// ---- Persistence, as the ZOYI's (persist.ts): each capture's traces add to a graded image that fades over the
// setting. Its clock runs only between the captures of one run, so a Stop ages nothing; any setting of the scope
// (traces would move on screen), of the persistence or the interpolation clears it, and the capture that brought the change is left out
// (it may predate it). Not in X-Y, where the image isn't shown.
const persistOf = { scope: null as VbScope | null, setting: 0, interp: '', last: NaN };

export function clearPersist() {
  clearPersistence(scopeData.persist);
  persistOf.last = NaN;
}

function persistRecord() {
  const s = get(), p = persistOf;
  if (s.scope !== p.scope || s.persist !== p.setting || s.interp !== p.interp) {
    [p.scope, p.setting, p.interp] = [s.scope, s.persist, s.interp];
    return clearPersist();
  }
  if (!s.persist || s.xy) return;
  const t = performance.now(), dt = Number.isFinite(p.last) ? t - p.last : 0;
  p.last = t;
  const traces = scopeData.traces.map(({ ch, frame }) => ({ k: ch, f: frame, vd: s.scope.ch[ch].vdiv, offsetDiv: s.scope.ch[ch].offsetDiv }));
  addTraces(scopeData.persist, traces, screenWindow(s.scope), s.interp, dt, s.persist === PERSIST_INFINITE ? Infinity : s.persist, true);
}

export const { freezeRef, clearRef, loadRefCsv } = channelRefs(scopeData, () => set({ refSeq: get().refSeq + 1 }), () => get().units);

// MATH again from the held traces on a change of its settings (a stopped scope shows it at once too).
// Its sources: one acquisition, the same time axis.
const viewOf = (s: VbState) => s.zoom ?? screenWindow(s.scope);
const remath = () => updateMath(scopeData, get(), viewOf(get()));
const viewMoved = (s: VbState, prev: VbState) => s.zoom !== prev.zoom || s.scope.tdiv !== prev.scope.tdiv || s.scope.pos !== prev.scope.pos;
useVb.subscribe((s, prev) => {
  if (mathStale(s, prev, viewMoved(s, prev))) { remath(); set({ mathSeq: s.mathSeq + 1 }); }
});

// ---- Zoom (store `zoom`): the wheel, a drag with the cursors off, the zoom buttons, the overview bar. Of a stopped
// capture, no narrower than 10 samples of its finest trace or line. In deep memory (running too): a step
// is the time/div's (the view's width in the record), a pan moves the view (model.ts deepRescale).
export function zoomScope(act: VbZoomAct) {
  const st = get();
  if (deepOf(st)) return deepZoom(act);
  if (!st.run) set({ zoom: nextVbZoom(screenWindow(st.scope), st.zoom, act, leastSpan()) });
}
function leastSpan() {
  const dt = Math.min(...scopeData.traces.map((tr) => tr.frame.xinc), scopeData.logic?.dt ?? Infinity);
  return Number.isFinite(dt) ? 10 * dt : 0;
}

// Stopped: a message of the decoded table marked on the lanes, and zoomed to; the marked one again: unmarked. In deep
// memory only the view is decoded, so the messages are all on screen: the view stays (moving it would change the table).
export function pickMessage(m: { slot: number; t: number; end: number }) {
  const st = get();
  if (st.run) return;
  if (st.busPick?.slot === m.slot && st.busPick.t === m.t) return set({ busPick: null });
  set({ busPick: { slot: m.slot, t: m.t, end: m.end }, ...(deepOf(st) ? {} : { zoom: viewOn(screenWindow(st.scope), m, leastSpan()) }) });
}
useVb.subscribe((s, prev) => {
  if (s.busPick && (s.run || s.link !== 'connected' || s.scopeBack !== prev.scopeBack || s.scope.buses !== prev.scope.buses || s.serial !== prev.serial)) set({ busPick: null });
});
function deepZoom(act: VbZoomAct) {
  const st = get();
  if ('pan' in act) return set({ zoom: nextVbZoom(deepWindow(st.scope), st.zoom, act, 0, screenWindow(st.scope)) });
  const scope = { ...st.scope, tdiv: nextTdiv(st.scope.tdiv, act.step) };
  if (scope.tdiv !== st.scope.tdiv) set({ scope, zoom: deepRescale(scope, st.zoom, act.at) });
}
export const resetZoom = () => set({ zoom: null });

// Anything that changes what the capture means on screen ends the zoom: a setting, Run / Single, a new capture, X-Y,
// the link. In deep memory the zoom is the view's place in the device's record: the trigger position and deep memory
// off end it; another time/div keeps its middle (below).
const keepsDeepZoom = (s: VbState, prev: VbState) => deepOf(s) && deepOf(prev) && s.scope.pos === prev.scope.pos;
function endsZoom(s: VbState, prev: VbState) {
  if (s.xy || s.link !== 'connected') return true;
  // A step through the history keeps the zoom (the same part of each capture).
  const fresh = s.frameSeq !== prev.frameSeq && s.scopeBack === prev.scopeBack;
  return !keepsDeepZoom(s, prev) && (s.run || s.scope !== prev.scope || fresh);
}
useVb.subscribe((s, prev) => {
  if (s.zoom && endsZoom(s, prev)) resetZoom();
  else if (s.zoom && s.zoom === prev.zoom && s.scope.tdiv !== prev.scope.tdiv) set({ zoom: deepRescale(s.scope, s.zoom) }); // the Time/div control
  if (s.run && s.scopeBack) showHistory(0); // Run / Single: back to the held capture until a new one comes
  if (s.scope !== prev.scope || mathChanged(s, prev)) { resetScopeStats(); statsFresh = true; } // as the ZOYI's: a setting starts them over
  if (!s.run && prev.run) persistOf.last = NaN; // the persistence's clock pauses
});
useVb.subscribe((s, prev) => { if (!s.run && s.scope.buses !== prev.scope.buses) reParallel(); });
// The zoom's view (time/div, trigger position) is the panel's own, kept in the browser:
// the device keeps only the record, which many time/divs share (a 100 ms one: 1 ms/div and up). Saved while zoomed,
// put back at connection before the record is fitted; with nothing saved, 500 µs/div.
const ZOOM_KEY = 'openosc-panel-vb-zoom';
export function zoomStart(): Pick<VbScope, 'tdiv' | 'pos'> {
  try {
    const v = JSON.parse(localStorage.getItem(ZOOM_KEY) ?? 'null') as Partial<VbScope> | null;
    if (v && TDIVS.includes(v.tdiv!) && v.pos! >= 0 && v.pos! <= 100) return { tdiv: v.tdiv!, pos: v.pos! };
  } catch { /* the start below */ }
  return { tdiv: 500e-6, pos: 50 };
}
useVb.subscribe((s, prev) => {
  if (s.link !== 'connected' || !deepOf(s) || (s.scope.tdiv === prev.scope.tdiv && s.scope.pos === prev.scope.pos)) return;
  try { localStorage.setItem(ZOOM_KEY, JSON.stringify({ tdiv: s.scope.tdiv, pos: s.scope.pos })); } catch { /* not kept */ }
});

// Deep memory's event session lost while zoomed: the record goes back to a screen's (deepOn follows deepOk).
useVb.subscribe((s, prev) => {
  if (s.deepOk !== prev.deepOk && s.scope.deep && s.link === 'connected' && prev.link === 'connected') void stopped(fitTiming).catch((e) => fail(errText(e)));
});
useVb.subscribe((s, prev) => { if (deepOf(s) && !s.run && !s.scopeBack && viewMoved(s, prev) && s.link === 'connected') void rezoom(); });

// Stopped in deep memory: the view moves over the record the device still holds (its ConfigID stays good until the
// next capture, a new timing too), read again in the held capture's
// place (one read at a time, of the latest zoom).
const rezoomer = { busy: false, again: false };
async function rezoom() {
  if (rezoomer.busy) { rezoomer.again = true; return; }
  rezoomer.busy = true;
  try {
    do {
      rezoomer.again = false;
      const f = await readDeep();
      if (get().run || get().scopeBack) break;
      const seq = get().frameSeq + 1, cap: Capture = { traces: readTraces(f.r, seq), logic: f.logic, buses: f.buses, thumb: f.thumb ?? scopeData.thumb, phos: f.phos };
      replaceHeld(cap);
      show(cap);
      set({ frameSeq: seq });
    } while (rezoomer.again);
  } catch (e) { fail(errText(e)); } finally { rezoomer.busy = false; }
}

// Stopped: the phosphor image turned on, or its brightness changed, reads it of the capture held.
useVb.subscribe((s, prev) => {
  if (phosphorOn(s) && !s.run && !s.scopeBack && (!phosphorOn(prev) || s.phosLevel !== prev.phosLevel)) void rephosphor();
});
async function rephosphor() {
  const held = scopeData.history.at(-1);
  if (!held) return;
  const phos = await readPhosphor();
  if (get().run || get().scopeBack || scopeData.history.at(-1) !== held) return;
  replaceHeld({ ...held, phos });
  scopeData.phos = phos;
  set({ phosSeq: get().phosSeq + 1 });
}

// Stopped: a parallel bus's change shows on the capture on screen at once (its values are the panel's, from the
// lines); the device's decoders' wait for the next capture.
function reParallel() {
  const lg = scopeData.logic, buses = get().scope.buses;
  if (!lg || (!buses.some((b) => b?.kind === 'par') && !scopeData.buses?.length)) return;
  scopeData.buses = buses.some(Boolean) ? withParallel(scopeData.buses ?? [], buses, lg) : null;
  set({ frameSeq: get().frameSeq + 1 });
}

export async function openScope() {
  const r = await conns.scope!.call<{ InstrumentHandleOut: number }>('LCI_MSO_Initialize', { ...initArgs(), SendDataReadyEvent: false });
  handles.scope = r.InstrumentHandleOut;
  deviceRange.length = 0;
  keptProbes = clampStart();
  await readScopeCfg();
}

const snap = (list: number[], v: number) => list.reduce((b, x) => (Math.abs(Math.log(x / v)) < Math.abs(Math.log(b / v)) ? x : b));

async function readChannel(i: number): Promise<VbChannel> {
  const at = { InstrumentHandle: handles.scope, Channel: CHANNEL_NAMES[i] };
  const q = await conns.scope!.call<{ ChannelEnabled: boolean; VerticalRange: number; VerticalOffset: number; ProbeAttenuation: number; VerticalCoupling: number }>('LCI_MSO_QueryAnalogChannel', at);
  const k = await conns.scope!.call<{ InputImpedance: number; BandwidthLimit: number }>('LCI_MSO_QueryAnalogChannelCharacteristics', at);
  const hw = (PROBES as readonly number[]).includes(q.ProbeAttenuation) ? q.ProbeAttenuation : 1;
  // A clamp's ratio stays while the device's own probe is the one it goes with.
  const held = keptProbes?.[i] ?? get().scope.ch[i].probe, probe = hwProbe(held) === hw ? held : hw, e = clampOf(probe);
  const vdiv = keptVdiv(get().scope.ch[i], probe, q.VerticalRange * e);
  deviceRange[i] = { vdiv, probe, range: q.VerticalRange };
  const bwLimit = k.BandwidthLimit <= BW_LIMIT * 1.01;
  if (!bwLimit) fullBw = Math.max(fullBw, k.BandwidthLimit);
  return {
    on: q.ChannelEnabled, probe, coup: q.VerticalCoupling === ENUMS.LCI_MSO_Coupling.AC ? 'AC' : 'DC', vdiv, offsetDiv: (-q.VerticalOffset * e) / vdiv,
    imp: k.InputImpedance === ENUMS.LCI_MSO_InputImpedance.k50Ohms ? 50 : 1e6, bwLimit,
  };
}

// The clamps of the current channels, kept in the browser as the device knows none; null once they are in the store.
const CLAMP_KEY = 'openosc-panel-vb-clamps';
let keptProbes: (number | null)[] | null = null;
const clampStart = () => remembered<{ clamps: (number | null)[] }>(CLAMP_KEY, (s) => {
  const v: unknown[] = Array.isArray(s.clamps) ? s.clamps : [];
  return { clamps: get().units.map((u, i) => (u === 'A' && CLAMPS.includes(v[i] as number) ? (v[i] as number) : null)) };
}).clamps;
useVb.subscribe((s, prev) => {
  if (s.link !== 'connected' || (s.scope.ch === prev.scope.ch && s.units === prev.units)) return;
  const of = ({ units, scope }: VbState) => scope.ch.map((c, i) => (units[i] === 'A' ? c.probe : null));
  if (`${of(s)}` !== `${of(prev)}`) remember(CLAMP_KEY, { clamps: of(s) });
});

// The full bandwidth, as a channel without the limit reads it (0 until one does: the VB-8034 takes 0 as full too).
let fullBw = 0;

// VerticalRange is at the probe tip, and the device coerces the panel's request (rangeFor) up to its next range,
// at most 2.5 × larger: a V/div whose request that range answers is kept, else the range's own V/div.
function keptVdiv(prev: VbChannel | undefined, probe: number, range: number) {
  const asked = prev && prev.probe === probe ? rangeFor(prev.vdiv) : NaN;
  if (asked <= range * 1.0001 && asked * 2.5 >= range * 0.9999) return prev!.vdiv;
  return snap(VDIVS, range / probe / 4) * probe;
}

// The time/div and trigger position of a record of `acq` s, `pre` before the trigger: a screen's; in deep memory
// (several screens, capped, the trigger in the middle: not one to one) the panel's own while its record is that one,
// else the nearest time/div whose record is that long, the trigger where the record has it.
function timebaseOf(acq: number, pre: number): Pick<VbScope, 'tdiv' | 'pos'> {
  const s = get().scope, pos = acq ? Math.round((100 * pre) / acq) : 50;
  if (!deepOn(s)) return { tdiv: snap(TDIVS, acq / DIVS_X), pos };
  const rec = deepWindow(s), near = (x: number, y: number) => Math.abs(x - y) <= Math.abs(y) * 0.01 + 1e-12;
  if (near(rec.span, acq) && near(-rec.t0, pre)) return { tdiv: s.tdiv, pos: s.pos };
  const recordFor = (tdiv: number) => deepWindow({ tdiv, pos: 0 }).span;
  return { tdiv: TDIVS.reduce((b, x) => (Math.abs(Math.log(recordFor(x) / acq)) < Math.abs(Math.log(recordFor(b) / acq)) ? x : b)), pos };
}

async function readScopeCfg() {
  const n = get().info?.channels ?? 4, h = handles.scope, c = conns.scope!;
  const ch: VbChannel[] = [];
  for (let i = 0; i < 4; i++) ch.push(i < n ? await readChannel(i) : { ...get().scope.ch[i], on: false });
  const tm = await c.call<{ SampleRate: number; AcquisitionTime: number; PretriggerTime: number }>('LCI_MSO_QueryTiming', { InstrumentHandle: h });
  const p: Partial<VbScope> = { ch, ...timebaseOf(tm.AcquisitionTime, tm.PretriggerTime) };
  set({ timing: { rate: tm.SampleRate, points: Math.round(tm.SampleRate * tm.AcquisitionTime) } });
  keptProbes = null;
  const trig = await readTrigger(get().scope.trig, ch);
  if (trig) p.trig = trig;
  p.dig = await readDigital();
  p.buses = await readBuses();
  remote('scope', p);
}

// ---- configuration
let cfgGen = 0; // bumped by every change: an acquisition armed before it is discarded
let busy = 0; // changes being sent: the loop arms only between them (the daemon refuses them while acquiring)
const settled = async () => { while (busy) await sleep(5); };

// Runs `change` with the acquisition stopped and the loop held off; the loop arms again afterwards.
async function stopped(change: () => Promise<void>) {
  busy++;
  cfgGen++;
  try {
    await conns.scope!.call('LCI_MSO_Stop', { InstrumentHandle: handles.scope }).catch(() => {});
    await change();
  } finally {
    busy--;
    cfgGen++;
  }
}

// Runs `work` on the scope connection with the panel's acquisition held off (the link benchmark: ./bench), then
// stops the device's acquisition and puts the panel's settings back.
export function withScopeHeld(work: (c: VbConn, h: number) => Promise<void>) {
  const before = get().scope;
  return stopped(async () => {
    try {
      await work(conns.scope!, handles.scope);
    } finally {
      await conns.scope!.call('LCI_MSO_Stop', { InstrumentHandle: handles.scope }).catch(() => {});
      await configureScope(null, before);
    }
  });
}

// The input's impedance and bandwidth limit: a call of their own.
const charArgs = (i: number, c: VbChannel) => ({
  InstrumentHandle: handles.scope, Channel: CHANNEL_NAMES[i], InputImpedance: c.imp === 50 ? 'k50Ohms' : 'k1MegaOhm', BandwidthLimit: c.bwLimit ? BW_LIMIT : fullBw,
});
const charOf = (c: VbChannel | undefined) => c && [c.imp, c.bwLimit];
const vertOf = (c: VbChannel | undefined) => c && { ...c, imp: 0, bwLimit: false };

// The vertical settings and the input's (impedance, bandwidth limit) each with their own call, when changed (`all`: both).
async function configureChannel(i: number, a: VbChannel | undefined, b: VbChannel, all: boolean) {
  const differs = (x: unknown, y: unknown) => all || JSON.stringify(x) !== JSON.stringify(y);
  if (differs(vertOf(a), vertOf(b))) await configure(conns.scope, 'LCI_MSO_ConfigureAnalogChannel', chanArgs(i, b, all));
  if (differs(charOf(a), charOf(b))) await configure(conns.scope, 'LCI_MSO_ConfigureAnalogChannelCharacteristics', charArgs(i, b));
}

// `putBack`: the settings from before put back whole (configureScope(null, …)), not a change made in the panel.
const chanArgs = (i: number, c: VbChannel, putBack: boolean) => ({
  InstrumentHandle: handles.scope, Channel: CHANNEL_NAMES[i], EnableChannel: c.on, VerticalRange: rangeOf(i, c, putBack), VerticalOffset: (-c.offsetDiv * c.vdiv) / clampOf(c.probe),
  ProbeAttenuation: hwProbe(c.probe) === 10 ? 'k10x' : 'k1x', VerticalCoupling: c.coup,
});

// Each channel's range as read (readChannel), and the V/div and probe the panel showed for it. Another program may
// have set a range the panel's V/div doesn't give (live: 10 V at the tip with ×10, read as 1 V/div, whose own request
// is 4 V). Putting the settings back after withScopeHeld (Bode, the link benchmark) or an Autosetup that found
// nothing sends that range again while the V/div and probe are unchanged. A change made in the panel sends
// rangeFor(vdiv), the resolution the screen shows, and the range is the panel's from then on.
const deviceRange: ({ vdiv: number; probe: number; range: number } | undefined)[] = [];
function rangeOf(i: number, c: VbChannel, putBack: boolean) {
  const r = deviceRange[i];
  if (putBack && r && r.vdiv === c.vdiv && r.probe === c.probe) return r.range;
  if (!putBack) deviceRange[i] = undefined;
  return rangeFor(c.vdiv) / clampOf(c.probe);
}

// Auto's wait for a trigger before it acquires without one: the daemon's own choice (0) is ~0.5 s on the live
// VB-8034, so an untriggered screen updated under twice a second. Twice the record, at least 40 ms: signals
// above ~25 Hz still trigger, and a faster one shows a few periods at any timebase that triggers on it.
const autoTimeout = (s: VbScope) => ({ InstrumentHandle: handles.scope, AutoTriggerTimeout: Math.max(0.04, 2 * recordOf(s).span) });

// The record: the screen, or deep memory's several screens (model.ts deepWindow) filling the memory.
const deepOn = (s: VbScope) => s.deep && get().deepOk;
const recordOf = (s: VbScope) => (deepOn(s) ? deepWindow(s) : screenWindow(s));
function timingArgs(s: VbScope, via: 'net' | 'usb') {
  const acq = recordOf(s).span, on = Math.max(1, s.ch.filter((c) => c.on).length);
  const rate = deepOn(s) ? deepRate(acq) : pickRate(acq, TARGET_POINTS[via] / Math.sqrt(on));
  // At a trigger position of 0 % the record starts at the trigger: one tick before it, the least the device takes (0 is
  // refused, then configure's clamp sends the tick: one call instead of two).
  return { InstrumentHandle: handles.scope, SampleRate: rate, AcquisitionTime: acq, PretriggerTime: Math.max(-recordOf(s).t0, MIN_PRETRIGGER) };
}

export async function flushScope(a: VbScope, b: VbScope) {
  if (handles.scope < 0 || !conns.scope) return;
  // The sweep alone is the Run call's AutoTrigger: stopped, the loop arms again with it.
  const sweepOnly = JSON.stringify({ ...a, sweep: '' }) === JSON.stringify({ ...b, sweep: '' });
  await stopped(() => (sweepOnly ? Promise.resolve() : configureScope(a, b)));
}

// What changed from `a` to `b`; everything when `a` is null (settings put back after Auto found nothing).
async function configureScope(a: VbScope | null, b: VbScope) {
  const differs = (x: unknown, y: unknown) => !a || JSON.stringify(x) !== JSON.stringify(y);
  for (let i = 0; i < (get().info?.channels ?? 4); i++) await configureChannel(i, a?.ch[i], b.ch[i], !a);
  await configureTiming(a, b);
  if (differs(a?.dig, b.dig)) await configureDigital(a?.dig ?? null, b.dig);
  if (differs(a && deviceTrig(a), deviceTrig(b))) await configureTrigger(deviceTrig(b));
  if (differs(a?.buses, b.buses)) await configureBuses(a?.buses ?? null, b.buses);
  await readScopeCfg().catch((e) => fail(errText(e)));
}

// The record follows the timebase, the trigger position, how many channels share the memory and deep memory; Auto's
// wait the record. Only a change goes out: in deep memory a time/div within the same record (100 ms from 1 ms/div up)
// is the view's alone, so the capture goes on (and a stopped one is read again at once).
async function configureTiming(a: VbScope | null, b: VbScope) {
  const via = get().via, differs = (x: object, y: object) => JSON.stringify(x) !== JSON.stringify(y);
  if (!a || differs(timingArgs(a, via), timingArgs(b, via))) await configure(conns.scope, 'LCI_MSO_ConfigureTiming', timingArgs(b, via));
  if (!a || differs(autoTimeout(a), autoTimeout(b))) await configure(conns.scope, 'LCI_MSO_ConfigureAutoTriggerTimeout', autoTimeout(b));
}

// The panel's record size for the link, at connect: the device keeps whatever the last program left (1 M
// points, say), too much to read many times a second.
export async function fitTiming() {
  await configure(conns.scope, 'LCI_MSO_ConfigureTiming', timingArgs(get().scope, get().via));
  await configure(conns.scope, 'LCI_MSO_ConfigureAutoTriggerTimeout', autoTimeout(get().scope));
  await fitDigital(get().scope.dig.rate);
  await readScopeCfg();
}

// ---- acquisition
export const scopeForce = () => conns.scope?.call('LCI_MSO_ForceTrigger', { InstrumentHandle: handles.scope }).catch((e) => fail(errText(e)));

// Autosetup. Finding no signal (warning 374303, live VB-8034) it turns every channel off, and the scope can't run
// then (−375958): the settings from before are put back instead, and the panel says so.
const NO_SIGNAL = 374303;
export const scopeAuto = () => stopped(async () => {
  const before = get().scope;
  try {
    const w = await conns.scope!.call<{ code: number }>('LCI_MSO_Autosetup', { InstrumentHandle: handles.scope, Flags: 'Analog' }, 15_000);
    if (w?.code === NO_SIGNAL) {
      await configureScope(null, before);
      fail('Auto found no signal on any channel: the settings are unchanged.');
      return;
    }
    await fitTiming();
  } catch (e) { fail(errText(e)); }
});

function record({ r, ...rest }: Read) {
  const seq = get().frameSeq + 1, cap = { traces: readTraces(r, seq), ...rest };
  scopeData.captures++;
  keepCapture(cap);
  show(cap);
  persistRecord();
  if (statsFresh) statsFresh = false; // the capture that brought a change may predate it (as the ZOYI's, persistence)
  else for (const [ch, m] of scopeData.meas) addMeas(scopeData.stats, ch, m);
  set({ frameSeq: seq, stat: r.TriggerReason === REASON.Normal ? 'TRIG' : 'AUTO', scopeBack: 0 });
}

// A capture on screen: its traces and lines, their readouts (CH2–CH4's phase and delay against CH1, as the ZOYI's
// CH2's) and MATH. A clip (the ADC's end codes: readTraces) leaves the levels out of the statistics (record: meas.ts
// addMeas); frequency stands.
function show(c: Capture) {
  scopeData.traces = c.traces;
  scopeData.logic = c.logic;
  scopeData.buses = c.buses;
  scopeData.thumb = c.thumb;
  scopeData.phos = c.phos;
  analyze(scopeData, get(), viewOf(get()));
  decodeOwn();
}
// The panel's own bus decoders, on the capture shown: again at once when one changes.
const decodeOwn = () => { scopeData.decoded = decodeVbSerial(get().serial, scopeData, get().scope); };
useVb.subscribe((s, prev) => {
  if (s.serial === prev.serial && s.scope.buses === prev.scope.buses) return;
  decodeOwn();
  set({ mathSeq: s.mathSeq + 1 });
});

// ---- Frame history, as the ZOYI's: the last captures (each as read: Read decodes into new arrays), newest last (the
// held one). Stopped, one is shown in the held one's place (store scopeBack k ≥ 1: the k-th before it), so the plot,
// readouts, MATH, FFT, X-Y, cursors, CSV and Freeze follow it; the statistics and persistence stay the captures'.
// A capture with other channels or lines on than the last clears it (frames drawn on today's scale: V/div and
// timebase changes keep it).
const HISTORY_N = 100, HISTORY_BYTES = 64 * 2 ** 20; // 100 × 4 channels × 20 k points: 32 MB
const bytesOf = (c: Capture) => c.traces.reduce((n, t) => n + t.frame.volts.byteLength, 0) + (c.logic ? c.logic.stamps.byteLength * 3 : 0)
  + (c.buses ?? []).reduce((n, b) => n + b.stamps.byteLength * 2.25, 0) + (c.thumb?.ch.length ?? 0) * 8 * 1000
  + (c.phos?.ch ?? []).reduce((n, p) => n + p.cells.length, 0);
const shapeOf = (c: Capture) => `${c.traces.map((t) => t.ch)} ${c.logic?.lines ?? ''}`;
const hist = { bytes: 0 };

function keepCapture(c: Capture) {
  const h = scopeData.history, last = h.at(-1);
  if (last && shapeOf(last) !== shapeOf(c)) clearHistory(true);
  h.push(c);
  hist.bytes += bytesOf(c);
  while (h.length > HISTORY_N || (h.length > 1 && hist.bytes > HISTORY_BYTES)) hist.bytes -= bytesOf(h.shift()!);
}

// The held capture read again (another view of it).
function replaceHeld(c: Capture) {
  const h = scopeData.history, old = h.pop();
  hist.bytes += bytesOf(c) - (old ? bytesOf(old) : 0);
  h.push(c);
}

// all: the held capture too (a new one comes in its place).
export function clearHistory(all = false) {
  if (get().scopeBack) showHistory(0);
  scopeData.history = all ? [] : scopeData.history.slice(-1);
  hist.bytes = scopeData.history.reduce((n, c) => n + bytesOf(c), 0);
}

// k ≥ 1: the k-th capture before the held one, clamped (Infinity: the oldest); 0 the held one. frameSeq moves so
// everything that follows the captures redraws.
export function showHistory(k: number) {
  const h = scopeData.history, at = clamp(k, 0, Math.max(0, h.length - 1));
  if (!h.length || at === get().scopeBack) return;
  show(h[h.length - 1 - at]);
  set({ scopeBack: at, frameSeq: get().frameSeq + 1 });
}
export const stepHistory = (d: number) => showHistory(get().scopeBack + d);
// Steppable: stopped, with a capture before the held one.
export const historyOn = (s: VbState) => !s.run && s.stat === 'STOP' && scopeData.history.length > 1;

export const resetScopeStats = () => scopeData.stats.clear();
let statsFresh = false;

// The last acquisition's whole record (model.ts scopeCsv).
export function exportScopeCsv() {
  const parts = scopeCsv(scopeData.traces, scopeData.logic, get().units, get().lineNames, get().chNames);
  if (parts) download(`virtualbench-scope-${Date.now()}.csv`, new Blob(parts, { type: 'text/csv' }));
}

// The decoded messages of the capture shown (../busRows.ts), and those as CSV.
export const shownMessages = () => [...vbMessages(get().scope.buses, scopeData.buses, scopeData.logic), ...serialMessages(scopeData.decoded)].sort((a, b) => a.t - b.t);
export function exportDecoded() {
  const { busNames, serial, scope: { buses } } = get(), parts = messagesCsv(shownMessages(), (slot) => busTag(kindAt(buses, serial, slot)!, slot, busNames));
  if (parts) download(`virtualbench-decoded-${Date.now()}.csv`, new Blob(parts, { type: 'text/csv' }));
}

// Ends an armed acquisition the panel no longer wants, unless a reconfiguration is stopping it itself.
async function disarm() {
  if (!busy) await conns.scope!.call('LCI_MSO_Stop', { InstrumentHandle: handles.scope }).catch(() => {});
  return null;
}

// Reads the armed acquisition. The daemon holds a Read until the acquisition completes, or ~250 ms: then it answers
// TimedOut with no samples and stays armed. One call per frame instead of status polls (live VB-8034, 10 µs/div:
// 19 ms a frame against 33 ms). Between empty answers the loop checks whether the panel still wants the frame:
// null when it stopped or a reconfiguration superseded it (the device's acquisition is stopped unless that
// reconfiguration is doing so itself). A change sent meanwhile waits behind the Read, at most ~250 ms.
// TRIG / AUTO hold across the re-arm between frames; ARM shows once a Read comes back empty (or straight from STOP).
async function capture(alive: () => boolean, gen: number): Promise<ScopeRead | null> {
  const c = conns.scope!, h = handles.scope;
  if (get().stat === 'STOP') set({ stat: 'ARM' });
  for (;;) {
    const r = await c.call<ScopeRead>('LCI_MSO_Read', { InstrumentHandle: h }, READ_MS);
    if (!r.TimedOut) return clamped(r, r.ScopeChannels, get().scope.ch);
    if (get().stat !== 'ARM') set({ stat: 'ARM' });
    if (!alive() || !get().run || cfgGen !== gen) return disarm();
  }
}

// Deep memory's frame: the window (the screen, or the zoom) and the thumbnail of the record (no analog channel:
// none), and the lines of the window. The record stays readable after a Stop (rezoom).
async function readDeep(): Promise<Read> {
  const s = get(), record = deepWindow(s.scope), view = viewOf(s), rate = s.timing?.rate ?? deepRate(record.span);
  const on = s.scope.ch.filter((c) => c.on).length;
  const z = on ? await zoomReadScope(zoomScopeArgs(record, view, rate, TARGET_POINTS[s.via] / Math.sqrt(on), deepBar.buckets)) : null;
  const lines = anyDigital() ? await readDeepLogic(view, TARGET_POINTS[s.via], s.scope.dig.rate ?? Math.min(rate, 1e9)) : { logic: null, buses: null };
  return { r: z ? mainRead(z) : { TriggerReason: REASON.Normal }, thumb: z && readThumb(z), ...lines, phos: await readPhosphor() };
}

// The screen's frame, read whole.
async function screenCapture(alive: () => boolean, gen: number): Promise<Read | null> {
  const r = await capture(alive, gen);
  if (!r || cfgGen !== gen) return null;
  const logic = readLogic(r), buses = await readDecoded(logic);
  return { r, logic, buses, thumb: null, phos: await readPhosphor() };
}

// Waits by status polls (Read would move the whole record), then reads; null when the panel no longer wants it.
async function deepCapture(alive: () => boolean, gen: number) {
  if (get().stat === 'STOP') set({ stat: 'ARM' });
  const want = () => alive() && get().run && cfgGen === gen && !busy;
  if (!(await completed(want, () => set({ stat: 'ARM' })))) return disarm();
  return readDeep();
}

// The last Run was with AcquireMultiple (the phosphor image): the device goes on acquiring until the next Run or a Stop.
let merging = false;
async function endMerging() {
  if (!merging) return;
  merging = false;
  await conns.scope!.call('LCI_MSO_Stop', { InstrumentHandle: handles.scope }).catch(() => {});
}

async function acquire(alive: () => boolean): Promise<boolean> {
  await settled();
  const c = conns.scope!, h = handles.scope, gen = cfgGen;
  if (!alive() || !get().run) return false;
  // A call refused because the settings changed under it (a drag sends a stream of them) only ends a frame that
  // would be stale anyway: the loop arms again on the new settings. Other refusals are reported.
  const superseded = async (e: unknown) => {
    if (cfgGen !== gen || busy) return false;
    // No channel on in the device (another program, or Auto finding nothing): show its settings; the loop then idles.
    if (e instanceof VbError && e.code === NO_CHANNEL) { await readScopeCfg(); return false; }
    // Stopped under the Read (another program, or a Stop that raced it): the loop arms again.
    if (e instanceof VbError && e.code === NOT_RUNNING) return false;
    throw e;
  };
  try {
    const { sweep } = get().scope;
    merging = phosphorOn(get()) && sweep !== 'SING';
    await c.call('LCI_MSO_Run', { InstrumentHandle: h, AutoTrigger: sweep === 'AUTO', HostTimestamp: Date.now(), AcquireMultiple: merging });
    const f = await (deepOf(get()) ? deepCapture : screenCapture)(alive, gen);
    if (!f || cfgGen !== gen) return false;
    record(f);
    await readDevFft();
    return true;
  } catch (e) {
    return superseded(e);
  }
}

// Acquires while `alive()` and the panel is running; stops the device's acquisition on the way out.
export async function scopeLoop(alive: () => boolean) {
  const c = conns.scope!, h = handles.scope;
  while (alive()) {
    // Nothing to acquire with every channel and line off (the device refuses: −375958): wait for one.
    if (!get().run || !(get().scope.ch.some((ch) => ch.on) || anyDigital())) { set({ stat: 'STOP' }); await endMerging(); await sleep(50); continue; }
    try {
      if ((await acquire(alive)) && get().scope.sweep === 'SING') set({ run: false, stat: 'STOP' });
    } catch (e) {
      if (!alive()) break;
      fail(errText(e));
      // A failed reconfiguration can leave the acquisition engine unable to start; stopping clears it.
      await c.call('LCI_MSO_Stop', { InstrumentHandle: h }).catch(() => {});
      await sleep(500);
    }
  }
  if (!c.closed) await c.call('LCI_MSO_Stop', { InstrumentHandle: h }).catch(() => {});
  if (get().link === 'connected') set({ stat: 'STOP' });
}
