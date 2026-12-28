// Readable decoder values (eventValue, asciiText in src/decoder.ts) from hand-written DEC:DATA? CSV rows, as the
// meter's own table words them (OpenOSC table_text.cpp). Run: `npm run check`; alone: `npm run check:decvalues`.
import { assert, passed } from './assert.mts';
import { asciiText, decMatch, eventValue } from '../src/decoder.ts';
import { parseDecCsv } from '../src/io/decoder.ts';

const HEAD = 'event_index,start_s,kind,flags,id_hex,rw,data_hex,data_ascii,aux_hex';
// One event per row: [kind, id_hex, data_hex, aux_hex, flags, rw].
const ev = (kind: string, id = '', hex = '', aux = '00000000', flags = '', rw = '') =>
  parseDecCsv(`${HEAD}\n0,0.001,${kind},${flags},${id},${rw},${hex},"",${aux}`)[0];
const val = (...a: Parameters<typeof ev>) => eventValue(ev(...a));

// Modbus: address, function and its name; an exception; broadcast.
assert.equal(val('modbus_frame', '01', '03 00 6B 00 03'), 'addr 1 fn 03 Read Holding Registers');
assert.equal(val('modbus_frame', '11', '83 02'), 'addr 17 fn 03 exception 02');
assert.equal(val('modbus_frame', '00', '06 00 01 00 03'), 'broadcast fn 06 Write Single Register');
assert.equal(val('modbus_frame', '01', '41 00'), 'addr 1 fn 41', 'an unnamed function: its code only');
// CRSF: RC channels 16 × 11 bits (ch1 = bits 0–10, ch16 = bits 165–175 set), a named and an unknown type.
// ch2 = 1 (bit 11 = byte 1 bit 3): catches a reversed bit order.
const rc = ['FF', '0F', ...Array(18).fill('00'), 'E0', 'FF'].join(' ');
assert.equal(val('crsf_frame', '16', rc), `RC_CHANNELS 2047 1 ${'0 '.repeat(13)}2047`);
assert.equal(val('crsf_frame', '14', '01 02'), 'LINK_STATS 01 02');
assert.equal(val('crsf_frame', '7F', 'AA'), 't7F AA');
// DShot frames: disarm, command, throttle percent.
assert.deepEqual(['000', '005', '048', '417', '7FF'].map((id) => val('dshot_frame', id)), ['disarm', 'cmd 5', '72 (1%)', '1047 (49%)', '2047 (100%)']);
// DShot telemetry: extended voltage (type 4, 0x31 × 0.25 V) and temperature, eRPM from the period in aux, flags.
assert.equal(val('dshot_telemetry', '431'), '12.25 V');
assert.equal(val('dshot_telemetry', '223'), '35 C');
assert.equal(val('dshot_telemetry', 'E05'), 'EDT E05', 'another extended type: its raw value');
assert.equal(val('dshot_telemetry', '1F4', '', '000003E8'), '60000 eRPM  1000 us');
assert.equal(val('dshot_telemetry', '1F4', '', '000003E8', 'CHECK_FAILED'), 'bad reply');
assert.equal(val('dshot_telemetry', '000', '', '00000000', 'NOTE'), 'stopped');
// DCF77 2026-12-26 19:05: bits set by hand (start 20; minute 05; hour 19; day 26; dow 6; month 12; year 26).
const bits = [20, 21, 23, 29, 32, 33, 37, 38, 41, 43, 44, 46, 49, 51, 52, 55];
const dcf = Array.from({ length: 8 }, (_, i) => bits.filter((b) => b >> 3 === i).reduce((v, b) => v | (1 << (b & 7)), 0).toString(16).toUpperCase().padStart(2, '0')).join(' ');
assert.equal(val('dcf77_frame', '1905', dcf, '0000703B'), '2026-12-26 19:05');
assert.equal(val('dcf77_frame', '1905', dcf, '0000303B'), '59/59 bits', 'no valid date');
assert.equal(val('dcf77_frame', '', dcf, '00000014'), '20/59 bits', 'no hour');
// IR: NEC (address, ~address, command, ~command; NOTE = 16-bit address), RC-5, RC-6 mode 0; RC-6 another mode: hex.
assert.equal(val('ir_nec_frame', '00', '00 FF 45 BA'), 'addr 00 cmd 45');
assert.equal(val('ir_nec_frame', '1234', '34 12 45 BA', '00000020', 'NOTE'), 'addr 1234 cmd 45');
assert.equal(val('ir_rc5_frame', '05', '05 35'), 'addr 05 cmd 35');
assert.equal(val('ir_rc6_frame', '00', '00 0C'), 'addr 00 cmd 0C');
assert.equal(val('ir_rc6_frame', '', '12 34 56'), null);
// SWD: R/W, the ACK, and an OK transfer's data word (two 16-bit elements, low first).
assert.equal(val('swd_frame', '04', '5678 1234', '00002001', '', 'R'), 'R OK 12345678');
assert.equal(val('swd_frame', '04', '', '00002004', '', 'W'), 'W FAULT');
assert.equal(val('swd_frame', '04', '', '00002003', '', 'W'), 'W INVALID');
// SBUS keeps its channels; fragments and other kinds stay hex.
assert.equal(val('sbus_frame', '', '03E0 00AC'), '992 172');
assert.equal(val('crsf_fragment', '', 'C8 18'), null);
assert.equal(val('uart_data', '', '48 69'), null);
// The filter matches the readable value.
assert.ok(decMatch(ev('modbus_frame', '01', '03 00 6B 00 03'), 'holding', false), 'filter on the function name');
assert.ok(!decMatch(ev('modbus_frame', '01', '06 00 01 00 03'), 'holding', false));
// Text view: lines across events, CRLF/CR/LF, TAB, other escapes kept.
assert.equal(asciiText(['Temp: ', '23.5\\x0D\\x0A', 'OK\\x0D\\x0A']), 'Temp: 23.5\nOK\n');
assert.equal(asciiText(['a\\x0Db\\x0ac\\x09d\\xE5']), 'a\nb\nc\td\\xE5');

passed('decoder values');
