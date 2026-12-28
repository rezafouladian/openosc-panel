// One owner of the SDS socket for setup and captures. An edit interrupts a pass between channels.
// No pass is published across an edit, and scaling always comes from the device's readback.
import { download } from '../../download';
import type { Frame, MathView } from '../../frame';
import { bridgeWsUrl, ScpiConn, wsScpiLink } from '../../io/scpi';
import { pickUsb, usbLink, type UsbTmcKind } from '../../io/usbtmc';
import { errText, errorToast } from '../../io/errors';
import { PERSIST_INFINITE } from '../../device';
import { addTraces, clearPersistence, newPersistence } from '../../persist';
import { channelRefs, lanesCsv } from '../../lanes';
import { sleep } from '../../link';
import { addMeas, type Marks, type Meas, type MeasStat } from '../../meas';
import { analyze, mathStale, updateMath } from '../../scopeAnalysis';
import { serialCsv, type BusDecode } from '../../serialBus';
import { decodeBuses } from '../bus';
import { blockOf, CLIP_CODE, codeOf, DIVS_X, settingCommands, settingValue, sdsCut, STATUS_QUERY, statusOf, textOf, timeOf, viewWindow, voltOf, type SdsScope } from '../model';
import { hasLower, type SdsTrig } from '../trig';
import { SDS_INITIAL, sdsView, useSds, type SdsInfo, type SdsState } from '../store';

const get = useSds.getState;
const set = (p: Partial<SdsState>) => get().set(p);
const fail = errorToast('sds', (error) => set({ error }));
type Trace = { ch: number; frame: Frame };
export const sdsData = {
  refs: [null, null, null, null] as readonly (Frame | null)[], persist: newPersistence(4), history: [] as Trace[][],
  traces: [] as Trace[], math: null as Frame | null,
  decoded: [] as BusDecode[], // the buses that are on, of the traces shown
  meas: new Map<number, Meas>(), marks: new Map<number, Marks>(), stats: new Map<string, MeasStat>(),
};

let conn: ScpiConn | null = null;
let session = 0;
let wfsu = ''; // original transfer settings, restored after the last answer
let rearm = false;

const redraw = () => set({ historySeq: get().historySeq + 1 });
export const { freezeRef, clearRef, loadRefCsv } = channelRefs(sdsData, redraw);

// The time on screen, and a channel's code in volts (25 a division) for MATH's ÷.
const viewOf = ({ scope, zoom }: SdsState): MathView => ({ ...viewWindow(scope, zoom), code: (k) => scope.ch[k].vdiv / 25 });
function show(traces: Trace[]) {
  sdsData.traces = traces;
  analyze(sdsData, get(), viewOf(get()));
  decode();
}
const decode = () => { sdsData.decoded = decodeBuses(get().buses, sdsData.traces, get().scope); };
export function showHistory(back: number) {
  const history = sdsData.history;
  if (!history.length) return;
  back = Math.max(0, Math.min(history.length - 1, back));
  show(history[history.length - 1 - back]);
  set({ back, historySeq: get().historySeq + 1 });
}
export function clearHistory() {
  sdsData.history = sdsData.history.slice(-1);
  showHistory(0);
}

let last = 0;
export function clearPersist() {
  clearPersistence(sdsData.persist);
  last = 0;
  redraw();
}
// again: the record read last, once more (finer): in its place.
function remember(traces: Trace[], again: boolean) {
  if (!traces.length) return;
  const { scope, interp, persist, xy } = get();
  if (again) sdsData.history.pop();
  sdsData.history.push(traces);
  if (sdsData.history.length > 100) sdsData.history.shift();
  if (!persist || xy || scope.trigMode === 'STOPPED') return; // X-Y doesn't show the image
  const now = performance.now(), span = DIVS_X * scope.tdiv;
  const frames = traces.map(({ ch, frame }) => {
    const c = scope.ch[ch];
    return { k: ch, f: frame, vd: c.vdiv, offsetDiv: c.offset / c.vdiv };
  });
  addTraces(sdsData.persist, frames, { t0: scope.trdl - span / 2, span }, interp, last ? now - last : 0, persist === PERSIST_INFINITE ? Infinity : persist);
  last = now;
}

export function resetStats() {
  sdsData.stats.clear();
  redraw();
}
// Run/Stop doesn't change the meaning of the samples. A new scale, source or time axis does.
const setupKey = ({ trigMode: _, ...setup }: SdsScope) => JSON.stringify(setup);
useSds.subscribe((s, prev) => {
  const math = s.math !== prev.math || s.mathR !== prev.mathR;
  const changed = s.scope !== prev.scope && setupKey(s.scope) !== setupKey(prev.scope);
  if (math || changed) sdsData.stats.clear();
  if (s.scope.trigMode !== prev.scope.trigMode) last = 0;
  if (s.back && (changed || s.scope.trigMode !== 'STOPPED')) showHistory(0);
  if (changed) sdsData.history = [];
  if (changed || s.persist !== prev.persist || s.interp !== prev.interp) clearPersist();
  if (mathStale(s, prev, changed || s.zoom !== prev.zoom)) {
    updateMath(sdsData, s, viewOf(s));
    set({ mathSeq: s.mathSeq + 1 });
  }
});
// A bus with other settings: the capture shown decoded again, at once.
useSds.subscribe((s, prev) => {
  if (s.buses === prev.buses) return;
  decode();
  set({ mathSeq: s.mathSeq + 1 });
});

export function setRun(mode: SdsScope['trigMode']) {
  rearm = mode === 'SINGLE' && get().scope.trigMode === mode;
  get().patch({ trigMode: mode });
}
export async function force() {
  try { await conn?.write('FRTR'); } catch (e) { fail(errText(e)); }
}
export async function autoset() {
  const c = conn;
  try {
    await c?.write('ASET');
    if (c === conn) get().patch({}); // request an immediate settings refresh
  } catch (e) { fail(errText(e)); }
}

// A screen's points: enough to draw, or, while a bus is decoded, to tell its bits apart. A read's cost is the scope's
// (by memory depth); the bytes add little on the network, ~30 ms a channel over USB (~0.4 MB/s, live SDS1204X-E).
const DRAW_POINTS = 2000, DECODE_POINTS = 14_000;
type Transfer = { stride: number; setup: string };
// The transfer to ask for: one sample in `stride`, rounded up so NP never truncates the right side of the screen.
function transferFor({ points }: Settings): Transfer {
  const most = get().buses.some(Boolean) ? DECODE_POINTS : DRAW_POINTS, stride = Math.ceil(points / most);
  return { stride, setup: `WFSU SP,${stride},NP,${most},FP,0` };
}
const SETTINGS_POLL_MS = 1000;
type Settings = { scope: SdsScope; rate: number; points: number; triggered: boolean };

// The trigger: what TRSE? tells, the source's level, slope and coupling, and a second level where the type has one, asked
// for with SAST? so that an answer comes whatever the scope makes of TRLV2? (not tried on the bench scope).
async function readTrigger(c: ScpiConn, st: ReturnType<typeof statusOf>, was: SdsTrig): Promise<SdsTrig> {
  const { src } = st.trig, trig = { ...was, ...st.trig };
  if (src < 0) return trig;
  Object.assign(trig, { level: st.levels[src], slope: st.slopes[src], coupling: st.couplings[src] });
  if (!hasLower(trig.type)) return trig;
  const lower = textOf(await c.query(`C${src + 1}:TRLV2?;:SAST?`)).find((a) => /^C\d:TR/i.test(a));
  return { ...trig, lower: lower ? settingValue(lower) : was.lower };
}

async function readSettings(c: ScpiConn): Promise<Settings> {
  const st = statusOf(textOf(await c.query(STATUS_QUERY))), was = get().scope;
  const scope: SdsScope = {
    ch: st.ch, tdiv: st.tdiv, trdl: st.trdl, trigMode: st.trigMode, depth: st.depth, acq: st.acq, navg: st.navg ?? was.navg,
    trig: await readTrigger(c, st, was.trig),
  };
  return { scope, rate: st.sara, points: Math.max(1, Math.round(st.sara * st.tdiv * DIVS_X)), triggered: st.triggered };
}

function applySettings({ scope, rate, triggered }: Settings) {
  const mode = scope.trigMode;
  const sweep = mode === 'AUTO' || mode === 'NORMAL' ? mode : get().sweep;
  if (JSON.stringify(scope) === JSON.stringify(get().scope) && rate === get().sara && sweep === get().sweep && triggered === get().triggered) return;
  set({ scope, sara: rate, sweep, triggered });
}

async function readChannel(c: ScpiConn, k: number, { scope, rate }: Settings, stride: number): Promise<Trace | null> {
  const block = blockOf(await c.query(`C${k + 1}:WF? DAT2`, 10_000));
  if (!block?.length) return null;
  const ch = scope.ch[k], xinc = stride / rate, volts = new Float32Array(block.length);
  let clipped = false;
  for (let i = 0; i < block.length; i++) {
    const code = codeOf(block[i]);
    if (Math.abs(code) >= CLIP_CODE) clipped = true;
    volts[i] = voltOf(code, ch.vdiv, ch.offset);
  }
  const xorig = timeOf(0, scope.trdl, scope.tdiv, xinc);
  const win = { first: 0, end: volts.length, interval: xinc, start: 0, len: volts.length };
  return { ch: k, frame: { ch: 0, seq: get().frameSeq + 1, xinc, xorig, volts, clipped, win } };
}

// was: the transfer the scope is set to. again: the stopped record read before, now finer.
async function readPass(c: ScpiConn, settings: Settings, changed: () => boolean, { was, next, again }: { was: Transfer; next: Transfer; again: boolean }) {
  if (next.setup !== was.setup) await c.write(next.setup);
  const traces: Trace[] = [];
  for (const [k, ch] of settings.scope.ch.entries()) {
    if (!ch.on) continue;
    const trace = await readChannel(c, k, settings, next.stride);
    if (changed()) return;
    if (trace) traces.push(trace);
  }
  if (!traces.length && !sdsData.traces.length) return;
  remember(traces, again);
  show(traces);
  if (!again) for (const [ch, m] of sdsData.meas) addMeas(sdsData.stats, ch, m);
  set({ frameSeq: get().frameSeq + 1, back: 0 });
}

async function sync(c: ScpiConn, prev: SdsScope, cur: SdsScope) {
  const commands = settingCommands(prev, cur);
  if (rearm && prev.trigMode === 'SINGLE') commands.push('TRMD SINGLE');
  rearm = false;
  if (commands.length) await c.write(commands);
  return c === conn ? readSettings(c) : null;
}

// Retry if the instrument hasn't returned a waveform yet.
const heldRecord = (s: SdsScope) => s.trigMode === 'STOPPED' && sdsData.traces.length ? s : null;

// Whether the scope has acquired since the last ask: INR? bit 0, cleared by the query (live, 2026-12-19: ~12 a second
// in Auto and in Normal while triggering, none in Normal untriggered, one for Single). A waveform read takes the scope
// ~12 ms at 14k–140k points of memory, ~24 ms at 1.4M and ~126 ms at 14M, and reads back to back at 14M kept it from
// acquiring at all (30 reads, the same record; its own screen slowed too). So a running scope is read only once it
// has a new record. An answer that is not a number counts as one (the scope read as before).
async function acquired(c: ScpiConn) {
  const v = /(-?\d+)\s*$/.exec(textOf(await c.query('INR?'))[0] ?? '');
  return !v || (+v[1] & 1) !== 0;
}
const ACQ_POLL_MS = 20;

// Whether the held record is to be read once more: a bus wants it finer (not while an earlier capture is shown in its place).
const finer = (was: Transfer, next: Transfer) => next.stride < was.stride && !get().back;

// Nothing to read, after a short wait: a stopped record read already, or a running scope without a new one (the first
// read after connecting, or of a stopped one, needs none).
async function nothingNew(c: ScpiConn, sent: SdsScope, held: boolean, changed: () => boolean) {
  if (held) { await sleep(50); return true; }
  if (sent.trigMode === 'STOPPED' || !sdsData.traces.length || await acquired(c)) return false;
  if (!changed()) await sleep(ACQ_POLL_MS);
  return true;
}

// Poll front-panel changes even when stopped, but only read a stopped record once per change.
async function capture(c: ScpiConn, settings: Settings) {
  let sent = get().scope, polled = performance.now(), transfer: Transfer = { stride: 0, setup: '' }, held: SdsScope | null = null;
  const changed = () => c !== conn || sent !== get().scope;
  while (c === conn) {
    if (changed() || performance.now() - polled > SETTINGS_POLL_MS) {
      const prev = sent;
      sent = get().scope;
      const next = await sync(c, prev, sent);
      if (!next) return;
      settings = next;
      if (changed()) continue;
      applySettings(settings);
      sent = get().scope;
      polled = performance.now();
    }
    const was = transfer, again = held === sent, next = transferFor(settings);
    if (await nothingNew(c, sent, again && !finer(was, next), changed)) continue;
    transfer = next;
    await readPass(c, settings, changed, { was, next, again });
    held = heldRecord(sent);
    if (!sdsData.traces.length) await sleep(80);
  }
}

export function csvParts() {
  return lanesCsv(sdsData.traces.filter(({ ch }) => get().scope.ch[ch].on), null, String);
}
export function exportCsv() {
  const parts = csvParts();
  if (parts) download(`siglent-sds-${Date.now()}.csv`, new Blob(parts, { type: 'text/csv' }));
}

export function exportDecoded() {
  const parts = serialCsv(get().buses, sdsData.decoded);
  if (parts) download(`siglent-sds-decoded-${Date.now()}.csv`, new Blob(parts, { type: 'text/csv' }));
}

// Network: the scope's address and the bridge's; USB: a scope picked in the browser (or one granted before).
type SdsTarget = { via: 'net'; host: string; bridge?: string } | { via: 'usb' };
// Siglent's USB vendor ID, shared with its multimeters: a granted device is taken without the chooser only when it
// names itself an SDS (the bench SDS1204X-E: PID 0xEE38, "SDS1204X-E"). Messages kept to 48 bytes: its USB stops
// taking any after one of ~55, and only a power cycle brought it back (2026-12-19). A waveform's answer comes whole in
// one message, its ending flag (0A 0A) inside it, past the block. Its bulk IN transfers are 64 bytes, so a read asks
// only 4 KB (`readSize`).
const SDS_USB: UsbTmcKind = { vendorId: 0xf4ec, what: 'scope', ours: (d) => /SDS/i.test(d.productName ?? ''), maxMessage: 48, readSize: 4096 };

async function openLink(to: SdsTarget) {
  if (to.via === 'usb') return new ScpiConn(await usbLink(await pickUsb(SDS_USB), SDS_USB));
  return new ScpiConn(await wsScpiLink(bridgeWsUrl(to.bridge, to.host, '/sds'), sdsCut, 'SDS link closed', true));
}

export async function connect(to: SdsTarget) {
  const s = ++session;
  sdsData.traces = [];
  sdsData.history = [];
  clearPersist();
  sdsData.meas.clear();
  sdsData.stats.clear();
  sdsData.math = null;
  sdsData.decoded = [];
  rearm = false;
  wfsu = '';
  set({ ...SDS_INITIAL, ...sdsView(), link: 'connecting' });
  let c: ScpiConn | null = null;
  try {
    c = await openLink(to);
    const [idn] = textOf(await c.query('*IDN?'));
    const [maker, model, serial, fw] = idn.split(',').map((v) => v.trim());
    if (!/SIGLENT/i.test(maker) || !/^SDS1\d\d4X-E/i.test(model ?? '')) throw new Error(`Expected a four-channel Siglent SDS1000X-E, received ${idn}`);
    const info: SdsInfo = { maker, model, serial: serial ?? '', fw: fw ?? '', channels: 4, link: to.via === 'usb' ? 'USB (USBTMC)' : 'LAN (5025)' };
    const original = textOf(await c.query('WFSU?'))[0];
    const settings = await readSettings(c);
    if (s !== session) { c.close(); return; }
    wfsu = original?.replace(/^(WFSU|WAVEFORM_SETUP)\s+/i, '') ?? '';
    conn = c;
    c.onClose = (why) => lost(s, why);
    applySettings(settings);
    set({ info, link: 'connected' });
    void capture(c, settings).catch((e) => {
      if (s !== session) return;
      fail(errText(e));
      void disconnect();
    });
  } catch (e) {
    c?.close();
    if (s === session) {
      set({ link: 'disconnected' });
      fail(errText(e));
    }
  }
}

function lost(s: number, why: string) {
  if (s !== session) return;
  session++;
  conn = null;
  set({ link: 'disconnected' });
  fail(`The SDS link was lost: ${why}`);
}

export async function disconnect() {
  session++;
  const c = conn;
  conn = null;
  set({ link: 'disconnected' });
  if (!c) return;
  try { if (wfsu) await c.write(`WFSU ${wfsu}`); } catch { /* link already gone */ }
  await c.closeAfterPending(2000);
}
