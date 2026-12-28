// Decoder test patterns (src/arbPatterns.ts) read back as a decoder would, against hand-written bits and codes.
// Run: `npm run check`; alone: `npm run check:arb`.
import { assert, near, passed } from './assert.mts';
import { irLevels, parseBytes, patternNote, patternTable, PATTERN_DEFAULT, sbusBytes, type Pattern } from '../src/arbPatterns.ts';

const ZT703S = { minPts: 2, maxPts: 1024, maxRate: 10_000_000 };
const ZT706S = { minPts: 20, maxPts: 255, maxRate: 200_000_000 };
const LOW = 100, HIGH = 3000;
const p = (o: Partial<Pattern>): Pattern => ({ ...PATTERN_DEFAULT, ...o });
const table = (o: Partial<Pattern>, lim = ZT703S) => {
  const r = patternTable(p(o), lim, LOW, HIGH);
  if ('error' in r) throw new Error(r.error);
  return r;
};
// Line level per unit, sampled mid-unit; `per` points a unit from the rate.
const levels = (codes: Uint16Array, per: number) => Array.from({ length: codes.length / per }, (_, i) => (codes[i * per + (per >> 1)] === HIGH ? 1 : 0));
const bitsOf = (s: string) => s.replace(/ /g, '').split('').map(Number);

// A UART reader: start bit at each falling edge from idle, mid-bit samples, parity and stop checked.
function readUart(lv: number[], parity: 'NONE' | 'EVEN' | 'ODD', stop: number, inverted: boolean) {
  const m = lv.map((x) => (inverted ? 1 - x : x)), out: number[] = [];
  for (let i = 0; i < m.length;) {
    if (m[i]) { i++; continue; }
    let b = 0;
    for (let k = 0; k < 8; k++) b |= m[i + 1 + k] << k;
    let n = 9;
    if (parity !== 'NONE') {
      const ones = [...b.toString(2)].filter((c) => c === '1').length + m[i + 9];
      assert.equal(ones % 2, parity === 'EVEN' ? 0 : 1, `parity of byte ${b}`);
      n++;
    }
    for (let s = 0; s < stop; s++) assert.equal(m[i + n + s], 1, `stop bit ${s} of byte ${b}`);
    out.push(b);
    i += n + stop;
  }
  return out;
}

// UART `\x55` 9600 8E1 idle high: start, 1010 1010 (LSB first), parity 0, stop, 22 idle bits.
{
  const r = table({ text: '\\x55', baud: 9600, par: 'EVEN', stop: 1 });
  assert.equal(r.rate % 9600, 0, 'rate a whole multiple of the baud');
  const per = r.rate / 9600;
  assert.equal(per, 16, 'points a bit, capped at 16');
  assert.deepEqual(levels(r.codes, per), bitsOf('0 10101010 0 1 1111111111111111111111'), 'UART 0x55 8E1 bits');
  assert.ok(r.codes.every((c) => c === LOW || c === HIGH), 'two codes only');
  const inv = table({ text: '\\x55', baud: 9600, par: 'EVEN', stop: 1, idleLow: true });
  assert.deepEqual(levels(inv.codes, per), bitsOf('1 01010101 1 0 0000000000000000000000'), 'idle low inverts every bit');
}
// Text at 115 200 on the ZT703S: 70 bits, 14 points a bit; read back through the reader.
{
  const r = table({ text: 'Hello', baud: 115_200, par: 'ODD', stop: 2 });
  assert.equal(r.rate, 115_200 * 12, '5 × 12 + 24 = 84 bits: 12 points a bit');
  assert.deepEqual(readUart(levels(r.codes, 12), 'ODD', 2, false), [72, 101, 108, 108, 111], 'Hello 8O2 read back');
  assert.match(patternNote(p({ baud: 115_200, par: 'EVEN', stop: 1 })), /UART, 115200, 8E1, Idle high/);
  assert.match(patternNote(p({ kind: 'sbus' })), /SBUS, Idle low/);
}
// Refusals: long text on the ZT706S, a non-ASCII character, too many bytes, SBUS on 255 points.
{
  assert.match((patternTable(p({ text: 'x'.repeat(30) }), ZT706S, LOW, HIGH) as { error: string }).error, /320 points.*255/);
  assert.match((parseBytes('café') as { error: string }).error, /"é".*\\xNN/);
  assert.ok('codes' in patternTable(p({ text: 'a'.repeat(100) }), ZT703S, LOW, HIGH), '100 bytes 8N1 = 1020 points fit 1024');
  assert.match((patternTable(p({ text: 'a'.repeat(101) }), ZT703S, LOW, HIGH) as { error: string }).error, /1030 points.*1024/);
  assert.deepEqual(parseBytes('A\\x0d\\xE5'), { bytes: [65, 13, 229] }, '\\xNN escapes');
  assert.match((patternTable(p({ kind: 'sbus' }), ZT706S, LOW, HIGH) as { error: string }).error, /700 points.*255/);
}
// SBUS: header, channels 172 … 1811 (unpacked as the firmware does), flags and end 0; 8E2 inverted at 100 kS/s.
{
  const bytes = sbusBytes();
  assert.equal(bytes.length, 25);
  assert.deepEqual([bytes[0], bytes[23], bytes[24]], [0x0f, 0, 0]);
  const ch = Array.from({ length: 16 }, (_, c) => { let v = 0; for (let k = 0; k < 11; k++) { const bit = c * 11 + k; v |= ((bytes[1 + (bit >> 3)] >> (bit & 7)) & 1) << k; } return v; });
  assert.deepEqual(ch, [172, 281, 391, 500, 609, 718, 828, 937, 1046, 1155, 1265, 1374, 1483, 1592, 1702, 1811]);
  const r = table({ kind: 'sbus' });
  assert.equal(r.rate, 100_000);
  assert.equal(r.codes.length, 700, '7 ms period');
  const lv = levels(r.codes, 1);
  assert.deepEqual(lv.slice(0, 12), bitsOf('1 0000 1111 1 00'), '0x0F 8E2 inverted');
  assert.deepEqual(readUart(lv, 'EVEN', 2, true), bytes, 'whole frame read back');
  assert.ok(lv.slice(300).every((x) => x === 0), 'idle low after the frame');
}
// IR as a receiver's output (0 = burst), in units, against hand-written run lengths.
{
  const runsOf = (lv: number[]) => { const r: string[] = []; let n = 1; for (let i = 1; i <= lv.length; i++) { if (lv[i] === lv[i - 1]) n++; else { r.push(`${lv[i - 1] ? 'H' : 'L'}${n}`); n = 1; } } return r.join(' '); };
  // NEC 0x00/0x45: leader, then per bit L1 + H1 (0) or H3 (1): 00 (8×0), FF (8×1), 45 = 1010 0010, BA = 0101 1101 (LSB first).
  const nec = (bits: string) => bits.split('').map((b) => `L1 H${b === '1' ? 3 : 1}`).join(' ');
  const necWant = `L16 H8 ${nec('00000000')} ${nec('11111111')} ${nec('10100010')} ${nec('01011101')} L1 H71`;
  const r = table({ kind: 'ir', ir: 'NEC', addr: 0, cmd: 0x45 }, ZT706S);
  assert.equal(r.rate, 1778);
  near((16 / r.rate) * 1000, 9, 0.01, 'NEC leader in ms');
  assert.equal(runsOf(levels(r.codes, 1)), necWant, 'NEC frame');
  // RC-5 addr 5, cmd 0x35: S1 1, S2 1, toggle 0, 00101, 110101; a 1 is H then L.
  assert.deepEqual(irLevels('RC5', 5, 0x35), bitsOf('10 10 01 01 01 10 01 10 10 10 01 10 01 10' + ' 1'.repeat(100)), 'RC-5 frame');
  assert.equal(irLevels('RC5', 5, 0x35 | 64)[3], 1, 'RC-5 command bit 6 clears S2 (second half high)');
  // RC-6 mode 0, addr 0, cmd 0x0C: leader, start 1, mode 000, toggle 0 (double), 00000000, 00001100; a 1 is L then H.
  assert.deepEqual(irLevels('RC6', 0, 0x0c), bitsOf('00000011 01 10 10 10 1100' + ' 10'.repeat(8) + ' 10 10 10 10 01 01 10 10' + ' 1'.repeat(188)), 'RC-6 frame');
}

passed('arb patterns');
