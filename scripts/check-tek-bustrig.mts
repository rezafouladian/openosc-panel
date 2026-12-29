// Self-check for the Tektronix bus trigger (src/tek/busTrig.ts): what is typed as the scope's patterns, its settings both
// ways, and through the real bridge to the simulator (scripts/tek-fake-bustrig.mts): every kind, condition and word set
// and read back, a decoder's edit followed, a bus of the scope's own left alone. Run: `npm run check`.
import { assert, passed } from './assert.mts';
import { bitsWave, uartBits } from './bus-signals.mts';
import { until } from './fake-device.mts';
import { FakeTek, bridgedTek } from './tek-fake.mts';
import { NO_SERIAL, SERIAL_DEFAULTS, type SerialBus } from '../src/serialBus.ts';
import { BUS_TRIG_INITIAL, busLevels, busTrigCommands, busTrigOf, busTrigQuery, idBits, mostWords, noTrigger, patternOf, patternText, sameBus, trigKinds, whichBus, withBus, wordBits, type BusCond, type BusOn, type BusQual, type TekBusTrig } from '../src/tek/busTrig.ts';
import { setBus, startBusTrigger } from '../src/tek/io/buses.ts';
import { connect, disconnect, scopeData } from '../src/tek/io/index.ts';
import { settingCommands, type TekScope } from '../src/tek/model.ts';
import { patchTekTrig, TEK_INITIAL, useTek } from '../src/tek/store.ts';
import { DIG_SRC, TRIG_INITIAL } from '../src/tek/trig.ts';
import { tekHandles } from '../src/tek/views/tekHandles.ts';
import { trigText } from '../src/tek/views/tekText.ts';

const any = (n: number) => 'X'.repeat(n);
const on = (b: SerialBus, cond: Partial<BusCond> = {}): TekBusTrig => { const t = withBus(BUS_TRIG_INITIAL, b); return { ...t, cond: { ...t.cond, ...cond } }; };

// ---------------------------------------------------------------- hex and the scope's patterns
{
  assert.equal(patternOf('9F 0x', 8, 4), '100111110000XXXX', 'X a digit');
  assert.equal(patternOf('9f0A', 8, 4), '1001111100001010', 'words run together');
  assert.equal(patternOf('0x9F, 0b1010X', 8, 4), '100111110001010X', 'prefixes, commas; bits filled up with 0');
  assert.equal(patternOf('"OK"', 8, 4), '0100111101001011', 'text');
  assert.equal(patternOf('A', 8, 1), '00001010', 'a digit short: 0 in front');
  assert.equal(patternOf('X', 8, 1), any(8), 'but X is any');
  assert.equal(patternOf('123', 11, 1), '00100100011', 'CAN ID');
  assert.equal(patternOf('18DAF110', 29, 1)?.length, 29);
  assert.equal(patternOf('', 7, 1), any(7), 'nothing typed: any');
  for (const [bad, bits, most] of [['800', 11, 1], ['20000000', 29, 1], ['12 34', 8, 1], ['zz', 8, 4], ['123', 8, 4], ['0b111111111', 8, 1], ['80', 7, 1], ['"é€"', 8, 4]] as const) assert.equal(patternOf(bad, bits, most), null, bad);
  assert.equal(patternText('100111110000XXXX', 8), '9F 0X');
  assert.equal(patternText('00100100011', 11), '123');
  assert.equal(patternText('100111110001010X', 8), '9F 0b0001010X', 'a digit known in part: as bits');
  for (const p of ['1XX1', '0101010X1', any(29), '1'.repeat(11)]) assert.equal(patternOf(patternText(p, p.length), p.length, 1), p, `${p}: back from its text`);
}

// ---------------------------------------------------------------- commands and answers
{
  const { uart, lin, can, i2c, spi } = SERIAL_DEFAULTS;
  const T = 'TRIGger:A:BUS:B1:';
  assert.deepEqual(busTrigCommands(null, on({ ...uart, src: 3, baud: 115_200 }, { on: 'data', data: '01010110' })), [
    'TRIGger:A:BUS:SOUrce B1', 'BUS:B1:TYPe RS232C', 'BUS:B1:RS232C:TX:SOUrce OFF', 'BUS:B1:RS232C:RX:SOUrce CH4', 'BUS:B1:RS232C:BITRate 115200', 'BUS:B1:RS232C:DATABits 8', 'BUS:B1:RS232C:PARity NONe',
    'BUS:B1:RS232C:POLarity INVERTed', 'BUS:B1:RS232C:DELIMiter LF', `${T}RS232C:CONDition RXDATA`, `${T}RS232C:RX:DATa:SIZe 1`, `${T}RS232C:RX:DATa:VALue "01010110"`,
  ]);
  const a = on(can), more = on(can, { on: 'data', data: '1'.repeat(16) });
  assert.deepEqual(busTrigCommands(a, a), []);
  assert.deepEqual(busTrigCommands(a, more), [`${T}CAN:CONDition DATA`, `${T}CAN:DATa:SIZe 2`, `${T}CAN:DATa:VALue "1111111111111111"`], 'only what changed, the size first');
  assert.deepEqual(busTrigCommands(a, on(can, { on: 'id', ext: true, id: any(29) })), [`${T}CAN:CONDition IDentifier`, `${T}CAN:IDentifier:MODe EXTended`, `${T}CAN:IDentifier:VALue "${any(29)}"`], 'the mode before the ID');
  assert.deepEqual(busTrigCommands(on(spi), on({ ...spi, cs: null })), ['BUS:B1:SPI:FRAMING IDLEtime', `${T}SPI:CONDition STARTofframe`], 'the framing before the condition it allows');
  assert.deepEqual(busTrigCommands(a, { ...a, bus: null }), [], 'one the panel does not offer: left alone');
  assert.ok(busTrigCommands({ ...a, n: 2 }, a).includes('BUS:B1:TYPe CAN'), 'another bus: all of it');

  const s = (p: Partial<TekScope>): TekScope => ({ ...TEK_INITIAL.scope, ...p }), bus = { ...TRIG_INITIAL, type: 'bus' as const };
  const out = settingCommands(s({ busTrig: a }), s({ trig: bus, busTrig: a }));
  assert.ok(out.indexOf('BUS:B1:TYPe CAN') >= 0 && out.at(-1) === 'TRIGger:A:TYPe BUS', 'from another type: all of it, the type last');
  assert.deepEqual(settingCommands(s({ busTrig: a }), s({ busTrig: more })), [], 'nothing while another type is on');

  // As the MDO3104 answered, long (VERBose on) and short.
  assert.deepEqual(whichBus(['B2', 'I2C', 'RS232C']), { n: 2, kind: 'uart' });
  assert.deepEqual(whichBus(['B1', 'PAR', 'I2C']), { n: 1, kind: null });
  const want = on({ ...lin, src: 3, sum: '2', idleLow: false }, { on: 'data', qual: 'LESSEQ', data: '00000001', hi: any(8), id: '010010', err: 'CH' });
  for (const words of ['CH4;19200;V2X;NORMAL;DATA;"010010";LESSEQUAL;1;"00000001";"XXXXXXXX";CHECKSUM', 'CH4;19200;V2X;NORM;DATA;"010010";LESSEQ;1;"00000001";"XXXXXXXX";CH']) assert.deepEqual(busTrigOf(words.split(';'), 1, 'lin'), want, words);
  assert.equal(busTrigOf('OFF;9600;8;NON;INVERT;LF;TXDATA;1;"XXXXXXXX"'.split(';'), 1, 'uart').bus, null, 'on its TX line: the scope\'s own');
  for (const b of [uart, lin, can, i2c, spi]) assert.equal(busTrigQuery(1, b.kind).split(';').length, busTrigQuery(2, b.kind).split(';').length);

  assert.ok(sameBus({ ...can, baud: 500_004, thr: 1 }, can), 'as far as the scope keeps it');
  assert.ok(!sameBus({ ...can, high: true }, can) && !sameBus(can, lin) && !sameBus(null, null));
  assert.deepEqual(withBus(more, { ...can, baud: 125_000 }).cond, more.cond, 'the condition stays with the kind');
  assert.equal(withBus(on(uart, { on: 'data' }), { ...uart, bits: 9 }).cond.data, any(9), 'not with other words');
  assert.deepEqual(busLevels({ ...i2c, thr: null }, [1, 2, 3, 4], (k) => (k ? null : 1.6)), [1.6, 2, 3, 4], 'halfway up the signal where there is one');
  assert.deepEqual(busLevels({ ...spi, clk: DIG_SRC, thr: 0.9 }, [1, 2, 3, 4], () => 0), [1, 0.9, 0.9, 4], 'the decoder\'s threshold first; a line has the scope\'s');
  assert.equal(mostWords({ ...spi, bits: 32 }), 4);
  assert.deepEqual(trigKinds(['AERO', 'AUTOMAX', 'COMP', 'DVM']), ['uart', 'lin', 'can']);
  assert.deepEqual(trigKinds(['MSO', 'AFG']), []);
  assert.deepEqual([noTrigger(uart, ['uart']), noTrigger({ ...uart, bits: 9 }, ['uart'])], ['', '']);
  assert.ok(noTrigger({ ...uart, bits: 9, parity: 'odd' }, ['uart']) && noTrigger(can, ['uart']), 'not what the scope has not');

  const text = (t: TekBusTrig) => trigText(bus, TEK_INITIAL.scope.dig, t, ['V', 'V', 'V', 'V']);
  assert.deepEqual([
    text(BUS_TRIG_INITIAL), text(on(uart, { on: 'data', data: patternOf('"OK"', 8, 9)! })), text(on(can, { on: 'iddata', id: '00100100011', data: '1101XXXX', qual: 'UNEQ' })), text(on(i2c, { on: 'ack' })),
    text(on(lin, { on: 'data', qual: 'IN', data: '00000000', hi: '00000010' })), text(on(spi)),
  ], ['bus', 'UART 4F 4B', 'CAN ID 123 ≠ DX', 'I2C no acknowledge', 'LIN 00…02', 'SPI start']);
  assert.deepEqual(tekHandles(s({ trig: bus })).map((h) => h.id).filter((id) => id === 'level' || id === 'upper'), [], 'no level of the edge\'s source on the plot');
}

// ---------------------------------------------------------------- on the scope
const tek = useTek.getState, sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const fake = new FakeTek(), b1 = fake.busTrig.b[0];
fake.curveMs = 2;
const link = await bridgedTek(fake);
await connect(link.to);
assert.equal(tek().link, 'connected', tek().error ?? '');
assert.deepEqual(tek().info?.busTrig, ['uart', 'lin', 'can', 'i2c', 'spi']);
await until(() => tek().frameSeq >= 2, 'captures');
const refused = () => fake.events.filter(([k]) => k === 141 || k === 221 || k === 113 || k === 410);

// No decoder yet: the type alone, the scope's own bus as it is (I2C as it powers on).
startBusTrigger();
await until(() => fake.trig.type === 'BUS' && tek().scope.busTrig.bus?.kind === 'i2c', 'the scope\'s own bus read');
patchTekTrig({ type: 'edge' });
await until(() => fake.trig.type === 'EDGE', 'edge again');

// A decoder picked: set up on the scope as B1, its level halfway up the trace.
fake.bus = { every: 5e-3, from: -1e-3, waves: { 0: bitsWave(uartBits([0x54, 0x65, 0x6b]), 1 / 38_400, { t0: -1, end: 1 }) } };
tek().set({ buses: NO_SERIAL.map((_, i) => (i === 1 ? { ...SERIAL_DEFAULTS.uart, baud: 38_400 } : null)) });
await until(() => scopeData.decoded[0]?.rows[0]?.data === '54 65 6B', 'decoded');
patchTekTrig({ levels: tek().scope.trig.levels.map((v, k) => (k ? v : 0)) });
startBusTrigger();
await until(() => fake.trig.type === 'BUS' && b1.word.TYPe === 'RS232C' && b1.num['RS232C:BITRate'] === 38_400, 'the decoder on the scope');
assert.ok(tek().scope.trig.levels[0] > 0.5, `halfway up: ${tek().scope.trig.levels[0]}`);
await sleep(60);
assert.ok(sameBus(tek().buses[1], tek().scope.busTrig.bus), 'and read back as that decoder');

// Its settings changed in the Decode section go along; another decoder's do not.
setBus(1, { ...SERIAL_DEFAULTS.uart, baud: 9600, parity: 'even', thr: 1.1 });
setBus(2, { ...SERIAL_DEFAULTS.lin, src: 0 });
await until(() => b1.num['RS232C:BITRate'] === 9600 && b1.word['RS232C:PARity'] === 'EVEN' && fake.trig.levels[0] === 1.1, 'followed');
assert.equal(b1.word.TYPe, 'RS232C');

// Every kind with every condition and word, taken and read back as set (each was tried on the MDO3104).
const { uart, lin, can, i2c, spi } = SERIAL_DEFAULTS, D = (k: number) => DIG_SRC + k;
const QUALS: BusQual[] = ['EQ', 'UNEQ', 'LESS', 'LESSEQ', 'MORE', 'MOREEQ'];
const CASES: [SerialBus, BusOn[], Partial<BusCond>[]][] = [
  [{ ...uart, src: D(3), bits: 7, parity: 'odd', idleLow: true }, ['start', 'data', 'end'], [{ eop: 'NUL' }, { eop: 'CR' }, { eop: 'SP' }, { eop: 'XFF' }]],
  [{ ...uart, src: 3, bits: 9, baud: 1_000_000 }, ['data'], [{}]],
  [{ ...lin, src: 2, sum: '1', idleLow: true }, ['sync', 'id', 'data', 'iddata', 'error', 'wake', 'sleep'], [...QUALS, 'IN' as const, 'OUT' as const].map((qual, i) => ({ qual, err: (['SYNC', 'PAR', 'CH'] as const)[i % 3] }))],
  [{ ...can, src: 1, high: true, sample: 75, baud: 125_000 }, ['start', 'id', 'data', 'iddata', 'frame', 'ack', 'error', 'end'], QUALS.map((qual, i) => ({ qual, ext: i % 2 > 0, frame: (['REM', 'ERR', 'OVERL', 'DATA'] as const)[i % 4] }))],
  [{ ...i2c, scl: D(6), sda: D(7) }, ['start', 'rstart', 'stop', 'ack', 'id', 'data', 'iddata'], [{ dir: 'READ' }, { dir: 'WRITE', ext: true }, { dir: 'NOCARE' }]],
  [{ ...spi, clk: D(0), data: D(1), cs: D(3), bits: 16, msb: false, rising: false, csHigh: true }, ['start', 'data'], [{}]],
  [{ ...spi, clk: D(0), data: D(1), cs: null, idle: 2e-6 }, ['start', 'data'], [{}]],
  [{ ...spi, clk: 0, data: 1, cs: 2 }, ['start'], [{}]],
];
const NAMES = { uart: 'RS232C', lin: 'LIN', can: 'CAN', i2c: 'I2C', spi: 'SPI' };
const VALUE = { uart: '@RS232C:RX:DATa:VALue', lin: '@LIN:DATa:VALue', can: '@CAN:DATa:VALue', i2c: '@I2C:DATa:VALue', spi: '@SPI:DATa:OUT:VALue' };
for (const [bus, conds, variants] of CASES) {
  for (let i = 0; i < Math.max(conds.length, variants.length); i++) {
    const v = variants[i % variants.length], n = idBits(bus, !!v.ext), w = wordBits(bus), words = 1 + (i % 3);
    const cond = { on: conds[i % conds.length], ...v, id: n ? '1X'.repeat(15).slice(0, n) : '', data: '01X'.repeat(16).slice(0, w).repeat(words), ...(bus.kind === 'lin' ? { hi: '1'.repeat(8 * words) } : {}) };
    const set = on(bus, cond), what = `${bus.kind} ${JSON.stringify(cond)}`;
    tek().patch('scope', { busTrig: set });
    await until(() => b1.word.TYPe === NAMES[bus.kind] && b1.value(VALUE[bus.kind]) === set.cond.data, `${what}: on the scope`);
    await sleep(60);
    assert.deepEqual(refused(), [], what);
    assert.deepEqual(tek().scope.busTrig, set, `${what}: read back as set`);
  }
}

// Set at the scope: another bus, one the panel does not offer; both stay as they are when something else changes.
fake.busTrig.b[1].word.TYPe = 'CAN';
fake.busTrig.source = 'B2';
await until(() => tek().scope.busTrig.n === 2 && tek().scope.busTrig.bus?.kind === 'can', 'B2');
fake.busTrig.b[1].word.TYPe = 'FLEXRAY';
await until(() => tek().scope.busTrig.bus === null, 'none of the panel\'s');
patchTekTrig({ mode: 'NORM' });
await until(() => fake.trig.mode === 'NORMAL', 'normal');
assert.deepEqual([fake.trig.type, fake.busTrig.source, fake.busTrig.b[1].word.TYPe], ['BUS', 'B2', 'FLEXRAY']);
assert.deepEqual(refused(), []);
assert.equal(tek().error, null);
disconnect();

// Without the serial options nothing is asked about them: the scope would not answer.
fake.trig.word.TYPe[1] = 'EDGE';
fake.busOpts = '';
await connect(link.to);
await until(() => tek().link === 'connected' && tek().info?.busTrig.length === 0, 'no options');
fake.trig.word.TYPe[1] = 'BUS';
await until(() => tek().scope.trig.type === 'bus', 'a bus trigger all the same (a parallel one)');
assert.equal(tek().scope.busTrig.bus, null);
assert.deepEqual([refused(), tek().error], [[], null]);
disconnect();
await link.close();
passed('tek-bustrig');
process.exit(0);
