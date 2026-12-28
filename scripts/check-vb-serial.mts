// Self-check for the VirtualBench panel's own bus decoders (src/vb/serial.ts over src/serialBus.ts, whose decoders
// check-tek-bus.mts covers): UART, LIN and CAN on a channel and on a line through the real bridge, beside the device's own
// decoder in another slot, with nothing sent to the scope for a change of theirs. Run: `npm run check`.
import { assert, near, passed } from './assert.mts';
import { bitsWave, canBits, linBits, uartBits } from './bus-signals.mts';
import { until } from './fake-device.mts';
import { linkFakeVb } from './vb-fake-link.mts';
import type { Wave } from '../src/decode.ts';
import { SERIAL_DEFAULTS, type SerialBus } from '../src/serialBus.ts';
import type { VbBus } from '../src/vb/bus.ts';
import { connect, disconnect, pickMessage, resetZoom, scopeData, setTab, shownMessages } from '../src/vb/io/index.ts';
import { setDeviceBus, setSerialBus } from '../src/vb/io/buses.ts';
import { DIG_SRC } from '../src/vb/model.ts';
import { savedVbSerial } from '../src/vb/serial.ts';
import { patchVbChannel, useVb } from '../src/vb/store.ts';
import { vbLanes } from '../src/vb/views/vbBus.ts';

const vb = useVb.getState, wide = { t0: -1, end: 1 }, str = (s: string) => [...s].map((c) => c.charCodeAt(0));
const { fake, target, close } = await linkFakeVb();
await connect(target);
setTab('scope');
const play = (waves: Record<number, Wave>) => { fake.played = { every: 4e-3, from: -1e-3, waves }; };
const got = (slot = 0) => shownMessages().filter((m) => m.slot === slot && m.bad !== 'partial').map((m) => `${m.id && `${m.id}: `}${m.data}${m.bad && ` !${m.bad}`}`);
const has = (row: string, slot = 0) => () => got(slot).includes(row);
const note = (slot = 0) => scopeData.decoded.find((d) => d.slot === slot)?.note ?? '';
const lanes = () => vbLanes({ buses: vb().scope.buses, serial: vb().serial, names: vb().busNames }, scopeData.buses, scopeData.decoded);

// UART on CH1, 10 ms on screen: the message comes two or three times.
play({ 0: bitsWave(uartBits(str('Bench')), 1 / 115_200, wide) });
patchVbChannel(0, { on: true, vdiv: 1, offsetDiv: 0, probe: 1 });
vb().patch('scope', { deep: false, tdiv: 1e-3, trig: { ...vb().scope.trig, src: 0, level: 1.65 } });
setSerialBus(0, { ...SERIAL_DEFAULTS.uart, baud: 115_200 });
await until(has('42 65 6E 63 68'), 'UART from the trace');
assert.equal(note(), '');
assert.deepEqual([lanes().length, lanes()[0].label, lanes()[0].words.some((w) => w.text === '6E')], [1, 'UART 1', true]);

// Its settings are the panel's: a change stops and sends nothing, and shows on a stopped capture at once.
vb().set({ run: false });
await until(() => vb().stat === 'STOP', 'stopped');
const sent = fake.calls.filter((c) => /Configure|MSO_Stop/.test(c.method)).length, seq = vb().frameSeq;
setSerialBus(0, { ...SERIAL_DEFAULTS.uart, baud: 2400 });
assert.ok(!has('42 65 6E 63 68')(), 'the wrong bit rate');
setSerialBus(0, { ...SERIAL_DEFAULTS.uart, baud: 115_200 });
assert.ok(has('42 65 6E 63 68')(), 'the right one again');
await new Promise((r) => setTimeout(r, 100));
assert.deepEqual([fake.calls.filter((c) => /Configure|MSO_Stop/.test(c.method)).length, vb().frameSeq], [sent, seq], 'nothing sent, nothing captured');

// A row finds its message; a change of the bus unmarks it, and the zoom stays.
const m = shownMessages().find((x) => x.data === '42 65 6E 63 68')!;
near(m.end - m.t, 50 / 115_200, 3e-6, 'from its first start bit to its last stop bit');
pickMessage(m);
assert.deepEqual([vb().busPick?.t, vb().zoom !== null], [m.t, true]);
setSerialBus(0, { ...SERIAL_DEFAULTS.uart, baud: 115_200, thr: 1.5 });
assert.deepEqual([vb().busPick, vb().zoom !== null], [null, true]);
resetZoom();
vb().set({ run: true });

// LIN and CAN on lines, turned on with them; the device's SPI decoder in a slot of its own beside them.
play({ [DIG_SRC + 5]: bitsWave(linBits(0x21, [7, 8]), 1 / 38_400, wide), [DIG_SRC + 6]: bitsWave(canBits(0x1abcdef, [0x55], { ext: true }), 2e-6, wide) });
setSerialBus(0, { ...SERIAL_DEFAULTS.lin, baud: 38_400, src: DIG_SRC + 5 });
setSerialBus(1, { ...SERIAL_DEFAULTS.can, src: DIG_SRC + 6 });
const SPI: VbBus = { kind: 'spi', clk: 10, data: 11, cs: 12, framing: 'cs', csIdle: 'IdleHigh', edge: 'Rising', bits: 8, order: 'MSBFirst', idle: 20e-6 };
setDeviceBus(2, SPI);
assert.deepEqual([5, 6, 10, 11, 12].map((k) => vb().scope.dig.on[k]), Array<boolean>(5).fill(true));
await until(() => has('21: 07 08')() && has('01ABCDEF: 55', 1)() && has('A5 3C', 2)(), 'all three', 60_000);
assert.deepEqual(lanes().map((l) => l.label), ['LIN 1', 'CAN 2', 'SPI 3']);
const times = shownMessages().map((x) => x.t);
assert.deepEqual(times, times.toSorted((a, b) => a - b), 'in time order');

// One or the other in a slot: the device's freed for the panel's, and back.
setSerialBus(2, { ...SERIAL_DEFAULTS.uart, src: 0 });
assert.deepEqual([vb().scope.buses[2], vb().serial[2]?.kind], [null, 'uart']);
await until(() => fake.buses.slots[2] === null, 'the device\'s freed');
setDeviceBus(2, SPI);
assert.equal(vb().serial[2], null);
await until(() => fake.buses.slots[2] !== null && has('A5 3C', 2)(), 'and set again');
setDeviceBus(0, null); setDeviceBus(2, null);
assert.deepEqual([vb().serial.map((b) => b?.kind), scopeData.decoded.length], [[undefined, 'can', undefined, undefined], 1], 'off');

// In deep memory, from the part of the record on screen.
play({ 0: bitsWave(uartBits(str('Deep')), 1 / 115_200, wide) });
vb().patch('scope', { deep: true, tdiv: 1e-3 });
setSerialBus(1, { ...SERIAL_DEFAULTS.uart, baud: 115_200 });
await until(() => scopeData.thumb !== null && has('44 65 65 70', 1)(), 'the view of a long record');

// Kept in the browser: the kinds that are the panel's here, on sources this device has.
const own: SerialBus = { ...SERIAL_DEFAULTS.uart, src: DIG_SRC + 33 };
assert.deepEqual(savedVbSerial([own, SERIAL_DEFAULTS.spi, { ...own, src: 38 }]), [own, null, { ...own, src: 0 }, null]);
await disconnect();
await connect(target);
assert.equal(vb().serial[1]?.kind, 'uart', 'over a reconnection');
await disconnect();
await close();
passed('check-vb-serial');
process.exit(0);
