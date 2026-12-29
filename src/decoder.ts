// The meter's protocol decoder without SCPI traffic: its setup fields and protocols (DEC:*, from FW.v022), the
// result and event types io/decoder.ts reads into the store, and how the events table shows and filters them.
import { N_, t } from './i18n';
import type { Caps } from './caps';
import type { Unit } from './device';

// The meter's decoder (io/decoder.ts readDecoder): `on` its DEC:STAT?, `res` its DEC:RES? (null: no result),
// `table` the events of the last revision downloaded, `offAtMeter` the meter switched it off while shown.
// Replaced at most twice a second, never per frame.
export type DecRes = { status: string; protocol: string; events: number; lost: number; dropped: number; hash: string; revision: number };
// id: id_hex, '' when none; extra: the protocol's own non-empty columns (io/decoder.ts parseDecCsv).
export type DecEvent = { start: number; kind: string; id: string; hex: string; ascii: string; flags: string; extra: Record<string, string> };
export type DecTable = { revision: number; events: DecEvent[]; csv: string }; // csv: DEC:DATA? as sent (the CSV button)
export type Decoder = { on: boolean; res: DecRes | null; table: DecTable | null; offAtMeter: boolean };

// ---- The meter's protocol decoder setup (DEC:*, from FW.v022). Source: OpenOSC src/scpi/decode_settings.cpp
// (checked on main after 0.24.3) and docs/SCPI_DESKTOP.md → Protocol decoder setup. Each setting node came with
// its protocol, except DEC:CRSF:BAUD (FW.crsfBaud). Keywords are the short
// forms the DEC:…? queries answer with; a refused value changes nothing at the meter.
type Opt = { id: string; label: string };
export type DecField = { label: string; path: string } & (
  | { kind: 'choice'; options: readonly Opt[]; def: string }
  | { kind: 'int' | 'volt' | 'time' | 'pct'; min: number; max: number; def: number }
);
const opts = (...ids: string[]): Opt[] => ids.map((id) => ({ id, label: id }));
const CHANS: Opt[] = [{ id: 'CHAN1', label: 'CH1' }, { id: 'CHAN2', label: 'CH2' }];
const ORDER: Opt[] = [{ id: 'LSBF', label: N_('LSB first') }, { id: 'MSBF', label: N_('MSB first') }];
const IDLE: Opt[] = [{ id: 'NORM', label: N_('Idle high') }, { id: 'INV', label: N_('Idle low') }];
const VOLT = (max: number, def: number, min = -max) => ({ kind: 'volt', min, max, def }) as const;
const BAUD = (def: number) => ({ kind: 'int', min: 50, max: 20_000_000, def }) as const;
export const DEC_FIELDS = {
  src: { label: N_('Source'), path: 'DEC:UART:SOUR', kind: 'choice', options: CHANS, def: 'CHAN1' }, // LIN:SOUR is the same field
  baud: { label: N_('Baud'), path: 'DEC:UART:BAUD', ...BAUD(115_200) },
  bits: { label: N_('Data bits'), path: 'DEC:UART:BITS', kind: 'choice', options: opts('5', '6', '7', '8', '9'), def: '8' },
  par: { label: N_('Parity'), path: 'DEC:UART:PAR', kind: 'choice', options: [{ id: 'NONE', label: N_('None') }, { id: 'EVEN', label: N_('Even') }, { id: 'ODD', label: N_('Odd') }, { id: 'MARK', label: N_('Mark') }, { id: 'SPAC', label: N_('Space') }], def: 'NONE' },
  stop: { label: N_('Stop bits'), path: 'DEC:UART:STOP', kind: 'choice', options: opts('1', '1.5', '2'), def: '1' },
  order: { label: N_('Bit order'), path: 'DEC:UART:BITO', kind: 'choice', options: ORDER, def: 'LSBF' },
  pol: { label: 'Polarity', path: 'DEC:UART:POL', kind: 'choice', options: IDLE, def: 'NORM' },
  rs232Thr: { label: N_('Threshold'), path: 'DEC:RS232:THR', ...VOLT(25, 0) },
  rs485Src: { label: N_('Source'), path: 'DEC:RS485:SOUR', kind: 'choice', options: [{ id: 'DIFF', label: 'CH1 − CH2' }, { id: 'CHAN1', label: 'RO on CH1' }, { id: 'CHAN2', label: 'RO on CH2' }], def: 'DIFF' },
  rs485Pol: { label: 'Polarity', path: 'DEC:RS485:POL', kind: 'choice', options: IDLE, def: 'NORM' },
  rs485Thr: { label: N_('Threshold CH1 − CH2'), path: 'DEC:RS485:THR', ...VOLT(400, 0) },
  i2cSda: { label: 'SDA', path: 'DEC:I2C:SDA', kind: 'choice', options: CHANS, def: 'CHAN1' },
  spiSclk: { label: N_('Clock'), path: 'DEC:SPI:SCLK', kind: 'choice', options: CHANS, def: 'CHAN2' },
  spiMode: { label: N_('Mode'), path: 'DEC:SPI:MODE', kind: 'choice', options: opts('0', '1', '2', '3'), def: '0' },
  spiBits: { label: N_('Bits a word'), path: 'DEC:SPI:BITS', kind: 'choice', options: opts(...Array.from({ length: 13 }, (_, i) => String(i + 4))), def: '8' },
  spiOrder: { label: N_('Bit order'), path: 'DEC:SPI:BITO', kind: 'choice', options: ORDER, def: 'MSBF' },
  spiWord: { label: N_('Word starts'), path: 'DEC:SPI:WORD', kind: 'choice', options: [{ id: 'PAUS', label: N_('After a pause') }, { id: 'MAN', label: N_('At a point') }], def: 'PAUS' },
  spiPause: { label: N_('Pause'), path: 'DEC:SPI:PAUS', kind: 'time', min: 1e-9, max: 0.1, def: 10e-6 },
  spiPoint: { label: N_('First word at point'), path: 'DEC:SPI:POIN', kind: 'int', min: 0, max: 2_147_483_647, def: 0 },
  linBaud: { label: N_('Baud'), path: 'DEC:LIN:BAUD', ...BAUD(19_200) },
  linChk: { label: N_('Checksum'), path: 'DEC:LIN:CHEC', kind: 'choice', options: [{ id: 'CLAS', label: N_('Classic') }, { id: 'ENH', label: N_('Enhanced') }], def: 'ENH' },
  canSrc: { label: N_('Source'), path: 'DEC:CAN:SOUR', kind: 'choice', options: [{ id: 'CHAN1', label: N_('RXD on CH1') }, { id: 'CHAN2', label: N_('RXD on CH2') }, { id: 'DIFF', label: N_('CANH − CANL') }], def: 'CHAN1' },
  canRate: { label: N_('Bit rate'), path: 'DEC:CAN:BITR', kind: 'int', min: 5000, max: 1_000_000, def: 500_000 },
  canSamp: { label: N_('Sample point %'), path: 'DEC:CAN:SAMP', kind: 'pct', min: 10, max: 90, def: 75 },
  fdRate: { label: N_('FD data rate'), path: 'DEC:CAN:FD:BITR', kind: 'int', min: 5000, max: 10_000_000, def: 2_000_000 },
  fdSamp: { label: N_('FD sample point %'), path: 'DEC:CAN:FD:SAMP', kind: 'pct', min: 10, max: 90, def: 75 },
  canThr: { label: N_('Threshold CANH − CANL'), path: 'DEC:CAN:THR', ...VOLT(400, 0.7) },
  thr1: { label: N_('CH1 threshold'), path: 'DEC:THR:CHAN1', ...VOLT(400, 1.65) },
  thr2: { label: N_('CH2 threshold'), path: 'DEC:THR:CHAN2', ...VOLT(400, 1.65) },
  hystMode: { label: N_('Hysteresis'), path: 'DEC:HYST:MODE', kind: 'choice', options: [{ id: 'AUTO', label: 'Auto' }, { id: 'MAN', label: N_('Manual') }], def: 'AUTO' },
  hyst: { label: N_('Hysteresis band'), path: 'DEC:HYST', ...VOLT(100, 0.2, 0) },
  sbusPol: { label: 'Polarity', path: 'DEC:SBUS:POL', kind: 'choice', options: IDLE, def: 'INV' },
  dshotMode: { label: N_('Mode'), path: 'DEC:DSHOT:MODE', kind: 'choice', options: [{ id: 'NORM', label: N_('Unidirectional') }, { id: 'BID', label: N_('Bidirectional') }], def: 'NORM' },
  crsfBaud: { label: N_('Baud'), path: 'DEC:CRSF:BAUD', kind: 'int', min: 50_000, max: 6_000_000, def: 420_000 }, // the meter keeps it to 100
  dcfPol: { label: 'Polarity', path: 'DEC:DCF77:POL', kind: 'choice', options: [{ id: 'NORM', label: N_('Idle high (active-low pulses)') }, { id: 'INV', label: N_('Idle low (active-high pulses)') }], def: 'NORM' },
  dcfMode: { label: N_('Signal'), path: 'DEC:DCF77:MODE', kind: 'choice', options: [{ id: 'BASE', label: N_('Baseband pulses') }, { id: 'AM', label: N_('77.5 kHz AM carrier') }], def: 'BASE' },
  sdiPol: { label: 'Polarity', path: 'DEC:SDI12:POL', kind: 'choice', options: IDLE, def: 'INV' },
  smbPec: { label: 'PEC', path: 'DEC:SMB:PEC', kind: 'choice', options: [{ id: 'OFF', label: N_('Off') }, { id: 'ON', label: N_('On') }, { id: 'AUTO', label: 'Auto' }], def: 'AUTO' },
  swdTurn: { label: N_('Turnaround clocks'), path: 'DEC:SWD:TURN', kind: 'choice', options: opts('1', '2', '3', '4'), def: '1' },
  swdData: { label: N_('Data phase after WAIT/FAULT'), path: 'DEC:SWD:DATA', kind: 'choice', options: [{ id: 'OFF', label: N_('Off') }, { id: 'ON', label: N_('On') }], def: 'OFF' },
} as const satisfies Record<string, DecField>;
export type DecKey = keyof typeof DEC_FIELDS;
type DecValues = Record<DecKey, string | number>; // a choice's keyword, else the value in V, s, % or baud
export type DecSetup = { prot: string } & DecValues; // prot: DEC:PROT? (the protocol while on, else OFF)
export const DEC_DEFAULTS = Object.fromEntries(Object.entries(DEC_FIELDS).map(([k, f]) => [k, f.def])) as DecValues;

// `lines`: the single-ended inputs it decodes, whose thresholds (DEC:THR:CHANn) apply: its source, both
// channels, or a source that may be differential (CH1 − CH2 uses the protocol's own threshold). RS-232 has its own.
// `rcLabel`: the label where the device decodes RC-5/RC-6 too (`irRc`).
type DecProtocol = { id: string; group: DecGroup; label: string; rcLabel?: string; lines: 'src' | 'both' | 'rs485' | 'can' | 'none'; fields: readonly DecKey[]; labels?: Partial<Record<DecKey, string>> };
// Groups shown as rows, so a user finds a protocol by its field instead of reading every button.
export const DEC_GROUPS = [
  { id: 'common', label: N_('Serial and buses') },
  { id: 'field', label: N_('Automotive and industrial') },
  { id: 'rc', label: N_('Drones and RC') },
  { id: 'chip', label: N_('Chips and debug') },
  { id: 'other', label: N_('LEDs, IR and time signals') },
] as const;
type DecGroup = (typeof DEC_GROUPS)[number]['id'];
const SERIAL: DecKey[] = ['baud', 'bits', 'par', 'stop', 'order'];
const RS485: DecKey[] = ['rs485Src', 'rs485Pol', 'rs485Thr'];
// ponytail: LIN's per-ID frame length (DEC:LIN:LENG, 64 IDs, default unknown) is left to the meter's menu.
export const DEC_PROTOCOLS: readonly DecProtocol[] = [
  { id: 'UART', group: 'common', label: 'UART', lines: 'src', fields: ['src', ...SERIAL, 'pol'] },
  { id: 'I2C', group: 'common', label: 'I²C', lines: 'both', fields: ['i2cSda'] },
  { id: 'SPI', group: 'common', label: 'SPI', lines: 'both', fields: ['spiSclk', 'spiMode', 'spiBits', 'spiOrder', 'spiWord', 'spiPause', 'spiPoint'] },
  { id: 'LIN', group: 'field', label: 'LIN', lines: 'src', fields: ['src', 'linBaud', 'linChk'] },
  { id: 'CAN', group: 'field', label: N_('CAN / CAN FD'), lines: 'can', fields: ['canSrc', 'canRate', 'canSamp', 'fdRate', 'fdSamp', 'canThr'] }, // CANFD is an alias: never sent
  { id: 'RS232', group: 'common', label: 'RS-232', lines: 'none', fields: ['src', ...SERIAL, 'rs232Thr'] },
  { id: 'RS485', group: 'common', label: 'RS-485 / 422', lines: 'rs485', fields: [...RS485, ...SERIAL] },
  { id: 'DMX512', group: 'field', label: 'DMX512', lines: 'rs485', fields: RS485 },
  { id: 'ONEWIRE', group: 'common', label: '1-Wire', lines: 'src', fields: ['src'] },
  { id: 'MODBUS', group: 'field', label: N_('Modbus RTU'), lines: 'rs485', fields: [...RS485, 'baud', 'par', 'stop'] },
  { id: 'WS2812', group: 'other', label: 'WS2812', lines: 'src', fields: ['src'] },
  { id: 'IR', group: 'other', label: N_('IR (NEC)'), rcLabel: 'IR (NEC, RC-5, RC-6)', lines: 'src', fields: ['src'] },
  { id: 'MDIO', group: 'chip', label: 'MDIO', lines: 'both', fields: ['src'], labels: { src: 'MDC' } },
  // Framing fixed by the firmware: MAVLink 8N1 at UART's baud, CRSF 8N1 at its own baud (420 kbaud before
  // FW.crsfBaud), SBUS 100 kbaud 8E2; DShot finds its rate.
  { id: 'MAVLINK', group: 'rc', label: 'MAVLink', lines: 'src', fields: ['src', 'baud', 'pol'] },
  { id: 'SBUS', group: 'rc', label: 'SBUS', lines: 'src', fields: ['src', 'sbusPol'] },
  { id: 'CRSF', group: 'rc', label: 'CRSF', lines: 'src', fields: ['src', 'crsfBaud', 'pol'] },
  { id: 'DSHOT', group: 'rc', label: 'DShot', lines: 'src', fields: ['src', 'dshotMode'] },
  { id: 'DCF77', group: 'other', label: 'DCF77', lines: 'src', fields: ['src', 'dcfPol', 'dcfMode'] },
  { id: 'SDI12', group: 'field', label: 'SDI-12', lines: 'src', fields: ['src', 'sdiPol'] },
  { id: 'SMBUS', group: 'chip', label: 'SMBus', lines: 'both', fields: ['i2cSda', 'smbPec'] },
  { id: 'SWD', group: 'chip', label: 'SWD', lines: 'both', fields: ['src', 'swdTurn', 'swdData'], labels: { src: 'SWCLK' } },
  { id: 'CJTAG', group: 'chip', label: 'cJTAG', lines: 'both', fields: ['src'], labels: { src: 'TCKC' } },
  { id: 'I3C', group: 'chip', label: 'I³C', lines: 'both', fields: ['i2cSda'] },
];
// Every protocol on every firmware with setup: one the meter lacks is refused (-224) and named then
// (io/decoder.ts flushDec). Its settings arrived with it, so a protocol the meter takes answers them all.
export const decProtocols = (d: NonNullable<Caps['decoder']>) =>
  d.setup ? DEC_PROTOCOLS.map((p) => (p.rcLabel && d.irRc ? { ...p, label: p.rcLabel } : p)) : [];
// One input (`oneInput`: the reason): protocols on both lines and sources other than CH1 are refused (-221).
export const decOptions = (f: DecField & { kind: 'choice' }, oneInput: string | undefined): (Opt & { disabled?: boolean; title?: string })[] =>
  oneInput && /:(SOUR|SDA|SCLK)$/.test(f.path)
    ? f.options.map((o) => (o.id === 'CHAN1' ? o : { ...o, disabled: true, title: oneInput }))
    : [...f.options];
// `crsfBaud`: the meter has DEC:CRSF:BAUD; without it the field is never shown, sent or queried (an unknown
// query gets no reply: a timeout and a resync on every settings read).
export function decProtocol(id: string, crsfBaud = false): DecProtocol | undefined {
  const p = DEC_PROTOCOLS.find((x) => x.id === id);
  return p && !crsfBaud && p.fields.includes('crsfBaud') ? { ...p, fields: p.fields.filter((k) => k !== 'crsfBaud') } : p;
}

export const decReadFields = (p: DecProtocol): DecKey[] => [...p.fields, 'thr1', 'thr2', 'hystMode', 'hyst'];

// The settings in force for this protocol and these values, in form order (a field another one switches
// off, such as SPI's pause in point mode, is left out).
export function decFields(prot: string, v: DecValues, crsfBaud = false): DecKey[] {
  const p = decProtocol(prot, crsfBaud);
  if (!p) return [];
  const chan = (src: string | number) => (src === 'CHAN1' ? ['thr1' as const] : src === 'CHAN2' ? ['thr2' as const] : []);
  const lines = { src: chan(v.src), both: ['thr1', 'thr2'] as const, rs485: chan(v.rs485Src), can: chan(v.canSrc), none: [] }[p.lines];
  const off: Partial<Record<DecKey, boolean>> = {
    rs485Thr: v.rs485Src !== 'DIFF', canThr: v.canSrc !== 'DIFF', spiPause: v.spiWord !== 'PAUS', spiPoint: v.spiWord !== 'MAN',
  };
  return [...p.fields.filter((k) => !off[k]), ...lines, 'hystMode', ...(v.hystMode === 'MAN' ? ['hyst' as const] : [])];
}

// The channel a level is on, so its unit (OpenOSC decode_settings.cpp): a difference is CH1's, the hysteresis CH1's too
// unless only CH2 is read.
export function decLevelCh(k: DecKey, v: DecSetup): 0 | 1 {
  if (k === 'thr2') return 1;
  if (k === 'thr1' || k === 'rs485Thr' || k === 'canThr') return 0;
  const src = { src: v.src, none: v.src, rs485: v.rs485Src, can: v.canSrc, both: 'CHAN1' }[decProtocol(v.prot)?.lines ?? 'both'];
  return src === 'CHAN2' ? 1 : 0;
}

const DEC_STEP = { int: 1, volt: 1e-3, time: 1e-9, pct: 0.1 };
const DEC_UNIT = { int: '', time: ' s', pct: ' %' };
// Why the meter would refuse this value (-222 range/step, -221 the CAN FD rate below the nominal), else null.
export function decRefusal(k: DecKey, v: number, cur: DecValues, level: Unit = 'V'): string | null {
  const f: DecField = DEC_FIELDS[k];
  if (f.kind === 'choice') return null;
  const unit = f.kind === 'volt' ? ` ${level}` : DEC_UNIT[f.kind];
  if (!Number.isFinite(v) || v < f.min || v > f.max) return t('{label}: {min} to {max}', { label: t(f.label), min: `${f.min}${unit}`, max: `${f.max}${unit}` });
  const steps = v / DEC_STEP[f.kind];
  if (Math.abs(steps - Math.round(steps)) > 1e-6 * Math.max(1, Math.abs(steps))) return t('{label}: in steps of {step}', { label: t(f.label), step: `${DEC_STEP[f.kind]}${unit}` });
  if (k === 'fdRate' && v < +cur.canRate) return t("The FD data rate can't be below the bit rate ({rate})", { rate: cur.canRate });
  if (k === 'canRate' && v > +cur.fdRate) return t("The bit rate can't be above the FD data rate ({rate}): raise that first", { rate: cur.fdRate });
  return null;
}

// The SCPI argument: a keyword as is, numbers on the field's step (time in ns, an exact integer).
export function decArg(k: DecKey, v: string | number): string {
  const f: DecField = DEC_FIELDS[k];
  if (f.kind === 'choice') return String(v);
  return f.kind === 'time' ? `${Math.round(+v * 1e9)}NS` : f.kind === 'int' ? String(Math.round(+v)) : (+v).toFixed(f.kind === 'volt' ? 3 : 1);
}

// A DEC:…? reply as the field's value; undefined when it isn't one (NAN, an unknown keyword).
export function decValue(k: DecKey, reply: string): string | number | undefined {
  const f: DecField = DEC_FIELDS[k];
  if (f.kind === 'choice') return f.options.find((o) => o.id === reply.trim().toUpperCase())?.id;
  const v = parseFloat(reply);
  return Number.isFinite(v) ? v : undefined;
}

// A whole WS2812 pixel (`ws2812_led`: id_hex = LED number, data_hex = "GG RR BB", the wire's order) as the meter's
// table shows it: LED number in decimal, colour as #RRGGBB (table_text.cpp). A partial pixel: null, shown raw.
export function ws2812Led(e: DecEvent) {
  const m = e.kind === 'ws2812_led' ? /^([0-9A-F]{2}) ([0-9A-F]{2}) ([0-9A-F]{2})$/i.exec(e.hex) : null;
  return m && /^[0-9A-F]+$/i.test(e.id) ? { led: parseInt(e.id, 16), rgb: `#${m[2]}${m[1]}${m[3]}`.toUpperCase() } : null;
}

// An SBUS frame's channels (data_hex "03E0 0400 …", one 11-bit value each) in decimal, as RC tools show them.
export const sbusChannels = (e: DecEvent) =>
  e.kind === 'sbus_frame' && /^[0-9A-F]{4}( [0-9A-F]{4})*$/i.test(e.hex) ? e.hex.split(' ').map((h) => parseInt(h, 16)).join(' ') : null;

// The value of a whole event as the meter's own table words it (OpenOSC table_text.cpp), from id_hex, data_hex and
// aux_hex: the CSV has no `field` word. null (a fragment, another kind): the table shows the hex.
const hx = (v: number) => v.toString(16).toUpperCase().padStart(2, '0');
const CRSF_TYPES: Record<number, string> = {
  0x02: 'GPS', 0x07: 'VARIO', 0x08: 'BATTERY', 0x09: 'BARO_ALT', 0x14: 'LINK_STATS', 0x16: 'RC_CHANNELS', 0x21: 'ATTITUDE', 0x22: 'FLIGHT_MODE',
};
const MODBUS_FN: Record<number, string> = {
  1: 'Read Coils', 2: 'Read Discrete Inputs', 3: 'Read Holding Registers', 4: 'Read Input Registers',
  5: 'Write Single Coil', 6: 'Write Single Register', 15: 'Write Multiple Coils', 16: 'Write Multiple Registers',
};
const SWD_ACK: Record<number, string> = { 1: 'OK', 2: 'WAIT', 4: 'FAULT', 7: 'NO ACK' };
// 16 channels of 11 bits, LSB first.
const channels11 = (b: number[]) => Array.from({ length: 16 }, (_, c) => {
  let v = 0;
  for (let k = 0; k < 11; k++) { const bit = c * 11 + k; v |= ((b[bit >> 3] >> (bit & 7)) & 1) << k; }
  return v;
}).join(' ');
function dshotTelemetry(e: DecEvent, id: number, _: number[], aux: number) {
  if (e.flags.includes('CHECK_FAILED')) return 'bad reply';
  if (e.flags.includes('NOTE')) return 'stopped';
  const val = id & 0xff, period = aux & 0xffffff;
  // Extended telemetry: bit 8 clear and bits 9–11 not all clear, the type in bits 8–11. Else the eRPM period (µs).
  if (id & 0x100 || !(id & 0xe00)) return `${Math.floor(60_000_000 / period)} eRPM  ${period} us`;
  const type = id >> 8;
  return type === 2 ? `${val} C` : type === 4 ? `${(val / 4).toFixed(2)} V` : type === 6 ? `${val} A` : `EDT ${e.id}`;
}
// aux bits 12–14: minute, hour and date valid; aux & 63: bits received. data_hex: bits 0–58, LSB first, BCD fields.
function dcf77(_: DecEvent, _id: number, b: number[], aux: number) {
  if ((aux & 0x7000) !== 0x7000) return `${aux & 63}/59 bits`;
  const bcd = (at: number, n: number) => String([1, 2, 4, 8, 10, 20, 40, 80].slice(0, n)
    .reduce((v, w, k) => v + w * ((b[(at + k) >> 3] >> ((at + k) & 7)) & 1), 0)).padStart(2, '0');
  return `20${bcd(50, 8)}-${bcd(45, 5)}-${bcd(36, 6)} ${bcd(29, 6)}:${bcd(21, 7)}`;
}
type Value = (e: DecEvent, id: number, b: number[], aux: number) => string | null;
// id_hex is the address (none in RC-6 modes other than 0), `at` the command's byte.
const ir = (at: number): Value => (e, _, b) => (e.id && b.length > at ? `addr ${e.id} cmd ${hx(b[at])}` : null);
const VALUES: Record<string, Value> = {
  sbus_frame: sbusChannels,
  crsf_frame: (e, id, b) => `${CRSF_TYPES[id] ?? `t${e.id}`} ${id === 0x16 ? channels11(b) : e.hex}`,
  modbus_frame: (e, id, [fn]) =>
    `${id ? `addr ${id}` : 'broadcast'} fn ${hx(fn & 0x7f)} ${fn & 0x80 ? `exception ${e.hex.slice(3)}` : MODBUS_FN[fn] ?? ''}`,
  dshot_frame: (_, id) => (id === 0 ? 'disarm' : id < 48 ? `cmd ${id}` : `${id} (${Math.floor(((id - 48) * 100) / 1999)}%)`),
  dshot_telemetry: dshotTelemetry,
  dcf77_frame: dcf77,
  ir_nec_frame: ir(2),
  ir_rc5_frame: ir(1),
  ir_rc6_frame: ir(1),
  // An OK transfer's data word: two 16-bit elements, low first.
  swd_frame: (e, _, _b, aux) => {
    const ack = SWD_ACK[aux & 7] ?? 'INVALID';
    return `${e.extra.rw} ${ack} ${ack === 'OK' ? e.hex.split(' ').reverse().join('') : ''}`;
  },
};
export const eventValue = (e: DecEvent) =>
  VALUES[e.kind]?.(e, parseInt(e.id, 16), e.hex.split(' ').map((h) => parseInt(h, 16)), parseInt(e.extra.aux_hex, 16))?.trimEnd() ?? null;

// The ASCII of events joined as a serial terminal shows it: CR, LF and CRLF break the line, TAB is a tab.
export const asciiText = (ascii: readonly string[]) =>
  ascii.join('').replace(/\\x0D\\x0A|\\x0D|\\x0A/gi, '\n').replace(/\\x09/gi, '\t');

// One DEC:DATA? CSV line's cells: only data_ascii is quoted (RFC 4180 doubled quotes).
const CELL = /("(?:[^"]|"")*"|[^,]*)(?:,|$)/g;
export const csvCells = (line: string) => Array.from(line.matchAll(CELL), ([, c]) => (c.startsWith('"') ? c.slice(1, -1).replaceAll('""', '"') : c));

export const decDetails = (extra: Record<string, string>) => Object.entries(extra).map(([k, v]) => `${k}=${v}`).join(' ');

// The table filter: `text` in any shown cell (start time aside), case ignored; `flagged`: only rows with flags.
export function decMatch(e: DecEvent, text: string, flagged: boolean) {
  if (flagged && !e.flags) return false;
  const q = text.trim().toLowerCase();
  const ws = ws2812Led(e);
  return !q || [e.kind, e.id, e.hex, eventValue(e) ?? '', e.ascii, e.flags, decDetails(e.extra), ws ? `led ${ws.led} ${ws.rgb}` : ''].some((c) => c.toLowerCase().includes(q));
}
