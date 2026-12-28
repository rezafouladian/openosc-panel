// Serial bus traffic as bits and level changes, for the checks and the simulator: written apart from src/decode.ts's
// decoders, so that each checks the other.
import type { Wave } from '../src/decode.ts';

// Bits of `tb` seconds each from t = 0, the line at `idle` before and after them.
export function bitsWave(bits: number[], tb: number, o: { t0: number; end: number; idle?: number; flip?: boolean }): Wave {
  const idle = o.idle ?? 1, turn = o.flip ? 1 : 0, edges: number[] = [];
  let last = idle;
  [...bits, idle].forEach((b, i) => { if (b !== last) { edges.push(i * tb); last = b; } });
  return cut({ t0: -Infinity, end: Infinity, first: idle ^ turn, edges }, o.t0, o.end);
}
// The part from t0 to end.
export function cut(w: Wave, t0: number, end: number): Wave {
  const before = w.edges.filter((t) => t <= t0).length;
  return { t0, end, first: w.first ^ (before & 1), edges: w.edges.filter((t) => t > t0 && t < end) };
}
const levelOf = (w: Wave, t: number) => w.first ^ (w.edges.filter((e) => e <= t).length & 1);

// What a simulator plays in place of its own signals: levels of the sources given (0–3 the channels, 4 + k line k), from
// `from` on and repeated every `every` s.
export type Played = { every: number; from: number; waves: Record<number, Wave> };
export const VOLTS = 3.3; // of a channel's high level
export function playedAt(p: Played | null, k: number, t: number): number | undefined {
  const w = p?.waves[k];
  return p && w ? levelOf(w, p.from + ((((t - p.from) % p.every) + p.every) % p.every)) : undefined;
}

const ones = (n: number) => Array<number>(n).fill(1), zeros = (n: number) => Array<number>(n).fill(0);
const lsb = (v: number, n: number) => Array.from({ length: n }, (_, i) => (v >> i) & 1);
const msb = (v: number, n: number) => lsb(v, n).reverse();

export const uartBits = (bytes: number[], { bits = 8, parity = 'none', gap = 0 } = {}) => bytes.flatMap((b) => {
  const d = lsb(b, bits), odd = d.filter(Boolean).length % 2;
  return [0, ...d, ...(parity === 'none' ? [] : [parity === 'even' ? odd : 1 - odd]), 1, ...ones(gap)];
});

export function linChecksum(bytes: number[]) {
  let sum = bytes.reduce((a, b) => a + b, 0);
  while (sum > 255) sum = (sum & 255) + (sum >> 8);
  return sum ^ 255;
}
export function linPid(id: number) {
  const b = lsb(id, 6), p0 = (b[0] + b[1] + b[2] + b[4]) % 2, p1 = 1 - ((b[1] + b[3] + b[4] + b[5]) % 2);
  return id + 64 * p0 + 128 * p1;
}
export const linBits = (id: number, data: number[], checksum = linChecksum([linPid(id), ...data])) =>
  [...zeros(13), 1, ...uartBits([0x55, linPid(id)]), 1, 1, ...uartBits(data.length ? [...data, checksum] : [], { gap: 1 })];

// A CAN 2.0 frame, stuffed, with the 11 recessive bits after it. crc, ack: to spoil them.
export function canBits(id: number, data: number[], o: { ext?: boolean; remote?: boolean; badCrc?: boolean; noAck?: boolean; dlc?: number } = {}) {
  const rtr = o.remote ? 1 : 0, head = o.ext ? [...msb(id >>> 18, 11), 1, 1, ...msb(id & 0x3ffff, 18), rtr, 0, 0] : [...msb(id, 11), rtr, 0, 0];
  const body = [0, ...head, ...msb(o.dlc ?? data.length, 4), ...data.flatMap((b) => msb(b, 8))];
  // The remainder of the division by x¹⁵ + x¹⁴ + x¹⁰ + x⁸ + x⁷ + x⁴ + x³ + 1.
  const poly = [1, 1, 0, 0, 0, 1, 0, 1, 1, 0, 0, 1, 1, 0, 0, 1], rest = [...body, ...zeros(15)];
  for (let i = 0; i < body.length; i++) if (rest[i]) poly.forEach((p, k) => { rest[i + k] ^= p; });
  const crc = rest.slice(-15);
  if (o.badCrc) crc[14] ^= 1;
  const out: number[] = [];
  let run = 0;
  for (const b of [...body, ...crc]) {
    run = b === out.at(-1) ? run + 1 : 1;
    out.push(b);
    if (run === 5) { out.push(1 - b); run = 1; }
  }
  return [...out, 1, o.noAck ? 1 : 0, 1, ...ones(10)];
}

// Lines stepped together: a list of [levels, duration].
function steps(list: [number[], number][], first: number[], t0: number, end: number): Wave[] {
  return first.map((f, k) => {
    const edges: number[] = [];
    let t = 0, last = f;
    for (const [v, d] of list) { if (v[k] !== last) { edges.push(t); last = v[k]; } t += d; }
    return cut({ t0: -Infinity, end: Infinity, first: f, edges }, t0, end);
  });
}

// I2C messages, [SCL, SDA], a bit every tb: each [bytes with the address, how many the other side acknowledges]; `again`:
// a repeated start between them, not a stop.
export function i2cWaves(msgs: [number[], number][], tb: number, o: { t0: number; end: number; again?: boolean }): Wave[] {
  const q = tb / 4, out: [number[], number][] = [];
  const bit = (b: number) => out.push([[0, b], q], [[1, b], 2 * q], [[0, b], q]);
  msgs.forEach(([bytes, acks], i) => {
    out.push([[1, 1], q], [[1, 0], q], [[0, 0], q]);
    bytes.forEach((b, k) => { msb(b, 8).forEach(bit); bit(k < acks ? 0 : 1); });
    if (o.again && i < msgs.length - 1) out.push([[0, 1], q], [[1, 1], q]);
    else out.push([[0, 0], q], [[1, 0], q], [[1, 1], 4 * tb]);
  });
  return steps(out, [1, 1], o.t0, o.end);
}

// SPI, [clock, data, select], data set half a bit before the sampling edge; `frames`: words a selection.
export function spiWaves(frames: number[][], tb: number, o: { t0: number; end: number; bits?: number; msb?: boolean; rising?: boolean }): Wave[] {
  const rest = o.rising === false ? 1 : 0, act = 1 - rest, n = o.bits ?? 8, out: [number[], number][] = [];
  for (const words of frames) {
    out.push([[rest, 0, 0], tb]);
    for (const w of words) for (const b of o.msb === false ? lsb(w, n) : msb(w, n)) out.push([[rest, b, 0], tb / 2], [[act, b, 0], tb / 2]);
    out.push([[rest, 0, 0], tb], [[rest, 0, 1], 6 * tb]);
  }
  return steps(out, [rest, 0, 1], o.t0, o.end);
}
