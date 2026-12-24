// The VirtualBench's digital I/O pins (dig/0–7 and the TRIG BNC) and its SPI and I2C instruments, which use some of
// them: pure, no I/O (./io/dig.ts). A Dig session reserves the lines it names, and sessions on other lines run beside
// it (live VB-8034, 2026-12-24), so the panel holds the pins in groups: a bus takes its own pins and leaves the rest.
import { ENUMS } from './schema';

export const TRIG_PIN = 8;
export const PIN_COUNT = 9; // dig/0–7, trig
export const pinName = (k: number) => (k === TRIG_PIN ? 'trig' : `dig/${k}`);
export const pinLabel = (k: number) => (k === TRIG_PIN ? 'TRIG' : `DIO ${k}`);
export const pinList = (pins: number[]) => pins.map(pinName).join(',');

// The pins of a line list as the device writes them ('dig/0:3, trig').
export const pinsOf = (list: string) => list.split(',').map((s) => s.trim()).filter(Boolean).flatMap((s) => {
  if (s === 'trig') return [TRIG_PIN];
  const m = /^dig\/([0-7])(?::([0-7]))?$/.exec(s);
  if (!m) return [];
  const a = +m[1], b = +(m[2] ?? m[1]);
  return Array.from({ length: Math.abs(b - a) + 1 }, (_, i) => a + (b < a ? -i : i));
});

export type VbBusOut = 'spi' | 'i2c';
type PinGroup = { pins: number[]; bus?: VbBusOut; roles?: string[] };
export const PIN_GROUPS: PinGroup[] = [
  { pins: [0, 1, 2, 3], bus: 'spi', roles: ['SCLK', 'MOSI', 'MISO', 'CS'] },
  { pins: [4, 5, TRIG_PIN] },
  { pins: [6, 7], bus: 'i2c', roles: ['SCL', 'SDA'] },
];
export const groupOf = (pin: number) => PIN_GROUPS.findIndex((g) => g.pins.includes(pin));

// sig: a device signal on the pin (LCI_Dig_SignalSource).
export type VbPin = { mode: 'in' | 'out' | 'sig'; level: boolean; sig: string };
export const SIGNALS = Object.keys(ENUMS.LCI_Dig_SignalSource);
export const signalOf = (n: number) => SIGNALS.find((s) => ENUMS.LCI_Dig_SignalSource[s] === n) ?? 'MSOTrigger';

type Idle = 'IdleLow' | 'IdleHigh';
// phase: data sampled on the clock's first or second edge. pol 0 / 1 and phase 0 / 1 are the SPI modes 0–3.
export type VbSpiOut = { on: boolean; rate: number; pol: Idle; phase: 'FirstEdge' | 'SecondEdge'; cs: Idle };
export type VbI2cOut = { on: boolean; rate: 'k100kHz' | 'k400kHz' | 'k1MHz'; addr: number; ten: boolean; pullUps: boolean };
export type VbDig = { pins: VbPin[]; spi: VbSpiOut; i2c: VbI2cOut };
export const DIG_INITIAL: VbDig = {
  pins: Array.from({ length: PIN_COUNT }, () => ({ mode: 'in', level: false, sig: 'MSOTrigger' })),
  spi: { on: false, rate: 100e3, pol: 'IdleLow', phase: 'FirstEdge', cs: 'IdleHigh' },
  i2c: { on: false, rate: 'k100kHz', addr: 0x50, ten: false, pullUps: true },
};
// The SPI clock: 125 MHz over a whole number, the rate asked for or the next one down (live VB-8034).
export const SPI_HZ = { min: 125e6 / 65535, max: 25e6 };
export const I2C_HZ: Record<VbI2cOut['rate'], number> = { k100kHz: 100e3, k400kHz: 400e3, k1MHz: 1e6 };
export const spiMode = (s: VbSpiOut) => (s.pol === 'IdleHigh' ? 2 : 0) + (s.phase === 'SecondEdge' ? 1 : 0);
export const spiModeOf = (m: number): Pick<VbSpiOut, 'pol' | 'phase'> => ({ pol: m & 2 ? 'IdleHigh' : 'IdleLow', phase: m & 1 ? 'SecondEdge' : 'FirstEdge' });
export const maxAddr = (ten: boolean) => (ten ? 0x3ff : 0x7f);

// The pins something of the device drives: outputs, signals, and a bus's (its input, MISO, aside).
export const drivenPins = (d: VbDig) => d.pins.flatMap((p, k) => {
  const g = PIN_GROUPS[groupOf(k)];
  return g.bus && d[g.bus].on ? (g.roles![g.pins.indexOf(k)] === 'MISO' ? [] : [k]) : p.mode === 'in' ? [] : [k];
});

export const BYTES_MAX = 1024; // of one transfer: the panel's own limit

// Bytes typed in hex: pairs run together or parted by spaces, commas or line ends, each group with or without 0x
// ("9F 00 00", "0x9f,0", "9F0000"). A group of one digit is a byte; other odd groups are refused, as anything else.
export function parseBytes(text: string): number[] | null {
  const out: number[] = [];
  for (const raw of text.split(/[\s,;]+/).filter(Boolean)) {
    const s = raw.replace(/^0x/i, '');
    if (!/^[0-9a-f]+$/i.test(s) || (s.length % 2 && s.length > 1)) return null;
    if (s.length === 1) out.push(parseInt(s, 16));
    else for (let i = 0; i < s.length; i += 2) out.push(parseInt(s.slice(i, i + 2), 16));
  }
  return out;
}
export const hex2 = (v: number) => v.toString(16).toUpperCase().padStart(2, '0');
export const hexBytes = (b: number[]) => b.map(hex2).join(' ');
export const asciiOf = (b: number[]) => b.map((v) => (v >= 0x20 && v < 0x7f ? String.fromCharCode(v) : '.')).join('');

// What the send fields hold: SPI's bytes and bytes per chip select (0: all in one), I2C's bytes and count to read.
export type BusForm = { spi: string; frame: number; i2c: string; read: number };
export const BUS_FORM: BusForm = { spi: '', frame: 0, i2c: '', read: 0 };
// One transfer, for the log. acked: the bytes the device counts as written (I2C). error: why it failed.
export type VbXfer = { id: number; bus: VbBusOut; at: number; addr?: number; sent: number[]; got: number[]; asked: number; error?: string };
export const XFERS_KEPT = 50;

// What is to be sent, or why it can't be: 'bytes' (not hex), 'empty', 'long', 'frame' (not whole frames), 'count'.
export type SendPlan = { data: number[]; frame: number; read: number };
export function spiPlan(f: BusForm): SendPlan | 'bytes' | 'empty' | 'long' | 'frame' {
  const data = parseBytes(f.spi);
  if (!data) return 'bytes';
  if (!data.length) return 'empty';
  if (data.length > BYTES_MAX) return 'long';
  const frame = f.frame || data.length;
  return data.length % frame ? 'frame' : { data, frame, read: data.length };
}
export function i2cPlan(f: BusForm): SendPlan | 'bytes' | 'empty' | 'long' {
  const data = parseBytes(f.i2c);
  if (!data) return 'bytes';
  if (!data.length && !f.read) return 'empty';
  return data.length > BYTES_MAX ? 'long' : { data, frame: 0, read: f.read };
}
