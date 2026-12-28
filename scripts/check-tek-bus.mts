// Self-check for the Tektronix panel's bus decoding: the decoders (src/decode.ts) against traffic made by
// scripts/bus-signals.mts, its settings (src/serialBus.ts, src/tek/bus.ts), and the whole way through the real bridge to the simulator.
// Run: `npm run check`.
import { assert, near, passed } from './assert.mts';
import { bitsWave, canBits, cut, i2cWaves, linBits, linChecksum, linPid, spiWaves, uartBits } from './bus-signals.mts';
import { until } from './fake-device.mts';
import { FakeTek, bridgedTek } from './tek-fake.mts';
import { can, frameWave, i2c, lin, logicWave, spi, uart, type Decoded, type UartSetup, type Wave } from '../src/decode.ts';
import { logicRuns } from '../src/lanes.ts';
import { NO_SERIAL, SERIAL_DEFAULTS, serialCsv, serialMessages, type SerialBus } from '../src/serialBus.ts';
import { savedBuses } from '../src/tek/bus.ts';
import { connect, disconnect, scopeData, setRun } from '../src/tek/io/index.ts';
import { useTek } from '../src/tek/store.ts';
import { DIG_SRC } from '../src/tek/trig.ts';

const text = (d: Decoded) => d.words.map((w) => w.text).join(' ');
const data = (d: Decoded) => d.rows.map((r) => `${r.id && `${r.id}: `}${r.data}${r.bad && ` !${r.bad}`}`);
const str = (s: string) => [...s].map((c) => c.charCodeAt(0));
// Words in order, inside the record and none over the next.
const inOrder = (d: Decoded, w: Wave) => d.words.every((x, i) => x.t >= w.t0 && x.end <= w.end + 1e-3 && x.end >= x.t && x.end <= (d.words[i + 1]?.t ?? Infinity) + 1e-9);

// ---------------------------------------------------------------- signals to levels
{
  const volts = Float32Array.from({ length: 1000 }, (_, i) => (Math.floor(i / 100) % 2 ? 3.3 : 0) + 0.1 * Math.sin(i * 7)), f = { ch: 0, seq: 0, xorig: -1e-3, xinc: 1e-6, volts };
  const w = frameWave(f, null, 0.6)!;
  assert.deepEqual([w.first, w.edges.length], [0, 9], 'noise makes no edges');
  near(w.edges[0], -1e-3 + 99.5e-6, 1e-6, 'between the two samples');
  assert.equal(frameWave({ ...f, volts: volts.map((v) => v * 0.1) }, null, 0.6), null, 'too small a swing');
  assert.deepEqual(frameWave(f, 5, 0.6)!.edges, [], 'a threshold past the signal: never crossed');
  // A slow edge crosses where it passes the threshold.
  near(frameWave({ ...f, volts: Float32Array.from({ length: 101 }, (_, i) => i / 100) }, 0.25, 0.6)!.edges[0], -1e-3 + 25e-6, 1e-9);
  const lg = logicRuns(Uint32Array.from([0, 0, 2, 2, 3, 1]), [0, 1], 0, 1);
  assert.deepEqual([logicWave(lg, 1), logicWave(lg, 0)!.edges, logicWave(lg, 5)], [{ t0: 0, end: 6, first: 0, edges: [2, 5] }, [4], null]);
}

// ---------------------------------------------------------------- UART
{
  const o: UartSetup = { baud: 9600, bits: 8, parity: 'none', idleLow: false }, tb = 1 / 9600, wide = { t0: -5e-3, end: 60e-3 };
  const hello = bitsWave(uartBits(str('Hello, UART\n')), tb, wide), d = uart(hello, o);
  assert.equal(text(d), '48 65 6C 6C 6F 2C 20 55 41 52 54 0A');
  assert.deepEqual(d.rows, [{ t: 0, id: '', data: '48 65 6C 6C 6F 2C 20 55 41 52 54 0A', text: 'Hello, UART·', bad: '' }]);
  assert.ok(inOrder(d, hello));
  near(d.words[1].t, 10 * tb, 1e-12); near(d.words[1].end, 20 * tb, 1e-12);
  assert.equal(text(uart(bitsWave(uartBits(str('Hi')), tb, { ...wide, flip: true }), { ...o, idleLow: true })), '48 69', 'RS-232 levels');
  for (const parity of ['even', 'odd'] as const) for (const bits of [7, 8, 9]) {
    const v = [0, 1, 0x55, 0x7f], w = bitsWave(uartBits(v, { bits, parity }), tb, wide);
    assert.deepEqual(uart(w, { ...o, bits, parity }).words.map((x) => [parseInt(x.text, 16), x.kind]), v.map((x) => [x, 'data']), `${bits} bits, ${parity}`);
    assert.ok(uart(w, { ...o, bits, parity: parity === 'even' ? 'odd' : 'even' }).rows.some((r) => r.bad === 'parity'), 'the other parity is told');
  }
  // 3 % off the bit rate still reads; twice as fast does not pass as clean.
  for (const off of [0.97, 1.03]) assert.equal(text(uart(bitsWave(uartBits(str('Uz\x00\xff')), tb * off, wide), o)), '55 7A 00 FF');
  assert.ok(uart(hello, { ...o, baud: 4800 }).rows.some((r) => r.bad), 'the wrong rate shows errors');
  assert.equal(text(uart(bitsWave([...Array<number>(20).fill(0), 1, 1, 1, ...uartBits([0x41])], tb, wide), o)), 'BRK 41', 'a break');
  // A record starting inside back-to-back characters finds their boundaries; one ending inside a character leaves it out.
  const long = str('The quick brown fox jumps over the lazy dog'), run = bitsWave(uartBits(long), tb, { t0: -1, end: 1 }), all = long.map((c) => c.toString(16).toUpperCase());
  for (let k = 0; k < 40; k++) {
    const got = text(uart(cut(run, (3 + k * 0.37) * tb, 300.5 * tb), o)).split(' '), at = all.join(' ').indexOf(got.slice(-20).join(' '));
    assert.ok(at >= 0 && got.length >= 26, `from bit ${3 + k * 0.37}: ${got.join(' ')}`);
  }
  // Rows: a pause, a line feed and sixteen characters end one.
  assert.deepEqual(data(uart(bitsWave([...uartBits([1, 2]), ...Array<number>(40).fill(1), ...uartBits([3, 10, 4])], tb, wide), o)), ['01 02', '03 0A', '04']);
  assert.equal(uart({ t0: 0, end: 1, first: 1, edges: [] }, o).rows.length, 0);
}

// ---------------------------------------------------------------- LIN
{
  assert.deepEqual([0, 1, 2, 3, 0x3c, 0x3d].map(linPid), [0x80, 0xc1, 0x42, 0x03, 0x3c, 0x7d], 'the IDs with their parity, as the LIN tables have them');
  assert.equal(linChecksum([0x4a, 0x55, 0x93, 0xe5]), 0xe6, 'the specification\'s example');
  const o = { baud: 19_200, sum: 'any', idleLow: false } as const, tb = 1 / 19_200, wide = { t0: -5e-3, end: 60e-3 };
  const wave = (bits: number[], scale = 1) => bitsWave(bits, tb * scale, wide);
  const two = [...linBits(0x12, [1, 2, 3, 0xff]), ...Array<number>(20).fill(1), ...linBits(0x3c, [9, 8], linChecksum([9, 8]))], d = lin(wave(two), o);
  assert.equal(text(d), `BRK S ID 12 01 02 03 FF CS ${linChecksum([linPid(0x12), 1, 2, 3, 0xff]).toString(16).toUpperCase()} BRK S ID 3C 09 08 CS EE`);
  assert.deepEqual(data(d), ['12: 01 02 03 FF', '3C: 09 08']);
  assert.ok(inOrder(d, wave(two)));
  assert.deepEqual(data(lin(wave(two), { ...o, sum: '1' })), ['12: 01 02 03 FF !checksum', '3C: 09 08'], 'LIN 1.x: the first is of the other kind, a diagnostic frame always of this one');
  assert.deepEqual(data(lin(wave(two, 1.08), { ...o, sum: '2' })), ['12: 01 02 03 FF', '3C: 09 08'], 'a sender 8 % slow, by its sync byte');
  assert.deepEqual(data(lin(wave(linBits(0x12, [1, 2], 0)), o)), ['12: 01 02 !checksum']);
  assert.deepEqual(data(lin(wave(linBits(0x12, [])), o)), ['12:  !noResponse']);
  assert.deepEqual(data(lin(wave([...Array<number>(13).fill(0), 1, ...uartBits([0x55, linPid(5) ^ 0x40, 1, 2])]), o)), ['05: 01 !parity']);
  assert.deepEqual(data(lin(cut(wave(two), -1e-3, 48 * tb), o)), ['12: 01 !partial'], 'the record ends inside it');
  assert.deepEqual(data(lin(cut(wave(linBits(0x12, [1, 0xa5])), -1e-3, 85 * tb), o)), ['12: 01 A5'], 'or soon after it: its checksum fits');
}

// ---------------------------------------------------------------- CAN
{
  const o = { baud: 500_000, sample: 70, high: false }, tb = 2e-6, wide = { t0: -50e-6, end: 2e-3 };
  const wave = (bits: number[], scale = 1, flip = false) => bitsWave(bits, tb * scale, { ...wide, flip });
  const d = can(wave(canBits(0x123, [0xde, 0xad, 0xbe, 0xef])), o);
  assert.match(text(d), /^ID 123 4 DE AD BE EF CRC [0-7][0-9A-F]{3} A$/);
  assert.deepEqual(data(d), ['123: DE AD BE EF']);
  assert.ok(inOrder(d, wave([])));
  // Every ID and data, stuffing included (runs of equal bits), both lengths of ID, several frames, a sender 0.4 % off.
  const frames: [number, number[], boolean][] = [[0, [0, 0, 0, 0, 0, 0, 0, 0], false], [0x7ff, Array<number>(8).fill(255), false], [0x1fffffff, [0xf8, 0x3e, 0x0f], true], [0x0abcdef, [], true], [0x555, [0x55], false]];
  for (let i = 0; i < 40; i++) frames.push([(i * 2654435761) % (i % 2 ? 2 ** 29 : 2 ** 11), Array.from({ length: i % 9 }, (_, k) => (i * 37 + k * 101) & 255), !!(i % 2)]);
  for (const scale of [1, 0.996, 1.004]) for (const [id, bytes, ext] of frames) {
    const want = [`${id.toString(16).toUpperCase().padStart(ext ? 8 : 3, '0')}: ${bytes.map((b) => b.toString(16).toUpperCase().padStart(2, '0')).join(' ')}`];
    assert.deepEqual(data(can(wave([...canBits(id, bytes, { ext }), ...canBits(id, bytes, { ext })], scale), o)), [...want, ...want], `${id} ${bytes}`);
  }
  assert.deepEqual(data(can(wave(canBits(0x42, [], { remote: true, dlc: 4 })), o)), ['042 R: ']);
  assert.deepEqual(data(can(wave(canBits(0x42, [1], { badCrc: true })), o)), ['042: 01 !crc']);
  assert.deepEqual(data(can(wave(canBits(0x42, [1], { noAck: true })), o)), ['042: 01 !noAck']);
  assert.deepEqual(data(can(wave(canBits(0x42, [1]), 1, true), { ...o, high: true })), ['042: 01'], 'CAN H');
  assert.deepEqual(data(can(wave([...canBits(0x42, [1]).slice(0, 22), ...Array<number>(8).fill(0)]), o)), ['042:  !stuff'], 'an error frame');
  assert.deepEqual(data(can(cut(wave(canBits(0x42, [1, 2, 3])), wide.t0, 40 * tb), o)), ['042: 01 02 !partial']);
  assert.deepEqual(can(cut(wave(canBits(0x42, [1, 2, 3])), 5 * tb, wide.end), o).rows, [], 'a frame begun before the record');
  assert.deepEqual(can(cut(wave(canBits(0x42, [1, 2, 3])), wide.t0, 9 * tb), o).rows, [], 'the record ends inside its ID');
  const fd = canBits(0x42, [1]); // its reserved bit recessive
  assert.equal(can(wave([...fd.slice(0, 15), 1, 1, ...fd.slice(16)]), o).rows[0].bad, 'fd');
}

// ---------------------------------------------------------------- I2C
{
  const tb = 10e-6, o = { t0: -50e-6, end: 5e-3 }, run = (m: [number[], number][], p: Partial<typeof o & { again: boolean }> = {}) => { const [c, d] = i2cWaves(m, tb, { ...o, ...p }); return i2c(c, d); };
  const d = run([[[0xa0, 0x12], 2], [[0xa1, 0x34, 0x56], 2]], { again: true });
  assert.equal(text(d), 'S W 50 A 12 A Sr R 50 A 34 A 56 N P');
  assert.deepEqual(data(d), ['W 50: 12', 'R 50: 34 56'], 'a read ends unacknowledged: no error');
  assert.ok(inOrder(d, { ...o, first: 1, edges: [] }));
  assert.deepEqual(data(run([[[0x42], 0]])), ['W 21:  !noAck']);
  assert.deepEqual(data(run([[[0x42, 1, 2], 2]])), ['W 21: 01 02 !nack']);
  assert.deepEqual(data(run([[[0xf6, 0x21, 7], 3]])), ['W 321: 07'], '10-bit address');
  assert.deepEqual(data(run([[[0x42, 1, 2, 3], 4]], { end: 25 * tb })), ['W 21: 01 !partial']);
  assert.deepEqual(data(run([[[0x42, 1], 2], [[0x44, 2], 2]], { t0: 5 * tb })), ['W 22: 02'], 'from inside a message: the next one');
  // On a logic capture, data changing on the same sample as the clock's fall is not a start or stop.
  const [c, s] = i2cWaves([[[0xa0, 0xff, 0x00], 3]], tb, o), at = (w: Wave) => ({ ...w, edges: w.edges.map((t) => Math.round(t / 2.5e-6) * 2.5e-6) });
  const late = { ...s, edges: s.edges.map((t) => { const fall = c.edges.find((e, j) => Math.abs(e - (t - 0)) <= 2.6e-6 && (j & 1) === 0 && e <= t); return fall ?? t; }) };
  assert.equal(data(i2c(at(c), at(late)))[0]?.startsWith('W 50: FF 00'), true, 'on the same sample as the clock\'s fall');
}

// ---------------------------------------------------------------- SPI
{
  const tb = 1e-6, o = { t0: -20e-6, end: 2e-3 }, base = { bits: 8, msb: true, rising: true, csHigh: false, idle: 3e-6 };
  const [c, d, s] = spiWaves([[0x9f, 0x01], [0xff, 0x00, 0x5a]], tb, o);
  assert.deepEqual(data(spi(c, d, s, base)), ['9F 01', 'FF 00 5A']);
  assert.deepEqual(data(spi(c, d, null, base)), ['9F 01', 'FF 00 5A'], 'by the clock\'s pauses');
  assert.deepEqual(data(spi(c, d, { ...s, first: 0 }, { ...base, csHigh: true })), ['9F 01', 'FF 00 5A'], 'select active high');
  assert.ok(inOrder(spi(c, d, s, base), { ...o, first: 0, edges: [] }));
  for (const msb of [true, false]) for (const rising of [true, false]) for (const bits of [4, 12, 16, 32]) {
    const words = [1, 2 ** (bits - 1) + 5, 2 ** bits - 2], w = spiWaves([words], tb, { ...o, bits, msb, rising });
    assert.deepEqual(spi(w[0], w[1], w[2], { ...base, bits, msb, rising }).words.map((x) => parseInt(x.text, 16)), words, `${bits} bits`);
  }
  const odd = spi(c, d, s, { ...base, bits: 12 });
  assert.deepEqual(data(odd), ['9F0 !partial', 'FF0 05A'], 'a selection of another length');
  assert.deepEqual(data(spi(cut(c, 5e-6, 1), cut(d, 5e-6, 1), cut(s, 5e-6, 1), base)), ['FF 00 5A'], 'from inside a selection: the next one');
}

// ---------------------------------------------------------------- the settings kept
{
  const uartBus: SerialBus = { ...SERIAL_DEFAULTS.uart, baud: 115_200, src: DIG_SRC + 3 }, idleSpi: SerialBus = { ...SERIAL_DEFAULTS.spi, cs: null };
  assert.deepEqual(savedBuses(JSON.parse(JSON.stringify([uartBus, null, idleSpi, SERIAL_DEFAULTS.can]))), [uartBus, null, idleSpi, SERIAL_DEFAULTS.can]);
  assert.deepEqual(savedBuses([{ kind: 'uart', baud: -1, src: 99, bits: 5, thr: 'x', extra: 1 }, { kind: 'nope' }, 7]), [SERIAL_DEFAULTS.uart, null, null, null], 'bad values: the defaults');
  assert.equal(savedBuses('x'), undefined);
}

// ---------------------------------------------------------------- on the scope
const fake = new FakeTek();
fake.curveMs = 2;
const link = await bridgedTek(fake);
const tek = useTek.getState;
await connect(link.to);
assert.equal(tek().link, 'connected', tek().error ?? '');
const play = (every: number, waves: Record<number, Wave>) => { fake.bus = { every, from: -1e-3, waves }; };
const setBuses = (...b: (SerialBus | null)[]) => tek().set({ buses: NO_SERIAL.map((_, i) => b[i] ?? null) });
const got = (slot = 0) => { const d = scopeData.decoded.find((x) => x.slot === slot); return d ? data(d).join(' | ') : ''; };
const note = (slot = 0) => scopeData.decoded.find((x) => x.slot === slot)?.note ?? '';
const wide = { t0: -1, end: 1 };

// UART on CH1, 4 ms on screen: the message, its place in time, the CSV.
play(5e-3, { 0: bitsWave(uartBits(str('Tek')), 1 / 38_400, wide) });
setBuses({ ...SERIAL_DEFAULTS.uart, baud: 38_400 });
await until(() => got() === '54 65 6B', 'decoded from the trace');
near(scopeData.decoded[0].rows[0].t, 0, 1e-6, 'at the trigger');
assert.equal(note(), '');
const csv = serialCsv(tek().buses, scopeData.decoded)!.join('');
assert.match(csv, /^time \(s\),bus,ID,data \(hex\),text,error\n[-\d.e+]+,UART 1,,54 65 6B,"Tek",\n$/);
setBuses({ ...SERIAL_DEFAULTS.uart, baud: 1e6 });
await until(() => /Only 2\.5 samples a bit/.test(note()), 'too few samples: told');
// Another message arrives; inverted at the scope, the trace shown is what decodes.
setBuses({ ...SERIAL_DEFAULTS.uart, baud: 38_400 });
play(5e-3, { 0: bitsWave(uartBits(str('OK')), 1 / 38_400, wide) });
await until(() => got() === '4F 4B', 'the next message');

// I2C on two channels: while running they are not of one acquisition, and it says so; stopped it does not.
const [scl, sda] = i2cWaves([[[0xa0, 0x12], 2]], 20e-6, wide);
play(5e-3, { 0: scl, 1: sda });
setBuses(SERIAL_DEFAULTS.i2c);
assert.match(note(), /Turn on CH2/);
tek().patch('scope', { ch: tek().scope.ch.map((c, k) => (k === 1 ? { ...c, on: true, scale: 1 } : c)) });
await until(() => got() === 'W 50: 12' && /its own capture/.test(note()), 'both channels');
setRun('STOP');
await until(() => !fake.acq.on && note() === '' && got() === 'W 50: 12', 'stopped: sure');
// A stopped capture is decoded again at once with other settings, and an older one when it is shown.
setBuses({ ...SERIAL_DEFAULTS.i2c, scl: 1, sda: 0 });
assert.notEqual(got(), 'W 50: 12', 'the lines the wrong way round');
setBuses(SERIAL_DEFAULTS.i2c, { ...SERIAL_DEFAULTS.uart, src: 1 });
assert.equal(scopeData.decoded.length, 2);
setRun('RUN');

// SPI on digital lines (one read, one acquisition: no note), with CH1's trace still on.
const [clk, mosi, cs] = spiWaves([[0x9f, 0x01]], 20e-6, wide), D = (k: number) => DIG_SRC + k;
play(5e-3, { [D(0)]: clk, [D(1)]: mosi, [D(3)]: cs });
setBuses({ ...SERIAL_DEFAULTS.spi, clk: D(0), data: D(1), cs: D(3) });
tek().patch('scope', { dig: { ...tek().scope.dig, on: tek().scope.dig.on.map((_, k) => [0, 1, 3].includes(k)) } });
await until(() => got() === '9F 01', 'from the digital lines');
assert.equal(note(), '');
fake.bus = null;
setBuses({ ...SERIAL_DEFAULTS.uart, src: 3 });
tek().patch('scope', { ch: tek().scope.ch.map((c, k) => (k === 3 ? { ...c, on: true, scale: 1 } : c)) });
await until(() => /No signal on CH4/.test(note()), 'noise is no signal');
setBuses();
assert.deepEqual([scopeData.decoded, serialCsv(tek().buses, [])], [[], null]);
assert.equal(tek().error, null);
disconnect();
await link.close();
passed('tek-bus');
process.exit(0);
