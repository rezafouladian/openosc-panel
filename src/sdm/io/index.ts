// The SDM3055's I/O: connect through the bridge or over USB (USBTMC through WebUSB), the settings both ways (edits out as SCPI commands, diffed; the
// meter's values back, also after a change on its front panel), and the reading loop.
// The panel reads with READ? (one measurement, blocking: ~200 ms at 10 NPLC, ~6 ms at 0.3, Seconds on AC auto
// range): the meter's own statistics (CALCulate:AVERage) are cleared by every READ?, so the panel keeps them.
import { download } from '../../download';
import { t } from '../../i18n';
import { savedRecording } from '../../savedRec';
import { meterLog } from '../../meterLog';
import { Recording, REC_MAX, type SavedLaps } from '../../recording';
import { addStat, emptyStats, type DmmStats } from '../../stats';
import { bridgeWsUrl, ScpiConn, wsScpiLink } from '../../io/scpi';
import { pickUsb, usbLink, type UsbTmcKind } from '../../io/usbtmc';
import { sleep } from '../../link';
import { debouncedFlush } from '../../io/flush';
import { errText, errorToast } from '../../io/errors';
import { CONT_OHMS, SDM_FUNCS, confFunc, confRange, readingUnit, readingsOf, voltageInput, scpiCut, sdmSpec, type SdmFunc, type SdmReading } from '../model';
import { SDM_INITIAL, useSdm, type SdmSetup, type SdmState } from '../store';

const get = useSdm.getState;
const set = (p: Partial<SdmState>) => get().set(p);

const fail = errorToast('sdm', (error) => set({ error }));

// ---------------------------------------------------------------- the recording
// Every reading since the function changed (or Clear), for the trend, statistics and CSV (as the other meters').
export const trend = { rec: new Recording(), stats: emptyStats() as DmmStats };
export const recFull = () => trend.rec.length >= REC_MAX;
// What a recording is of: a reading under NULL is a difference, and temperature has its unit.
const keyOf = (s: SdmSetup) => `${s.func} ${readingUnit(s)}${s.null ? ' NULL' : ''}`;
export const meterLogging = meterLog({
  rec: trend.rec, get: () => get().log, set: (log) => set({ log }),
  key: () => keyOf(get().setup), full: recFull, held: () => get().savedOffer !== null,
});
type Saved = { setup: SdmSetup; stats: DmmStats } & SavedLaps;
let saved: ReturnType<typeof savedRecording<Saved>> | null = null;

// Separate the recordings of different meters. A reload can resume without changing the instrument.
async function startSaving(id: string) {
  const log = saved = savedRecording<Saved>({
    db: 'openosc-panel-sdm-' + id, lock: 'openosc-panel:sdm:' + id, schema: 1, rec: trend.rec,
    meta: () => ({ setup: get().setup, stats: trend.stats, ...trend.rec.savedLaps() }),
    held: (): boolean => saved !== log || get().savedOffer !== null,
    status: (saveState) => { if (saved === log) set({ saveState }); },
    found: (m, known) => saved === log && set({ savedOffer: { setup: m.setup, valid: m.valid, last: m.last, known } }),
  });
  await log.start();
  if (saved !== log) { log.stop(); return; }
  const offer = get().savedOffer;
  if (offer?.known && compatible(offer.setup, get().setup)) await restore(false);
}

const compatible = (a: SdmSetup, b: SdmSetup) => keyOf(a) === keyOf(b);

export async function restore(settings = true) {
  const log = saved;
  if (!log || !get().savedOffer?.known) return;
  try {
    const m = await log.restore();
    if (saved !== log) return;
    if (m === 'incomplete') return fail(t('The saved recording is incomplete and cannot be restored. Discard it to start a new one.'));
    if (!m) return;
    trend.stats = m.stats;
    meterLogging.restored(m);
    if (settings) get().patch(m.setup);
    set({ savedOffer: null, reading: null, count: m.valid, restored: { valid: m.valid, last: m.last } });
  } catch (e) { fail(t('Restore failed: {error}', { error: errText(e) })); }
}

export async function discard() {
  try {
    await saved?.discard();
    set({ savedOffer: null });
  } catch (e) { fail(t('Discard failed: {error}', { error: errText(e) })); }
}

// Pauses and overloads break both the graph and charge integration.
export function togglePause() {
  if (!get().paused) meterLogging.pause();
  set({ paused: !get().paused });
}

// One display count of a reading: 5½ digits of its range (frequency and period, whose range is a voltage: of itself).
export function countOf(setup: SdmSetup, v: number) {
  const magnitude = voltageInput(setup.func) ? Math.abs(v) : setup.range || Math.abs(v);
  return Math.max(1e-12, 10 ** (Math.floor(Math.log10(magnitude || 1)) - 5));
}

function take(batch: SdmReading[]) {
  if (!batch.length) return;
  const at = Date.now() / 1000, setup = get().setup;
  for (const { v } of batch) {
    meterLogging.take(v, !setup.null, () => {
      if (recFull()) return;
      if (v === null) { trend.rec.gap(at); return; }
      trend.rec.push(at, v, !setup.null);
      trend.stats = addStat(trend.stats, v, countOf(setup, v));
    });
  }
  if (!get().savedOffer) saved?.changed();
  set({ reading: batch.at(-1)!, count: get().count + batch.length });
}

export function clearTrend() {
  meterLogging.clear();
  trend.stats = emptyStats();
  set({ count: 0, reading: null, restored: null });
}

export function exportCsv() {
  const setup = get().setup;
  const parts = trend.rec.csvParts(sdmSpec(setup.func).label, readingUnit(setup));
  download(`sdm3055-${setup.func}-${Date.now()}.csv`, new Blob(parts, { type: 'text/csv' }));
}

// ---------------------------------------------------------------- settings
// Per function: the range command (frequency and period range their voltage input), and whether it has one.
const rangeCmd = (f: SdmFunc) => (f === 'FREQ' ? 'FREQ:VOLT:RANG' : f === 'PER' ? 'PER:VOLT:RANG' : `${sdmSpec(f).conf}:RANG`);
const autoCmd = (f: SdmFunc) => `${rangeCmd(f)}:AUTO`;
const nullCmd = (f: SdmFunc) => `${sdmSpec(f).conf}:NULL`;
const hasRange = (f: SdmFunc) => sdmSpec(f).ranges.length > 0;
// Continuity and diode have no NULL (the manual's NULL commands: voltage, current, resistance, frequency, period,
// capacitance, temperature).
const hasNull = (f: SdmFunc) => f !== 'CONT' && f !== 'DIOD';

// A function change: CONFigure resets range (auto on) and NULL at the meter, so the panel shows that too (NPLC kept).
export const setFunc = (func: SdmFunc) => {
  const s = get().setup, ranges = sdmSpec(func).ranges;
  if (s.func === func) return;
  get().patch({ func, auto: true, null: false, range: ranges.includes(s.range) ? s.range : (ranges[0] ?? 0) });
};

// Only query the active function's settings. CONF? alone reports a nominal value for FREQ/PER.
function setupQuery(f: SdmFunc) {
  const q = ['CONF?'], plc = sdmSpec(f).nplc;
  if (hasRange(f)) q.push(autoCmd(f) + '?');
  if (voltageInput(f)) q.push(rangeCmd(f) + '?');
  if (plc) q.push(plc + '?');
  if (hasNull(f)) q.push(nullCmd(f) + ':STAT?');
  if (f === 'VDC') q.push('VOLT:DC:IMP?');
  if (f === 'TEMP') q.push('UNIT:TEMP?');
  if (f === 'CONT') q.push('CONT:THR:VAL?');
  return q.join(';:');
}

function funcOf(reply: string): SdmFunc {
  const name = confFunc(reply);
  const f = name === 'VOLT' ? 'VDC' : name === 'CURR' ? 'ADC' : name === 'DIOD' ? 'DIOD' :
    SDM_FUNCS.find((spec) => spec.conf.toUpperCase() === name)?.id;
  if (!f) throw new Error('Unknown SDM function ' + name);
  return f;
}

function setupOf(a: string[], func: SdmFunc): SdmSetup {
  let at = 1;
  const auto = hasRange(func) && a[at++] === '1';
  const range = voltageInput(func) ? +a[at++] : confRange(a[0]) ?? 0;
  const nplc = sdmSpec(func).nplc ? +a[at++] : get().setup.nplc;
  const nul = hasNull(func) && a[at++] === '1';
  const hiZ = func === 'VDC' && a[at++] === '10G';
  const temp = func === 'TEMP' ? a[at++] : get().setup.temp;
  if (temp !== 'C' && temp !== 'F' && temp !== 'K') throw new Error('Unknown SDM temperature unit');
  // The continuity threshold: the manual's default when the meter leaves the query unanswered (not yet tried on one).
  const cont = func !== 'CONT' ? get().setup.cont : a.length > at ? +a[at++] : CONT_OHMS.default;
  if (!Number.isFinite(range + nplc + cont) || a.length !== at) throw new Error('Incomplete SDM settings');
  return { func, auto, range, nplc, null: nul, hiZ, temp, cont };
}

// A function change: CONFigure resets range (auto on), NPLC, NULL and the continuity threshold at the meter, so the
// panel's are sent again.
function functionCommands(cur: SdmSetup): string[] {
  const out = [`CONF:${sdmSpec(cur.func).conf}`];
  if (hasRange(cur.func)) out.push(`${autoCmd(cur.func)} ${cur.auto ? 'ON' : 'OFF'}`, ...(!cur.auto ? [`${rangeCmd(cur.func)} ${cur.range}`] : []));
  if (sdmSpec(cur.func).nplc) out.push(`${sdmSpec(cur.func).nplc} ${cur.nplc}`);
  if (hasNull(cur.func)) out.push(`${nullCmd(cur.func)}:STAT ${cur.null ? 'ON' : 'OFF'}`);
  if (cur.func === 'CONT') out.push(`CONT:THR:VAL ${cur.cont}`);
  return out;
}

// The settings of one function that changed.
function settingCommandsOf(prev: SdmSetup, cur: SdmSetup): string[] {
  return [
    ...rangeCommands(prev, cur),
    ...(sdmSpec(cur.func).nplc && cur.nplc !== prev.nplc ? [`${sdmSpec(cur.func).nplc} ${cur.nplc}`] : []),
    ...(hasNull(cur.func) && cur.null !== prev.null ? [`${nullCmd(cur.func)}:STAT ${cur.null ? 'ON' : 'OFF'}`] : []),
    ...(cur.func === 'CONT' && cur.cont !== prev.cont ? [`CONT:THR:VAL ${cur.cont}`] : []),
  ];
}

// Ranging: auto on or off, and the range itself when a fixed one was picked (the range command disables auto too).
function rangeCommands(prev: SdmSetup, cur: SdmSetup): string[] {
  if (!hasRange(cur.func)) return [];
  const out: string[] = [];
  if (cur.auto !== prev.auto) out.push(`${autoCmd(cur.func)} ${cur.auto ? 'ON' : 'OFF'}`);
  if (!cur.auto && (cur.auto !== prev.auto || cur.range !== prev.range)) out.push(`${rangeCmd(cur.func)} ${cur.range}`);
  return out;
}

// The commands an edit makes.
export function setupCommands(prev: SdmSetup, cur: SdmSetup) {
  const changed = cur.func !== prev.func;
  const out = changed ? functionCommands(cur) : settingCommandsOf(prev, cur);
  if (cur.func === 'VDC' && (changed || cur.hiZ !== prev.hiZ)) out.push('VOLT:DC:IMP ' + (cur.hiZ ? '10G' : '10M'));
  if (cur.func === 'TEMP' && cur.temp !== prev.temp) out.push('UNIT:TEMP ' + cur.temp);
  return out;
}

// ---------------------------------------------------------------- connection
let conn: ScpiConn | null = null;
let session = 0;
let lastSent: SdmSetup | null = null;
let writing = false;
let applying = false;

// If the function changed on the front panel, the other answers refer to the previous function.
async function readSetup(c: ScpiConn, expected: SdmSetup, f = expected.func) {
  const a = (await c.answers(setupQuery(f))).map(String);
  if (conn !== c || get().setup !== expected) return;
  const func = funcOf(a[0]);
  if (func !== f) return readSetup(c, expected, func);
  const setup = setupOf(a, func);
  applying = true;
  try {
    if (JSON.stringify(setup) !== JSON.stringify(expected)) set({ setup });
    lastSent = get().setup;
  } finally { applying = false; }
}

async function flushNow() {
  const c = conn;
  if (!c || get().link !== 'connected') return;
  const cur = get().setup, cmds = setupCommands(lastSent ?? cur, cur);
  lastSent = cur;
  writing = true;
  try {
    await c.write(cmds);
    if (conn === c) await readSetup(c, cur);
  } finally { writing = false; }
}
const flush = debouncedFlush(flushNow, (e) => { if (conn && !conn.closed) fail(errText(e)); });
useSdm.subscribe((s, prev) => {
  if (s.setup === prev.setup || s.link !== 'connected') return;
  if (s.setup.temp !== prev.setup.temp && s.trendY?.func === 'TEMP') set({ trendY: null });
  if (!s.savedOffer && !compatible(s.setup, prev.setup)) clearTrend();
  if (!applying) {
    set({ reading: null });
    flush();
  }
});

async function loop(c: ScpiConn) {
  let poll = performance.now();
  while (c === conn) {
    const setup = get().setup;
    if (writing || setup !== lastSent) { await sleep(15); continue; }
    if (performance.now() - poll > 1000) {
      await readSetup(c, setup);
      poll = performance.now();
      continue;
    }
    if (get().paused) { await sleep(80); continue; }
    // Tag the batch with the meter's actual function, including changes made on its front panel.
    const generation = trend.rec.gen;
    const [conf, values] = (await c.answers('CONF?;:READ?', 12_000)).map(String);
    if (c !== conn || get().paused || setup !== get().setup || generation !== trend.rec.gen) continue;
    const f = funcOf(conf);
    if (f !== setup.func) await readSetup(c, setup, f);
    else take(readingsOf(values));
  }
}

async function identify(c: ScpiConn) {
  const [idn] = await c.answers('*IDN?');
  const fields = String(idn).split(',').map((v) => v.trim());
  if (!/SIGLENT/i.test(fields[0]) || !/^SDM/i.test(fields[1])) throw new Error(`not a Siglent SDM multimeter: ${idn}`);
  return fields;
}

// Network: the meter's address and the bridge's; USB: a meter picked in the browser (or one granted before).
type SdmTarget = { via: 'net'; host: string; bridge?: string } | { via: 'usb' };
// Siglent's USB vendor ID (its scopes share it: a granted device is taken without the chooser only when it names
// itself an SDM; the SDM3055's product ID and name are not known yet). Not yet tried on the meter. Messages are kept
// to 48 bytes: the SDS1204X-E's USB stops taking any after one of ~55 (the SDM's limit is not known yet).
const SDM_USB: UsbTmcKind = { vendorId: 0xf4ec, what: 'multimeter', ours: (d) => /SDM/i.test(d.productName ?? ''), maxMessage: 48 };

// How a session is named: the recording's key when the meter gives no serial, and the link shown.
const linkOf = (to: SdmTarget) => (to.via === 'usb' ? { key: 'usb', name: 'USB (USBTMC)' } : { key: to.host, name: 'LAN (5025)' });

async function openLink(to: SdmTarget) {
  if (to.via === 'usb') return new ScpiConn(await usbLink(await pickUsb(SDM_USB), SDM_USB));
  return new ScpiConn(await wsScpiLink(bridgeWsUrl(to.bridge, to.host, '/sdm'), scpiCut, 'SDM link closed'));
}

export async function connect(to: SdmTarget) {
  const s = ++session;
  set({ ...SDM_INITIAL, link: 'connecting' });
  clearTrend();
  lastSent = null;
  let c: ScpiConn | null = null;
  try {
    c = await openLink(to);
    const [maker, model, serial, fw] = await identify(c);
    if (s !== session) { c.close(); return; }
    conn = c;
    c.onClose = (why) => end(c!, why);
    const [conf] = await c.answers('CONF?');
    await readSetup(c, get().setup, funcOf(String(conf)));
    if (conn !== c) return;
    const via = linkOf(to);
    await startSaving(serial || via.key);
    if (conn !== c) return;
    set({ link: 'connected', info: { maker, model, serial: serial ?? '', fw: fw ?? '', link: via.name } });
    void loop(c).catch((e) => end(c!, errText(e)));
  } catch (e) {
    c?.close();
    if (s === session) {
      if (c && conn === c) end(c);
      else set({ link: 'disconnected' });
      fail(errText(e));
    }
  }
}

function end(c: ScpiConn, reason?: string) {
  if (c !== conn) return;
  conn = null;
  saved?.stop();
  saved = null;
  set({ link: 'disconnected' });
  if (reason) fail(`The SDM link was lost: ${reason}`);
  void c.closeAfterPending(12_000);
}

export function disconnect() {
  session++;
  if (conn) end(conn);
}

import.meta.hot?.dispose(disconnect);
