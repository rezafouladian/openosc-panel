// The Tektronix bus trigger (TRIGger:A:TYPe BUS) both ways: the scope looks for a message on one of its own buses (B1 or
// B2), which the panel sets up as one of its decoders is (../serialBus.ts). Pure. As measured on an MDO3104 (fw 1.31, 2026-12-24):
// UART data is found anywhere in the traffic, CAN and LIN data only from a message's first byte (X: any); a value shorter
// than its field is filled up with X on the left, sizes and rates are kept to their limits without an event; the levels
// are the trigger's own (TekTrig.levels). Patterns are held as the scope has them: a 0, 1 or X a bit.
import { clamp } from '../format';
import { SERIAL_DEFAULTS, serialSources, type ParBus, type SerialBus } from '../serialBus';
import { isDigSrc, srcName, trigSrcOf } from './trig';

// The panel's kinds of bus the scope can be set up for here: a parallel one is not (its pattern trigger finds a value on the lines).
export type TrigBus = Exclude<SerialBus, ParBus>;
type Kind = TrigBus['kind'];
export const BUSES_ON = ['start', 'rstart', 'stop', 'sync', 'id', 'data', 'iddata', 'frame', 'end', 'ack', 'error', 'wake', 'sleep'] as const;
export type BusOn = (typeof BUSES_ON)[number];
export const BUS_QUALS = ['EQ', 'UNEQ', 'LESS', 'LESSEQ', 'MORE', 'MOREEQ', 'IN', 'OUT'] as const;
export type BusQual = (typeof BUS_QUALS)[number];
export type BusCond = {
  on: BusOn;
  id: string; ext: boolean; // an identifier or address; ext: CAN's of 29 bits, I2C's of 10
  data: string; hi: string; qual: BusQual; // hi: LIN's upper end, inside and outside a range
  dir: 'READ' | 'WRITE' | 'NOCARE'; // I2C's
  frame: 'DATA' | 'REM' | 'ERR' | 'OVERL'; // CAN's
  err: 'SYNC' | 'PAR' | 'CH'; // LIN's
  eop: 'NUL' | 'LF' | 'CR' | 'SP' | 'XFF'; // the UART byte that ends a packet
};
// n: the scope's bus (B1…); bus null: one the panel does not offer (parallel, USB, a UART's TX…), left as it is.
export type TekBusTrig = { n: number; bus: TrigBus | null; cond: BusCond };

// ---------------------------------------------------------------- the patterns
const OPTION: Record<Kind, RegExp> = { uart: /COMP$/, lin: /AUTO(MAX)?$/, can: /AUTO(MAX)?$/, i2c: /EMBD$/, spi: /EMBD$/ };
// The kinds the scope triggers on, by its options (*OPT?): it would leave the others' queries unanswered.
export const trigKinds = (opts: string[]) => (Object.keys(OPTION) as Kind[]).filter((k) => opts.some((o) => OPTION[k].test(o)));

// Why the scope can't trigger on a decoder's bus; '' it can. (Live: a parity with 9 data bits is refused, event 221.)
export function noTrigger(b: SerialBus, kinds: Kind[]) {
  if (b.kind === 'par') return 'Use a pattern trigger on its lines instead';
  return !kinds.includes(b.kind) ? 'The scope has no option for this bus' : b.kind === 'uart' && b.bits === 9 && b.parity !== 'none' ? 'The scope has no parity with 9 data bits' : '';
}
export const canTrigger = (b: SerialBus | null, kinds: Kind[]): b is TrigBus => !!b && !noTrigger(b, kinds);

export const idBits = (b: TrigBus, ext: boolean) => (b.kind === 'can' ? (ext ? 29 : 11) : b.kind === 'i2c' ? (ext ? 10 : 7) : b.kind === 'lin' ? 6 : 0);
export const wordBits = (b: TrigBus) => ('bits' in b ? b.bits : 8);
const MOST: Record<Kind, number> = { uart: 10, lin: 8, can: 8, i2c: 5, spi: 16 };
export const mostWords = (b: TrigBus) => Math.min(MOST[b.kind], b.kind === 'spi' ? Math.floor(128 / b.bits) : Infinity);
const any = (n: number) => 'X'.repeat(n);
export const startCond = (b: TrigBus): BusCond => ({ on: 'start', ...(b.kind === 'lin' ? { on: 'sync' as const } : {}), id: any(idBits(b, false)), ext: false, data: any(wordBits(b)), hi: b.kind === 'lin' ? any(8) : '', qual: 'EQ', dir: 'NOCARE', frame: 'DATA', err: 'SYNC', eop: 'LF' });
export const BUS_TRIG_INITIAL: TekBusTrig = { n: 1, bus: null, cond: startCond(SERIAL_DEFAULTS.uart) };

const nibble = (c: string) => (/x/i.test(c) ? 'XXXX' : parseInt(c, 16).toString(2).padStart(4, '0'));
// One word of `bits` from hex digits; null: more than it holds.
function hexWord(s: string, bits: number): string | null {
  const all = [...s].map(nibble).join('').padStart(bits, /^x+$/i.test(s) ? 'X' : '0'), over = all.length - bits;
  return all.slice(0, over).includes('1') ? null : all.slice(over);
}
function token(s: string, bits: number): (string | null)[] {
  if (s.startsWith('"')) return [...s.replaceAll('"', '')].map((c) => hexWord(c.codePointAt(0)!.toString(16), bits));
  const b = /^0b([01x]+)$/i.exec(s), digits = Math.ceil(bits / 4), h = s.length > digits ? s.replace(/^0x/i, '') : s;
  if (b) return [b[1].length > bits ? null : b[1].toUpperCase().padStart(bits, '0')];
  if (!/^[\da-fx]+$/i.test(h) || (h.length > digits && h.length % digits)) return [null];
  return h.length <= digits ? [hexWord(h, bits)] : h.match(new RegExp(`.{${digits}}`, 'g'))!.map((x) => hexWord(x, bits));
}
// Words typed as hex ("9F 0X", X any digit), "text" in quotes or 0b…, as the scope's pattern; null: not understood, or
// more than `most`. Nothing typed: any one word.
export function patternOf(text: string, bits: number, most: number): string | null {
  const words = (text.match(/"[^"]*"|[^\s,]+/g) ?? []).flatMap((s) => token(s, bits));
  if (words.length > most || words.includes(null)) return null;
  return words.join('') || any(bits);
}
const group = (g: string) => (g.includes('X') ? 'X' : parseInt(g, 2).toString(16).toUpperCase());
const patternWords = (p: string, bits: number) => p.match(new RegExp(`.{${bits}}`, 'g')) ?? [];
export const patternText = (p: string, bits: number) => patternWords(p, bits).map((w) => {
  const groups = w.match(new RegExp(`^.{${bits % 4 || 4}}|.{4}`, 'g'))!;
  return groups.some((g) => /X/.test(g) && /[01]/.test(g)) ? `0b${w}` : groups.map(group).join('');
}).join(' ');

// ---------------------------------------------------------------- the settings, each as its command and its answer
// Words in the manual's spelling: the capitals are the short answer (VERBose 0), all of it the long one.
type Word = readonly [value: unknown, word: string];
const says = (word: string, answer: string) => word.toUpperCase().startsWith(answer) && answer.startsWith(word.replace(/[a-z]+$/, ''));
// part and key: where it is held. out '': not sent. read undefined: something the panel does not offer.
type Item = { part: 'bus' | 'cond'; key: string; path: string; out: (v: never, b: TrigBus) => string; read: (s: string, b: TrigBus) => unknown };
const choice = (part: Item['part'], key: string, path: string, words: readonly Word[]): Item =>
  ({ part, key, path, out: (v: unknown) => words.find((w) => w[0] === v)?.[1] ?? '', read: (s) => words.find((w) => says(w[1], s))?.[0] });
const number = (key: string, path: string, out: (v: number) => number): Item => ({ part: 'bus', key, path, out: (v: number) => String(out(v)), read: (s) => +s });
const known = (s: string) => { const k = trigSrcOf(s); return k >= 0 ? k : undefined; };
const source = (key: string, path: string): Item => ({ part: 'bus', key, path, out: srcName, read: known });
const pattern = (key: string, path: string): Item => ({ part: 'cond', key, path, out: (v: string) => `"${v}"`, read: (s) => s.replaceAll('"', '').toUpperCase() });
const data = (at: string, value = `${at}:VALue`): Item[] => [
  { part: 'cond', key: 'data', path: `${at}:SIZe`, out: (v: string, b) => String(v.length / wordBits(b)), read: () => '' }, // its value follows
  pattern('data', value),
];
const tens = (lo: number, hi: number) => (v: number) => clamp(Math.round(v / 10) * 10, lo, hi);
const QUALS: Word[] = [['EQ', 'EQual'], ['UNEQ', 'UNEQual'], ['LESS', 'LESSthan'], ['LESSEQ', 'LESSEQual'], ['MORE', 'MOREthan'], ['MOREEQ', 'MOREEQual']];
const flags = (yes: string, no: string): Word[] => [[true, yes], [false, no]];
const MATCH: Word[] = [['id', 'IDentifier'], ['data', 'DATA'], ['iddata', 'IDANDDATA']];

// Paths under BUS:B<n>:, or with @ under TRIGger:A:BUS:B<n>:. The order is the one they are sent in: a field's size and
// mode before its value, SPI's framing before the condition it allows (another is refused, event 221).
const ITEMS: Record<Kind, Item[]> = {
  uart: [
    source('src', 'RS232C:RX:SOUrce'), number('baud', 'RS232C:BITRate', (v) => clamp(Math.round(v), 50, 10e6)), number('bits', 'RS232C:DATABits', (v) => v),
    choice('bus', 'parity', 'RS232C:PARity', [['none', 'NONe'], ['even', 'EVEN'], ['odd', 'ODD']]), choice('bus', 'idleLow', 'RS232C:POLarity', flags('NORMal', 'INVERTed')),
    choice('cond', 'eop', 'RS232C:DELIMiter', [['NUL', 'NULl'], ['LF', 'LF'], ['CR', 'CR'], ['SP', 'SPace'], ['XFF', 'XFF']]),
    choice('cond', 'on', '@RS232C:CONDition', [['start', 'RXSTArt'], ['data', 'RXDATA'], ['end', 'RXENDPacket']]), ...data('@RS232C:RX:DATa'),
  ],
  lin: [
    source('src', 'LIN:SOUrce'), number('baud', 'LIN:BITRate', tens(800, 100e3)), choice('bus', 'sum', 'LIN:STANDard', [['1', 'V1X'], ['2', 'V2X'], ['any', 'MIXed']]),
    choice('bus', 'idleLow', 'LIN:POLarity', flags('INVerted', 'NORMal')),
    choice('cond', 'on', '@LIN:CONDition', [...MATCH, ['sync', 'SYNCField'], ['wake', 'WAKEup'], ['sleep', 'SLEEP'], ['error', 'ERROR']]), pattern('id', '@LIN:IDentifier:VALue'),
    choice('cond', 'qual', '@LIN:DATa:QUALifier', [...QUALS, ['IN', 'INrange'], ['OUT', 'OUTrange']]), ...data('@LIN:DATa'), pattern('hi', '@LIN:DATa:HIVALue'),
    choice('cond', 'err', '@LIN:ERRTYPE', [['SYNC', 'SYNC'], ['PAR', 'PARity'], ['CH', 'CHecksum']]),
  ],
  can: [
    source('src', 'CAN:SOUrce'), number('baud', 'CAN:BITRate', tens(10e3, 1e6)), number('sample', 'CAN:SAMPLEpoint', Math.round),
    { part: 'bus', key: 'high', path: 'CAN:PRObe', out: (v: boolean) => (v ? 'CANH' : 'TX'), read: (s) => /^(CANH|DIFF)/.test(s) },
    choice('cond', 'on', '@CAN:CONDition', [...MATCH, ['start', 'SOF'], ['frame', 'FRAMEtype'], ['end', 'EOF'], ['ack', 'ACKMISS'], ['error', 'ERROR']]),
    choice('cond', 'frame', '@CAN:FRAMEtype', [['DATA', 'DATa'], ['REM', 'REMote'], ['ERR', 'ERRor'], ['OVERL', 'OVERLoad']]),
    choice('cond', 'ext', '@CAN:IDentifier:MODe', flags('EXTended', 'STandard')), pattern('id', '@CAN:IDentifier:VALue'),
    choice('cond', 'qual', '@CAN:DATa:QUALifier', QUALS), ...data('@CAN:DATa'),
  ],
  i2c: [
    source('scl', 'I2C:CLOCk:SOUrce'), source('sda', 'I2C:DATa:SOUrce'),
    choice('cond', 'on', '@I2C:CONDition', [['start', 'STARt'], ['rstart', 'REPEATstart'], ['stop', 'STOP'], ['ack', 'ACKMISS'], ['id', 'ADDRess'], ['data', 'DATA'], ['iddata', 'ADDRANDDATA']]),
    choice('cond', 'ext', '@I2C:ADDRess:MODe', flags('ADDR10', 'ADDR7')), pattern('id', '@I2C:ADDRess:VALue'),
    choice('cond', 'dir', '@I2C:DATa:DIRection', [['READ', 'READ'], ['WRITE', 'WRITE'], ['NOCARE', 'NOCARE']]), ...data('@I2C:DATa'),
  ],
  spi: [
    source('clk', 'SPI:CLOCk:SOUrce'), source('data', 'SPI:DATa:OUT:SOUrce'),
    // Its framing says whether there is a chip select, which then follows.
    { part: 'bus', key: 'cs', path: 'SPI:FRAMING', out: (v: number | null) => (v === null ? 'IDLEtime' : 'SS'), read: (s) => (s.startsWith('IDLE') ? null : 0) },
    { part: 'bus', key: 'cs', path: 'SPI:SELect:SOUrce', out: (v: number | null) => (v === null ? '' : srcName(v)), read: (s, b) => (b.kind === 'spi' && b.cs === null ? null : known(s)) },
    number('idle', 'SPI:IDLETime', (v) => clamp(v, 10e-9, 1e-3)), number('bits', 'SPI:DATa:SIZe', (v) => v), choice('bus', 'msb', 'SPI:BITOrder', flags('MSB', 'LSB')),
    choice('bus', 'rising', 'SPI:CLOCk:POLarity', flags('RISe', 'FALL')), choice('bus', 'csHigh', 'SPI:SELect:POLarity', flags('HIGH', 'LOW')),
    { part: 'cond', key: 'on', path: '@SPI:CONDition', out: (v: BusOn, b) => (v === 'data' ? 'MOSI' : b.kind === 'spi' && b.cs === null ? 'STARTofframe' : 'SS'), read: (s) => (s === 'MOSI' ? 'data' : /^(SS|START)/.test(s) ? 'start' : undefined) },
    ...data('@SPI:DATa', '@SPI:DATa:OUT:VALue'),
  ],
};
// What a decoder of the panel's does not have, set once with the bus: the other line off, its levels upright.
const FIXED: Record<Kind, string[]> = {
  uart: ['RS232C:TX:SOUrce OFF'], lin: ['LIN:IDFORmat NOPARity'], can: ['@CAN:DATa:DIRection NOCARE'], i2c: ['I2C:ADDRess:RWINClude OFF'], spi: ['SPI:DATa:IN:SOUrce OFF', 'SPI:DATa:OUT:POLarity HIGH'],
};
const NAME: Record<Kind, string> = { uart: 'RS232C', lin: 'LIN', can: 'CAN', i2c: 'I2C', spi: 'SPI' };
const at = (n: number, path: string) => (path.startsWith('@') ? `TRIGger:A:BUS:B${n}:${path.slice(1)}` : `BUS:B${n}:${path}`);

type Set = { bus: TrigBus; cond: BusCond };
const valueOf = ({ part, key }: Item, v: Set) => (v[part] as Record<string, unknown>)[key] as never;
const sent = (i: Item, v: Set) => i.out(valueOf(i, v), v.bus);
const hasBus = (b: TekBusTrig | null): b is TekBusTrig & Set => !!b?.bus;

// From `a` to `b`: what differs, or all of it for another bus or kind (a null: not known, as another type was on).
export function busTrigCommands(a: TekBusTrig | null, b: TekBusTrig): string[] {
  if (!hasBus(b)) return [];
  const kind = b.bus.kind, was = hasBus(a) && a.n === b.n && a.bus.kind === kind ? a : null;
  const items = ITEMS[kind].map((i) => [i.path, sent(i, b), was && sent(i, was)] as const).filter(([, v, old]) => v && v !== old).map(([path, v]) => `${at(b.n, path)} ${v}`);
  return was ? items : [`TRIGger:A:BUS:SOUrce B${b.n}`, at(b.n, `TYPe ${NAME[kind]}`), ...FIXED[kind].map((c) => at(b.n, c)), ...items];
}

// Which bus the trigger is on and what each is (every model has B1 and B2), then that bus's settings.
export const BUS_WHICH = 'TRIGger:A:BUS:SOUrce?;:BUS:B1:TYPe?;:BUS:B2:TYPe?';
export function whichBus(u: readonly (string | Uint8Array)[]): { n: number; kind: Kind | null } {
  const n = +String(u[0]).slice(1) || 1;
  return { n, kind: (Object.keys(NAME) as Kind[]).find((k) => NAME[k] === String(u[n])) ?? null };
}
export const busTrigQuery = (n: number, kind: Kind) => ITEMS[kind].map((i) => `${at(n, i.path)}?`).join(';:');
export function busTrigOf(u: readonly (string | Uint8Array)[], n: number, kind: Kind): TekBusTrig {
  const v = { bus: { ...SERIAL_DEFAULTS[kind] } as TrigBus, cond: startCond(SERIAL_DEFAULTS[kind]) };
  for (const [k, i] of ITEMS[kind].entries()) {
    const x = i.read(String(u[k] ?? ''), v.bus);
    if (x === undefined) return { ...BUS_TRIG_INITIAL, n };
    Object.assign(v[i.part], { [i.key]: x });
  }
  return { n, ...v };
}

// ---------------------------------------------------------------- the panel's decoders and the trigger's bus
// Whether the scope's bus is set up as this decoder, as far as the scope keeps its settings.
export const sameBus = (a: SerialBus | null, b: TrigBus | null) => {
  if (!a || !b || a.kind === 'par' || a.kind !== b.kind) return false;
  const cond = startCond(a);
  return ITEMS[a.kind].every((i) => i.part === 'cond' || sent(i, { bus: a, cond }) === sent(i, { bus: b, cond }));
};
// The trigger on decoder `b`: its condition kept where it still fits.
export function withBus(tr: TekBusTrig, b: TrigBus): TekBusTrig {
  const bus = { ...b, thr: null };
  return { ...tr, bus, cond: tr.bus?.kind === b.kind && wordBits(tr.bus) === wordBits(b) ? tr.cond : startCond(bus) };
}
// The trigger levels of its channels: the decoder's threshold, else halfway up the signal shown (`middle`; null: none).
export const busLevels = (b: TrigBus, levels: number[], middle: (ch: number) => number | null) =>
  levels.map((v, k) => (serialSources(b).some((s) => !isDigSrc(s) && s === k) ? (b.thr ?? middle(k) ?? v) : v));
