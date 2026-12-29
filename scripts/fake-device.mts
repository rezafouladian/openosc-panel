// The fake device the check-link/-dmm/-dmm-log/-scope scripts drive, and their shared helpers.
// Each script is its own process (scripts/run-checks.mjs runs them in parallel): own store, own link.
import { assert } from './assert.mts';
import { sleep } from '../src/link.ts';
import { dmmCsvParts, dmmRec, stopDmmLog } from '../src/dmmlog.ts';
import { clearDmmData } from '../src/io/dmm.ts';
import { openoscCaps } from '../src/caps/openosc.ts';
import type { Model } from '../src/caps/openosc.ts';

export const enc = new TextEncoder();
const dec = new TextDecoder();
export const IDN = 'OpenOSC,DS1052,TEST0001,0.21.7';
// The store fields a connect sets for an OpenOSC meter (idn, board, capability record), for a check that skips connect.
export const asMeter = (idn: { model: string; serial: string; fw: string }, board: Model = 'ZT703S', cap = '') => {
  const caps = openoscCaps(board, idn.fw, cap);
  return { idn, caps };
};
export type Answer = string | Uint8Array | { after: number; reply: string } | null;

// Bytes kept one char each (latin1), so a binary block survives until it is cut out; text is UTF-8 again.
const latin = (b: Uint8Array) => {
  let s = '';
  for (const x of b) s += String.fromCharCode(x);
  return s;
};
const bytesOf = (s: string) => Uint8Array.from(s, (c) => c.charCodeAt(0));

// The next command in `pending`: a line, or a header with a definite-length block (`HEAD #<n><len><bytes>` + LF,
// any byte inside), written as `HEAD #`. null until it is complete.
function nextCommand(pending: string): { cmd: string; block?: Uint8Array; rest: string } | null {
  const lf = pending.indexOf('\n'), b = /\s#([1-9])/.exec(pending);
  if (b && (lf < 0 || b.index < lf)) {
    const at = b.index + 3 + +b[1], size = +pending.slice(b.index + 3, at);
    if (pending.length < at + size + 1) return null;
    return { cmd: dec.decode(bytesOf(pending.slice(0, b.index))) + ' #', block: bytesOf(pending.slice(at, at + size)), rest: pending.slice(at + size + 1) };
  }
  return lf < 0 ? null : { cmd: dec.decode(bytesOf(pending.slice(0, lf))), rest: pending.slice(lf + 1) };
}

// Answers each line in order and only after the previous answer, like the firmware. `ahead`: the most
// lines ever received past the last answered query (the firmware parser holds 4). A block line's bytes
// reach `device` as its second argument.
export function fakePort(device: (cmd: string, block?: Uint8Array) => Answer) {
  let ese = '0'; // the resync's mark (Link.sync): every fake keeps it, as the firmware does
  const answer = (c: string, block?: Uint8Array): Answer => (c === '*ESE?' ? ese : c.startsWith('*ESE ') ? ((ese = c.slice(5)), null) : device(c, block));
  let out!: ReadableStreamDefaultController<Uint8Array>;
  let busy = Promise.resolve();
  let pending = '', answered = -1;
  const written: string[] = [];
  const writes: string[][] = []; // the lines of each write: one batch, up to IN_FLIGHT ahead
  const seen = { ahead: 0 };
  const emit = (b: Uint8Array) => { try { out.enqueue(b); } catch { /* port closed */ } };
  const port = {
    readable: new ReadableStream<Uint8Array>({ start(c) { out = c; } }),
    writable: new WritableStream<Uint8Array>({
      write(chunk) {
        pending += latin(chunk);
        const lines: string[] = [];
        for (let next = nextCommand(pending); next; next = nextCommand(pending)) {
          const { cmd, block } = next, at = written.length;
          pending = next.rest;
          lines.push(cmd);
          written.push(cmd);
          seen.ahead = Math.max(seen.ahead, at - answered);
          busy = busy.then(async () => {
            await sleep(0); // a real port's reads are tasks: a loop that never sleeps must not starve timers
            const a = answer(cmd, block);
            if (a === null) return;
            if (a instanceof Uint8Array) emit(a);
            else if (typeof a === 'string') emit(enc.encode(a + '\n'));
            else { await sleep(a.after); emit(enc.encode(a.reply + '\n')); }
            if (cmd.includes('?')) answered = at;
          });
        }
        writes.push(lines);
      },
    }),
    open: async () => {},
    close: async () => {},
    getInfo: () => ({ usbVendorId: 0x0483, usbProductId: 0x572a }), // OpenOSC's, so io's `matches` takes it
  };
  // drop: the cable is pulled (the reader errors, as Web Serial's does).
  return { port: port as unknown as SerialPort, written, writes, seen, drop: () => out.error(new Error('device lost')) };
}

// navigator.serial over ports the check can change: a re-enumeration drops the old port (`drop()`)
// and pushes a new one onto the returned list, as Web Serial hands out a new SerialPort.
export function fakeSerial(...ports: SerialPort[]) {
  const list = [...ports];
  Object.defineProperty(navigator, 'serial', { configurable: true, value: { getPorts: async () => [...list], requestPort: async () => list[0] } });
  return list;
}

// MMEM:CAT? / MMEM:DATA? / SYST:ERR? over `folders` (folder → files) as scpi/system.cpp answers them:
// `page` entries a listing at most; a name over 60 characters is one too long for a reply, so the page
// stops before it, and a page that would start with it holds none and queues -223. A file named in
// `busy` (or a missing one) answers NAN and queues its error.
type DeviceFiles = Record<string, { name: string; data: Uint8Array }[]>;
export function fileDevice(folders: DeviceFiles, page = 3, busy = new Set<string>()) {
  const errors: string[] = [];
  const failed = (error: string) => { errors.push(error); return 'NAN'; };
  const block = (b: Uint8Array) => {
    const n = String(b.length);
    return Uint8Array.from([...enc.encode(`#${n.length}${n}`), ...b, 10]);
  };
  const listing = (folder: string, start: number) => {
    const files = folders[folder];
    if (!files) return failed('-257,"File name error"');
    const shown: typeof files = [];
    for (const f of files.slice(start, start + page)) {
      if (f.name.length > 60) break;
      shown.push(f);
    }
    if (!shown.length && start < files.length) errors.push('-223,"Too much data"');
    return [files.length, shown.length, ...shown.map((f) => `"${f.name}",${f.data.length}`)].join(',');
  };
  const reading = (folder: string, name: string) => {
    if (busy.has(name)) return failed('-221,"Settings conflict"');
    const f = folders[folder]?.find((x) => x.name === name);
    return f ? block(f.data) : failed('-256,"File name not found"');
  };
  return fakePort((c) => {
    if (c === 'SYST:ERR?') return errors.shift() ?? '0,"No error"';
    const list = /^MMEM:CAT\? "([A-Z]+)",(\d+)$/.exec(c);
    if (list) return listing(list[1], +list[2]);
    const read = /^MMEM:DATA\? "([A-Z]+)\/(.+)"$/.exec(c);
    if (read) return reading(read[1], read[2]);
    return c.includes('?') ? '0' : null;
  });
}

// The commands a run sent, each once: queries whole, settings by header (their values vary with timing).
// Frozen per path on 0.21.19, so a change for newer firmware can't alter what older firmware gets.
// A 0.22 meter (0.22.10+) takes DMM profile commands as DMM:<command>. `meter(c)` strips the prefix for the
// fake's tables and keeps every DMM profile command that came without it in `bare` (any case, any long form).
export function dmmPrefix() {
  const bare: string[] = [];
  const meter = (c: string) => {
    if (/^(CONF|AUTO|RANG|FUNC|READ|MEAS)/i.test(c)) bare.push(c);
    return c.replace(/^DMM:/, '');
  };
  return { bare, meter };
}

export const distinct = (sent: string[]) => [...new Set(sent.map((c) => (c.includes('?') ? c : c.split(' ')[0])))].sort();

// The meter's grouped scope queries (0.22.9): ACQ:STAT? and ACQ:SETT? answer these single queries in this
// order, `|` between them, NAN for one it can't answer. Copied from the firmware, not from the panel's
// tables: OpenOSC v0.22.15 src/scpi/scope.cpp StatusFields / SettingFields.
export const ACQ_STAT_FIELDS = [
  'TRIG:STAT', 'TRIG:SWE', 'ACQ:SRAT', 'ACQ:INT:STAT', 'ACQ:PROG', 'CHAN1:FCNT', 'CHAN2:FCNT', 'MEAS:FCNT:QUAL', 'SYST:REM',
];
export const ACQ_SETT_FIELDS = [
  'TIM:SCAL', 'TIM:OFFS', 'TRIG:EDGE:SOUR', 'TRIG:EDGE:SLOP', 'TRIG:EDGE:LEV',
  'TRIG:EDGE:NREJ', 'TRIG:POS', 'ACQ:MDEP', 'ACQ:ROLL', 'ACQ:INT',
  'CHAN1:DISP', 'CHAN1:COUP', 'CHAN1:PROB', 'CHAN1:SCAL', 'CHAN1:OFFS',
  'CHAN2:DISP', 'CHAN2:COUP', 'CHAN2:PROB', 'CHAN2:SCAL', 'CHAN2:OFFS',
  'TRIG:MODE', 'TRIG:WHEN', 'TRIG:TIME:LOW', 'TRIG:TIME:UPP', 'TRIG:LEV:LOW', 'TRIG:LEV:HIGH',
];
// 0.24.6 appends each channel's unit (v0.24.6 SettingFields); the holdoff is not among them.
export const ACQ_SETT_FIELDS_0246 = [...ACQ_SETT_FIELDS, 'CHAN1:UNIT', 'CHAN2:UNIT'];
// CHAN<n>:UNIT (v0.24.6 ScopeRequest::setProbeKind): a ratio both types have stays, else the new type's first; the step at
// the input stays. PROB and SCAL off the type's list: -222, nothing changed. `cfg` holds the answers; `set` is also the
// meter's own menu.
const RATIOS: Record<string, number[]> = { VOLT: [1, 10, 20, 50, 100, 200, 500, 1000, 10000], AMP: [10, 100, 1000] };
const INPUT_V = [0.01, 0.02, 0.05, 0.1, 0.2, 0.5, 1, 2, 5, 10];
export function fakeUnits(cfg: Record<string, string>) {
  const u = { err: null as string | null, errs: [] as string[] };
  const set = (c: string) => {
    const [, n, what, arg] = /^CHAN([12]):(UNIT|PROB|SCAL) (\S+)$/.exec(c) ?? [];
    if (!n) return false;
    const q = (w: string) => `CHAN${n}:${w}?`, unit = cfg[q('UNIT')], probe = +cfg[q('PROB')], input = +cfg[q('SCAL')] / probe;
    let next: Record<string, string> | null = null;
    if (what === 'UNIT' && arg in RATIOS) { const p = RATIOS[arg].includes(probe) ? probe : RATIOS[arg][0]; next = { UNIT: arg, PROB: `${p}`, SCAL: `${input * p}` }; }
    if (what === 'PROB' && RATIOS[unit].includes(+arg)) next = { PROB: arg, SCAL: `${input * +arg}` };
    if (what === 'SCAL' && INPUT_V.some((v) => Math.abs((v * probe) / +arg - 1) < 1e-6)) next = { SCAL: arg };
    for (const [k, v] of Object.entries(next ?? {})) cfg[q(k)] = v;
    u.err = next ? '0,"No error"' : '-222,"Data out of range"';
    if (!next) u.errs.push(c);
    return true;
  };
  const answer = (c: string): Answer | undefined => {
    if (c === 'SYST:ERR?' && u.err) { const e = u.err; u.err = null; return e; }
    return set(c) ? null : undefined;
  };
  return { u, set, answer };
}
// TRIG:HOLD (v0.24.7 scpi/scope.cpp): seconds, 0 off, else 100 µs to 10 s after rounding to 1 µs, or -222; AUToscale
// clears it. `answer` returns undefined for anything else; SYST:ERR? only after a TRIG:HOLD command.
export function fakeHoldoff() {
  const h = { s: 0, nan: false, err: null as string | null };
  const answer = (c: string): Answer | undefined => {
    if (c === 'AUToscale') { h.s = 0; h.err = '0,"No error"'; return null; }
    if (c === 'TRIG:HOLD?') return h.nan ? 'NAN' : h.s.toExponential(11);
    if (c === 'SYST:ERR?' && h.err) { const e = h.err; h.err = null; return e; }
    if (!c.startsWith('TRIG:HOLD ')) return undefined;
    const v = +c.slice(10), us = Math.round(v * 1e6), ok = v === 0 || (us >= 100 && us <= 10_000_000);
    if (ok) h.s = us / 1e6;
    h.err = ok ? '0,"No error"' : '-222,"Data out of range"';
    return null;
  };
  return { h, answer };
}
// One grouped reply from the device's own answers to the single queries.
export const grouped = (fields: string[], ask: (q: string) => string | undefined) => fields.map((f) => ask(`${f}?`) ?? 'NAN').join('|');

// Waits for `cond`, `ms` at most: for what must come within a time. Anything else waits with `until`.
export async function within(ms: number, cond: () => boolean, what: string) {
  for (const end = performance.now() + ms; !cond() && performance.now() < end;) await sleep(10);
  assert.ok(cond(), what);
}
// Waits for `cond`, never less than UNTIL_MS: it ends as soon as cond holds, so a long limit costs nothing, and on
// GitHub's machine a step takes several times as long as here.
const UNTIL_MS = 30_000;
export const until = (cond: () => boolean, what: string, ms = UNTIL_MS) => within(Math.max(ms, UNTIL_MS), cond, what);
// Waits until `value` has stayed the same for a second, and gives it: what was still on its way when something stopped has
// landed (no fixed sleep is long enough for that everywhere). It fails when the value goes on changing.
export async function settled<T>(value: () => T, what: string, still = 1000) {
  let last = value(), at = performance.now();
  await until(() => {
    const v = value();
    if (v !== last) [last, at] = [v, performance.now()];
    return performance.now() - at >= still;
  }, `${what}: settled`);
  return last;
}

// Recorded data outlives a loop and a link: each DMM section starts from none.
export const freshDmm = async () => { stopDmmLog(); await clearDmmData(); };
export const dmmCsv = () => dmmCsvParts().join('');
// The recorded entries; NaN = a break (OL, blank or pause).
export const recValues = () => Array.from({ length: dmmRec.length }, (_, i) => dmmRec.v(i));
export const lastValue = () => dmmRec.v(dmmRec.length - 1);

// A fake from three tables: set-commands change state, `wave` queries are computed, `cfg` are fixed.
// A `wave` answer of null is a reply that never comes (a lost one); an unknown query answers NAN.
export function tableDevice(setting: Record<string, (arg: string) => void>, wave: Record<string, () => Answer>, cfg: Record<string, string>, first?: (c: string) => Answer | undefined) {
  return fakePort((c) => {
    const own = first?.(c);
    if (own !== undefined) return own;
    const [cmd, arg] = c.split(' ');
    setting[cmd]?.(arg);
    if (c in wave) return wave[c]();
    return cfg[c] ?? (c.includes('?') ? 'NAN' : null);
  });
}

// The meter's decoder (scpi/decode.cpp, decode_settings.cpp): DEC:PROT (CANFD selects CAN; OFF keeps the
// protocol), DEC:STAT (-221 with none ever chosen), each setting and its ? form (a time is answered in s), the
// result and its CSV. `refuse[header] = error`: that command changes nothing and SYST:ERR? answers it.
// `lacks`: protocols this firmware doesn't have: DEC:PROT answers -224 and the meter keeps its protocol.
// DEC:CRSF:BAUD is kept to the nearest 100, as the meter does.
// `answer` returns undefined for anything else; SYST:ERR? only after a DEC: setting command.
export function fakeDecoder(block: (b: Uint8Array) => Uint8Array) {
  const d = {
    prot: '', on: false, vals: {} as Record<string, string>, refuse: {} as Record<string, string>, err: null as string | null, lacks: [] as string[],
    hash: 1, rev: 5, fail: false, lag: 0, csv: '# protocol=uart\r\nstart_s,kind,data_hex,data_ascii,flags\r\n0.001,uart_data,48,"H",\r\n',
  };
  const query = (head: string): Answer => {
    if (head === 'DEC:STAT?') return d.on ? '1' : '0';
    if (head === 'DEC:PROT?') return d.on ? d.prot : 'OFF';
    if (head === 'DEC:RES?') return d.on ? `done,${d.prot},1,0,0,0,0,10,10,1,1,1,0,0x0,0x${d.hash.toString(16)},1,1,${d.rev}` : 'NAN';
    if (head === 'DEC:DATA?') return d.fail || !d.on ? 'NAN' : block(enc.encode(d.csv));
    return d.vals[head.slice(0, -1)] ?? 'NAN';
  };
  const protocol = (arg: string) => {
    d.on = arg !== 'OFF';
    if (d.on) d.prot = arg === 'CANFD' ? 'CAN' : arg;
  };
  const state = (want: boolean) => {
    if (d.prot) d.on = want;
    else d.err = '-221,"Settings conflict"';
  };
  const setting = (head: string, arg: string) => {
    d.err = d.refuse[head] ?? (head === 'DEC:PROT' && d.lacks.includes(arg) ? '-224,"Illegal parameter value"' : '0,"No error"');
    if (!d.err.startsWith('0,')) return;
    if (head === 'DEC:PROT') protocol(arg);
    else if (head === 'DEC:STAT') state(arg === 'ON' || arg === '1');
    else if (head === 'DEC:CRSF:BAUD') d.vals[head] = String(Math.round(+arg / 100) * 100); // Settings::crsfBaud
    else d.vals[head] = arg.endsWith('NS') ? String(parseFloat(arg) / 1e9) : arg;
    d.hash++;
  };
  const answer = (c: string): Answer | undefined => {
    if (c === 'SYST:ERR?' && d.err !== null) { const e = d.err; d.err = null; return d.lag ? { after: d.lag, reply: e } : e; } // lag: a slow link
    if (!c.startsWith('DEC:')) return undefined;
    const sp = c.indexOf(' '), head = sp < 0 ? c : c.slice(0, sp);
    if (head.endsWith('?')) return query(head);
    setting(head, sp < 0 ? '' : c.slice(sp + 1));
    return null;
  };
  return { d, answer };
}

// The meter's scope calibration (scpi/common.cpp, SCPI_DESKTOP.md → Scope calibration): a start is refused under
// Remote or while one runs (-221) and off the 40–110 code window (-222, at the probe `c.probe`); GAIN measures
// ground (RUN for `c.ticks` STAT? polls), then WAIT → PROC → REVIEW → SAVE → COMPLETE, ABOR anywhere → CANCELLED;
// ZERO HARD runs to COMPLETE (or `c.zeroResult`). REVIEW/COMPLETE report the gain in force before the run (`was`). `c.refuseSave`: SAVE answers -221 and stays in REVIEW;
// `c.menu`: a menu open on the meter refuses every start (-221). `c.retry`: the first ground reading is refused (RETRY, PROC measures ground again).
// Stored state (0.23.28): SYST:CAL:GAIN? <ch>,<V/div> → `gain,enabled` from `c.gains` (`ch,mV`; 1 when never saved),
// NAN + -222 off the 11 ranges; SYST:CAL:ZERO? → `c.zero` (HARD after a completed zero).
// `answer` returns undefined for anything else; SYST:ERR? only after a SYST:CAL or SYST:REM command.
export function fakeCal() {
  const c = {
    remote: false, menu: false, kind: 'NONE', state: 'IDLE', result: 'NONE', run: 0, left: 0, ticks: 2, probe: 1, phase: 'ground', retry: false,
    proposed: 0.982, inForce: 1, was: 1, span: 0, refuseSave: false, zeroResult: 'COMPLETE', err: null as string | null, saved: [] as string[],
    cell: '', gains: {} as Record<string, number>, enabled: true, zero: 'FACT',
  };
  const RANGES = [20, 40, 50, 100, 200, 500, 1000, 2000, 2500, 5000, 10000];
  const begin = (kind: string) => { c.kind = kind; c.state = 'RUN'; c.result = 'RUN'; c.run++; c.left = c.ticks; c.phase = 'ground'; c.was = c.inForce; };
  const end = (result: string) => { c.state = 'IDLE'; c.result = result; if (c.kind === 'HZERO' && result === 'COMPLETE') c.zero = 'HARD'; };
  const start = (cmd: string, arg: string) => {
    if (c.remote || c.menu || c.state !== 'IDLE') return '-221,"Settings conflict"';
    if (cmd === 'SYST:CAL:ZERO') { begin('HZERO'); return null; }
    const [ch, vdiv, vref] = arg.split(',').map(Number);
    c.cell = `${ch},${Math.round(vdiv * 1000)}`;
    c.span = (Math.abs(vref) / c.probe / vdiv) * 26.7;
    if (c.span < 40 || c.span > 110) return '-222,"Data out of range"';
    begin('GAIN');
    return null;
  };
  const step = (cmd: string) => {
    if (cmd === 'SYST:CAL:ABOR') { if (c.state !== 'IDLE') end('CANCELLED'); return null; }
    if (cmd === 'SYST:CAL:GAIN:PROC' && (c.state === 'WAIT' || c.state === 'RETRY')) {
      c.phase = c.state === 'WAIT' ? 'reference' : 'ground';
      c.state = 'RUN';
      c.left = c.ticks;
      return null;
    }
    if (cmd !== 'SYST:CAL:GAIN:SAVE' || c.state !== 'REVIEW' || c.refuseSave) return '-221,"Settings conflict"';
    c.saved.push(`${c.proposed}`);
    c.gains[c.cell] = c.proposed;
    c.inForce = c.proposed;
    end('COMPLETE');
    return null;
  };
  // A RUN ends after `ticks` polls: ground → WAIT, reference → REVIEW, zero → its result.
  const poll = () => {
    if (c.state === 'RUN' && --c.left <= 0) {
      if (c.kind === 'HZERO') end(c.zeroResult);
      else if (c.phase === 'reference') c.state = 'REVIEW';
      else { c.state = c.retry ? 'RETRY' : 'WAIT'; c.retry = false; }
    }
    const extra = c.kind === 'GAIN' && (c.state === 'REVIEW' || c.result === 'COMPLETE') ? `,${c.proposed},${c.was},${c.span.toFixed(1)}` : '';
    return `${c.kind},${c.state},${c.state === 'IDLE' ? c.result : 'RUN'},50,${c.run}${extra}`;
  };
  const answer = (cmd: string): Answer | undefined => {
    if (cmd === 'SYST:ERR?' && c.err !== null) { const e = c.err; c.err = null; return e; }
    if (cmd === 'SYST:CAL:STAT?') return poll();
    if (cmd === 'SYST:REM?') return c.remote ? '1' : '0';
    if (cmd.startsWith('SYST:REM ')) { c.remote = /ON|1/.test(cmd.slice(9)); c.err = '0,"No error"'; return null; }
    if (cmd === 'SYST:CAL:ZERO?') return c.zero;
    if (cmd.startsWith('SYST:CAL:GAIN? ')) {
      const [ch, v] = cmd.slice(15).split(',').map(Number), mv = Math.round(v * 1000);
      if ((ch !== 1 && ch !== 2) || !RANGES.includes(mv)) { c.err = '-222,"Data out of range"'; return 'NAN'; }
      return `${(c.gains[`${ch},${mv}`] ?? 1).toFixed(8)},${c.enabled ? 1 : 0}`;
    }
    if (!cmd.startsWith('SYST:CAL:')) return undefined;
    const sp = cmd.indexOf(' '), head = sp < 0 ? cmd : cmd.slice(0, sp);
    const e = head === 'SYST:CAL:GAIN' || head === 'SYST:CAL:ZERO' ? start(head, cmd.slice(sp + 1)) : step(head);
    c.err = e ?? '0,"No error"';
    return null;
  };
  return { c, answer };
}
