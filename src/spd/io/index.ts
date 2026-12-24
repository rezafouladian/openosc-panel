// The SPD3303X's I/O: connect through the bridge, the settings both ways (edits out as SCPI commands, diffed; the supply's
// values back, also after a change on its front panel), and the measured outputs four times a second.
// One query a message: the supply runs the answers of joined ones together ("12.002.10"). A query takes ~3 ms, the first
// after a setting ~0.2 s. Connecting sends no setting, and Disconnect leaves the outputs as they are.
import { download } from '../../download';
import { debouncedFlush } from '../../io/flush';
import { errText, errorToast } from '../../io/errors';
import { bridgeWsUrl, ScpiConn, wsScpiLink } from '../../io/scpi';
import { sleep } from '../../link';
import { Recording } from '../../recording';
import { scpiCut } from '../../scpi';
import { ALL_OFF, decimals, setupCommands, statusOf, STEPS, stepOf, type SpdRead, type SpdSetup } from '../model';
import { SPD_INITIAL, useSpd, type SpdState } from '../store';

const get = useSpd.getState;
const set = (p: Partial<SpdState>) => get().set(p);
const fail = errorToast('spd', (error) => set({ error }));

// ---------------------------------------------------------------- the recording
// Voltage and current of both channels, a row a reading while an output is on (a channel that is off: a gap in its lines).
export const trend = { v: [new Recording(), new Recording()], i: [new Recording(), new Recording()] };
const ROWS_MAX = 400_000; // ~28 hours at four a second
export const recFull = () => trend.v[0].length >= ROWS_MAX;

function record(read: SpdState['read']) {
  const idle = !read[0] && !read[1], rec = trend.v[0];
  if (recFull() || (idle && !get().read[0] && !get().read[1])) return; // off: one gap, not a row a reading
  if (idle && !rec.length) return;
  const at = Date.now() / 1000;
  read.forEach((r, k) => { trend.v[k].push(at, r?.v ?? NaN); trend.i[k].push(at, r?.i ?? NaN); });
  set({ count: rec.length });
}
export function clearTrend() {
  for (const r of [...trend.v, ...trend.i]) r.clear();
  set({ count: 0 });
}

const cell = (x: number) => (Number.isNaN(x) ? '' : x.toFixed(3));
export function csvRows(): string[] {
  const { v, i } = trend, rows = ['Time,CH1 (V),CH1 (A),CH1 (W),CH2 (V),CH2 (A),CH2 (W)'];
  for (let n = 0; n < v[0].length; n++) {
    rows.push([new Date(v[0].t(n) * 1000).toISOString(), ...[0, 1].flatMap((k) => { const a = v[k].v(n), b = i[k].v(n); return [cell(a), cell(b), cell(a * b)]; })].join(','));
  }
  return rows;
}
export const exportCsv = () => download(`spd-${Date.now()}.csv`, new Blob([csvRows().join('\n'), '\n'], { type: 'text/csv' }));

// ---------------------------------------------------------------- connection
let conn: ScpiConn | null = null;
let session = 0;
let lastSent: SpdSetup | null = null;
let writing = false;
let applying = false;

const ask = async (c: ScpiConn, q: string) => String((await c.answers(q, 5000))[0] ?? '');
async function number(c: ScpiConn, q: string) {
  const v = Number(await ask(c, q));
  if (!Number.isFinite(v)) throw new Error(`Unknown SPD answer to ${q}`);
  return v;
}

// The supply's settings into the store, unless they were edited meanwhile. `steps`: the timer's table too (ten queries).
async function readSetup(c: ScpiConn, expected: SpdSetup, steps: boolean) {
  const st = statusOf(await ask(c, 'SYST:STAT?')), out = [], timer = [];
  for (const k of [0, 1]) {
    out.push({ v: await number(c, `CH${k + 1}:VOLT?`), i: await number(c, `CH${k + 1}:CURR?`), on: st.on[k] });
    const table = [];
    if (steps) for (let n = 1; n <= STEPS; n++) table.push(stepOf(await ask(c, `TIME:SET? CH${k + 1},${n}`)));
    timer.push({ on: st.timer[k], steps: steps ? table : expected.timer[k].steps });
  }
  if (conn !== c || get().setup !== expected) return;
  const setup = { mode: st.mode, out, timer };
  applying = true;
  try {
    if (JSON.stringify(setup) !== JSON.stringify(expected)) set({ setup });
    lastSent = get().setup;
  } finally { applying = false; }
}

// The oldest error the supply holds, if any (each read takes one away).
async function errorOf(c: ScpiConn) {
  const e = await ask(c, 'SYST:ERR?');
  return /^\+?0\b/.test(e) ? null : e;
}

async function flushNow() {
  const c = conn;
  if (!c || get().link !== 'connected') return;
  const cur = get().setup, cmds = setupCommands(lastSent ?? cur, cur, decimals(get().info?.model));
  lastSent = cur;
  writing = true;
  try {
    for (const cmd of cmds) await c.write(cmd);
    const e = await errorOf(c);
    if (e && conn === c) fail(e);
    if (conn === c) await readSetup(c, cur, cmds.some((x) => x.startsWith('TIME:SET')));
  } finally { writing = false; }
}
const flush = debouncedFlush(flushNow, (e) => { if (conn && !conn.closed) fail(errText(e)); });
useSpd.subscribe((s, prev) => { if (s.setup !== prev.setup && s.link === 'connected' && !applying) flush(); });

// Commands outside the settings: CH3, and everything off at once.
async function send(cmds: readonly string[], ch3: boolean) {
  const c = conn;
  if (!c) return;
  try {
    for (const cmd of cmds) await c.write(cmd);
    if (conn === c) set({ ch3 });
    if (cmds === ALL_OFF) while (await errorOf(c)); // in series and parallel CH2's own switch is refused: CH1's did both
  } catch (e) { if (conn === c) fail(errText(e)); }
}
export const setCh3 = (on: boolean) => send([`OUTP CH3,${on ? 'ON' : 'OFF'}`], on);
export async function allOff() {
  const { setup, patch } = get(), off = <T extends { on: boolean }>(x: T) => ({ ...x, on: false });
  const sent = send(ALL_OFF, false); // an edit's commands go out in one go, so these come after all of them
  patch({ out: setup.out.map(off), timer: setup.timer.map(off) });
  await sent;
}

// For up to ~0.9 s after an output comes on the supply still answers old readings (12 V with 1 V at the terminals): not taken.
const STALE_MS = 1200;
let seenOff = [-Infinity, -Infinity]; // when each output was last seen off

async function measure(c: ScpiConn, setup: SpdSetup) {
  const st = statusOf(await ask(c, 'SYST:STAT?')), read: (SpdRead | null)[] = [], now = performance.now();
  seenOff = seenOff.map((at, k) => (st.on[k] ? at : now));
  for (const k of [0, 1]) read.push(st.on[k] && now - seenOff[k] > STALE_MS ? { v: await number(c, `MEAS:VOLT? CH${k + 1}`), i: await number(c, `MEAS:CURR? CH${k + 1}`), cc: st.cc[k] } : null);
  if (conn !== c) return;
  record(read);
  set({ read });
  // Changed at the supply (or a timer step has ended): the settings again, at once.
  if (get().setup === setup && [0, 1].some((k) => st.on[k] !== setup.out[k].on || st.timer[k] !== setup.timer[k].on)) await readSetup(c, setup, false);
}

const MEASURE_MS = 250, SETTINGS_MS = 1000;
async function loop(c: ScpiConn) {
  let settings = performance.now(), turn = 0;
  while (c === conn) {
    const setup = get().setup, t0 = performance.now();
    if (writing || setup !== lastSent) { await sleep(15); continue; }
    if (t0 - settings > SETTINGS_MS) {
      settings = t0;
      await readSetup(c, setup, ++turn % 5 === 0);
      continue;
    }
    await measure(c, setup);
    await sleep(Math.max(15, MEASURE_MS - (performance.now() - t0)));
  }
}

async function identify(c: ScpiConn) {
  const fields = (await ask(c, '*IDN?')).split(',').map((v) => v.trim());
  if (!/SIGLENT/i.test(fields[0]) || !/^SPD3303X/i.test(fields[1])) throw new Error(`not a Siglent SPD3303X power supply: ${fields.join(',')}`);
  return fields;
}

export async function connect(to: { host: string; bridge?: string }) {
  const s = ++session;
  set({ ...SPD_INITIAL, link: 'connecting' });
  clearTrend();
  lastSent = null;
  seenOff = [-Infinity, -Infinity];
  let c: ScpiConn | null = null;
  try {
    c = new ScpiConn(await wsScpiLink(bridgeWsUrl(to.bridge, to.host, '/spd'), scpiCut, 'SPD link closed'));
    const [maker, model, serial, fw] = await identify(c);
    if (s !== session) { c.close(); return; }
    conn = c;
    c.onClose = (why) => end(c!, why);
    for (let n = 0; n < 20 && await errorOf(c); n++); // other programs' errors
    await readSetup(c, get().setup, true);
    if (conn !== c) return;
    set({ link: 'connected', info: { maker, model, serial: serial ?? '', fw: fw ?? '', link: 'LAN (5025)' } });
    void loop(c).catch((e) => end(c!, errText(e)));
  } catch (e) {
    c?.close();
    if (s !== session) return;
    if (c && conn === c) end(c);
    else set({ link: 'disconnected' });
    fail(errText(e));
  }
}

function end(c: ScpiConn, reason?: string) {
  if (c !== conn) return;
  conn = null;
  set({ link: 'disconnected' });
  if (reason) fail(`The SPD link was lost, its outputs stay as they were: ${reason}`);
  void c.closeAfterPending(5000);
}

export function disconnect() {
  session++;
  if (conn) end(conn);
}

import.meta.hot?.dispose(disconnect);
