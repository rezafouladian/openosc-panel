// Decoder test patterns as AWG tables: two line levels with exact bit timing. Each builder gives line levels
// (1 high, 0 low) per protocol unit and the units' rate; `patternTable` holds each unit for a whole number of
// points, so the AWG rate is a whole multiple of it. Timings: OpenOSC src/decode/protocols (sbus.cpp, ir.hpp).
import type { ArbLimits } from './arb';
import { t } from './i18n';

type Parity = 'NONE' | 'EVEN' | 'ODD';
export type IrFormat = 'NEC' | 'RC5' | 'RC6';
type PatternKind = 'uart' | 'sbus' | 'ir';
export type Pattern = { kind: PatternKind; text: string; baud: number; par: Parity; stop: 1 | 2; idleLow: boolean; ir: IrFormat; addr: number; cmd: number };
export const PATTERN_DEFAULT: Pattern = { kind: 'uart', text: 'Hello', baud: 9600, par: 'NONE', stop: 1, idleLow: false, ir: 'NEC', addr: 0, cmd: 0x45 };
export const UART_BAUDS = [1200, 2400, 4800, 9600, 19_200, 38_400, 57_600, 115_200, 187_500];
export const TEXT_MAX = 900; // characters: at 1200 baud still over the 0.1 Hz where the Tektronix's generator starts
const UART_MAX_PER_BIT = 16; // more points a bit add nothing the scope can see
const SBUS = { baud: 100_000, period: 700 }; // 7 ms at one point a bit
export const IR_LABEL: Record<IrFormat, string> = { NEC: 'NEC', RC5: 'RC-5', RC6: 'RC-6' };
export const IR_MAX: Record<IrFormat, { addr: number; cmd: number }> = { NEC: { addr: 255, cmd: 255 }, RC5: { addr: 31, cmd: 127 }, RC6: { addr: 255, cmd: 255 } };
// One point a unit: NEC 562.5 µs (1778 S/s, 0.02 % off), RC-5 half bit 889 µs, RC-6 unit 444 µs; period in units.
const IR = { NEC: { rate: 1778, period: 192 }, RC5: { rate: 1125, period: 128 }, RC6: { rate: 2252, period: 240 } } as const;

// Printable ASCII as typed, `\xNN` for any byte.
export function parseBytes(text: string): { bytes: number[] } | { error: string } {
  const bad = /[^ -~]/u.exec(text);
  if (bad) return { error: t('"{char}" is not printable ASCII: type its byte as \\xNN', { char: bad[0] }) };
  return { bytes: Array.from(text.matchAll(/\\x([0-9a-f]{2})|./gi), ([c, hex]) => (hex ? parseInt(hex, 16) : c.charCodeAt(0))) };
}

// Mark = 1: start 0, 8 data bits LSB first, parity, stop bits.
function uartChar(b: number, par: Parity, stop: 1 | 2) {
  const bits = [0, ...Array.from({ length: 8 }, (_, k) => (b >> k) & 1)];
  if (par !== 'NONE') bits.push(bits.reduce((a, x) => a ^ x, par === 'ODD' ? 1 : 0));
  return [...bits, ...Array<number>(stop).fill(1)];
}
// The characters back to back, then two characters' time idle.
function uartLevels(bytes: number[], par: Parity, stop: 1 | 2, idleLow: boolean) {
  const bits = bytes.flatMap((b) => uartChar(b, par, stop));
  const idle = 2 * uartChar(0, par, stop).length;
  return [...bits, ...Array<number>(idle).fill(1)].map((m) => (idleLow ? 1 - m : m));
}

// Channel n of 16 on a fixed ramp, 172 (ch1) … 1811 (ch16).
const sbusRamp = (n: number) => 172 + Math.round(((n - 1) * 1639) / 15);
export function sbusBytes() {
  const out = new Array<number>(25).fill(0);
  out[0] = 0x0f; // flags (23) and end (24) stay 0
  for (let c = 0; c < 16; c++) for (let k = 0; k < 11; k++) {
    const bit = c * 11 + k;
    if ((sbusRamp(c + 1) >> k) & 1) out[1 + (bit >> 3)] |= 1 << (bit & 7);
  }
  return out;
}
// 8E2, inverted (idle low), then idle to the period.
const sbusLevels = () => {
  const bits = sbusBytes().flatMap((b) => uartChar(b, 'EVEN', 2));
  return [...bits, ...Array<number>(SBUS.period - bits.length).fill(1)].map((m) => 1 - m);
};

// Receiver output: idle high, low (0) during a burst. Each [level, units] run.
const runs = (r: [number, number][]) => r.flatMap(([lv, n]) => Array<number>(n).fill(lv));
const msbFirst = (v: number, n: number) => Array.from({ length: n }, (_, k) => (v >> (n - 1 - k)) & 1);
export function irLevels(f: IrFormat, addr: number, cmd: number) {
  let body: number[];
  if (f === 'NEC') {
    // 9 ms leader, 4.5 ms space; each bit a 562.5 µs burst then 1 (0) or 3 (1) units of space; a tail burst.
    const bits = [addr, ~addr & 255, cmd, ~cmd & 255].flatMap((b) => Array.from({ length: 8 }, (_, k) => (b >> k) & 1));
    body = runs([[0, 16], [1, 8], ...bits.flatMap((b): [number, number][] => [[0, 1], [1, b ? 3 : 1]]), [0, 1]]);
  } else if (f === 'RC5') {
    // Half bits: a 1 is space then burst, a 0 burst then space. S1, S2 (inverted command bit 6), toggle 0.
    const bits = [1, cmd & 64 ? 0 : 1, 0, ...msbFirst(addr, 5), ...msbFirst(cmd & 63, 6)];
    body = bits.flatMap((b) => (b ? [1, 0] : [0, 1]));
  } else {
    // Units: leader 6 burst + 2 space; a 1 burst then space, a 0 space then burst; start 1, mode 000, toggle 0 (double).
    const bit = (b: number) => (b ? [0, 1] : [1, 0]);
    body = [...runs([[0, 6], [1, 2]]), ...bit(1), ...[0, 0, 0].flatMap(bit), 1, 1, 0, 0, ...[...msbFirst(addr, 8), ...msbFirst(cmd, 8)].flatMap(bit)];
  }
  return [...body, ...Array<number>(IR[f].period - body.length).fill(1)];
}

// Each unit held for the most points (up to `maxPer`) that fit the table and the rate. Codes: low/high line levels.
// Only the point count can refuse: the fastest unit rate (187.5 kbaud × 16) and the shortest table (30 points) sit
// inside every model's limits.
function fitTable(levels: number[], unitRate: number, maxPer: number, lim: ArbLimits, low: number, high: number) {
  const per = Math.min(maxPer, Math.floor(lim.maxPts / levels.length), Math.floor(lim.maxRate / unitRate));
  if (per < 1) return { error: t('It needs {n} points: this meter takes up to {max}', { n: levels.length, max: lim.maxPts }) };
  return { codes: Uint16Array.from(levels.flatMap((lv) => Array<number>(per).fill(lv ? high : low))), rate: unitRate * per };
}

export function patternTable(p: Pattern, lim: ArbLimits, low: number, high: number): { codes: Uint16Array; rate: number } | { error: string } {
  if (p.kind === 'sbus') return fitTable(sbusLevels(), SBUS.baud, 1, lim, low, high);
  if (p.kind === 'ir') return fitTable(irLevels(p.ir, p.addr, p.cmd), IR[p.ir].rate, 1, lim, low, high);
  const b = parseBytes(p.text);
  return 'error' in b ? b : fitTable(uartLevels(b.bytes, p.par, p.stop, p.idleLow), p.baud, UART_MAX_PER_BIT, lim, low, high);
}

// The decoder settings that read the pattern (the panel never sets them).
export function patternNote(p: Pattern) {
  const set = p.kind === 'sbus' ? 'SBUS' : p.kind === 'ir' ? `IR (${IR_LABEL[p.ir]})` : `UART, ${p.baud}, 8${p.par[0]}${p.stop}`;
  const low = p.kind === 'sbus' || (p.kind === 'uart' && p.idleLow);
  return t("Decoder: {settings}, on the channel the output goes to. Set the channel's threshold between the two levels.", { settings: `${set}, ${low ? t('Idle low') : t('Idle high')}` });
}
