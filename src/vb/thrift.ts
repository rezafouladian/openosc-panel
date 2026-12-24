// Apache Thrift strict binary protocol, as the VirtualBench daemon speaks it (nilciDaemon on TCP 9090, or the USB HID
// stream), driven by the generated schema (./schema.ts). Pure: no I/O.
//   call:  i32 0x80010001 · string method · i32 seq · args struct
//   reply: i32 0x80010002 (0x80010003: TApplicationException) · string method · i32 seq · result struct
// A result struct holds the return value in field 0, or LCI_Exception {1: i32 code, 2: string json} in field 1.
import { ENUMS, METHODS, STRUCTS, type Field, type Method } from './schema';

const enc = new TextEncoder();
const dec = new TextDecoder();

const BASE: Record<string, number> = { bool: 2, byte: 3, double: 4, i16: 6, i32: 8, i64: 10, string: 11, binary: 11 };
const STRUCT = 12, MAP = 13, SET = 14, LIST = 15;
const VERSION = 0x80010000;
const CALL = 1, REPLY = 2, EXCEPTION = 3, ONEWAY = 4;

const listOf = (type: string) => type.match(/^list<(\w+)>$/)?.[1];

function wireType(type: string): number {
  if (listOf(type)) return LIST;
  if (type in BASE) return BASE[type];
  if (type in STRUCTS) return STRUCT;
  if (type in ENUMS) return BASE.i32;
  throw new Error(`unknown Thrift type ${type}`);
}

// A value as the panel passes it: numbers, booleans, strings, bytes, arrays, objects for structs; an enum member may
// be its name ('Rising') or its number.
export type Value = number | boolean | string | Uint8Array | Value[] | { [name: string]: Value };

class Writer {
  private buf = new Uint8Array(256);
  private view = new DataView(this.buf.buffer);
  n = 0;
  private room(k: number) {
    if (this.n + k <= this.buf.length) return;
    const next = new Uint8Array(Math.max(this.buf.length * 2, this.n + k));
    next.set(this.buf);
    this.buf = next;
    this.view = new DataView(next.buffer);
  }
  u8(v: number) { this.room(1); this.view.setInt8(this.n, v); this.n += 1; }
  i16(v: number) { this.room(2); this.view.setInt16(this.n, v); this.n += 2; }
  i32(v: number) { this.room(4); this.view.setInt32(this.n, v | 0); this.n += 4; }
  u32(v: number) { this.room(4); this.view.setUint32(this.n, v >>> 0); this.n += 4; }
  i64(v: number) { this.room(8); this.view.setBigInt64(this.n, BigInt(Math.round(v))); this.n += 8; }
  f64(v: number) { this.room(8); this.view.setFloat64(this.n, v); this.n += 8; }
  bytes(b: Uint8Array) { this.i32(b.length); this.room(b.length); this.buf.set(b, this.n); this.n += b.length; }
  done() { return this.buf.slice(0, this.n); }
}

function enumValue(type: string, v: Value): number {
  if (typeof v === 'number') return v;
  const n = ENUMS[type][String(v)];
  if (n === undefined) throw new Error(`${String(v)} is not a ${type}`);
  return n;
}

function writeValue(w: Writer, type: string, v: Value) {
  const elem = listOf(type);
  if (elem) {
    const items = v as Value[];
    w.u8(wireType(elem));
    w.i32(items.length);
    for (const x of items) writeValue(w, elem, x);
    return;
  }
  if (type in ENUMS) return w.i32(enumValue(type, v));
  if (type in STRUCTS) return writeStruct(w, STRUCTS[type], v as Record<string, Value>);
  switch (type) {
    case 'bool': return w.u8(v ? 1 : 0);
    case 'byte': return w.u8(v as number);
    case 'i16': return w.i16(v as number);
    case 'i32': return w.i32(v as number);
    case 'i64': return w.i64(v as number);
    case 'double': return w.f64(v as number);
    case 'string': return w.bytes(enc.encode(String(v)));
    case 'binary': return w.bytes(v as Uint8Array);
  }
  throw new Error(`cannot write ${type}`);
}

// Fields in id order; a `<Name>IsSet` flag left out is true exactly when `<Name>` is given (the daemon applies
// only the settings whose flag is set).
function writeStruct(w: Writer, fields: readonly Field[], values: Record<string, Value>) {
  for (const [id, type, name] of fields) {
    const base = name.endsWith('IsSet') ? name.slice(0, -5) : null;
    const v = name in values ? values[name] : base !== null && fields.some((f) => f[2] === base) ? values[base] !== undefined : undefined;
    if (v === undefined) continue;
    w.u8(wireType(type));
    w.i16(id);
    writeValue(w, type, v);
  }
  w.u8(0);
}

export function encodeCall(method: Method, seq: number, args: Record<string, Value> = {}): Uint8Array {
  const spec = METHODS[method];
  const known = new Set<string>(spec.args.map((a) => a[2]));
  const stray = Object.keys(args).filter((k) => !known.has(k));
  if (stray.length) throw new Error(`${method}: unknown argument ${stray.join(', ')}`);
  const w = new Writer();
  w.u32(VERSION | (spec.oneway ? ONEWAY : CALL));
  w.bytes(enc.encode(method));
  w.i32(seq);
  writeStruct(w, spec.args, args);
  return w.done();
}

// ---------------------------------------------------------------- reading
// Thrown while a message is still arriving (the HID stream has no framing: messageEnd parses until it fits).
class Short extends Error {}

class Reader {
  private view: DataView;
  private buf: Uint8Array;
  at = 0;
  constructor(buf: Uint8Array) {
    this.buf = buf;
    this.view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  }
  private need(k: number) {
    if (this.at + k > this.buf.length) throw new Short('short');
    const at = this.at;
    this.at += k;
    return at;
  }
  u8() { return this.view.getInt8(this.need(1)); }
  i16() { return this.view.getInt16(this.need(2)); }
  i32() { return this.view.getInt32(this.need(4)); }
  u32() { return this.view.getUint32(this.need(4)); }
  i64() { return Number(this.view.getBigInt64(this.need(8))); }
  f64() { return this.view.getFloat64(this.need(8)); }
  bytes() {
    const n = this.i32();
    if (n < 0) throw new Error('negative length');
    const at = this.need(n);
    return this.buf.slice(at, at + n);
  }
  skip(n: number) { this.need(n); }
}

const FIXED: Record<number, number> = { 2: 1, 3: 1, 4: 8, 6: 2, 8: 4, 10: 8 };

// Skips one value of wire type t (no schema needed).
function skip(r: Reader, t: number) {
  if (t in FIXED) return r.skip(FIXED[t]);
  if (t === 11) return r.skip(r.i32());
  if (t === STRUCT) {
    for (let ft = r.u8(); ft; ft = r.u8()) { r.i16(); skip(r, ft); }
    return;
  }
  if (t === LIST || t === SET) {
    const et = r.u8(), n = r.i32();
    for (let i = 0; i < n; i++) skip(r, et);
    return;
  }
  if (t === MAP) {
    const kt = r.u8(), vt = r.u8(), n = r.i32();
    for (let i = 0; i < n; i++) { skip(r, kt); skip(r, vt); }
    return;
  }
  throw new Error(`bad Thrift wire type ${t}`);
}

// Reads a value of wire type t, typed by the schema `type` when it matches (unknown: by the wire type alone).
function readValue(r: Reader, t: number, type: string | undefined): Value {
  switch (t) {
    case 2: return r.u8() !== 0;
    case 3: return r.u8();
    case 4: return r.f64();
    case 6: return r.i16();
    case 8: return r.i32();
    case 10: return r.i64();
    case 11: { const b = r.bytes(); return type === 'binary' ? b : dec.decode(b); }
    case STRUCT: return readStruct(r, type ? STRUCTS[type] : undefined);
    case LIST: case SET: {
      const et = r.u8(), n = r.i32(), elem = type && listOf(type);
      const out: Value[] = [];
      for (let i = 0; i < n; i++) out.push(readValue(r, et, elem));
      return out;
    }
  }
  skip(r, t);
  return 0;
}

// Fields by name (an unknown field by `#<id>`).
function readStruct(r: Reader, fields: readonly Field[] | undefined): Record<string, Value> {
  const out: Record<string, Value> = {};
  for (let t = r.u8(); t; t = r.u8()) {
    const id = r.i16();
    const f = fields?.find((x) => x[0] === id);
    if (f && wireType(f[1]) !== t) throw new Error(`field ${f[2]}: wire type ${t}, expected ${f[1]}`);
    out[f ? f[2] : `#${id}`] = readValue(r, t, f?.[1]);
  }
  return out;
}

// Where the message starting at `buf[0]` ends, or -1 while it is incomplete.
export function messageEnd(buf: Uint8Array): number {
  const r = new Reader(buf);
  try {
    r.u32();
    r.skip(r.i32());
    r.i32();
    skip(r, STRUCT);
    return r.at;
  } catch (e) {
    if (e instanceof Short) return -1;
    throw e;
  }
}

// An LCI_Exception from the device: `code` (e.g. −375903 reserved) and its JSON description.
export class VbError extends Error {
  readonly method: string;
  readonly code: number;
  readonly json: string;
  constructor(method: string, code: number, json: string) {
    super(`${method.replace(/^LCI_/, '')}: error ${code}${describe(code)}`);
    this.method = method;
    this.code = code;
    this.json = json;
  }
}

// A range error's given / minimum / maximum (descr entries with usage 1, 2, 3), when it has them.
export function rangeOf(e: VbError): { given: number; min: number; max: number } | null {
  try {
    const d = (JSON.parse(e.json) as { descr?: { usage: number; data: unknown }[] }).descr ?? [];
    const at = (u: number) => d.find((x) => x.usage === u && typeof x.data === 'number')?.data as number | undefined;
    const [given, min, max] = [at(1), at(2), at(3)];
    return min !== undefined && max !== undefined ? { given: given ?? NaN, min, max } : null;
  } catch { return null; }
}

// The codes seen on a live VB-8034, meanings inferred from when they came.
const CODES: Record<number, string> = {
  [-375903]: 'instrument in use by another program',
  [-375902]: 'value not valid in this configuration',
  [-375961]: 'value out of range',
  [-375905]: 'invalid value',
  [-375906]: 'session closed',
  [-375951]: 'not the controlling program',
  [-375973]: 'configuration changed',
  [-375992]: 'the amplitude and offset together go past ±12 V',
  [-375945]: 'outputs are off',
  [-375958]: 'no scope channel is on',
  [-375948]: 'low-level access is off',
  [-375988]: 'the I2C lines stay low: no pull-ups, or a device holds them',
  [-375989]: 'no acknowledge from the I2C device',
  [-375915]: 'reserved by another program', // NI's app calls it Reservation Failure
};
const describe = (code: number) => (CODES[code] ? ` (${CODES[code]})` : '');

// The return value of `method` from its reply message; throws VbError (the device refused) or Error (malformed).
// A reply's sequence number (the call's, echoed).
export function replySeq(msg: Uint8Array): number {
  const r = new Reader(msg);
  r.u32();
  r.bytes();
  return r.i32();
}

export function decodeReply(method: Method, msg: Uint8Array): Value | undefined {
  const r = new Reader(msg);
  const kind = r.u32();
  const name = dec.decode(r.bytes());
  r.i32(); // seq: the daemon echoes it; replies come in call order on a connection
  if (name !== method) throw new Error(`reply to ${name}, expected ${method}`);
  if ((kind & 0xff) === EXCEPTION) {
    const x = readStruct(r, [[1, 'string', 'message'], [2, 'i32', 'type']]);
    throw new Error(`${method}: ${String(x.message ?? 'application error')}`);
  }
  if ((kind & 0xff) !== REPLY) throw new Error(`${method}: unexpected message type ${kind & 0xff}`);
  const ret = METHODS[method].ret;
  const fields: Field[] = [[1, 'LCI_Exception', 'e'], ...(ret === 'void' ? [] : [[0, ret, 'success'] as Field])];
  const result = readStruct(r, fields);
  if (result.e) {
    const e = result.e as { code?: number; json?: string };
    throw new VbError(method, e.code ?? 0, e.json ?? '');
  }
  return result.success;
}

// ---------------------------------------------------------------- the daemon's side (the simulator: scripts/vb-fake.mts)
export function decodeCall(msg: Uint8Array): { method: Method; seq: number; args: Record<string, Value> } {
  const r = new Reader(msg);
  r.u32();
  const method = dec.decode(r.bytes()) as Method;
  const seq = r.i32();
  if (!(method in METHODS)) throw new Error(`unknown method ${method}`);
  return { method, seq, args: readStruct(r, METHODS[method].args) };
}

// A reply carrying `value`, or the LCI_Exception `error`.
export function encodeReply(method: Method, seq: number, value: Value | undefined, error?: { code: number; json: string }): Uint8Array {
  const w = new Writer();
  w.u32(VERSION | REPLY);
  w.bytes(enc.encode(method));
  w.i32(seq);
  const ret = METHODS[method].ret;
  if (error) writeStruct(w, [[1, 'LCI_Exception', 'e']], { e: error });
  else writeStruct(w, ret === 'void' || value === undefined ? [] : [[0, ret, 'success']], { success: value as Value });
  return w.done();
}
