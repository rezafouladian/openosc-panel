// The Tektronix scope's I/O: connect through the bridge, the settings both ways (edits out as commands, diffed; the
// scope's values back, also after a change on its front panel), and the capture loop.
// Measured on an MDO3104 over Ethernet (fw 1.30): CURVe? costs ~35 ms on the scope whatever the length (sometimes
// ~180 ms), then ~6 MB/s; WFMOutpre? ~56 ms; a group of text settings ~8 ms. One channel per CURVe?.
import { download } from '../../download';
import { bridgeWsUrl } from '../../io/scpi';
import { errorToast } from '../../io/errors';
import type { Frame } from '../../frame';
import { lanesCsv, type Logic } from '../../lanes';
import { acqQuery, bytesFor, acqOf, AFG_QUERY, CH_ANSWERS, afgCommands, afgOf, chOf, DVM_QUERY, dvmCommands, dvmOf, isMeasEvent, chQuery, curveFrame, DIG_ANSWERS, DIG_QUERY, digFits, digLabel, digLogic, digOf, DIVS_X, HORIZ_QUERY, horizOf, lineName, partRange, preamble, preambleFits, settingCommands, turned, unscaled, viewWindow, ZOOM_QUERY, zoomOf, zoomRange, type Preamble, type TakenAt, type TekAfg, type TekDvm, type TekRecord, type TekScope, eventCode, MATH_REFUSED } from '../model';
import { serialCsv } from '../../serialBus';
import { t } from '../../i18n';
import { asLoaded } from '../setup';
import { BUS_WHICH, busTrigOf, busTrigQuery, BUS_TRIG_INITIAL, trigKinds, whichBus, type TekBusTrig } from '../busTrig';
import { isMathCommand, MATH_ANSWERS, MATH_QUERY, mathCommands, mathOf } from '../math';
import { DIG_LINES, trigAnswers, trigOf, trigQuery } from '../trig';
import { RF_ANSWERS, RF_QUERY, RF_TRACES, rfCommands, rfOf, rfShown, rfSlack, type TekRf } from '../rf';
import { TEK_INITIAL, tekView, useTek, type TekState } from '../store';
import { NoAnswer, QUERY_MS, TekConn, wsLink } from './conn';
import { dropCaptures, recordPass, showMixed, wholeTraces, scopeData, type TekTrace } from './captures';
import { clearDvm, dvmChanged, dvmDue, dvmSaving, readDvm, showDvmEvents, startDvm } from './dvm';
import { readArb, recallArb, sendArb, setArb, storeArb } from './arb';
import { bodeKept, sweepWith, tekBodeStop } from './bode';
import { dropMath, readMath, type OwnMath } from './math';
import { readRf, startRf } from './rf';
import { pickUsb, usbLink, type UsbTmcKind } from '../../io/usbtmc';
import { vxi11Link } from './vxi11';

const get = useTek.getState;
const set = (p: Partial<TekState>) => get().set(p);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));

// The scope's events: its measurement qualifiers (the DVM's) go to the DVM's readout, the others are errors.
function report(errs: string[]) {
  const other = errs.filter((e) => !isMeasEvent(e));
  showDvmEvents(errs.filter(isMeasEvent));
  if (other.length) fail(other.join('; '));
}
const fail = errorToast('tektronix', (error) => set({ error }));

// The scope's settings (and the AFG's, DVM's and spectrum's) as last sent or read: edits are diffed against them, and a reading
// is dropped while the panel's own edit is on its way (that edit's flush reads back after it).
let conn: TekConn | null = null;
const failed = (e: unknown) => { if (conn) fail(errText(e)); }; // a button's; a lost link has said so itself (lost)
let session = 0;
let lastSent: TekScope | null = null;
const optSent: { afg: TekAfg | null; dvm: TekDvm | null; rf: TekRf | null } = { afg: null, dvm: null, rf: null };
let applying = false;

// asked: sent, the count of the panel's writes when the reading was queued. A reading queued before a write (a poll
// just ahead of an edit) holds the values before it: dropped, the edit's own read-back follows.
type Settings = { scope: TekScope; afg: TekAfg | null; dvm: TekDvm | null; rf: TekRf | null; asked: number; from: TekConn };
let sent = 0;
// An option's settings read (null: the scope has not the option), kept unless the panel's edit is on its way.
function remoteOpt<K extends 'afg' | 'dvm' | 'rf'>(k: K, v: TekState[K] | null) {
  if (!v || (optSent[k] && get()[k] !== optSent[k])) return;
  if (JSON.stringify(v) !== JSON.stringify(get()[k])) set({ [k]: v });
  optSent[k] = get()[k];
}
function remote({ scope, afg, dvm, rf, asked, from }: Settings) {
  if (holding || asked !== sent || from !== conn) return; // from another connection: an answer that came after Disconnect
  applying = true;
  try {
    // A change made on the scope (a probe's gain, a coupling…) may change the scaling: preambles are read again.
    if (!lastSent || get().scope === lastSent) {
      if (JSON.stringify(scope) !== JSON.stringify(get().scope)) { set({ scope }); invalidate(); }
      lastSent = get().scope;
    }
    remoteOpt('afg', afg);
    remoteOpt('dvm', dvm);
    remoteOpt('rf', rf);
    if (!switching) followRf();
  } finally {
    applying = false;
  }
}
// The page goes with what the scope shows: its RF button pressed, or a channel turned on there.
function followRf() {
  noteShown();
  const { tab } = get(), shown = rfShown(get().rf);
  if (tab === 'scope' && rfAlone()) { startRf(false); set({ tab: 'spectrum' }); } else if (tab === 'spectrum' && !shown) set({ tab: 'scope' });
}
// The RF traces in the channels' place (an MDO4000 shows both: its scope page stays).
const rfAlone = () => rfShown(get().rf) && !get().scope.ch.some((c) => c.on);

// Every setting in one message (~45 ms): the channels, timebase, trigger (~30 ms: every type's settings and
// every channel's levels), acquisition, zoom, the digital lines (when the scope has them), then the AFG and AUX OUT
// (with the AFG option: ~6 ms more), the DVM's (with its option), the spectrum analyzer's (an MDO's, ~14 ms).
// The options' settings, in this order after the scope's: their query, its answers' count.
const OPTIONS = [{ k: 'afg', query: AFG_QUERY, len: 12, of: afgOf }, { k: 'dvm', query: DVM_QUERY, len: 3, of: dvmOf }, { k: 'rf', query: RF_QUERY, len: RF_ANSWERS, of: rfOf }] as const;
async function readSettings(c: TekConn): Promise<Settings> {
  const asked = sent, info = get().info;
  const n = info?.channels ?? 4, lines = info?.lines ?? 0, has = OPTIONS.filter((o) => info?.[o.k]);
  const chans = Array.from({ length: n }, (_, k) => chQuery(k));
  const a = await c.query([...chans, HORIZ_QUERY, trigQuery(n, lines), acqQuery(hasFast()), ZOOM_QUERY, MATH_QUERY, ...(lines ? [DIG_QUERY] : []), ...has.map((o) => o.query)].join(';:'));
  let at = 0;
  const take = (len: number) => a.slice(at, (at += len)); // the answers, in the queries' order
  const scope: TekScope = {
    ch: chans.map(() => chOf(take(CH_ANSWERS))), ...horizOf(take(5)), trig: trigOf(take(trigAnswers(n, lines)), n, lines), busTrig: get().scope.busTrig, ...acqOf(take(hasFast() ? 6 : 5)), zoom: zoomOf(take(5)),
    math: mathOf(take(MATH_ANSWERS), get().scope.math),
    dig: lines ? digOf(take(DIG_ANSWERS)) : get().scope.dig,
  };
  const out: Settings = { scope, afg: null, dvm: null, rf: null, asked, from: c };
  for (const o of has) Object.assign(out, { [o.k]: o.of(take(o.len)) });
  if (scope.trig.type === 'bus') scope.busTrig = await readBusTrig(c);
  if (out.rf) c.slack = rfSlack(out.rf);
  return out;
}
// The bus trigger's own (~15 ms), only while it is on: the scope has a set a protocol a bus. One the panel does not
// offer, or whose option is missing (its queries would go unanswered), is left as it is.
async function readBusTrig(c: TekConn): Promise<TekBusTrig> {
  const { n, kind } = whichBus(await c.query(BUS_WHICH));
  return kind && get().info?.busTrig.includes(kind) ? busTrigOf(await c.query(busTrigQuery(n, kind)), n, kind) : { ...BUS_TRIG_INITIAL, n };
}
// FastAcq: the MDO models' (as the RF input is).
const hasFast = () => !!get().info?.rf;

// ---------------------------------------------------------------- edits → scope
let flushTimer: ReturnType<typeof setTimeout> | undefined;
let flushing: Promise<void> | null = null, again = false;
// The panel's sends counted, and which of them last turned each source (CH1, D0, MATH) off: a status from before it says on.
let flushes = 0;
const offs = new Map<string, number>();
const wentOff = (src: string, w: Watch) => (offs.get(src) ?? 0) > w.flushes;
let writes = 0; // the panel's setting writes, counted as queued (TekConn sends in call order)

// A saved setup's (setups.ts): sent as one edit, then compared with the scope's answers and sent again where they differ.
let loading = false;
export function applySetup(p: Partial<TekState>) {
  loading = !!conn;
  set(p);
}
// The scope moves settings with one another (a level with its V/div, a threshold with the other one): what the first pass left
// is sent until nothing differs. What it does not take (a probe's own ratio, a record length of another model) is said.
async function settle(c: TekConn, want: TekScope) {
  let now = await readSettings(c), left = settingCommands(now.scope, asLoaded(now.scope, want));
  for (let tries = 0; left.length && tries < 3; tries++) {
    await send(c, left);
    now = await readSettings(c);
    left = settingCommands(now.scope, asLoaded(now.scope, want));
  }
  await c.errors(); // told by what is left
  if (left.length) fail(t('The scope kept its own setting for part of the setup: {list}', { list: left.slice(0, 5).join('; ') + (left.length > 5 ? '; …' : '') }));
  return now;
}

// Setting commands out, with what they mean for the captures under way.
async function send(c: TekConn, cmds: string[], optCmds: string[] = []) {
  if (cmds.some((x) => !isMathCommand(x))) writes++;
  flushes++;
  for (const x of cmds) { const off = /^SELect:(\w+) OFF$/.exec(x); if (off) offs.set(off[1], flushes); }
  sent++;
  c.slack = Math.max(c.slack, rfSlack(get().rf)); // until the settings read back say otherwise
  await c.write([...cmds, ...optCmds]);
  if (cmds.length) wrote(cmds);
}

async function flushNow() {
  const c = conn, whole = loading;
  loading = false;
  if (!c || get().link !== 'connected') return;
  const cur = get().scope, prev = lastSent ?? cur;
  lastSent = cur;
  // The options' commands change no waveform's scaling: they count as no write (suspect frames) and keep preambles.
  const cmds = settingCommands(prev, cur), optCmds = optionCommands();
  if (!cmds.length && !optCmds.length && !whole) return;
  await send(c, cmds, optCmds);
  if (whole) return remote(await settle(c, cur));
  const events = await c.errors();
  report(events);
  // Refused, the scope goes on with the type's own last expression, not the one before (live): that one again.
  if (events.some((e) => eventCode(e) === MATH_REFUSED) && prev.math.on) await c.write(mathCommands({ ...prev.math, on: false }, prev.math));
  remote(await readSettings(c));
}
// The AFG's, DVM's and spectrum's edits as commands (each with its option), and from now the settings they are diffed against.
function optionCommands() {
  const { afg, dvm, rf, info } = get();
  const out = [...(info?.afg ? afgCommands(optSent.afg ?? afg, afg) : []), ...(info?.dvm ? dvmCommands(optSent.dvm ?? dvm, dvm) : []), ...(info?.rf ? rfCommands(optSent.rf ?? rf, rf) : [])];
  optSent.afg = afg;
  optSent.dvm = dvm;
  optSent.rf = rf;
  if (out.some((x) => x.startsWith('DVM:'))) dvmChanged();
  return out;
}
// After the scope's own commands: the zoom and MATH change no channel's waveform (its window, or MATH, is read), the others the scaling.
function wrote(cmds: string[]) {
  if (cmds.every((x) => x.startsWith('ZOOm:') || isMathCommand(x))) wake = true;
  else invalidate();
}
// One run at a time; edits made meanwhile go out together in one more run.
function flush() {
  if (flushing) { again = true; return; }
  const c = conn;
  flushing = (async () => {
    try {
      do { again = false; await flushNow(); } while (again);
    } catch (e) {
      if (conn === c && !c?.closed) fail(errText(e)); // not when Disconnect came in the middle
    } finally {
      flushing = null;
    }
  })();
}
// Edits within 60 ms go out together; a drag sends at that pace while it goes on (not only when it stops). A zoom
// moved (here or on the scope) is read at once, also while stopped: the panel reads its window itself.
useTek.subscribe((s, prev) => {
  if (s.scope.zoom !== prev.scope.zoom && JSON.stringify(s.scope.zoom) !== JSON.stringify(prev.scope.zoom)) wake = true;
  if (applying || s.link !== 'connected' || (s.scope === prev.scope && s.afg === prev.afg && s.dvm === prev.dvm && s.rf === prev.rf) || flushTimer) return;
  flushTimer = setTimeout(() => { flushTimer = undefined; flush(); }, 60);
});

// Run / Stop / Single, Force and Autoset: the scope's own buttons.
export const setRun = (run: TekScope['run']) => get().patch('scope', { run });
// The scope's FORCE TRIG: a capture now, without waiting for the trigger.
// The DVM's Reset (its history and minimum / maximum; `DVM RESET`: the manual's DVM:RESET is refused, event 113)
// and the panel's recording.
export async function dvmReset() {
  try {
    await conn?.write('DVM RESET');
    clearDvm();
  } catch (e) {
    failed(e);
  }
}
export { clearHistory, clearPersist, clearRef, freezeRef, historyOn, loadRefCsv, resetStats, scopeData, showHistory } from './captures';
export { rfData } from './rf';
export { setArb } from './arb';
export { bodeKept, tekBodeStop } from './bode';
export { dvmCsv, dvmFull, dvmLog, dvmSaving, dvmTrend, pauseDvm } from './dvm';

// The arbitrary waveform's buttons (arb.ts), one at a time; the edit memory and its slots are read again after each. What a
// job set on the AFG goes into the store as an edit (sent again: the scope has it already).
async function arbJob(job: (c: TekConn) => Promise<Partial<TekAfg>>) {
  const c = conn;
  if (!c || holding || get().arb.busy) return;
  setArb({ busy: true });
  flush(); // edits not sent yet go first, or they would land on top of what the job sets
  while (flushing) await flushing;
  try {
    get().patch('afg', await job(c));
    await readArb(c);
    report(await c.errors());
  } catch (e) {
    if (!c.closed) fail(errText(e));
  } finally {
    setArb({ busy: false });
  }
}
export const loadArb = () => arbJob(async () => ({}));
export const uploadArb = () => arbJob(sendArb);
export const recallSlot = (slot: number) => arbJob((c) => recallArb(c, slot));
export const saveSlot = (slot: number, label: string) => arbJob((c) => storeArb(c, slot, label));

export async function force() {
  try {
    await conn?.write('TRIGger FORCe');
    wake = true;
  } catch (e) {
    failed(e);
  }
}
export async function autoset() {
  const c = conn;
  if (!c) return;
  autosetting = true; // it may turn channels off: no waveform is asked for until its settings are read
  try {
    await c.write('AUTOSet EXECute');
    await c.query('*OPC?', 15_000);
    invalidate();
    remote(await readSettings(c));
  } catch (e) {
    failed(e);
  } finally {
    autosetting = false;
  }
}
let autosetting = false;

// ---------------------------------------------------------------- the spectrum's page
// Its page shows the RF input, which takes the channels' place on the scope: the channels and lines last seen on are
// turned on again when the scope's page comes back (CH1 when none was seen), the RF traces likewise.
let switching = false;
let channelsOn: string[] = [], tracesOn: string[] = [];
function noteShown() {
  const { scope, rf } = get();
  const chans = [...scope.ch.flatMap((c, k) => (c.on ? [`CH${k + 1}`] : [])), ...scope.dig.on.flatMap((on, k) => (on ? [digLabel(k)] : []))];
  const traces = RF_TRACES.filter((x) => rf.on[x.id]).map((x) => x.src);
  if (chans.length) channelsOn = chans;
  if (traces.length) tracesOn = traces;
}
function switchCommands(toRf: boolean) {
  noteShown();
  const show = (names: string[], or: string) => (names.length ? names : [or]).map((x) => `SELect:${x} ON`);
  return toRf ? show(tracesOn, RF_TRACES[0].src) : [...RF_TRACES.filter((x) => get().rf.on[x.id]).map((x) => `SELect:${x.src} OFF`), ...show(channelsOn, 'CH1')];
}
// The page asks for the RF input (true), the channels (false), or neither (the DVM, the AFG: as it is).
const rfWanted = () => { const { tab } = get(); if (tab === 'spectrum') return rfShown(get().rf) ? null : true; return tab === 'scope' && rfAlone() ? false : null; };
async function switchRf() {
  const c = conn;
  if (switching || !c || rfWanted() === null) return;
  switching = autosetting = true; // no waveform is asked for meanwhile
  try {
    flush(); // edits not sent yet, before it
    while (flushing) await flushing;
    for (let to = rfWanted(), tries = 0; to !== null && tries < 3 && conn === c; to = rfWanted(), tries++) {
      const cmds = switchCommands(to);
      if (to) startRf(true);
      sent++;
      await c.write(cmds);
      invalidate();
      remote(await readSettings(c));
    }
  } catch (e) {
    if (!c.closed) fail(errText(e));
  } finally {
    switching = autosetting = false;
  }
}
useTek.subscribe((s, prev) => { if (s.tab !== prev.tab && s.link === 'connected' && !applying) void switchRf(); });

// ---------------------------------------------------------------- the Bode sweep
// The scope and the AFG are its alone while it runs: no settings are read into the panel, whose own (the store's) go back
// after, whatever the sweep changed or the scope moved with it (a trigger level follows its channel's V/div): the
// scope's settings are read and the differences sent, until none are left. The AFG's output goes back first.
let holding: Promise<void> | null = null, parked = false; // parked: the capture loop has seen it and reads nothing
async function withScopeHeld(run: (c: TekConn) => Promise<void>) {
  const c = conn;
  if (!c) return;
  flush(); // edits not sent yet, before it
  while (flushing) await flushing;
  // Its pass under way ends first: a waveform asked of a channel the sweep turned off is never answered.
  while (!parked && !c.closed) await sleep(5);
  const { scope, afg, dvm, rf } = get(), [after] = await c.query('ACQuire:STOPAfter?');
  sent++; // a reading on its way is dropped
  try {
    await run(c);
  } finally {
    if (!c.closed) {
      await c.write([...(afg.out ? [] : ['AFG:OUTPut:STATE OFF']), `ACQuire:STOPAfter ${after}`]);
      for (let tries = 0; tries < 3; tries++) {
        const now = await readSettings(c);
        const cmds = [...afgCommands(now.afg ?? afg, afg), ...settingCommands(now.scope, scope), ...dvmCommands(now.dvm ?? dvm, dvm), ...rfCommands(now.rf ?? rf, rf)];
        if (!cmds.length) break;
        await c.write(cmds);
      }
      report(await c.errors());
    }
    sent++;
    invalidate();
  }
}
export function tekBodeSweep() {
  if (holding || !conn || !get().info?.afg) return Promise.resolve();
  parked = false;
  holding = sweepWith(withScopeHeld).finally(() => { holding = null; });
  return holding;
}
// A page picked: not while a sweep runs, which keeps its own.
export const setTab = (tab: TekState['tab']) => { if (!get().bode.running) set({ tab }); };

// The spectrum's own buttons: the reference level set once from the input's level, and the Average, Max hold and Min
// hold traces started over. What the scope sets is read back within a second.
export const rfAutoLevel = () => rfButton('RF:REFLevel AUTO');
export const rfReset = () => rfButton('RF:SPECTRUMTrace RESET');
const rfButton = (cmd: string) => void conn?.write(cmd).catch(failed);

// Whether channel k's waveform may be asked for now. The scope never answers CURVe? of a channel that is off (event
// 2244; VXI-11: a timeout and a device clear), and a pass reads the channels the status gave in turn: one turned off
// in the panel meanwhile has its SELect OFF queued, so its CURVe? must not follow. The link sends in the order asked,
// so this check and the query that follows it at once cannot be overtaken. Off and on again since the status, it is on in the
// panel and may not be at the scope yet: the next status tells. (Turned off on the scope's own front panel mid-pass, a
// channel still goes unanswered once.)
const readable = (k: number, w: Watch) => !autosetting && get().scope.ch[k]?.on === true && !wentOff(`CH${k + 1}`, w);
// The same for the digital collection: lines on at the scope (the status) and still on in the panel. Its CURVe? with
// none on was not tried live (a channel's is never answered): it is never asked then.
const readableLines = (w: Watch) => (autosetting ? [] : w.dig.filter((k) => get().scope.dig.on[k] && !wentOff(`D${k}`, w)));

// ---------------------------------------------------------------- capture
// The preamble per channel and the settings it was read under (channel scale, position, offset; timebase and record
// length): read again when those change, so a frame is never scaled by another setting's preamble.
let pre: ({ key: string; p: Preamble } | null)[] = [];
let preDig: { key: string; p: Preamble } | null = null; // the digital collection's
const invalidate = () => { pre = []; preDig = null; wake = true; };
let wake = true;

// ~7 ms: the acquisition count (a new capture to read?), the trigger state, which channels the scope has on (only
// those can be read: CURVe? of one that is off is never answered), and the settings each frame's scaling depends on.
// With digital lines, which are on as well (~6 ms more: 16 answers). Last the sample rate (preambleFits), the acquisition mode (bytesFor), and FastAcq.
const PER = 5; // a channel's answers
// own: the scope's own MATH on as far as the panel knows: whether it is shown (its CURVe? is never answered while not) and its scale.
function statusQuery(n: number, lines: number, own: boolean) {
  const per = Array.from({ length: n }, (_, k) => `SELect:CH${k + 1}?;:CH${k + 1}:SCAle?;:CH${k + 1}:POSition?;:CH${k + 1}:OFFSet?;:CH${k + 1}:INVert?`).join(';:');
  const dig = Array.from({ length: lines }, (_, k) => `;:SELect:D${k}?`).join('');
  const acq = `;:HORizontal:SAMPLERate?;:ACQuire:MODe?${hasFast() ? ';:ACQuire:FASTAcq:STATE?' : ''}${own ? ';:SELect:MATH?;:MATH:VERTical:SCAle?' : ''}`;
  return `ACQuire:NUMACq?;:TRIGger:STATE?;:HORizontal:SCAle?;:HORizontal:RECOrdlength?;:HORizontal:DELay:TIMe?;:HORizontal:POSition?;:${per};:HORizontal:DELay:MODe?${dig}${acq}`;
}

const SETTINGS_POLL_MS = 1000;
// A whole record at ~6 MB/s plus the scope's own time: 10 M points take ~2 s.
const curveLimit = (recLen: number) => QUERY_MS + recLen / 2000;

// What the loop knows between passes: the last acquisition count and status key, when the settings were last read,
// the channels on, and per channel the settings a preamble must be of to be kept (preambleFits).
// writes, flushes: the counts when this pass's status query was queued; changed: when the status last showed other settings.
// stopped: no capture is under way; math: the scope's MATH scale a division (0: not shown).
// dig: the lines the scope has on. bytes: a point's. inv: per channel, whether the capture was made inverted.
type Watch = { acq: string; key: string; polled: number; on: number[]; dig: number[]; recLen: number; bytes: number; at: TakenAt[]; inv: boolean[]; writes: number; flushes: number; changed: number; stopped: boolean; math: number };

// Whether there is a capture to read: a new acquisition, or settings that changed (the screen must follow them even
// when stopped). Reads the settings once a second, and at once after the status shows a change.
async function newCapture(c: TekConn, n: number, lines: number, w: Watch) {
  if (performance.now() - w.polled > SETTINGS_POLL_MS && !flushing) {
    w.polled = performance.now();
    remote(await readSettings(c));
  }
  w.writes = writes;
  w.flushes = flushes;
  const own = get().scope.math.on, st = (await c.query(statusQuery(n, lines, own))).map(String);
  const [shown, scale] = own ? st.splice(-2) : ['0'];
  w.math = shown === '1' ? +scale : 0;
  w.stopped = /^SAV/i.test(st[1]);
  if (st[1] !== get().trigState) set({ trigState: st[1] });
  const [rate, mode, fast] = st.slice(7 + PER * n + lines);
  const key = [...st.slice(2, 7 + PER * n), rate, mode, fast].join(';'); // the timebase, channels and mode (not the lines: they scale nothing)
  if (key !== w.key) {
    if (w.key) { w.polled = 0; invalidate(); }
    w.key = key;
    w.changed = performance.now();
  }
  w.on = Array.from({ length: n }, (_, k) => k).filter((k) => st[6 + PER * k] === '1');
  w.dig = Array.from({ length: lines }, (_, k) => k).filter((k) => st[7 + PER * n + k] === '1');
  w.recLen = +st[3];
  const h = { tdiv: +st[2], recLen: w.recLen, delayOn: st[6 + PER * n] === '1', delay: +st[4], hpos: +st[5], rate: +rate };
  w.at = Array.from({ length: n }, (_, k) => ({ vdiv: +st[7 + PER * k], pos: +st[8 + PER * k], offset: +st[9 + PER * k], ...h }));
  // A stopped scope's capture stays as it was taken, whatever the inversion is set to since (live).
  if (!w.inv.length || !w.stopped || (st[0] !== w.acq && st[0] !== '0')) w.inv = w.at.map((_, k) => st[10 + PER * k] === '1');
  w.bytes = bytesFor(mode);
  if (fast === '1') return false; // the scope would leave a CURVe? unanswered (event 221); its end wakes the loop (key)
  const fresh = st[0] !== w.acq || wake;
  w.acq = st[0];
  wake = false;
  return fresh;
}

// A pass's captures; null: read again (also a stopped scope's capture); undefined: nothing to read yet.
async function nextPass(c: TekConn, n: number, lines: number, w: Watch, seq: number) {
  if (holding || get().tab !== 'scope') { await elsewhere(c, w); return undefined; }
  if (!flushing && dvmDue()) await readDvm(c, report); // its small panel there: ~5 ms, four a second at most
  if (!(await newCapture(c, n, lines, w))) { await sleep(15); return undefined; }
  return readPass(c, w, seq);
}

// Another page shown (the spectrum, the DVM, the AFG): no waveforms, the settings still read once a second (changes made on the
// scope); the spectrum's traces and the DVM read at their own pace; back on the scope, the capture is read afresh.
async function elsewhere(c: TekConn, w: Watch) {
  if (holding) { wake = parked = true; return sleep(50); }
  if (performance.now() - w.polled > SETTINGS_POLL_MS && !flushing) {
    w.polled = performance.now();
    remote(await readSettings(c));
  }
  wake = true;
  if (get().tab === 'dvm' && !flushing && (await readDvm(c, report))) return;
  if (get().tab === 'spectrum' && !switching) {
    partial = true; // its read set the whole record: a channel's part is set again
    return readRf(c, () => (switching ? null : optSent.rf));
  }
  await sleep(50);
}

// Each channel on. The preamble (WFMOutpre?, ~40 ms on the scope) is read with the data until one names the settings
// the status gave (the scope's waveform lags a change until its next capture), then kept while they hold. It is asked
// after the data: CURVe? brings the scope's answer up to date with it. Asked before (as WAVFrm? answers too, whatever the
// manual says), one read in seven just after a change had the capture before's scaling (live).
// A capture whose length is not its preamble's is left out: the two came from different captures.
// Zoomed into a record longer than WHOLE_MAX, only the zoom's part (zoomRange) is read: the scope takes ~55 ms for
// any part and ~6 MB/s on top (1 M: 130–180 ms, 10 M ~2 s). Its preamble keeps the whole record's XZERO and only the
// points follow DATa:STARt / STOP (live), so a part's first point is at XZERO + (start − 1)·XINCR. The whole record,
// for the overview bar, is read again when the settings changed, or after OVERVIEW_MS up to OVERVIEW_MAX points.
const WHOLE_MAX = 200_000, OVERVIEW_MAX = 1_000_000, OVERVIEW_MS = 1000;
let partial = false, overviewAt = { key: '', ms: 0, acq: '' };
// wide: DATa:WIDth was set to 4 for the lines (a channel's read sets 1 again; the scope does on a source change too).
let wide = false;
const source = (k: number, bytes: number) => { const w = wide || bytes > 1; wide = bytes > 1; return `DATa:SOUrce CH${k + 1};:${w ? `DATa:WIDth ${bytes};:` : ''}`; };
const WHOLE = 'DATa:STARt 1;:DATa:STOP 20000000;:';

// So a capture from before a change is drawn as it was, at its own scaling, and the plot goes on while a trace is dragged. A pass is
// left out (suspect) only when a setting of the panel's that no preamble tells (the inversion) went out under it, or when the
// lines' preamble, within SETTLE_MS of a change (or two screens' time at slow timebases), is not yet of the settings (their
// order not checked on a signal). Channels of two timebases, captures from before and after a change (`mixed`), are drawn, each
// being right by itself (showMixed), and the pass read again; not in X-Y nor zoomed into a long record, which take them together.
const SETTLE_MS = 1000;
let suspect = false, mixed = false;
const settling = (w: Watch) => performance.now() - w.changed < Math.max(SETTLE_MS, 2 * DIVS_X * (w.at[0]?.tdiv ?? 0) * 1000);
const turnedUnder = (w: Watch) => w.inv.some((inv, k) => !w.stopped && inv !== get().scope.ch[k].inv);
const oneTimebase = ([first, ...rest]: TekTrace[]) => rest.every(({ frame: f }) =>
  f.volts.length === first.frame.volts.length && f.xinc === first.frame.xinc && Math.abs(f.xorig - first.frame.xorig) < 1.5 * f.xinc);

// The pass's channels, then its lines; null: left out (suspect).
async function readPass(c: TekConn, w: Watch, seq: number): Promise<{ traces: TekTrace[]; logic: Logic | null; own: OwnMath | null } | null> {
  const traces = await readTraces(c, w, seq);
  if (!traces || mixed) { if (traces) showMixed(traces); return null; }
  const own = await readOwn(c, w, seq, traces);
  const logic = await readLogic(c, w);
  return suspect ? null : { traces, logic, own };
}

// The scope's own MATH or FFT: whole, or zoomed into a long record the same part of it as the channels'.
async function readOwn(c: TekConn, w: Watch, seq: number, traces: TekTrace[]): Promise<OwnMath | null> {
  const s = get().scope, r = scopeData.record;
  if (!s.math.on || !w.math || autosetting || wentOff('MATH', w)) return null;
  // A setting has gone out since the status: the record may be long by now, and its FFT take seconds. The last one until the next pass.
  if (s.math.fft && writes !== w.writes) { wake = true; return { expr: null, frame: null, spectrum: scopeData.ownFft }; }
  const part = !s.math.fft && r && s.zoom.on && w.recLen > WHOLE_MAX ? zoomRange(s, r, w.recLen) : null;
  const ask = (range: string) => { const all = !range && partial; partial = !!range; wide = true; return range || (all ? WHOLE : ''); };
  const { own, again } = await readMath(c, s.math, {
    key: w.key, points: w.recLen, rate: w.at[0].rate, scale: w.math, stopped: w.stopped, seq, part, clipped: traces.filter((x) => x.frame.clipped).map((x) => x.ch),
  }, ask);
  if (again) wake = true;
  return own;
}

// The digital collection: its preamble (~180 ms) when the settings it was read under changed, kept while they hold
// (digFits), then the lines. A record over WHOLE_MAX points: the part about the plot's window (partRange), as a
// zoomed channel's.
async function readLogicPreamble(c: TekConn, w: Watch): Promise<Preamble | null> {
  if (preDig?.key === w.key) return preDig.p;
  const p = preamble(await c.query(`${partial ? WHOLE : ''}DATa:SOUrce DIGital;:DATa:WIDth 4;:WFMOutpre?`));
  partial = false;
  wide = true;
  return readableLines(w).length ? p : null; // turned off meanwhile
}

// The part of a longer record about the plot's window, and its DATa:STARt / STOP setting.
function logicRange(p: Preamble) {
  const rec = { t0: p.xzero - p.ptOff * p.xincr, span: p.points * p.xincr, xinc: p.xincr };
  const part = p.points > WHOLE_MAX ? partRange(viewWindow(get().scope, scopeData.record ?? rec), rec, p.points) : null;
  const range = part ? `DATa:STARt ${part.start};:DATa:STOP ${part.stop};:` : partial ? WHOLE : '';
  return { part, range };
}

async function readLogic(c: TekConn, w: Watch): Promise<Logic | null> {
  const lines = readableLines(w);
  if (!lines.length) return null;
  const moved = writes !== w.writes;
  const p = await readLogicPreamble(c, w);
  if (!p) return null;
  const { part, range } = logicRange(p);
  const a = await c.query(`DATa:SOUrce DIGital;:DATa:WIDth 4;:${range}CURVe?`, curveLimit(4 * (part ? part.stop - part.start + 1 : p.points)));
  partial = !!part;
  wide = true;
  const block = a.at(-1), n = part ? Math.min(part.stop, p.points) - part.start + 1 : p.points;
  if (!(block instanceof Uint8Array) || block.length !== 4 * n) { preDig = null; return null; }
  const fits = digFits(p, w.at[0]);
  preDig = fits ? { key: w.key, p } : null;
  if (moved || (!fits && settling(w))) suspect = true;
  return digLogic(block, p, lines, part ? part.start - 1 : 0);
}

const leftOut = (w: Watch) => suspect || (writes !== w.writes && turnedUnder(w));

async function readTraces(c: TekConn, w: Watch, seq: number): Promise<TekTrace[] | null> {
  const s = get().scope, longZoom = s.zoom.on && w.recLen > WHOLE_MAX;
  suspect = mixed = false;
  if (longZoom && scopeData.record && !overviewDue(w) && pre.some((x) => x?.key.startsWith(`${w.key}|`))) {
    const parts = await readParts(c, w, seq, s, scopeData.record);
    return leftOut(w) || !oneTimebase(parts) ? null : parts;
  }
  const traces = await readWhole(c, w, seq);
  if (leftOut(w)) return null;
  if (!oneTimebase(traces)) { mixed = !longZoom && !get().xy; return mixed ? traces : null; }
  keepOverview(traces, w, seq);
  // Zoomed into a long record: the plot keeps its window's part, the same capture's.
  const r = scopeData.record;
  return longZoom && r ? traces.map((t) => ({ ch: t.ch, frame: cut(t.frame, zoomRange(s, r, w.recLen)) })) : traces;
}

// A new whole read for the overview: other settings, or a newer capture (not while stopped) after OVERVIEW_MS.
const overviewDue = (w: Watch) =>
  overviewAt.key !== w.key || (w.recLen <= OVERVIEW_MAX && w.acq !== overviewAt.acq && performance.now() - overviewAt.ms > OVERVIEW_MS);

function keepOverview(traces: TekTrace[], w: Watch, seq: number) {
  const f = traces[0]?.frame;
  scopeData.record = f ? { t0: f.xorig, span: f.volts.length * f.xinc, xinc: f.xinc } : null;
  scopeData.overview = traces;
  scopeData.overviewSeq = seq;
  overviewAt = { key: w.key, ms: performance.now(), acq: w.acq };
}
// No capture of the channel since the RF input was shown: read again while running; stopped, none until the next.
function noCapture(p: Preamble) {
  const none = unscaled(p);
  suspect ||= none && get().scope.run !== 'STOP';
  return none;
}

// Channel k's preamble with its inversion.
const shownBy = (p: Preamble, k: number, w: Watch) => turned(p, !!w.inv[k], get().scope.ch[k].inv);

// Channel k's preamble kept, unless a setting of the panel's went out since the status said it holds.
const kept = (k: number, w: Watch) => (pre[k]?.key === `${w.key}|${k}` && writes === w.writes ? pre[k]!.p : null);
// The samples asked for by `ask`, with their preamble: the one kept, or theirs. A part's preamble names the points it has. Null:
// none, or their lengths differ (just after a change of the record length; while running the pass is read again).
async function readPair(c: TekConn, k: number, w: Watch, ask: string, points: number, part?: { start: number; stop: number }) {
  const cached = kept(k, w), a = await c.query(`${ask}CURVe?${cached ? '' : ';:WFMOutpre?'}`, curveLimit(points * w.bytes));
  const block = a[0], p = cached ? { ...cached, points: part ? Math.min(part.stop, cached.points) - part.start + 1 : cached.points } : preamble(a.slice(1));
  if (block instanceof Uint8Array && block.length === p.points * p.bytes) return noCapture(p) ? null : { block, p };
  suspect ||= get().scope.run !== 'STOP';
  return null;
}

// A channel the scope itself has in amperes (a current probe that tells it, or set so there) is one here, until it no longer is.
let yunits: string[] = [];
function followUnit(k: number, yunit: string) {
  const to = yunit === 'A' ? 'A' : yunits[k] === 'A' ? 'V' : null, { units } = get();
  if (yunits[k] !== yunit && to && units[k] !== to) set({ units: units.map((u, i) => (i === k ? to : u)) });
  yunits[k] = yunit;
}

async function readWhole(c: TekConn, w: Watch, seq: number) {
  const traces: TekTrace[] = [];
  for (const k of w.on) {
    if (!readable(k, w)) continue;
    const ask = `${partial ? WHOLE : ''}${source(k, w.bytes)}`;
    partial = false;
    const got = await readPair(c, k, w, ask, w.recLen);
    if (!got) { pre[k] = null; continue; }
    followUnit(k, got.p.yunit);
    pre[k] = preambleFits(got.p, w.at[k]) ? { key: `${w.key}|${k}`, p: got.p } : null;
    traces.push({ ch: k, frame: curveFrame(got.block, shownBy(got.p, k, w), seq) });
  }
  return traces;
}

// The zoom's part of each channel on, read alone (the preambles are the whole record's, kept).
async function readParts(c: TekConn, w: Watch, seq: number, s: TekScope, r: TekRecord) {
  const part = zoomRange(s, r, w.recLen), traces: TekTrace[] = [];
  for (const k of w.on) {
    if (!readable(k, w)) continue;
    const ask = `${source(k, w.bytes)}DATa:STARt ${part.start};:DATa:STOP ${part.stop};:`;
    partial = true;
    const got = await readPair(c, k, w, ask, part.stop - part.start + 1, part);
    if (!got) continue;
    const f = curveFrame(got.block, shownBy(got.p, k, w), seq);
    traces.push({ ch: k, frame: { ...f, xorig: f.xorig + (part.start - 1) * f.xinc } });
  }
  return traces;
}

// Points start..stop (1-based) of a whole frame.
const cut = (f: Frame, { start, stop }: { start: number; stop: number }): Frame =>
  ({ ...f, xorig: f.xorig + (start - 1) * f.xinc, volts: f.volts.subarray(start - 1, stop) });

// A pass left out is read again; one of two timebases was drawn: a frame of its own (1).
function readAgain(seq: number) {
  wake = true;
  if (mixed) set({ frameSeq: seq });
  return +mixed;
}

async function captureLoop(c: TekConn, alive: () => boolean) {
  const n = get().info?.channels ?? 4, lines = get().info?.lines ?? 0;
  const w: Watch = { acq: '', key: '', polled: 0, on: [], dig: [], recLen: 0, bytes: 1, at: [], inv: [], writes: 0, flushes: 0, changed: 0, stopped: false, math: 0 };
  for (let seq = 1; alive();) {
    let pass: Awaited<ReturnType<typeof nextPass>>;
    const t0 = performance.now();
    try {
      pass = await nextPass(c, n, lines, w, seq);
      if (pass === undefined) continue;
    } catch (e) {
      // A query the scope left unanswered, cleared (VXI-11): this pass is lost, the link goes on.
      if (!(e instanceof NoAnswer) || !alive()) throw e;
      fail(errText(e));
      invalidate();
      await sleep(200);
      continue;
    }
    if (!alive()) return;
    if (!pass) { seq += readAgain(seq); continue; } // read again (also a stopped scope's capture)
    recordPass(pass, w.acq, pass.traces.every((t) => pre[t.ch]));
    scopeData.readMs = performance.now() - t0;
    set({ frameSeq: seq++ });
  }
}

// ---------------------------------------------------------------- connect / disconnect

// The transfer format the panel reads in: signed bytes, the whole record (DATa:STOP may exceed it), no headers.
const SETUP = ['HEADer OFF', 'DATa:ENCdg RIBinary', 'DATa:WIDth 1', 'DATa:STARt 1', 'DATa:STOP 20000000'];

// Network: the scope's address and the bridge's; USB: a scope picked in the browser (or one granted before).
// `net` tries VXI-11 first (no setting on the scope; an unanswered query is cleared, not the end of the link), then the
// socket server (a scope without VXI-11, or a bridge from before it: they keep the panel's older way).
type TekTarget = { via: 'net'; host: string; bridge: string; net?: 'vxi11' | 'socket' } | { via: 'usb' };
const TEK_USB: UsbTmcKind = { vendorId: 0x0699, what: 'scope' };
async function openLink(to: TekTarget) {
  if (to.via === 'usb') return new TekConn(await usbLink(await pickUsb(TEK_USB), TEK_USB));
  if (to.net !== 'socket') {
    try {
      return new TekConn(await vxi11Link(bridgeWsUrl(to.bridge, to.host, '/vxi11')));
    } catch (e) {
      if (to.net === 'vxi11') throw e;
      console.info('[tektronix] no VXI-11, the socket server instead:', errText(e));
    }
  }
  return new TekConn(await wsLink(bridgeWsUrl(to.bridge, to.host, '/tek')));
}

export async function connect(to: TekTarget) {
  const s = ++session;
  // The panel's own view settings stay from the last session: readouts, MATH, the spectrum.
  set({ ...TEK_INITIAL, ...tekView(), fft: get().fft, arb: { ...get().arb, loaded: null, slots: null, busy: false }, link: 'connecting' });
  lastSent = null;
  optSent.afg = optSent.dvm = optSent.rf = null;
  channelsOn = tracesOn = [];
  startRf(false);
  dropMath();
  pre = [];
  dropCaptures();
  yunits = [];
  bodeKept.start();
  preDig = null;
  wide = false;
  let c: TekConn | null = null;
  try {
    c = await openLink(to);
    const [idn] = (await c.query('*IDN?')).map(String);
    const [maker, model, serial, fw] = idn.split(',');
    if (!/^TEKTRONIX/i.test(maker)) throw new Error(`not a Tektronix scope: ${idn}`);
    await c.write(SETUP); // headers off before any other query: *IDN? alone answers without one
    const [chans, bw, digital] = (await c.query('CONFIGuration:ANALOg:NUMCHANnels?;:CONFIGuration:ANALOg:BANDWidth?;:CONFIGuration:DIGITAl:NUMCHANnels?')).map(String);
    const lines = Math.min(DIG_LINES, Math.max(0, Math.round(+digital) || 0));
    // The AFG and DVM options: *OPT? lists "AFG:Arbitrary Function Generator", "DVM:Digital Voltmeter" (every model
    // answers *OPT?, while a scope without an AFG would leave CONFIGuration:AFG? unanswered).
    const opts = (await c.query('*OPT?')).map(String).join(';').split(',').map((o) => o.trim().split(':')[0].toUpperCase());
    const afg = opts.includes('AFG'), dvm = opts.includes('DVM');
    // An MDO has the RF input (MSO and DPO models have none); its span is the analog bandwidth, or 3 GHz with option SA.
    const rf = /^MDO/i.test(model) ? +String((await c.query('CONFIGuration:RF:BANDWidth?'))[0]) || 0 : 0;
    set({ info: { maker, model, serial, fw: fw?.replace(/^.*FV:/, '') ?? '', channels: +chans || 4, lines, bandwidth: +bw || 1e9, via: c.via, link: c.name, afg, dvm, rf, busTrig: trigKinds(opts) } });
    await c.errors(); // empties the queue: earlier sessions' events are not this one's
    const settings = await readSettings(c);
    if (s !== session) { c.close(); return; }
    conn = c;
    c.onClose = (why) => lost(s, why);
    applying = true;
    set({ scope: settings.scope, ...(settings.afg ? { afg: settings.afg } : {}), ...(settings.dvm ? { dvm: settings.dvm } : {}), ...(settings.rf ? { rf: settings.rf } : {}), link: 'connected' });
    followRf();
    applying = false;
    lastSent = get().scope;
    optSent.afg = get().afg;
    optSent.dvm = get().dvm;
    optSent.rf = get().rf;
    await startDvm(serial || c.via, dvm);
    void captureLoop(c, () => s === session && !c!.closed).catch((e) => { if (s === session && !c!.closed) fail(errText(e)); });
  } catch (e) {
    c?.close();
    if (s !== session) return;
    set({ link: 'disconnected' });
    fail(errText(e));
  }
}

function lost(s: number, why: string) {
  if (s !== session) return;
  session++;
  conn = null;
  dvmSaving.stop();
  set({ link: 'disconnected' });
  fail(`The Tektronix link was lost: ${why}${holding ? '. The Bode sweep was cut off: the generator\'s output may still be on, with the sweep\'s settings' : ''}`);
}

// A sweep first ends its point and puts the scope and the AFG back.
export function disconnect() {
  if (holding) { tekBodeStop(); void holding.finally(disconnect); return; }
  session++;
  void conn?.closeAfterPending(curveLimit(get().scope.recLen));
  conn = null;
  dvmSaving.stop();
  set({ link: 'disconnected' });
}

// ---------------------------------------------------------------- export
// The traces and lines shown as CSV (lanes.ts lanesCsv): time, each channel's volts, each line's level (channels and
// lines read under one capture loop pass come from consecutive acquisitions unless the scope ran Single).
export const csvParts = () => lanesCsv(wholeTraces(), scopeData.logic, (k) => lineName(get().scope.dig, k), get().units, get().scope.ch.map((c) => c.label));
export function exportDecoded() {
  const parts = serialCsv(get().buses, scopeData.decoded, get().busNames);
  if (parts) download(`tektronix-decoded-${Date.now()}.csv`, new Blob(parts, { type: 'text/csv' }));
}
export function exportCsv() {
  const parts = csvParts();
  if (parts) download(`tektronix-scope-${Date.now()}.csv`, new Blob(parts, { type: 'text/csv' }));
}
