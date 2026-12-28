// VirtualBench I/O entry point for the views: connect / disconnect, the store → device sync, and the loops.
// All five instruments run at once on the device (no mode switch as on the ZOYI); the panel reads the meter and the
// supply all the time, and acquires with the scope while its view is shown.
import { productOf } from '../model';
import { addressesOf } from '../info';
import { ENUMS } from '../schema';
import { useVb, VB_INITIAL, vbView, type VbPage, type VbState, type VbTab } from '../store';
import { VbError } from '../thrift';
import { VbConn } from './conn';

const WIRELESS = ENUMS.LCI_InterfaceClass.Wireless; // GetDeviceInfo: what the connection came in on
const RESERVED = -375915; // MSO_Initialize: another SFP client holds the instrument
import { applying, conns, errText, fail, get, handles, type Key, KEYS, lastSent, remote, set, sleep } from './core';
import { bodeKept } from './bode';
import { autoRestore, dmmLog, dmmLoop, flushDmm, openDmm, startSaving } from './dmm';
import { closeDig, digLoop, flushDig, forgetDig, openDig } from './dig';
import { flushGen, openGen } from './gen';
import { hidPipe, pickHid, wsPipe, type MsgPipe } from './pipes';
import { hostOs } from '../../platform';
import { flushPs, openPs, psTrend, readOutputs } from './ps';
import { closeMonitor, openMonitor } from './deep';
import { digitalStart } from './logic';
import { deepOf, fitTiming, flushScope, openScope, scopeLoop, zoomStart } from './scope';

export { clearTrend, discardDmm, dmmLog, exportDmmCsv, pauseDmm, recFull, restoreDmm, trend } from './dmm';
export { exportDecoded, pickMessage, shownMessages, clearHistory, clearPersist, clearRef, deepBar, deepOf, exportScopeCsv, freezeRef, historyOn, loadRefCsv, resetScopeStats, showHistory, stepHistory, resetZoom, scopeAuto, scopeData, scopeForce, zoomScope } from './scope';
export { psTrend } from './ps';
export { hid } from './pipes';
export { devFft, type DevFft } from './fft';
export { phosphor, phosphorOk, phosphorOn } from './phosphor';
export { MATH_KEY } from '../model';
export { benchResults, benchRows, benchText, runBench } from './bench';
export { readDetails, readHealth } from './info';
export { allInputs, busSend } from './dig';
export { bodeKept, vbBodeStop, vbBodeSweep } from './bode';
export { playArb, setArb, uploadArb } from './gen';

type VbTarget = { via: 'net'; host: string; bridge: string } | { via: 'usb' };

// The bridge's socket for a device address. A page the bridge serves itself reaches it on its own origin.
function bridgeUrl(bridge: string, host: string) {
  const secure = typeof location !== 'undefined' && location.protocol === 'https:' && bridge === location.host;
  return `${secure ? 'wss' : 'ws'}://${bridge}/vb?host=${encodeURIComponent(host.trim())}`;
}

// ---------------------------------------------------------------- sync: store edits → device
const FLUSH: { [K in Key]: (a: VbState[K], b: VbState[K]) => Promise<void> } = { dmm: flushDmm, scope: flushScope, gen: flushGen, ps: flushPs, dig: flushDig };
const timers: Partial<Record<Key, ReturnType<typeof setTimeout>>> = {};

// One run at a time; calls while it runs make one more run after it, so edits made during a slow flush (behind a
// scope read) go out together rather than one queued batch per edit.
function serial(run: () => Promise<void>) {
  let busy = false, again = false;
  return async () => {
    if (busy) { again = true; return; }
    busy = true;
    try {
      do { again = false; await run(); } while (again);
    } finally {
      busy = false;
    }
  };
}

// The slice as it is now, against what was last sent (or read back).
async function flushNow<K extends Key>(k: K) {
  const cur = get()[k], prev = (lastSent[k] ?? cur) as VbState[K];
  lastSent[k] = cur as never;
  if (get().link === 'connected') await FLUSH[k](prev, cur).catch((e) => fail(errText(e)));
}
const flushers = Object.fromEntries(KEYS.map((k) => [k, serial(() => flushNow(k))])) as Record<Key, () => Promise<void>>;

useVb.subscribe((s, prev) => {
  if (applying || s.link !== 'connected') return;
  for (const k of KEYS) {
    if (s[k] !== prev[k]) timers[k] ??= setTimeout(() => { timers[k] = undefined; void flushers[k](); }, 60); // coalesce drags and typing
  }
});

// ---------------------------------------------------------------- loops
let session = 0; // bumped by connect and disconnect: everything from an older session stops
let loops: Promise<unknown>[] = [];
let scopeToken = 0;
let scopeRun: Promise<void> = Promise.resolve();

const live = (s: number) => () => s === session && get().link === 'connected';

async function auxLoop(alive: () => boolean) {
  while (alive()) {
    await readOutputs().catch((e) => { if (alive()) fail(errText(e)); });
    await sleep(250);
  }
}

// The scope acquires while its view is shown (and stops the device's acquisition when it leaves).
function scopeFollowsTab() {
  const want = get().link === 'connected' && get().tab === 'scope' && handles.scope >= 0;
  const token = ++scopeToken, s = session;
  if (!want) return;
  const prev = scopeRun;
  scopeRun = prev.then(() => scopeLoop(() => token === scopeToken && live(s)()));
}
useVb.subscribe((s, prev) => { if (s.tab !== prev.tab || s.link !== prev.link) scopeFollowsTab(); });

// ---------------------------------------------------------------- connect / disconnect
async function openPipes(t: VbTarget): Promise<MsgPipe[]> {
  if (t.via === 'net') {
    const url = bridgeUrl(t.bridge, t.host);
    const first = await wsPipe(url); // one first: a wrong address fails once, not three times
    return [first, ...(await Promise.all([wsPipe(url), wsPipe(url)]))];
  }
  const devices = await pickHid();
  if (!devices.length) {
    throw new Error(hostOs() === 'windows'
      ? 'no VirtualBench was chosen (not in the list? NI\'s Windows driver holds it: see the note on the connect screen)'
      : 'no VirtualBench was chosen');
  }
  const pipes: MsgPipe[] = [];
  for (const d of devices.slice(0, 4)) pipes.push(await hidPipe(d)); // the fourth: zoom's event session (openEvents)
  return pipes;
}

const NAMES: Record<VbTab, string> = { scope: 'oscilloscope', dmm: 'multimeter', gen: 'function generator', ps: 'power supply', dig: 'digital I/O' };

// Each instrument on its own: one another program holds (−375903) stays unavailable, the others work.
async function openInstruments() {
  const open = { dmm: false, scope: false, gen: false, ps: false, dig: false };
  const problems: string[] = [];
  const tries: [VbTab, () => Promise<void>][] = [['dmm', openDmm], ['scope', openScope], ['gen', openGen], ['ps', openPs], ['dig', openDig]];
  await Promise.all(tries.map(async ([k, run]) => {
    try { await run(); open[k] = true; } catch (e) { problems.push(`${NAMES[k]}: ${errText(e)}`); }
  }));
  set({ open });
  for (const k of KEYS) lastSent[k] = get()[k] as never;
  if (problems.length) fail(`Not available: ${problems.join('; ')}`);
}

type DeviceInfo = { DeviceName: string; SerialNumber: number; ProductID: number; FirmwareVersion: string; InterfaceClass: number; TCPAddresses: string; PrimaryMACAddress: string };
async function readInfo(c: VbConn, via: 'usb' | 'net') {
  const d = await c.call<DeviceInfo>('LCI_GetDeviceInfo', { TrafficType: 0 }), product = productOf(d.ProductID);
  const net = d.InterfaceClass === WIRELESS ? 'Wi-Fi' : 'Ethernet';
  return {
    name: d.DeviceName, model: product.model, serial: (d.SerialNumber >>> 0).toString(16).toUpperCase(), fw: d.FirmwareVersion, channels: product.channels,
    iface: via === 'usb' ? 'USB' : net, addrs: addressesOf(d.TCPAddresses), mac: d.PrimaryMACAddress,
  };
}

export async function connect(t: VbTarget) {
  const s = ++session;
  for (const k of KEYS) delete lastSent[k];
  set({ ...VB_INITIAL, ...vbView(), tab: get().tab, link: 'connecting', via: t.via });
  psTrend.clear();
  let pipes: MsgPipe[] = [];
  try {
    pipes = await openPipes(t);
    const inst = pipes.slice(0, 3), c = inst.map((p) => new VbConn(p));
    conns.scope = c[0];
    conns.dmm = c[1] ?? c[0];
    conns.aux = c[2] ?? c[1] ?? c[0];
    for (const p of inst) p.onClose = (why) => lost(s, why);
    set({ info: await readInfo(conns.aux, t.via) });
    await openInstruments();
    await openEvents(t, s, pipes[3]); // first: with zoom on (the default), the record fitted next is deep memory's
    // The zoom's last view (scope.ts zoomStart), as a readback: what was sent follows, so the next edit is diffed from it.
    if (deepOf(get())) remote('scope', zoomStart());
    remote('scope', { dig: digitalStart() }); // the lines' rate chosen in this browser, sent with the record's
    if (handles.scope >= 0) await fitTiming().catch((e) => fail(errText(e)));
    if (s !== session) return;
    bodeKept.start();
    await startSaving();
    await autoRestore();
    if (s !== session) return;
    set({ link: 'connected' });
    const alive = live(s);
    loops = [dmmLoop(alive), auxLoop(alive), digLoop(alive)];
  } catch (e) {
    if (s !== session) return;
    for (const p of pipes) { p.onClose = null; p.close(); }
    reset();
    fail(errText(e));
  }
}

// Deep memory's event session (./deep), on a connection of its own: over the network another socket, over USB the
// fourth HID interface, `spare` (live VB-8034, 2026-12-16: DataReady ~11 ms after the capture, as on the network).
// Without it deep memory stays off.
async function openEvents(t: VbTarget, s: number, spare: MsgPipe | undefined) {
  if (handles.scope < 0 || (t.via === 'usb' && !spare)) return spare?.close();
  try {
    const p = spare ?? (t.via === 'net' ? await wsPipe(bridgeUrl(t.bridge, t.host)) : null)!;
    p.onClose = () => { if (s === session) set({ deepOk: false }); };
    conns.events = new VbConn(p);
    set({ deepOk: await openMonitor(conns.events, () => s === session) });
  } catch (e) {
    conns.events?.close();
    // Its SFP session refused (−375915): NI's VirtualBench app holds the device's one (live, 2026-12-15).
    fail(e instanceof VbError && e.code === RESERVED
      ? 'Zoom is not available: another program holds the scope\'s event session (NI\'s VirtualBench app, if it is open). Close it and connect again.'
      : `Deep memory not available: ${errText(e)}`);
  }
}

function reset() {
  for (const k of KEYS) delete lastSent[k]; // the next session's first readbacks apply
  dmmLog.reset(); // a logging session ends with the link
  if (conns.events) { conns.events.pipe.onClose = null; conns.events.close(); }
  conns.scope = conns.dmm = conns.aux = conns.events = null;
  handles.scope = handles.dmm = handles.gen = handles.ps = -1;
  forgetDig();
  set({ ...VB_INITIAL, ...vbView(), tab: get().tab, error: get().error });
}

// While connecting, `why` is the whole story (e.g. the bridge cannot reach the address).
function lost(s: number, why: string) {
  if (s !== session || get().link === 'disconnected') return;
  const connecting = get().link === 'connecting';
  session++;
  for (const c of [conns.scope, conns.dmm, conns.aux]) c?.close();
  reset();
  fail(connecting ? why : `The VirtualBench link was lost: ${why}`);
}

// The sessions end; the outputs stay as they are (a running generator or supply keeps running, as on the ZOYI; ./dig closeDig).
export async function disconnect() {
  const s = ++session;
  set({ link: 'disconnected' });
  scopeToken++;
  await Promise.race([Promise.all([scopeRun, ...loops]), sleep(3000)]);
  await closeMonitor();
  if (conns.aux) await Promise.race([closeDig(), sleep(1500)]);
  const close: [VbConn | null, Parameters<VbConn['call']>[0], number][] = [
    [conns.scope, 'LCI_MSO_Close', handles.scope], [conns.dmm, 'LCI_DMM_Close', handles.dmm], [conns.aux, 'LCI_FGEN_Close', handles.gen], [conns.aux, 'LCI_PS_Close', handles.ps],
  ];
  await Promise.all(close.filter(([c, , h]) => c && h >= 0).map(([c, m, h]) => c!.call(m, { InstrumentHandleIn: h }, 1500).catch(() => {})));
  for (const c of new Set([conns.scope, conns.dmm, conns.aux])) { if (c) { c.pipe.onClose = null; c.close(); } }
  if (s === session) reset();
}

export const setTab = (tab: VbPage) => { if (!get().bode.running) set({ tab }); }; // a sweep keeps its page
export const scopeRunStop = () => set({ run: !get().run });
export const scopeSingle = () => { get().patch('scope', { sweep: 'SING' }); set({ run: true }); };
