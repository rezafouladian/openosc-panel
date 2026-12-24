// The Tektronix panel's bus decoders: up to four, each UART, LIN, CAN, I2C or SPI on channels or digital lines, decoded
// by the panel from the traces and lines shown (../decode.ts). The scope's own decoder (its bus options) hands its
// results over only as a file on a USB drive (SAVe:EVENTtable, live MDO3104), so it is not used.
import { can, frameWave, halfway, i2c, lin, logicWave, spi, uart, type BadRow, type CanSetup, type Decoded, type LinSetup, type SpiSetup, type UartSetup, type Wave } from '../decode';
import { t } from '../i18n';
import type { Frame } from '../frame';
import type { Logic } from '../lanes';
import { isObj, oneOf, parseFields, type Fields } from '../viewPrefs';
import type { TekScope } from './model';
import { DIG_LINES, DIG_SRC, isDigSrc, srcName } from './trig';

const BUS_SLOTS = 4;
// Sources as the trigger's: 0–3 the channels, DIG_SRC + k line k. thr: the channels' threshold in V, null halfway up
// the signal (a line's is the scope's).
type Common = { thr: number | null };
export type TekUart = Common & UartSetup & { kind: 'uart'; src: number };
export type TekLin = Common & LinSetup & { kind: 'lin'; src: number };
export type TekCan = Common & CanSetup & { kind: 'can'; src: number };
export type TekI2c = Common & { kind: 'i2c'; scl: number; sda: number };
export type TekSpi = Common & SpiSetup & { kind: 'spi'; clk: number; data: number; cs: number | null }; // cs null: words split by the clock's pauses
export type TekBus = TekUart | TekLin | TekCan | TekI2c | TekSpi;
type TekBusKind = TekBus['kind'];
export type TekBuses = readonly (TekBus | null)[];
export const NO_BUSES: TekBuses = Array<null>(BUS_SLOTS).fill(null);

export const BUS_DEFAULTS: { [K in TekBusKind]: Extract<TekBus, { kind: K }> } = {
  uart: { kind: 'uart', src: 0, thr: null, baud: 9600, bits: 8, parity: 'none', idleLow: false },
  lin: { kind: 'lin', src: 0, thr: null, baud: 19_200, sum: 'any', idleLow: false },
  can: { kind: 'can', src: 0, thr: null, baud: 500_000, sample: 70, high: false },
  i2c: { kind: 'i2c', scl: 0, sda: 1, thr: null },
  spi: { kind: 'spi', clk: 0, data: 1, cs: 2, thr: null, bits: 8, msb: true, rising: true, csHigh: false, idle: 5e-6 },
};
export const BUS_KINDS = Object.keys(BUS_DEFAULTS) as TekBusKind[];
export const BAUDS: Record<'uart' | 'lin' | 'can', number[]> = {
  uart: [1200, 2400, 4800, 9600, 19_200, 38_400, 57_600, 115_200, 230_400, 460_800, 921_600, 1_000_000], lin: [2400, 9600, 10_400, 19_200], can: [50_000, 100_000, 125_000, 250_000, 500_000, 800_000, 1_000_000],
};
export const LIMITS = { baud: { lo: 50, hi: 20e6 }, idle: { lo: 10e-9, hi: 1 }, thr: { lo: -500, hi: 500 }, sample: { lo: 20, hi: 95 }, bits: { lo: 4, hi: 32 } } as const;

export const busSources = (b: TekBus) => (b.kind === 'i2c' ? [b.scl, b.sda] : b.kind === 'spi' ? [b.clk, b.data, ...(b.cs === null ? [] : [b.cs])] : [b.src]);
export const busTag = (b: TekBus, slot: number) => `${b.kind.toUpperCase()} ${slot + 1}`;

// ---------------------------------------------------------------- kept across reloads (viewPrefs.ts)
const within = ({ lo, hi }: { lo: number; hi: number }) => (v: unknown) => (typeof v === 'number' && v >= lo && v <= hi ? v : undefined);
const source = (v: unknown) => (Number.isInteger(v) ? within({ lo: 0, hi: DIG_SRC + DIG_LINES - 1 })(v) : undefined);
const orNull = <T,>(f: (v: unknown) => T | undefined) => (v: unknown) => (v === null ? null : f(v));
const flag = oneOf([true, false]), thr = orNull(within(LIMITS.thr)), baud = within(LIMITS.baud);
const FIELDS: { [K in TekBusKind]: Fields<Omit<Extract<TekBus, { kind: K }>, 'kind'>> } = {
  uart: { src: source, thr, baud, bits: oneOf([7, 8, 9]), parity: oneOf(['none', 'even', 'odd'] as const), idleLow: flag },
  lin: { src: source, thr, baud, sum: oneOf(['1', '2', 'any'] as const), idleLow: flag },
  can: { src: source, thr, baud, sample: within(LIMITS.sample), high: flag },
  i2c: { scl: source, sda: source, thr },
  spi: { clk: source, data: source, cs: orNull(source), thr, bits: (v) => (Number.isInteger(v) ? within(LIMITS.bits)(v) : undefined), msb: flag, rising: flag, csHigh: flag, idle: within(LIMITS.idle) },
};
function savedBus(v: unknown): TekBus | null {
  const kind = isObj(v) ? oneOf(BUS_KINDS)(v.kind) : undefined;
  return kind ? ({ ...BUS_DEFAULTS[kind], ...parseFields<object>(v, FIELDS[kind]) } as TekBus) : null;
}
export const savedBuses = (v: unknown): TekBuses | undefined => (Array.isArray(v) ? NO_BUSES.map((_, i) => savedBus(v[i])) : undefined);

// ---------------------------------------------------------------- decoding
// note: why nothing (or nothing sure) can be decoded, shown in the bus's settings and over the table; '' none.
export type BusDecode = Decoded & { slot: number; note: string };
type Shown = { traces: { ch: number; frame: Frame }[]; logic: Logic | null };
const MIN_SWING = 0.6; // divisions a trace must swing: less is taken as noise
const MIN_SAMPLES = 4; // samples a bit

// Halfway up a channel's signal; null: not shown, or too flat to tell.
export function middleOf(ch: number, traces: Shown['traces'], s: TekScope) {
  const f = traces.find((x) => x.ch === ch)?.frame;
  return f ? halfway(f, MIN_SWING * s.ch[ch].scale) : null;
}
export const decodeBuses = (buses: TekBuses, shown: Shown, s: TekScope): BusDecode[] =>
  buses.flatMap((b, slot) => (b ? [{ slot, ...decodeBus(b, shown, s) }] : []));

function decodeBus(b: TekBus, shown: Shown, s: TekScope): Omit<BusDecode, 'slot'> {
  const none = (note: string) => ({ words: [], rows: [], note }), src = busSources(b);
  const on = (k: number) => (isDigSrc(k) ? s.dig.on[k - DIG_SRC] : s.ch[k]?.on), off = src.filter((k) => !on(k));
  if (off.length) return none(t('Turn on {src} to decode it.', { src: off.map(srcName).join(', ') }));
  const trace = (k: number) => shown.traces.find((x) => x.ch === k)?.frame;
  if (src.some((k) => (isDigSrc(k) ? !shown.logic?.lines.includes(k - DIG_SRC) : !trace(k)))) return none(''); // not captured yet
  const waves = src.map((k) => (isDigSrc(k) ? logicWave(shown.logic!, k - DIG_SRC) : frameWave(trace(k)!, b.thr, MIN_SWING * s.ch[k].scale)));
  const flat = src.filter((_, i) => !waves[i]);
  if (flat.length) return none(t('No signal on {src}: it moves less than {n} divisions.', { src: flat.map(srcName).join(', '), n: MIN_SWING }));
  const dt = Math.max(...src.map((k) => (isDigSrc(k) ? shown.logic!.dt : trace(k)!.xinc)));
  return { ...run(b, waves as Wave[]), note: noteOf(b, src, dt, s.run) };
}

function run(b: TekBus, [a, d, c]: Wave[]): Decoded {
  if (b.kind === 'i2c') return i2c(a, d);
  if (b.kind === 'spi') return spi(a, d, c ?? null, b);
  return b.kind === 'uart' ? uart(a, b) : b.kind === 'lin' ? lin(a, b) : can(a, b);
}

// Channels are read one after the other, each its own acquisition while the scope runs (the lines all in one).
function noteOf(b: TekBus, src: number[], dt: number, state: TekScope['run']) {
  const reads = new Set(src.map((k) => (isDigSrc(k) ? DIG_SRC : k))).size;
  if ('baud' in b && dt * b.baud * MIN_SAMPLES > 1) return t('Only {n} samples a bit: lengthen the record or shorten the time/div.', { n: (1 / (dt * b.baud)).toPrecision(2) });
  return reads > 1 && state !== 'STOP' ? t('While running, each channel comes from its own capture, so changing data can decode wrong. Press Single, or use digital lines.') : '';
}

// ---------------------------------------------------------------- the messages as text
export const badText = (bad: BadRow): string => ({
  '': '', framing: t('framing error'), parity: t('parity error'), checksum: t('wrong checksum'), noResponse: t('no response'), crc: t('wrong CRC'), stuff: t('bit stuffing error'),
  noAck: t('not acknowledged'), nack: t('data not acknowledged'), partial: t('incomplete'), fd: t('CAN FD: not decoded'), sync: t('no sync byte'),
})[bad];

const quoted = (s: string) => `"${s.replaceAll('"', '""')}"`;
// Every message of every bus, in time order; null without one.
export function decodedCsv(buses: TekBuses, dec: BusDecode[]): string[] | null {
  const rows = messages(dec);
  if (!rows.length) return null;
  return ['time (s),bus,ID,data (hex),text,error\n', ...rows.map((r) => `${r.t.toExponential(9)},${busTag(buses[r.slot]!, r.slot)},${r.id},${r.data},${quoted(r.text)},${badText(r.bad)}\n`)];
}
export const messages = (dec: BusDecode[]) => dec.flatMap((d) => d.rows.map((r) => ({ ...r, slot: d.slot }))).sort((a, b) => a.t - b.t);
