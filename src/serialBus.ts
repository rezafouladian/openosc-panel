// The panel's own bus decoders (Tektronix, Siglent SDS, VirtualBench): up to four, each UART, LIN, CAN, I2C or SPI on
// channels or digital lines, or parallel on lines (Tektronix), decoded from the traces and lines shown (decode.ts). Each panel says what it shows (BusView).
import { can, frameWave, i2c, lin, logicWave, spi, uart, type CanSetup, type Decoded, type LinSetup, type SpiSetup, type UartSetup, type Wave } from './decode';
import { messagesCsv, type BusMessage } from './busRows';
import { t } from './i18n';
import type { Frame } from './frame';
import type { Logic } from './lanes';
import { asBusName, namesOf } from './names';
import { parallel, type ParallelSetup } from './parallel';
import { isObj, oneOf, parseFields, type Fields } from './viewPrefs';

const SLOTS = 4;
// Sources: 0–3 the channels, FIRST_LINE + k digital line k (the panels' trigger sources are numbered so too). thr: the
// channels' threshold in V, null halfway up the signal (a line's is the scope's).
export const FIRST_LINE = 4;
const isLine = (src: number) => src >= FIRST_LINE;
type Common = { thr: number | null };
export type UartBus = Common & UartSetup & { kind: 'uart'; src: number };
export type LinBus = Common & LinSetup & { kind: 'lin'; src: number };
export type CanBus = Common & CanSetup & { kind: 'can'; src: number };
export type I2cBus = Common & { kind: 'i2c'; scl: number; sda: number };
export type SpiBus = Common & SpiSetup & { kind: 'spi'; clk: number; data: number; cs: number | null }; // cs null: words split by the clock's pauses
// Its lines and clock are line numbers, not sources.
export type ParBus = Common & ParallelSetup & { kind: 'par' };
export type SerialBus = UartBus | LinBus | CanBus | I2cBus | SpiBus | ParBus;
export type SerialKind = SerialBus['kind'];
export type SerialBuses = readonly (SerialBus | null)[];
export const NO_SERIAL: SerialBuses = Array<null>(SLOTS).fill(null);

export const SERIAL_DEFAULTS: { [K in SerialKind]: Extract<SerialBus, { kind: K }> } = {
  uart: { kind: 'uart', src: 0, thr: null, baud: 9600, bits: 8, parity: 'none', idleLow: false },
  lin: { kind: 'lin', src: 0, thr: null, baud: 19_200, sum: 'any', idleLow: false },
  can: { kind: 'can', src: 0, thr: null, baud: 500_000, sample: 70, high: false },
  i2c: { kind: 'i2c', scl: 0, sda: 1, thr: null },
  spi: { kind: 'spi', clk: 0, data: 1, cs: 2, thr: null, bits: 8, msb: true, rising: true, csHigh: false, idle: 5e-6 },
  par: { kind: 'par', thr: null, lines: [7, 6, 5, 4, 3, 2, 1, 0], clk: null, clkEdge: 'Rising' },
};
export const SERIAL_KINDS = ['uart', 'lin', 'can', 'i2c', 'spi'] as const satisfies readonly SerialKind[];
export const LINE_KINDS: readonly SerialKind[] = [...SERIAL_KINDS, 'par']; // of a scope with digital lines
export const BAUDS: Record<'uart' | 'lin' | 'can', number[]> = {
  uart: [1200, 2400, 4800, 9600, 19_200, 38_400, 57_600, 115_200, 230_400, 460_800, 921_600, 1_000_000], lin: [2400, 9600, 10_400, 19_200], can: [50_000, 100_000, 125_000, 250_000, 500_000, 800_000, 1_000_000],
};
export const LIMITS = { baud: { lo: 50, hi: 20e6 }, idle: { lo: 10e-9, hi: 1 }, thr: { lo: -500, hi: 500 }, sample: { lo: 20, hi: 95 }, bits: { lo: 4, hi: 32 } } as const;

export function serialSources(b: SerialBus): number[] {
  if (b.kind === 'par') return [...b.lines, ...(b.clk === null || b.lines.includes(b.clk) ? [] : [b.clk])].map((k) => FIRST_LINE + k);
  return b.kind === 'i2c' ? [b.scl, b.sda] : b.kind === 'spi' ? [b.clk, b.data, ...(b.cs === null ? [] : [b.cs])] : [b.src];
}
export const serialLines = (b: SerialBus) => serialSources(b).filter(isLine).map((k) => k - FIRST_LINE);
export const onChannel = (b: SerialBus) => serialSources(b).some((k) => !isLine(k));
// A slot's name: the one typed (`names`: the panel's own), else its protocol and number.
export const busTag = (kind: SerialKind, slot: number, names: readonly string[]) => names[slot] || `${kind.toUpperCase()} ${slot + 1}`;
export const NO_NAMES: string[] = Array<string>(SLOTS).fill('');
export const busNamesOf = namesOf(SLOTS, asBusName);

// ---------------------------------------------------------------- kept across reloads (viewPrefs.ts)
const within = ({ lo, hi }: { lo: number; hi: number }) => (v: unknown) => (typeof v === 'number' && v >= lo && v <= hi ? v : undefined);
const orNull = <T,>(f: (v: unknown) => T | undefined) => (v: unknown) => (v === null ? null : f(v));
const flag = oneOf([true, false]), thr = orNull(within(LIMITS.thr)), baud = within(LIMITS.baud);
type SavedFields = { [K in SerialKind]: Fields<Omit<Extract<SerialBus, { kind: K }>, 'kind'>> };
// Line numbers, each once.
const lineList = (n: number) => (v: unknown) => (Array.isArray(v) && v.length && new Set(v).size === v.length && v.every((k) => Number.isInteger(k) && k >= 0 && k < n) ? (v as number[]) : undefined);
function fieldsOf(sources: number): SavedFields {
  const source = (v: unknown) => (Number.isInteger(v) ? within({ lo: 0, hi: sources - 1 })(v) : undefined);
  return {
    uart: { src: source, thr, baud, bits: oneOf([7, 8, 9]), parity: oneOf(['none', 'even', 'odd'] as const), idleLow: flag },
    lin: { src: source, thr, baud, sum: oneOf(['1', '2', 'any'] as const), idleLow: flag },
    can: { src: source, thr, baud, sample: within(LIMITS.sample), high: flag },
    i2c: { scl: source, sda: source, thr },
    spi: { clk: source, data: source, cs: orNull(source), thr, bits: (v) => (Number.isInteger(v) ? within(LIMITS.bits)(v) : undefined), msb: flag, rising: flag, csHigh: flag, idle: within(LIMITS.idle) },
    par: { thr, lines: lineList(sources - FIRST_LINE), clk: orNull((v) => lineList(sources - FIRST_LINE)([v])?.[0]), clkEdge: oneOf(['Rising', 'Falling', 'Either'] as const) },
  };
}
// The check of a panel with that many `sources`, offering `kinds`.
export function savedSerial(sources: number, kinds: readonly SerialKind[] = SERIAL_KINDS) {
  const fields = fieldsOf(sources);
  const saved = (v: unknown): SerialBus | null => {
    const kind = isObj(v) ? oneOf(kinds)(v.kind) : undefined;
    return kind ? ({ ...SERIAL_DEFAULTS[kind], ...parseFields<object>(v, fields[kind]) } as SerialBus) : null;
  };
  return (v: unknown): SerialBuses | undefined => (Array.isArray(v) ? NO_SERIAL.map((_, i) => saved(v[i])) : undefined);
}

// ---------------------------------------------------------------- decoding
// What a scope shows. on: a source is on at the scope; name: as it is called there; apart: what to say of a bus on
// several channels when their traces may not be of one capture, '' when they are.
export type BusView = {
  traces: { ch: number; frame: Frame }[]; logic: Logic | null;
  on: (src: number) => boolean; vdiv: (ch: number) => number; name: (src: number) => string; apart: string;
};
// note: why nothing (or nothing sure) can be decoded, shown in the bus's settings and over the table; '' none.
export type BusDecode = Decoded & { slot: number; note: string };
export const MIN_SWING = 0.6; // divisions a trace must swing: less is taken as noise
const MIN_SAMPLES = 4; // samples a bit

export const decodeSerial = (buses: SerialBuses, view: BusView): BusDecode[] => buses.flatMap((b, slot) => (b ? [{ slot, ...decodeBus(b, view) }] : []));

function decodeBus(b: SerialBus, view: BusView): Omit<BusDecode, 'slot'> {
  const none = (note: string) => ({ words: [], rows: [], note }), src = serialSources(b), names = (list: number[]) => list.map(view.name).join(', ');
  const off = src.filter((k) => !view.on(k));
  if (off.length) return none(t('Turn on {src} to decode it.', { src: names(off) }));
  const trace = (k: number) => view.traces.find((x) => x.ch === k)?.frame;
  if (src.some((k) => (isLine(k) ? !view.logic?.lines.includes(k - FIRST_LINE) : !trace(k)))) return none(''); // not captured yet
  if (b.kind === 'par') return { ...parallel(view.logic!, b), note: '' };
  const waves = src.map((k) => (isLine(k) ? logicWave(view.logic!, k - FIRST_LINE) : frameWave(trace(k)!, b.thr, MIN_SWING * view.vdiv(k))));
  const flat = src.filter((_, i) => !waves[i]);
  if (flat.length) return none(t('No signal on {src}: it moves less than {n} divisions.', { src: names(flat), n: MIN_SWING }));
  const dt = Math.max(...src.map((k) => (isLine(k) ? view.logic!.dt : trace(k)!.xinc)));
  return { ...run(b, waves as Wave[]), note: noteOf(b, src, dt, view.apart) };
}

function run(b: Exclude<SerialBus, ParBus>, [a, d, c]: Wave[]): Decoded {
  if (b.kind === 'i2c') return i2c(a, d);
  if (b.kind === 'spi') return spi(a, d, c ?? null, b);
  return b.kind === 'uart' ? uart(a, b) : b.kind === 'lin' ? lin(a, b) : can(a, b);
}

// The lines are all of one read.
function noteOf(b: SerialBus, src: number[], dt: number, apart: string) {
  const reads = new Set(src.map((k) => Math.min(k, FIRST_LINE))).size;
  if ('baud' in b && dt * b.baud * MIN_SAMPLES > 1) return t('Only {n} samples a bit: lengthen the record or shorten the time/div.', { n: (1 / (dt * b.baud)).toPrecision(2) });
  return reads > 1 ? apart : '';
}

// ---------------------------------------------------------------- the messages (busRows.ts)
// end: where its last word ends.
function rowsOf({ slot, words, rows }: BusDecode): (BusMessage & { end: number })[] {
  let w = 0;
  return rows.map((r, i) => {
    const next = rows[i + 1]?.t ?? Infinity;
    let end = r.t;
    for (; w < words.length && words[w].t < next; w++) end = words[w].end;
    return { ...r, slot, end };
  });
}
// Every message of every bus, in time order.
export const serialMessages = (dec: BusDecode[]) => dec.flatMap(rowsOf).sort((a, b) => a.t - b.t);
export const serialCsv = (buses: SerialBuses, dec: BusDecode[], names = NO_NAMES) => messagesCsv(serialMessages(dec), (slot) => busTag(buses[slot]!.kind, slot, names));
