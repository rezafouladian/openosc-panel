// Protocol decoding with the VirtualBench's own bus decoders (live VB-8034, 2026-12-15, on its own SPI and I2C
// instruments' traffic and a bit-banged I2C transfer): slots mso/bus0–7, each an SPI or I2C decoder over logic lines,
// which must be on (off, it decodes nothing). The decoded words come only from LCI_MSO_ZoomReadLogicAnalyzer, one
// BusSampleData blob a slot: [0][flag][compression][0][u32 n], then for
// compression 0 u32 stamp[n], u8 state[n], u32 data[n]. A stamp is a zoom sample in the window read; an entry holds
// until the next. A zoom sample keeps one entry (the last), so the panel reads at the record's own sample period.
// A parallel bus's blob is only its lines (compression 1: bit i's line at byte i): the panel builds its values from
// the capture's lines (parallelOf), and needs no zoom read for it.
import { logicBit, type BusMark, type BusWord } from '../lanes';
import type { SerialKind } from '../serialBus';
import { DIG_LINES, digName, parseLines, type VbLogic } from './model';
import { ENUMS } from './schema';

export const BUS_SLOTS = 4; // the panel's, of the device's 8
export type VbSpi = {
  kind: 'spi'; clk: number; data: number; cs: number; // lines
  framing: 'cs' | 'idle'; // words framed by the chip select, or by the clock idle longer than `idle` (s)
  csIdle: 'IdleHigh' | 'IdleLow'; edge: 'Rising' | 'Falling'; bits: number; order: 'MSBFirst' | 'LSBFirst'; idle: number;
};
export type VbI2c = { kind: 'i2c'; sda: number; scl: number };
// Lines in the device's list order; MSBFirst: the first is the most significant bit (live VB-8034: its blob lists the
// lines from bit 0, the list reversed for MSBFirst). Up to 32 D lines, or CLK lines alone (mixed: −375900).
// clk: the panel's own (the device's bus has none): a word at each clkEdge of that line instead of at each change. The
// device's state mode clocks the whole capture and takes only CLK0 / CLK1 (live: mso/d7 −375905), so it is not used.
type ClockEdge = 'Rising' | 'Falling' | 'Either';
export type VbParallel = { kind: 'par'; lines: number[]; order: 'MSBFirst' | 'LSBFirst'; clk: number | null; clkEdge: ClockEdge };
export type VbBus = VbSpi | VbI2c | VbParallel;
type VbBusKind = VbBus['kind'];
export type VbBuses = (VbBus | null)[]; // slot i: mso/bus<i>

// On the lines the VirtualBench's own SPI and I2C instruments drive (dig/0 SCLK, dig/1 MOSI, dig/3 CS; dig/6 SCL,
// dig/7 SDA) when they are wired to D0–D7. The idle time: past half a clock period, under the gap between words
// (live: 100 kHz SPI decoded at 20 µs and longer, nothing at 6–8 µs).
export const BUS_DEFAULTS: { spi: VbSpi; i2c: VbI2c; par: VbParallel } = {
  spi: { kind: 'spi', clk: 0, data: 1, cs: 3, framing: 'cs', csIdle: 'IdleHigh', edge: 'Rising', bits: 8, order: 'MSBFirst', idle: 20e-6 },
  i2c: { kind: 'i2c', sda: 7, scl: 6 },
  par: { kind: 'par', lines: [0, 1, 2, 3, 4, 5, 6, 7], order: 'LSBFirst', clk: null, clkEdge: 'Rising' }, // D0 bit 0 … D7 bit 7
};
export const PAR_LINES = 32;
export const SPI_BITS = { min: 4, max: 32 } as const;
// The SPI decoder takes a chip-select line in either framing (an empty one: −375902, live VB-8034).
export const busLines = (b: VbBus) => (b.kind === 'spi' ? [b.clk, b.data, b.cs] : b.kind === 'i2c' ? [b.sda, b.scl] : b.clk === null ? b.lines : [...b.lines, b.clk]);
const TAG: Record<VbBusKind | SerialKind, string> = { spi: 'SPI', i2c: 'I2C', par: 'PAR', uart: 'UART', lin: 'LIN', can: 'CAN' };
// A slot's name: the one typed (`names`, the panel's own: the device has none), else its protocol and number.
export const busTag = (kind: VbBusKind | SerialKind, slot: number, names: readonly string[]) => names[slot] || `${TAG[kind]} ${slot + 1}`;
// Names typed for the buses and the lines, kept in the browser (viewPrefs.ts): one each, '' without one.
export const BUS_NAME_MAX = 16, LINE_NAME_MAX = 32;
const asName = (max: number) => (s: string) => s.replace(/\s+/g, ' ').trim().slice(0, max).trim();
export const asBusName = asName(BUS_NAME_MAX), asLineName = asName(LINE_NAME_MAX);
const namesOf = (n: number, clean: (s: string) => string) => (v: unknown) => (Array.isArray(v) ? Array.from({ length: n }, (_, i) => (typeof v[i] === 'string' ? clean(v[i]) : '')) : undefined);
export const busNamesOf = namesOf(BUS_SLOTS, asBusName), lineNamesOf = namesOf(DIG_LINES, asLineName);
export const busName = (i: number) => `mso/bus${i}`;

// The Configure call for a slot's bus: method and arguments (the handle and slot added by the caller).
export function busArgs(b: VbBus) {
  if (b.kind === 'par') return ['LCI_MSO_ConfigureParallelBus', { EnableBus: true, Channels: b.lines.map(digName).join(','), DataOrder: b.order }] as const;
  if (b.kind === 'i2c') {
    return ['LCI_MSO_ConfigureI2CBus', { EnableBus: true, DataChannel: digName(b.sda), ClockChannel: digName(b.scl), FramingMode: 'StartCondition' }] as const;
  }
  return ['LCI_MSO_ConfigureSPIBus', {
    EnableBus: true, DataChannel: digName(b.data), ClockChannel: digName(b.clk), SampleEdge: b.edge, WordLength: b.bits, DataOrder: b.order,
    FramingMode: b.framing === 'cs' ? 'ChipSelect' : 'ClockIdleTime', ChipSelectPolarity: b.csIdle, ChipSelectChannel: digName(b.cs), ClockIdleTime: b.idle,
  }] as const;
}

export const BUS_TYPE = ENUMS.LCI_MSO_BusType;
export type SpiQuery = { BusEnabled: boolean; DataChannel: string; ClockChannel: string; SampleEdge: number; WordLength: number; DataOrder: number; FramingMode: number; ChipSelectPolarity: number; ChipSelectChannel: string; ClockIdleTime: number };
export type I2cQuery = { BusEnabled: boolean; DataChannel: string; ClockChannel: string };
export type ParQuery = { BusEnabled: boolean; Channels: string; DataOrder: number };
const line = (name: string) => { const l = parseLines(name); return l?.length === 1 ? l[0] : null; };
const orderOf = (n: number) => (n === ENUMS.LCI_MSO_DataOrder.LSBFirst ? 'LSBFirst' : 'MSBFirst');

// Whether two buses are the same on the device (a parallel bus's clock is the panel's alone).
export const sameOnDevice = (a: VbBus | null, b: VbBus | null) => (a && b ? JSON.stringify(busArgs(a)) === JSON.stringify(busArgs(b)) : a === b);
// The device's buses as read back, each keeping the panel's side (the clock) while the device's is unchanged.
export const withPanelSide = (read: VbBuses, cur: VbBuses) => read.map((r, i) => (sameOnDevice(r, cur[i] ?? null) ? (cur[i] ?? null) : r));

// A slot's bus as the device reads it back; null when off, or not on lines the panel shows.
export function busOf(type: number, q: SpiQuery | I2cQuery | ParQuery): VbBus | null {
  if (!q.BusEnabled) return null;
  if (type === BUS_TYPE.Parallel) {
    const p = q as ParQuery, lines = parseLines(p.Channels);
    return lines?.length ? { kind: 'par', lines, order: orderOf(p.DataOrder), clk: null, clkEdge: 'Rising' } : null;
  }
  q = q as SpiQuery | I2cQuery;
  const data = line(q.DataChannel), clk = line(q.ClockChannel);
  if (data === null || clk === null) return null;
  if (type === BUS_TYPE.I2C) return { kind: 'i2c', sda: data, scl: clk };
  const s = q as SpiQuery, cs = line(s.ChipSelectChannel);
  if (type !== BUS_TYPE.SPI || cs === null) return null;
  return {
    kind: 'spi', clk, data, cs, framing: s.FramingMode === ENUMS.LCI_MSO_SPIFramingMode.ChipSelect ? 'cs' : 'idle',
    csIdle: s.ChipSelectPolarity === ENUMS.LCI_Polarity.IdleLow ? 'IdleLow' : 'IdleHigh', edge: s.SampleEdge === ENUMS.LCI_Edge.Falling ? 'Falling' : 'Rising',
    bits: s.WordLength, order: orderOf(s.DataOrder), idle: s.ClockIdleTime,
  };
}

// One slot's decode over a window: entry j holds from t0 + stamps[j] × dt to the next entry, the last to `end`
// (all s from the trigger). States: NI's BusStateType (STATE).
export type VbDecoded = { slot: number; t0: number; dt: number; end: number; stamps: Uint32Array; states: Uint8Array; data: Uint32Array };
export const STATE = {
  Idle: 0, EndOfDecode: 1, Indeterminate: 2, Data: 3, AddrRead: 4, AddrWrite: 5, Addr10Write: 6, Partial10Read: 7, Partial10Write: 8,
  DeviceIdRead: 9, DeviceIdWrite: 10, GeneralCall: 11, StartByte: 12, HsCode: 13, Stop: 14, Start: 15, ReStart: 16, Ack: 17, Nack: 18,
} as const;

// The blob's entries; null when it is not compression 0 (a parallel bus's raw lines) or its length is off.
export function readBusBlob(b: Uint8Array) {
  if (b.length < 8 || b[2] !== 0) return null;
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength), n = v.getUint32(4, true);
  if (b.length !== 9 * n + 8) return null;
  const stamps = new Uint32Array(n), data = new Uint32Array(n);
  for (let j = 0; j < n; j++) { stamps[j] = v.getUint32(8 + 4 * j, true); data[j] = v.getUint32(8 + 5 * n + 4 * j, true); }
  return { stamps, states: b.slice(8 + 4 * n, 8 + 5 * n), data };
}

export type ZoomRead = { LAT0OffsetFromTrigger?: number; CoercedSamplePeriod?: number; BusChannels?: number[]; BusSampleData?: Uint8Array[] };
const TICKS = 3e9; // trigger ticks a second

// The window to read for a record: the zoom read takes its size and its centre from the trigger, in ticks, and
// clips it to the record (live VB-8034).
export const zoomWindow = (t0: number, end: number) => ({ ZoomWindowSize: Math.round((end - t0) * TICKS), ZoomOffset: Math.round(((t0 + end) / 2) * TICKS) });

export function decodedOf(z: ZoomRead, end: number): VbDecoded[] {
  const t0 = (z.LAT0OffsetFromTrigger ?? 0) * 1e-12, dt = (z.CoercedSamplePeriod || 1) / TICKS, blobs = z.BusSampleData ?? [];
  return (z.BusChannels ?? []).flatMap((slot, i) => {
    const e = blobs[i] && readBusBlob(blobs[i]);
    return e ? [{ slot, t0, dt, end, ...e }] : [];
  });
}

// What an entry shows: its text and kind (colour), null for idle. Data in hex at the word's width; I2C addresses
// 7-bit (10-bit: 3 digits) with R / W.
const hex = (v: number, bits: number) => v.toString(16).toUpperCase().padStart(Math.ceil(bits / 4), '0');
const MARKS: Partial<Record<number, BusMark>> = {
  [STATE.Indeterminate]: { text: '?', kind: 'bad' }, [STATE.Start]: { text: 'S', kind: 'mark' }, [STATE.ReStart]: { text: 'Sr', kind: 'mark' },
  [STATE.Stop]: { text: 'P', kind: 'mark' }, [STATE.Ack]: { text: 'A', kind: 'mark' }, [STATE.Nack]: { text: 'N', kind: 'bad' },
  [STATE.GeneralCall]: { text: 'GC', kind: 'addr' }, [STATE.StartByte]: { text: 'SB', kind: 'addr' }, [STATE.HsCode]: { text: 'HS', kind: 'addr' },
};
export function busMark(state: number, data: number, bits: number): BusMark | null {
  if (state === STATE.Data) return { text: hex(data, bits), kind: 'data' };
  if (state === STATE.AddrRead || state === STATE.DeviceIdRead || state === STATE.Partial10Read) return { text: `R ${hex(data, 7)}`, kind: 'addr' };
  if (state === STATE.AddrWrite || state === STATE.DeviceIdWrite || state === STATE.Partial10Write) return { text: `W ${hex(data, 7)}`, kind: 'addr' };
  if (state === STATE.Addr10Write) return { text: `W ${hex(data, 10)}`, kind: 'addr' };
  return MARKS[state] ?? null;
}
// The word width an entry's data shows at: the SPI word length, a byte on I2C, a parallel bus's lines.
export const busBits = (b: VbBus) => (b.kind === 'spi' ? b.bits : b.kind === 'par' ? b.lines.length : 8);

// A slot's decode as the words shown: entry j holds to the next one's stamp, the last to the window's end.
export const wordsOf = (d: VbDecoded, bits: number): BusWord[] => Array.from(d.stamps, (at, j) => {
  const m = busMark(d.states[j], d.data[j], bits), next = d.stamps[j + 1];
  return m && { ...m, t: d.t0 + at * d.dt, end: next === undefined ? d.end : d.t0 + next * d.dt };
}).filter((w) => w !== null);

// Whether line k changes at entry j by the edge given.
function edgeAt(lg: VbLogic, k: number, edge: ClockEdge, j: number) {
  const now = logicBit(lg, k, j);
  return now !== logicBit(lg, k, j - 1) && (edge === 'Either' || (edge === 'Rising') === (now === 1));
}

// A parallel bus's values over a capture's lines, as a decode (lines not in the record read 0; bit i is line
// bitLines[i]). Without a clock: an entry at each change of value. With one: an entry at each clock edge, of the
// lines just before it (the entry the edge ends: data that changes with the edge counts from the next one), so values
// passing between edges (lines changing a little apart) are not words; and none when the clock is not in the record.
export function parallelOf(slot: number, b: VbParallel, lg: VbLogic): VbDecoded {
  const bitLines = b.order === 'MSBFirst' ? [...b.lines].reverse() : b.lines, n = lg.stamps.length - 1;
  const value = (j: number) => bitLines.reduce((v, k, i) => v + (logicBit(lg, k, j) ? 2 ** i : 0), 0);
  const stamps: number[] = [], data: number[] = [];
  const add = (j: number, v: number) => { stamps.push(lg.stamps[j]); data.push(v); };
  if (b.clk === null) {
    for (let j = 0; j < n; j++) { const v = value(j); if (data.at(-1) !== v) add(j, v); }
  } else if (lg.lines.includes(b.clk)) {
    for (let j = 1; j < n; j++) if (edgeAt(lg, b.clk, b.clkEdge, j)) add(j, value(j - 1));
  }
  return { slot, t0: lg.t0, dt: lg.dt, end: lg.t0 + lg.stamps[n] * lg.dt, stamps: Uint32Array.from(stamps), states: new Uint8Array(stamps.length).fill(STATE.Data), data: Uint32Array.from(data) };
}

// A capture's decodes: the device's (dev, for its SPI and I2C slots; a parallel slot's blob is only its lines) and the
// panel's parallel values, by slot.
export const withParallel = (dev: VbDecoded[], buses: VbBuses, lg: VbLogic) => [
  ...dev.filter((d) => buses[d.slot] && buses[d.slot]!.kind !== 'par'),
  ...buses.flatMap((b, i) => (b?.kind === 'par' ? [parallelOf(i, b, lg)] : [])),
].sort((a, b) => a.slot - b.slot);
