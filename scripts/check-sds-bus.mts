// Self-check for the Siglent SDS panel's bus decoding (src/sds/bus.ts over src/serialBus.ts, whose decoders
// check-tek-bus.mts covers): each kind of bus from the simulator's channels through the real bridge, the finer read
// while a bus is on, a stopped record read once more for it, and the messages as CSV. Run: `npm run check`.
import { assert, near, passed } from './assert.mts';
import { bitsWave, canBits, i2cWaves, linBits, spiWaves, uartBits } from './bus-signals.mts';
import { settled, until } from './fake-device.mts';
import { bridgedLan } from './fake-net.mts';
import { FakeSds, serveFakeSds } from './sds-fake.mts';
import type { Wave } from '../src/decode.ts';
import { SERIAL_DEFAULTS, serialCsv, serialMessages, type SerialBus } from '../src/serialBus.ts';
import { savedBuses } from '../src/sds/bus.ts';
import { clearHistory, connect, disconnect, sdsData, setRun, showHistory } from '../src/sds/io/index.ts';
import { setSdsBus, useSds } from '../src/sds/store.ts';

const sds = useSds.getState, wide = { t0: -1, end: 1 }, str = (s: string) => [...s].map((c) => c.charCodeAt(0));
const fake = new FakeSds();
fake.trdl = 0;
fake.ch.forEach((c, k) => Object.assign(c, { on: k === 0, attn: 1, vdiv: 1 }));
const lan = await bridgedLan('/sds', await serveFakeSds(fake, 0));
await connect(lan.to);
assert.equal(sds().link, 'connected', sds().error ?? '');

const play = (...waves: Wave[]) => { fake.bus = { every: 10e-3, from: -3.5e-3, waves: { ...waves } }; };
const got = (slot = 0) => serialMessages(sdsData.decoded).filter((m) => m.slot === slot).map((m) => `${m.id && `${m.id}: `}${m.data}${m.bad && ` !${m.bad}`}`).join(' | ');
const note = () => sdsData.decoded[0]?.note ?? '';
const samples = () => sdsData.traces[0]?.frame.volts.length ?? 0;
const setups = () => fake.got.filter((g) => /^WFSU SP/.test(g));

// UART at 115200 baud over the 7 ms on screen: 2000 points are 2.5 a bit, too few; with a bus on seven times as many are read.
play(bitsWave(uartBits(str('Siglent')), 1 / 115_200, wide));
await until(() => samples() === 2000, 'a screen as drawn');
setSdsBus(0, { ...SERIAL_DEFAULTS.uart, baud: 115_200 });
await until(() => samples() === 14_000, 'read finer');
await until(() => got() === '53 69 67 6C 65 6E 74', 'UART');
assert.equal(note(), '');
const [m] = serialMessages(sdsData.decoded);
near(m.t, 0, 2e-6, 'at the trigger');
near(m.end, 70 / 115_200, 2e-6, 'to its last stop bit');
assert.match(serialCsv(sds().buses, sdsData.decoded)!.join(''), /^time \(s\),bus,ID,data \(hex\),text,error\n[-\d.e+]+,UART 1,,53 69 67 6C 65 6E 74,"Siglent",\n$/);

const lin = bitsWave(linBits(0x12, [7]), 1 / 19_200, wide);
play({ ...lin, edges: lin.edges.map((t) => t - 2e-3) }); // earlier: the pause after it, which ends it, on screen too
setSdsBus(0, SERIAL_DEFAULTS.lin);
await until(() => got() === '12: 07', 'LIN');
play(bitsWave(canBits(0x123, [0xde, 0xad]), 1 / 125e3, wide));
setSdsBus(0, { ...SERIAL_DEFAULTS.can, baud: 125_000 });
await until(() => got() === '123: DE AD', 'CAN');

// Two and three channels: turned on with the bus; while running their traces may be of two captures, stopped not.
play(...i2cWaves([[[0xa0, 0x12], 2]], 20e-6, wide));
setSdsBus(0, SERIAL_DEFAULTS.i2c);
assert.equal(sds().scope.ch[1].on, true, 'CH2 on with it');
await until(() => got() === 'W 50: 12' && /its own capture/.test(note()), 'I2C');
play(...spiWaves([[0x9f, 0x01]], 20e-6, wide));
setSdsBus(0, SERIAL_DEFAULTS.spi);
await until(() => got() === '9F 01' && fake.ch[2].on, 'SPI');
setRun('STOPPED');
await until(() => fake.trmd === 'STOP' && got() === '9F 01' && note() === '', 'stopped: of one record');
setSdsBus(1, { ...SERIAL_DEFAULTS.uart, src: 3 });
await until(() => fake.ch[3].on && /No signal on CH4/.test(sdsData.decoded[1]?.note ?? ''), 'a flat channel');
setSdsBus(1, null);

// Stopped without a bus, a record is read as drawn; a bus turned on reads it once more, in its own place.
setSdsBus(0, null);
setRun('AUTO');
await until(() => samples() === 2000, 'coarse again');
setRun('STOPPED');
await until(() => fake.trmd === 'STOP', 'stopped');
await settled(() => sds().frameSeq, 'its record read');
const kept = sdsData.history.length;
assert.ok(kept > 1);
showHistory(1);
setSdsBus(0, SERIAL_DEFAULTS.spi);
assert.equal(got(), '9F 01', 'decoded at once, as coarse as it is');
await new Promise((r) => setTimeout(r, 200));
assert.deepEqual([sds().back, samples()], [1, 2000], 'an earlier capture stays on screen');
const asked = setups().length;
showHistory(0);
await until(() => samples() === 14_000, 'the held record, finer');
await settled(() => sds().frameSeq, 'read once');
assert.deepEqual([sdsData.history.length, setups().length], [kept, asked + 1]);
assert.equal(got(), '9F 01');
setSdsBus(0, null);
await new Promise((r) => setTimeout(r, 200));
assert.deepEqual([samples(), sdsData.decoded], [14_000, []], 'and not again when it goes');
clearHistory();

// Kept in the browser; a source this scope has not: the default.
const own: SerialBus = { ...SERIAL_DEFAULTS.can, src: 3, high: true };
assert.deepEqual(savedBuses([null, own, { ...own, src: 7 }]), [null, own, { ...own, src: 0 }, null]);
setSdsBus(2, own);
await disconnect();
await connect(lan.to);
assert.deepEqual(sds().buses, [null, null, own, null], 'over a reconnection');
assert.deepEqual(fake.errors, []);
await disconnect();
await lan.close();
passed('sds-bus');
process.exit(0);
