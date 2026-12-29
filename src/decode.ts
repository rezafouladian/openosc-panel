// Serial protocol decoding on captured signals, the panel's own (the Tektronix scope hands its decoded results over
// only as a file on a USB drive): a signal as the times it changes level (Wave), from a trace or a logic line, and
// UART, LIN, CAN, I2C and SPI on those. Pure: times in s from the trigger.
import type { Frame } from './frame';
import { logicBit, type BusWord, type Logic } from './lanes';

// Level `first` (0 / 1) from t0, turned over at each of `edges`, to `end`.
export type Wave = { t0: number; end: number; first: number; edges: number[] };
// A message: its address or ID, its bytes in hex and as text, and what was wrong with it ('' nothing).
export type BusRow = { t: number; id: string; data: string; text: string; bad: BadRow; late?: boolean }; // late: begun before the record, so t is not its start
export type BadRow = '' | 'framing' | 'parity' | 'checksum' | 'noResponse' | 'crc' | 'stuff' | 'noAck' | 'nack' | 'partial' | 'fd' | 'sync';
export type Decoded = { words: BusWord[]; rows: BusRow[] };

const hex = (v: number, digits = 2) => v.toString(16).toUpperCase().padStart(digits, '0');
const ascii = (bytes: number[]) => bytes.map((b) => (b >= 32 && b < 127 ? String.fromCharCode(b) : '·')).join('');
export const busRow = (t: number, id: string, bytes: number[], bad: BadRow, digits = 2, text = digits === 2 ? ascii(bytes) : ''): BusRow =>
  ({ t, id, data: bytes.map((b) => hex(b, digits)).join(' '), text, bad });

function span({ volts }: Frame) {
  let lo = Infinity, hi = -Infinity;
  for (const x of volts) { if (x < lo) lo = x; if (x > hi) hi = x; }
  return { lo, hi };
}
// Halfway between a trace's lowest and highest level; null where it moves less than minSwing.
export function halfway(f: Frame, minSwing: number) {
  const { lo, hi } = span(f);
  return hi - lo >= minSwing ? (lo + hi) / 2 : null;
}
// ---------------------------------------------------------------- signals
// A trace as levels about `thr` (null: halfway between its lowest and highest), a tenth of its swing of hysteresis, a
// change where it crosses the threshold (between samples). null: it swings less than `minSwing`, only noise.
export function frameWave(f: Frame, thr: number | null, minSwing: number): Wave | null {
  const v = f.volts, { lo, hi } = span(f);
  if (!(hi - lo >= minSwing)) return null;
  const mid = thr ?? (lo + hi) / 2, h = (hi - lo) / 10, edges: number[] = [];
  const first = v[0] > mid ? 1 : 0;
  for (let i = 1, level = first, cross = 0; i < v.length; i++) {
    const a = v[i - 1], b = v[i];
    if (a > mid !== b > mid) cross = i - 1 + (mid - a) / (b - a);
    if (level ? b < mid - h : b > mid + h) { edges.push(f.xorig + cross * f.xinc); level = 1 - level; }
  }
  return { t0: f.xorig, end: f.xorig + v.length * f.xinc, first, edges };
}

export function logicWave(lg: Logic, k: number): Wave | null {
  const n = lg.stamps.length - 1, edges: number[] = [];
  if (n < 1 || !lg.lines.includes(k)) return null;
  for (let j = 1; j < n; j++) if (logicBit(lg, k, j) !== logicBit(lg, k, j - 1)) edges.push(lg.t0 + lg.stamps[j] * lg.dt);
  return { t0: lg.t0, end: lg.t0 + lg.stamps[n] * lg.dt, first: logicBit(lg, k, 0), edges };
}

// How many of the edges come before t (or at it).
export function countTo(edges: number[], t: number, at = true) {
  let a = 0, b = edges.length;
  while (a < b) { const m = (a + b) >> 1; if (edges[m] < t || (at && edges[m] === t)) a = m + 1; else b = m; }
  return a;
}
const levelAt = (w: Wave, t: number) => w.first ^ (countTo(w.edges, t) & 1);
const levelBefore = (w: Wave, t: number) => w.first ^ (countTo(w.edges, t, false) & 1);
// The level after edge j; the j of the first edge to `level` at t or later (edges.length: none).
const after = (w: Wave, j: number) => w.first ^ ((j + 1) & 1);
function edgeTo(w: Wave, level: number, t: number) {
  const j = countTo(w.edges, t, false);
  return j >= w.edges.length || after(w, j) === level ? j : j + 1;
}

// ---------------------------------------------------------------- UART
export type UartSetup = { baud: number; bits: number; parity: 'none' | 'even' | 'odd'; idleLow: boolean };
type Char = { t: number; end: number; next: number; v: number; bad: '' | 'framing' | 'parity'; brk: boolean };

// The character whose start bit begins at t: sampled in the middle of each bit. next: where the next may begin.
function charAt(w: Wave, t: number, tb: number, o: Omit<UartSetup, 'baud'>): Char {
  const bit = (i: number) => levelAt(w, t + (i + 0.5) * tb) ^ (o.idleLow ? 1 : 0);
  let v = 0, ones = 0;
  for (let i = 0; i < o.bits; i++) if (bit(1 + i)) { v += 2 ** i; ones++; }
  const par = o.parity === 'none' ? 0 : 1, p = par && bit(1 + o.bits), stop = 1 + o.bits + par, framed = !!bit(stop);
  const parityOk = !par || (ones + p) % 2 === (o.parity === 'odd' ? 1 : 0);
  return { t, end: t + (stop + 1) * tb, next: t + (stop + 0.5) * tb, v, bad: !framed ? 'framing' : parityOk ? '' : 'parity', brk: !framed && !v && !p };
}

// The characters from `from` on. A character running past the record's end is left out.
function chars(w: Wave, from: number, tb: number, o: Omit<UartSetup, 'baud'>, max = Infinity): Char[] {
  const active = o.idleLow ? 1 : 0, out: Char[] = [];
  for (let at = from; out.length < max;) {
    const j = edgeTo(w, active, at), t = w.edges[j];
    if (t === undefined) break;
    if (levelAt(w, t + tb / 2) !== active) { at = w.edges[j + 1] ?? Infinity; continue; } // a glitch, not a start bit
    const c = charAt(w, t, tb, o);
    if (c.next > w.end) break;
    out.push(c);
    at = c.bad === 'framing' ? Math.max(c.next, w.edges[edgeTo(w, 1 - active, c.next)] ?? Infinity) : c.next; // back to idle first
  }
  return out;
}

// Where to begin in a record that may start inside a character: after an idle line of a character's length, else the
// first of the opening edges from which the next characters are all well formed (the fewest errors when none is).
function uartStart(w: Wave, tb: number, o: Omit<UartSetup, 'baud'>) {
  const active = o.idleLow ? 1 : 0, len = (o.bits + 2) * tb;
  let best = { t: w.t0, errors: Infinity };
  for (let n = 0, j = edgeTo(w, active, w.t0); n < 12 && j < w.edges.length; n++, j += 2) {
    const t = w.edges[j];
    if (t - (w.edges[j - 1] ?? w.t0) >= len) return best.errors ? t : best.t;
    const errors = chars(w, t, tb, o, 10).filter((c) => c.bad).length;
    if (errors < best.errors) best = { t, errors };
  }
  return best.t;
}

const UART_ROW = 16; // characters a table row at most
export function uart(w: Wave, o: UartSetup): Decoded {
  const tb = 1 / o.baud, list = chars(w, uartStart(w, tb, o), tb, o), digits = o.bits > 8 ? 3 : 2;
  const words = list.map((c): BusWord => ({ t: c.t, end: c.end, text: c.brk ? 'BRK' : hex(c.v, digits), kind: c.bad ? 'bad' : 'data' }));
  // A row ends at a pause of two characters, after a line feed, or when full.
  const rows: BusRow[] = [];
  let run: Char[] = [];
  const close = () => {
    if (run.length) rows.push(busRow(run[0].t, '', run.map((c) => c.v), run.find((c) => c.bad)?.bad ?? '', digits, ascii(run.map((c) => c.v))));
    run = [];
  };
  for (const c of list) {
    const last = run.at(-1);
    if (last && (run.length >= UART_ROW || last.v === 10 || c.t - last.end > 2 * (c.end - c.t))) close();
    run.push(c);
  }
  close();
  return { words, rows };
}

// ---------------------------------------------------------------- LIN
// sum: the checksum of LIN 1.x (the data alone), of 2.x (with the ID), or either.
export type LinSetup = { baud: number; sum: '1' | '2' | 'any'; idleLow: boolean };
const sumOf = (bytes: number[]) => 255 - bytes.reduce((s, b) => { const x = s + b; return x > 255 ? x - 255 : x; }, 0);
const bitOf = (v: number, k: number) => (v >> k) & 1;
const linPid = (id: number) =>
  id | ((bitOf(id, 0) ^ bitOf(id, 1) ^ bitOf(id, 2) ^ bitOf(id, 4)) << 6) | ((1 ^ bitOf(id, 1) ^ bitOf(id, 3) ^ bitOf(id, 4) ^ bitOf(id, 5)) << 7);
function sumFits(sum: LinSetup['sum'], pid: number, data: number[], got: number) {
  const plain = sumOf(data) === got, withId = sumOf([pid, ...data]) === got;
  if ((pid & 63) >= 60) return plain; // the diagnostic frames: always the first kind
  return sum === '1' ? plain : sum === '2' ? withId : plain || withId;
}

const LIN_GAP = 40; // bit times without a byte that end a frame (the longest answer allowed leaves less)
export function lin(w: Wave, o: LinSetup): Decoded {
  const out: Decoded = { words: [], rows: [] }, tb = 1 / o.baud, active = o.idleLow ? 1 : 0;
  const breaks: { t: number; end: number }[] = []; // the line held for more than a character
  for (let j = edgeTo(w, active, w.t0); j + 1 < w.edges.length; j += 2) if (w.edges[j + 1] - w.edges[j] > 10.5 * tb) breaks.push({ t: w.edges[j], end: w.edges[j + 1] });
  breaks.forEach((b, i) => linFrame(w, o, b, breaks[i + 1]?.t ?? Infinity, out));
  return out;
}

// The frame after a break, to the next one (`until`): its sync byte, ID and what follows before a long pause.
function linFrame(w: Wave, o: LinSetup, brk: { t: number; end: number }, until: number, out: Decoded) {
  const setup = { bits: 8, parity: 'none', idleLow: o.idleLow } as const, tb = linBit(w, o, brk.end);
  out.words.push({ t: brk.t, end: brk.end, text: 'BRK', kind: 'mark' });
  const [sync, pid, ...rest] = chars(w, brk.end, tb, setup, 11).filter((c) => c.t < until);
  if (!sync || !pid) return;
  const gap = rest.findIndex((c, k) => c.t - (rest[k - 1] ?? pid).end > LIN_GAP * tb), body = gap < 0 ? rest : rest.slice(0, gap);
  const { id, synced, idOk } = linHead(sync, pid, out);
  const got = body.map((c) => c.v), sumOk = got.length > 1 && sumFits(o.sum, pid.v, got.slice(0, -1), got.at(-1)!);
  // The record ending inside the frame says nothing about it, unless its checksum already fits and nothing followed.
  const quiet = (Math.min(until, w.end) - (body.at(-1) ?? pid).end) / tb;
  const whole = quiet > LIN_GAP || until < Infinity || body.length === 9 || (sumOk && quiet > 12);
  linBody(whole ? body.slice(0, -1) : body, whole ? body.at(-1) : undefined, sumOk, out);
  out.rows.push(busRow(brk.t, hex(id), whole ? got.slice(0, -1) : got, linBad(synced, idOk, body, sumOk, whole), 2, ''));
}

// The sync byte 55 gives the sender's own bit time: its five falling edges span 8 bits. The nominal one when it is far off.
function linBit(w: Wave, o: LinSetup, from: number) {
  const j = edgeTo(w, o.idleLow ? 1 : 0, from), eight = (w.edges[j + 8] ?? Infinity) - w.edges[j];
  return Math.abs(eight * o.baud - 8) < 1.2 ? eight / 8 : 1 / o.baud;
}

function linHead(sync: Char, pid: Char, out: Decoded) {
  const id = pid.v & 63, synced = sync.v === 0x55 && !sync.bad, idOk = linPid(id) === pid.v && !pid.bad;
  out.words.push({ t: sync.t, end: sync.end, text: synced ? 'S' : hex(sync.v), kind: synced ? 'mark' : 'bad' }, { t: pid.t, end: pid.end, text: `ID ${hex(id)}`, kind: idOk ? 'addr' : 'bad' });
  return { id, synced, idOk };
}

function linBody(data: Char[], sum: Char | undefined, sumOk: boolean, out: Decoded) {
  for (const c of data) out.words.push({ t: c.t, end: c.end, text: hex(c.v), kind: c.bad ? 'bad' : 'data' });
  if (sum) out.words.push({ t: sum.t, end: sum.end, text: `CS ${hex(sum.v)}`, kind: sum.bad || !sumOk ? 'bad' : 'mark' });
}

function linBad(synced: boolean, idOk: boolean, body: Char[], sumOk: boolean, whole: boolean): BadRow {
  if (!synced) return 'sync';
  if (!idOk) return 'parity';
  if (body.some((c) => c.bad)) return 'framing';
  if (!whole) return 'partial';
  return !body.length ? 'noResponse' : sumOk ? '' : 'checksum';
}

// ---------------------------------------------------------------- CAN (2.0 A / B)
// high: the dominant level is the high one (CAN H, or H − L); low on CAN L and at a transceiver's TX and RX.
export type CanSetup = { baud: number; sample: number; high: boolean };
type Bits = { v: number; t: number; end: number };
class CanEnd {
  bad: BadRow; t: number;
  constructor(bad: BadRow, t: number) { this.bad = bad; this.t = t; }
}

// Bits from a start of frame on, the clock set again at each edge to dominant; the stuffed bits taken out.
function canBits(w: Wave, sof: number, o: CanSetup) {
  const tb = 1 / o.baud, dominant = o.high ? 1 : 0;
  let anchor = sof, k = 0, same = 0, last = -1, crc = 0;
  const raw = () => {
    const t = anchor + k * tb, e = w.edges[edgeTo(w, dominant, t - tb / 2)];
    if (k && e < t + tb / 2) { anchor = e; k = 0; }
    const at = anchor + k * tb, sampled = at + (o.sample / 100) * tb;
    if (sampled > w.end) throw new CanEnd('partial', at);
    k++;
    return { v: levelAt(w, sampled) === dominant ? 0 : 1, t: at, end: at + tb };
  };
  const skipStuffed = () => {
    if (same < 5) return;
    const s = raw();
    if (s.v === last) throw new CanEnd('stuff', s.t);
    last = s.v; same = 1;
  };
  const read = (n: number, checked = true): Bits => {
    let v = 0, t = NaN, end = NaN;
    for (let i = 0; i < n; i++) {
      skipStuffed();
      const b = raw();
      if (!i) t = b.t;
      end = b.end;
      v = v * 2 + b.v;
      same = b.v === last ? same + 1 : 1; last = b.v;
      if (checked) crc = ((crc << 1) ^ (((crc >> 14) & 1) ^ b.v ? 0x4599 : 0)) & 0x7fff;
    }
    return { v, t, end };
  };
  return { read, raw, skipStuffed, crc: () => crc };
}

const CAN_IDLE = 9.5; // recessive bit times before a start of frame (11 on the bus: the end of the frame before and the pause)
export function can(w: Wave, o: CanSetup): Decoded {
  const out: Decoded = { words: [], rows: [] }, tb = 1 / o.baud, dominant = o.high ? 1 : 0;
  for (let j = edgeTo(w, dominant, w.t0); j < w.edges.length; j += 2) {
    if (w.edges[j] - (w.edges[j - 1] ?? w.t0) >= CAN_IDLE * tb) canFrame(w, w.edges[j], o, out);
  }
  return out;
}

type CanBits = ReturnType<typeof canBits>;
type Put = (x: Pick<Bits, 't' | 'end'>, text: string, kind: BusWord['kind']) => void;

function canFrame(w: Wave, sof: number, o: CanSetup, out: Decoded) {
  const b = canBits(w, sof, o), put: Put = (x, text, kind) => out.words.push({ t: x.t, end: x.end, text, kind }), msg = { id: '', data: [] as number[] };
  let bad: BadRow;
  try {
    bad = canBody(b, put, msg, canHead(b, put, msg));
  } catch (e) {
    if (!(e instanceof CanEnd)) throw e;
    bad = e.bad;
    if (bad !== 'partial') put({ t: e.t, end: e.t + 6 / o.baud }, bad === 'fd' ? 'FD' : '!', 'bad');
  }
  if (msg.id) out.rows.push(busRow(sof, msg.id, msg.data, bad, 2, '')); // cut off before its ID: nothing to list
}

// The start and the ID, 11 or 29 bits; whether it only asks for data (a remote frame: no data in it).
function canHead(b: CanBits, put: Put, msg: { id: string }) {
  b.read(1);
  const base = b.read(11), rtr = b.read(1), more = b.read(1).v ? b.read(18) : null;
  const remote = !!(more ? b.read(1) : rtr).v, fd = b.read(1).v;
  if (more) b.read(1);
  msg.id = `${more ? hex(base.v * 2 ** 18 + more.v, 8) : hex(base.v, 3)}${remote ? ' R' : ''}`;
  put({ t: base.t, end: (more ?? base).end }, `ID ${msg.id}`, 'addr');
  if (fd) throw new CanEnd('fd', (more ?? base).end);
  return remote;
}

function canBody(b: CanBits, put: Put, msg: { data: number[] }, remote: boolean): BadRow {
  const dlc = b.read(4), n = remote ? 0 : Math.min(8, dlc.v);
  put(dlc, String(dlc.v), 'mark');
  for (let i = 0; i < n; i++) { const x = b.read(8); msg.data.push(x.v); put(x, hex(x.v), 'data'); }
  const want = b.crc(), crc = b.read(15, false), ok = crc.v === want;
  b.skipStuffed();
  put(crc, `CRC ${hex(crc.v, 4)}`, ok ? 'mark' : 'bad');
  b.raw(); // the CRC's delimiter
  const ack = b.raw();
  put(ack, ack.v ? 'N' : 'A', ack.v ? 'bad' : 'mark');
  return !ok ? 'crc' : ack.v ? 'noAck' : '';
}

// ---------------------------------------------------------------- I2C
// Changes of both lines in time order; at the same time (one logic sample) the clock's fall comes first and its rise
// last, so data changing with it counts as changed while the clock was low.
type I2cState = { bits: number; n: number; from: number; hi: number; msg: { t: number; id: string; data: number[]; bad: BadRow; read: boolean } | null; addr: boolean; rise: number };
export function i2c(scl: Wave, sda: Wave): Decoded {
  const out: Decoded = { words: [], rows: [] };
  const events = [
    ...scl.edges.map((t, j) => ({ t, clock: true, v: after(scl, j) })), ...sda.edges.map((t, j) => ({ t, clock: false, v: after(sda, j) })),
  ].sort((a, b) => a.t - b.t || order(a) - order(b));
  const s: I2cState = { bits: 0, n: 0, from: NaN, hi: -1, msg: null, addr: false, rise: NaN };
  let clock = scl.first, data = sda.first;
  for (const e of events) {
    if (e.clock) {
      clock = e.v;
      if (e.v) i2cBit(s, data, e.t, out); else i2cFall(s, e.t, out);
    } else {
      data = e.v;
      if (clock) i2cMark(s, e.v ? 'P' : 'S', e.t, out);
    }
  }
  i2cClose(s, out, true);
  return out;
}
const order = (e: { clock: boolean; v: number }) => (!e.clock ? 1 : e.v ? 2 : 0);

function i2cClose(s: I2cState, out: Decoded, cut = false) {
  if (s.msg) out.rows.push(busRow(s.msg.t, s.msg.id, s.msg.data, s.msg.bad || (cut ? 'partial' : '')));
  s.msg = null;
}

// A start (again) or a stop: the line changed while the clock was high.
function i2cMark(s: I2cState, what: 'S' | 'P', t: number, out: Decoded) {
  const again = !!s.msg;
  if (what === 'P' && !again) return;
  i2cClose(s, out);
  out.words.push({ t, end: t, text: what === 'S' && again ? 'Sr' : what, kind: 'mark' });
  if (what === 'S') s.msg = { t, id: '', data: [], bad: '', read: false };
  Object.assign(s, { bits: 0, n: 0, hi: -1, addr: what === 'S' });
}

function i2cBit(s: I2cState, v: number, t: number, out: Decoded) {
  if (!s.msg) return;
  if (!s.n) { s.from = t; s.bits = 0; }
  s.rise = t;
  if (s.n++ < 8) { s.bits = s.bits * 2 + v; return; }
  out.words.push({ t, end: t, text: v ? 'N' : 'A', kind: v ? 'bad' : 'mark' });
  if (v && !s.msg.data.length) s.msg.bad = 'noAck';
  else if (v && !s.msg.read) s.msg.bad = 'nack'; // a read's last byte is not acknowledged: as it should be
}

// The clock's fall after the eighth bit ends the byte, after the ninth its acknowledge.
function i2cFall(s: I2cState, t: number, out: Decoded) {
  if (!s.msg) return;
  if (s.n === 8) out.words.push({ t: s.from, end: t, ...i2cByte(s, s.msg, s.bits) });
  if (s.n > 8) { out.words.at(-1)!.end = t; s.n = 0; }
}

// The first byte: 7 bits of address and the direction, or the top of a 10-bit one, whose rest follows on a write.
function i2cByte(s: I2cState, msg: NonNullable<I2cState['msg']>, v: number): Pick<BusWord, 'text' | 'kind'> {
  const first = s.addr;
  if (first) {
    s.addr = false;
    msg.read = !!(v & 1);
    const ten = (v & 0xf8) === 0xf0;
    if (ten && !msg.read) { s.hi = (v >> 1) & 3; return { text: '10b', kind: 'addr' }; }
    msg.id = `${msg.read ? 'R' : 'W'} ${ten ? `${(v >> 1) & 3}··` : hex(v >> 1)}`;
    return { text: msg.id, kind: 'addr' };
  }
  if (s.hi >= 0) { msg.id = `W ${hex(s.hi * 256 + v, 3)}`; s.hi = -1; return { text: msg.id, kind: 'addr' }; }
  msg.data.push(v);
  return { text: hex(v), kind: 'data' };
}

// ---------------------------------------------------------------- SPI
// Words while the select is active (cs with csHigh its active level), or without one split where the clock rests longer
// than `idle` (s). A record starting inside a selection (or a burst) is read from the next one on.
export type SpiSetup = { bits: number; msb: boolean; rising: boolean; csHigh: boolean; idle: number };
export function spi(clk: Wave, data: Wave, cs: Wave | null, o: SpiSetup): Decoded {
  const out: Decoded = { words: [], rows: [] }, ticks = clk.edges.filter((_, j) => after(clk, j) === (o.rising ? 1 : 0));
  for (const b of cs ? selections(cs, ticks, o.csHigh ? 1 : 0) : bursts(clk, ticks, o.idle)) spiWords(b, data, o, out);
  return out;
}

type Burst = { ticks: number[]; cut: boolean }; // cut: the record ends inside it
function selections(cs: Wave, ticks: number[], active: number): Burst[] {
  const out: Burst[] = [];
  for (let j = edgeTo(cs, active, cs.t0); j < cs.edges.length; j += 2) {
    const end = cs.edges[j + 1], a = countTo(ticks, cs.edges[j]), b = end === undefined ? ticks.length : countTo(ticks, end);
    if (b > a) out.push({ ticks: ticks.slice(a, b), cut: end === undefined });
  }
  return out;
}

function bursts(clk: Wave, ticks: number[], idle: number): Burst[] {
  const out: Burst[] = [];
  ticks.forEach((t, i) => {
    if (t - (ticks[i - 1] ?? clk.t0) > idle) out.push({ ticks: [t], cut: false });
    else out.at(-1)?.ticks.push(t);
  });
  const last = out.at(-1);
  if (last && clk.end - last.ticks.at(-1)! <= idle) last.cut = true;
  return out;
}

function spiWords({ ticks, cut }: Burst, data: Wave, o: SpiSetup, out: Decoded) {
  const got: number[] = [], digits = Math.ceil(o.bits / 4), left = ticks.length % o.bits;
  for (let i = 0; i + o.bits <= ticks.length; i += o.bits) {
    let v = 0;
    for (let k = 0; k < o.bits; k++) if (levelBefore(data, ticks[i + k])) v += 2 ** (o.msb ? o.bits - 1 - k : k);
    got.push(v);
    out.words.push({ t: ticks[i], end: ticks[i + o.bits - 1], text: hex(v, digits), kind: 'data' });
  }
  if (left && !cut) out.words.push({ t: ticks[ticks.length - left], end: ticks.at(-1)!, text: '?', kind: 'bad' });
  out.rows.push(busRow(ticks[0], '', got, left || cut ? 'partial' : '', digits));
}
