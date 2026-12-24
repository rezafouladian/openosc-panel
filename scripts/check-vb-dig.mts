// Self-check for the VirtualBench's digital I/O page (src/vb/dig.ts, src/vb/io/dig.ts): the pins, and SPI and I2C
// transfers, through the real bridge to the simulator (scripts/vb-fake-dig.mts). Run: `npm run check`.
import { assert, passed } from './assert.mts';
import { until } from './fake-device.mts';
import { FakeVb, serveFakeVb } from './vb-fake.mts';
import { localBridge, pageSocket } from './fake-net.mts';
import { allInputs, busSend, connect, disconnect, setTab } from '../src/vb/io/index.ts';
import { useVb } from '../src/vb/store.ts';
import { asciiOf, BUS_FORM, BYTES_MAX, drivenPins, hexBytes, i2cPlan, parseBytes, pinsOf, spiMode, spiModeOf, spiPlan, type SendPlan, type VbPin } from '../src/vb/dig.ts';
import { ENUMS } from '../src/vb/schema.ts';

const vb = useVb.getState;

// ---------------------------------------------------------------- pure
assert.deepEqual(pinsOf('dig/0:3, trig'), [0, 1, 2, 3, 8], 'a list as the device writes it');
assert.deepEqual([pinsOf(''), pinsOf('dig/7:5'), pinsOf('dig/4')], [[], [7, 6, 5], [4]]);
assert.deepEqual(parseBytes('9F 00,0x1b\n0'), [0x9f, 0, 0x1b, 0]);
assert.deepEqual([parseBytes('9f0000'), parseBytes('0xDEADbeef'), parseBytes('  ')], [[0x9f, 0, 0], [0xde, 0xad, 0xbe, 0xef], []]);
assert.deepEqual([parseBytes('9F0'), parseBytes('zz'), parseBytes('0x'), parseBytes('-1')], [null, null, null, null], 'refused');
assert.deepEqual([hexBytes([0, 0xab]), asciiOf([0x41, 0, 0x7e, 0x7f])], ['00 AB', 'A.~.']);
for (const m of [0, 1, 2, 3]) assert.equal(spiMode({ ...vb().dig.spi, ...spiModeOf(m) }), m);
assert.deepEqual(spiPlan({ ...BUS_FORM, spi: '1 2 3 4' }), { data: [1, 2, 3, 4], frame: 4, read: 4 }, 'all in one chip select');
assert.deepEqual([spiPlan({ ...BUS_FORM, spi: '1 2 3', frame: 2 }), spiPlan(BUS_FORM), spiPlan({ ...BUS_FORM, spi: 'x' }), spiPlan({ ...BUS_FORM, spi: '00'.repeat(BYTES_MAX + 1) })], ['frame', 'empty', 'bytes', 'long']);
assert.deepEqual([i2cPlan(BUS_FORM), i2cPlan({ ...BUS_FORM, read: 2 })], ['empty', { data: [], frame: 0, read: 2 }], 'a read alone sends no bytes');

// ---------------------------------------------------------------- through the bridge
const fake = new FakeVb();
const device = await serveFakeVb(fake, 0);
const { http, bridge } = await localBridge(undefined, { '/vb': device.port });
globalThis.WebSocket = pageSocket(bridge);
const target = { via: 'net', host: '127.0.0.1', bridge } as const;
const io = fake.pins;
const calls = (m: string) => fake.calls.filter((c) => c.method === m);
const setPin = (k: number, p: Partial<VbPin>) => vb().patch('dig', { pins: vb().dig.pins.map((x, i) => (i === k ? { ...x, ...p } : x)) });
const modes = () => io.pins.map((p) => p.mode).join(' ');

// Pins another program left driven are read, not changed.
io.pins[1] = { mode: 'out', level: true, sig: 0 };
io.pins[8] = { mode: 'sig', level: false, sig: ENUMS.LCI_Dig_SignalSource.FGENStart };
await connect(target);
assert.deepEqual([vb().link, vb().open.dig, vb().error], ['connected', true, null]);
assert.deepEqual(io.held(), ['Dig dig/0,dig/1,dig/2,dig/3', 'Dig dig/4,dig/5,trig', 'Dig dig/6,dig/7'], 'a session a group');
assert.deepEqual([vb().dig.pins[1].mode, vb().dig.pins[1].level, vb().dig.pins[8].mode, vb().dig.pins[8].sig], ['out', true, 'sig', 'FGENStart']);
assert.deepEqual(drivenPins(vb().dig), [1, 8]);
assert.equal(calls('LCI_Dig_Write').length + calls('LCI_Dig_TristateLines').length + calls('LCI_Dig_ExportSignal').length, 0, 'connecting drives nothing');
assert.ok(calls('LCI_Dig_Initialize').every((c) => c.args.Reset === false));

// Levels follow while the page is shown, and are not read off it.
setTab('dig');
io.outside[5] = true;
await until(() => vb().digLevels?.[5] === true, 'an input goes high');
setTab('gen');
await new Promise((r) => setTimeout(r, 250));
const reads = calls('LCI_Dig_Read').length;
await new Promise((r) => setTimeout(r, 350));
assert.equal(calls('LCI_Dig_Read').length, reads, 'no reads on another page');
setTab('dig');

// Two edits in one go are one write; a level change writes its pin alone.
setPin(0, { mode: 'out', level: true });
setPin(3, { mode: 'out' });
await until(() => io.pins[0].mode === 'out' && io.pins[3].mode === 'out', 'two outputs');
assert.deepEqual(calls('LCI_Dig_Write').map((c) => [c.args.Lines, c.args.Data]), [['dig/0,dig/3', [true, false]]]);
setPin(3, { level: true });
await until(() => io.pins[3].level, 'DIO 3 high');
assert.deepEqual(calls('LCI_Dig_Write').at(-1)!.args.Lines, 'dig/3');
setPin(4, { mode: 'sig', sig: 'PowerLineTrigger' });
await until(() => io.pins[4].mode === 'sig', 'a signal on DIO 4');
assert.equal(io.pins[4].sig, ENUMS.LCI_Dig_SignalSource.PowerLineTrigger);
setPin(0, { mode: 'in' });
await until(() => io.pins[0].mode === 'in', 'DIO 0 an input again');

// ---------------------------------------------------------------- SPI
const spi = (p: Partial<ReturnType<typeof vb>['dig']['spi']>) => vb().patch('dig', { spi: { ...vb().dig.spi, ...p } });
const i2c = (p: Partial<ReturnType<typeof vb>['dig']['i2c']>) => vb().patch('dig', { i2c: { ...vb().dig.i2c, ...p } });
const plan = (p: SendPlan | string) => { assert.ok(typeof p !== 'string', String(p)); return p; };
io.spi = { rate: 1e6, pol: 1, phase: 1, cs: 1 };
spi({ on: true });
await until(() => vb().dig.spi.rate === 1e6, 'SPI on, the device\'s settings read');
assert.deepEqual([vb().dig.spi.pol, vb().dig.spi.phase, spiMode(vb().dig.spi), io.level(0), io.level(3)], ['IdleHigh', 'SecondEdge', 3, true, true], 'kept, and the pins at their idle levels');
assert.deepEqual(calls('LCI_SPI_ConfigureBus').map((c) => c.args.ClockRate), [1e6]);
assert.deepEqual(io.held(), ['Dig dig/4,dig/5,trig', 'Dig dig/6,dig/7', 'SPI dig/0,dig/1,dig/2,dig/3']);
assert.deepEqual([vb().digHeld, vb().dig.pins[3].mode, io.pins[4].mode], [[false, true, true], 'in', 'sig'], 'the other pins keep theirs');
assert.deepEqual(drivenPins(vb().dig), [0, 1, 3, 4, 8], 'MISO is an input');
spi({ ...spiModeOf(0), rate: 3e6 });
await until(() => io.spi.pol === 0 && vb().dig.spi.rate !== 3e6, 'the rate taken');
assert.ok(Math.abs(vb().dig.spi.rate - 125e6 / 42) < 1, 'the rate the device can make is shown');
await busSend('spi', plan(spiPlan({ ...BUS_FORM, spi: '9F 00 00 00' })));
assert.deepEqual([vb().xfers[0].sent, vb().xfers[0].got, vb().xfers[0].error, vb().busBusy], [[0x9f, 0, 0, 0], [0xff, 0xef, 0x40, 0x18], undefined, false], 'the flash\'s ID, bytes unsigned');
await busSend('spi', plan(spiPlan({ ...BUS_FORM, spi: '01 02 03 84', frame: 2 })));
assert.deepEqual([io.frames, vb().xfers[0].got, vb().xfers.length], [[[1, 2], [3, 0x84]], [0, 1, 0, 3], 2], 'two chip selects');
// An edit just made goes out before the transfer.
spi({ rate: 500e3 });
await busSend('spi', plan(spiPlan({ ...BUS_FORM, spi: '01' })));
const order = fake.calls.map((c) => c.method).filter((m) => m === 'LCI_SPI_ConfigureBus' || m === 'LCI_SPI_WriteRead');
assert.deepEqual([order.at(-2) === 'LCI_SPI_ConfigureBus' || order.at(-3) === 'LCI_SPI_ConfigureBus', io.spi.rate], [true, 500e3]);
const n = vb().xfers.length;
await Promise.all([busSend('spi', plan(spiPlan({ ...BUS_FORM, spi: '01' }))), busSend('spi', plan(spiPlan({ ...BUS_FORM, spi: '02' })))]);
assert.equal(vb().xfers.length, n + 1, 'one at a time');
spi({ on: false });
await until(() => vb().digHeld[0], 'SPI off, its pins back');
assert.equal(modes(), 'in in in in sig in in in sig', 'and inputs: the device leaves them driven');

// ---------------------------------------------------------------- I2C
i2c({ on: true });
await until(() => vb().dig.i2c.on && vb().dig.i2c.addr === 0x60, 'I2C on, the device\'s address');
assert.deepEqual([io.level(6), io.level(7)], [true, true], 'its pull-ups on');
i2c({ addr: 0x50, rate: 'k400kHz' });
await busSend('i2c', plan(i2cPlan({ ...BUS_FORM, i2c: '10 AA BB' })));
assert.deepEqual([vb().xfers[0].addr, vb().xfers[0].error, vb().xfers[0].got, [...io.memory.slice(16, 19)], io.i2c.rate], [0x50, undefined, [], [0xaa, 0xbb, 18], 1]);
await busSend('i2c', plan(i2cPlan({ ...BUS_FORM, i2c: '10', read: 3 })));
assert.deepEqual([vb().xfers[0].sent, vb().xfers[0].got], [[0x10], [0xaa, 0xbb, 18]], 'write, then read');
await busSend('i2c', plan(i2cPlan({ ...BUS_FORM, read: 1 })));
assert.deepEqual([vb().xfers[0].got, calls('LCI_I2C_Read').length], [[19], 1], 'a read alone');
i2c({ addr: 0x51 });
await busSend('i2c', plan(i2cPlan({ ...BUS_FORM, i2c: '00' })));
assert.match(vb().xfers[0].error ?? '', /no acknowledge.*/);
i2c({ pullUps: false });
await busSend('i2c', plan(i2cPlan({ ...BUS_FORM, i2c: '00' })));
assert.match(vb().xfers[0].error ?? '', /lines stay low/);
assert.deepEqual([vb().busBusy, vb().link], [false, 'connected'], 'and the bus can be used again');

// ---------------------------------------------------------------- all to inputs, and the link's end
allInputs();
await until(() => vb().digHeld.every(Boolean) && !io.pins.some((p) => p.mode !== 'in'), 'every pin an input');
setPin(5, { mode: 'out', level: true });
await until(() => io.pins[5].mode === 'out', 'DIO 5 out');
i2c({ on: true });
await until(() => !vb().digHeld[2], 'I2C on again');
await disconnect();
assert.equal(modes(), 'in in in in in out in in in', 'an output stays, a bus\'s pins become inputs');
assert.deepEqual(io.held(), [], 'every session released');

// Another program holds some lines: the rest work, and SPI is refused.
const release = io.reserve([3]);
await connect(target);
assert.deepEqual([vb().open.dig, vb().digHeld, vb().dig.pins[5].mode], [true, [false, true, true], 'out']);
spi({ on: true });
await until(() => /375903/.test(vb().error ?? ''), 'SPI refused');
await until(() => !vb().dig.spi.on, 'and shown off');
await disconnect();
release();
const all = io.reserve([0, 1, 2, 3, 4, 5, 6, 7, 8]);
await connect(target);
assert.deepEqual([vb().open.dig, vb().open.gen], [false, true]);
assert.match(vb().error ?? '', /digital I\/O: .*-375903/);
await disconnect();
all();

await device.close();
http.close();
passed('check-vb-dig');
process.exit(0);
