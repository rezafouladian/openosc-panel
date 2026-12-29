// Self-check for the VirtualBench's lines as the lanes show them (src/vb/lines.ts: order, hidden ones a bus reads), a parallel
// bus's lines in any order, the channels' names, and saved setups (src/vb/setup.ts): first pure, then through the real bridge
// to the simulator. Run: `npm run check`.
import { assert, passed } from './assert.mts';
import { until } from './fake-device.mts';
import { linkFakeVb } from './vb-fake-link.mts';

const stored: Record<string, string> = { 'openosc-panel-vb-view': JSON.stringify({ lineOrder: [1, 1, 2], lineHidden: [3, 3, 40, 'x'], chNames: [' V  out ', 5] }), 'openosc-panel-vb-lanes': '{"px":500}' };
let full = false;
Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
  getItem: (k: string) => stored[k] ?? null, setItem: (k: string, v: string) => { if (full) throw new Error('full'); stored[k] = v; } } });
const { refsFromCsv } = await import('../src/lanes.ts');
const { chooseLane, chosenLane } = await import('../src/laneHeight.ts');
const { BUS_DEFAULTS, msbFirst } = await import('../src/vb/bus.ts');
const { drawnLines } = await import('../src/vb/lines.ts');
const { allLines, moved, movedLine } = await import('../src/lineView.ts');
const { linesFrom, linesText } = await import('../src/parallel.ts');
const io = await import('../src/vb/io/index.ts');
const { setDeviceBus, setSerialBus, showLines } = await import('../src/vb/io/buses.ts');
const { vbSetups: setups } = await import('../src/vb/io/setups.ts');
const { DIG_LINES, DIG_SRC, EXT_SRC, PAR_LINES, scopeCsv } = await import('../src/vb/model.ts');
const { parseSetup, setupOf, setupState } = await import('../src/vb/setup.ts');
const { SERIAL_DEFAULTS } = await import('../src/serialBus.ts');
const { useVb } = await import('../src/vb/store.ts');
const vb = useVb.getState, { scopeData } = io, LANES = 'openosc-panel-vb-lanes', LINE_ORDER = allLines(DIG_LINES), typed = (s: string) => linesFrom(s, PAR_LINES, DIG_LINES - PAR_LINES);

// ---------------------------------------------------------------- kept in the browser, made good
assert.deepEqual([vb().lineOrder, vb().lineHidden, vb().chNames, chosenLane(LANES)], [LINE_ORDER, [3], ['V out', '', '', ''], 160]);

// ---------------------------------------------------------------- a bus's lines as text
for (const [text, lines, back] of [
  ['D7-D0', [7, 6, 5, 4, 3, 2, 1, 0], 'D7–D0'], ['d1, d0 D2,3', [1, 0, 2, 3], 'D1, D0, D2, D3'], ['0 – 2, D9', [0, 1, 2, 9], 'D0–D2, D9'], ['clk1 CLK0', [33, 32], 'CLK1, CLK0'], ['D31', [31], 'D31'],
  ['D4 D5 D6 D3 D2 D1', [4, 5, 6, 3, 2, 1], 'D4–D6, D3–D1'],
] as const) {
  assert.deepEqual(typed(text), lines, text);
  assert.equal(linesText([...lines]), back);
  assert.deepEqual(typed(back), lines, `${back}: as typed again`);
}
for (const bad of ['', 'D1 D1', 'D0 CLK0', 'D32', 'CLK2', 'D0-CLK1', 'D0-D999999999', 'clock', 'D1.5']) assert.equal(typed(bad), null, bad);
assert.deepEqual([linesFrom('D15-D13', 16), linesFrom('D16', 16), linesFrom('CLK0', 16)], [[15, 14, 13], null, null], 'a scope of 16 lines, no clock lines');
assert.deepEqual([msbFirst(BUS_DEFAULTS.par)[0], msbFirst({ ...BUS_DEFAULTS.par, order: 'MSBFirst' })[0]], [7, 0]);

// ---------------------------------------------------------------- the order: the lines not drawn keep their places
assert.deepEqual(moved([0, 1, 2, 3], 3, 1), [0, 3, 1, 2]);
assert.deepEqual(movedLine([0, 1, 2, 3, 4], [0, 2, 4], 4, 0), [4, 1, 0, 3, 2]);
assert.deepEqual(movedLine([0, 1, 2, 3, 4], [0, 2, 4], 0, 2), [2, 1, 4, 3, 0]);

// ---------------------------------------------------------------- a channel's name in the CSV, which loads again
{
  const frame = { ch: 0, seq: 0, xorig: 0, xinc: 1e-6, volts: Float32Array.of(1, 2, 3) };
  const csv = scopeCsv([{ ch: 0, frame }, { ch: 1, frame }], null, ['V', 'A', 'V', 'V'], [], ['V, "out"', ''])!.join('');
  assert.equal(csv.split('\n')[0], 'time (s),CH1 V out (V),CH2 (A)');
  const back = refsFromCsv(csv);
  assert.ok('refs' in back && [...back.refs.keys()].join() === '0,1' && back.refs.get(1)!.unit === 'A', JSON.stringify(back));
}

// ---------------------------------------------------------------- live: hidden lines go on decoding
const { fake, target, close, calls } = await linkFakeVb();
await io.connect(target);
io.setTab('scope');
assert.equal(vb().chNames[0], 'V out', 'a connection keeps the names');
vb().patch('scope', { deep: false, tdiv: 20e-6, dig: { ...vb().scope.dig, on: vb().scope.dig.on.map((_, k) => k === 9) } });
setDeviceBus(0, { ...BUS_DEFAULTS.par, lines: [1, 0, 2, 3], order: 'MSBFirst' });
await until(() => fake.buses.slots[0]?.q.Channels === 'mso/d1,mso/d0,mso/d2,mso/d3', 'the lines in the order given');
await until(() => scopeData.buses?.length === 1 && scopeData.buses[0].data.length > 4, 'decoded');
assert.deepEqual(drawnLines(vb()), [0, 1, 2, 3, 9], 'a bus shows the lines it turns on');
const configured = () => calls('LCI_MSO_EnableDigitalChannels').length + calls('LCI_MSO_ConfigureTiming').length + calls('LCI_MSO_Stop').length;
{
  const before = configured(), scope = vb().scope;
  showLines([0, 1, 2, 3], false);
  assert.deepEqual([drawnLines(vb()), vb().lineHidden, vb().scope === scope], [[9], [0, 1, 2, 3], true], 'hidden, still on');
  const n = vb().frameSeq;
  await until(() => vb().frameSeq > n + 3, 'captures go on');
  assert.equal(configured(), before, 'nothing sent');
  // Its values are the lines' in the bus's order: D1 the most significant of four.
  const d = scopeData.buses![0], lg = scopeData.logic!, bit = (k: number, j: number) => (lg.lo[j] >>> k) & 1;
  assert.equal(d.data[1], (() => { const j = lg.stamps.indexOf(d.stamps[1]); return 8 * bit(1, j) + 4 * bit(0, j) + 2 * bit(2, j) + bit(3, j); })());
}
vb().set({ lineOrder: movedLine(vb().lineOrder, [0, 1, 2, 3, 9], 9, 0) });
showLines([1], true);
assert.deepEqual(drawnLines(vb()), [9, 1], 'one shown again, in the order chosen');
showLines([9], false);
assert.deepEqual([vb().scope.dig.on[9], vb().lineHidden.includes(9)], [false, false], 'a line no bus reads turns off');
// A shorter bus: a hidden line it leaves turns off, a shown one stays; a new one is shown.
setDeviceBus(0, { ...BUS_DEFAULTS.par, lines: [0, 5], order: 'MSBFirst' });
assert.deepEqual([vb().scope.dig.on.flatMap((x, k) => (x ? [k] : [])), drawnLines(vb()), vb().lineHidden], [[0, 1, 5], [1, 5], [0]]);
// The panel's own decoder reads D0 too: it stays hidden and on as the device's bus goes.
setSerialBus(1, { ...SERIAL_DEFAULTS.uart, src: DIG_SRC });
setDeviceBus(0, null);
assert.deepEqual([vb().scope.dig.on[0], drawnLines(vb())], [true, [1, 5]]);
setDeviceBus(1, null);
assert.deepEqual([vb().scope.dig.on[0], vb().lineHidden], [false, []]);
await until(() => !fake.dig.on[0] && fake.dig.on[5], 'at the device');

// ---------------------------------------------------------------- setups
setDeviceBus(2, { ...BUS_DEFAULTS.par, lines: [3, 1, 2], order: 'MSBFirst', clk: 0 });
showLines([1, 2, 3], false);
chooseLane(LANES, 40);
vb().set({ lineNames: vb().lineNames.map((x, k) => (k === 3 ? 'Ready' : x)), chNames: ['Supply', '', '', ''], busNames: ['', '', 'Data', ''], math: { ...vb().math, op: 'SUB', scale: 0.5 } });
vb().patch('scope', { trig: { ...vb().scope.trig, type: 'width', src: DIG_SRC + 3, lo: 1e-6, hi: 2e-6, cmp: 'GreaterThanUpperLimit' }, sweep: 'NORM' });
await until(() => fake.buses.slots[2]?.q.Channels === 'mso/d3,mso/d1,mso/d2' && vb().scope.trig.hi === 2e-6, 'the setup to save'); // D3's pulses are longer: Normal goes on capturing
assert.ok(setups.save('  Bus   board ') && setups.save('Another'));
const saved = setups.saved(), mine = saved[1];
assert.deepEqual(saved.map((x) => x.name), ['Another', 'Bus board'], 'by name');
const plain = (v: unknown) => JSON.parse(JSON.stringify(v)) as unknown; // −0 as 0
assert.deepEqual(mine.scope, plain(vb().scope), 'whole, through the browser\'s storage');
// Everything else, then back.
setDeviceBus(2, null);
chooseLane(LANES, null);
vb().set({ lineNames: vb().lineNames.map(() => ''), chNames: ['', '', '', ''], busNames: ['', '', '', ''], lineOrder: LINE_ORDER, math: { ...vb().math, op: 'OFF' } });
vb().patch('scope', { tdiv: 1e-3, trig: { ...vb().scope.trig, type: 'edge', src: 0 }, sweep: 'AUTO' });
await until(() => !fake.buses.slots[2] && fake.trig.type === 1, 'another state at the device');
const outputs = ['LCI_FGEN_Run', 'LCI_PS_EnableAllOutputs', 'Dig_Write'].map((m) => calls(m).length);
setups.load(mine);
await until(() => fake.buses.slots[2]?.q.Channels === 'mso/d3,mso/d1,mso/d2' && fake.trig.type !== 1 && fake.dwidth.src === 'mso/d3', 'the setup at the device');
await until(() => !!scopeData.buses?.some((d) => d.slot === 2) && !!vb().timing, 'and decoding');
assert.deepEqual([plain(vb().scope), vb().lineNames[3], vb().chNames[0], vb().busNames[2], vb().math.op, vb().math.scale, chosenLane(LANES)], [mine.scope, 'Ready', 'Supply', 'Data', 'SUB', 0.5, 40]);
assert.deepEqual([drawnLines(vb()).slice(0, 1), vb().lineHidden], [drawnLines({ ...vb(), ...mine.view }).slice(0, 1), [1, 2, 3]], 'the bus alone');
assert.deepEqual(['LCI_FGEN_Run', 'LCI_PS_EnableAllOutputs', 'Dig_Write'].map((m) => calls(m).length), outputs, 'no output touched');

// A file: whole, numbered beside one of its name; another file is refused.
const got = setups.fromFile(setups.text(mine))!;
assert.deepEqual([got.setup.name, got.kept, got.setup.scope], ['Bus board (2)', true, mine.scope]);
assert.deepEqual(['', '[]', 'null', '{"name":"x","scope":{}}', '{"format":"openosc-panel-vb-setup","name":"x"}'].map(setups.fromFile), [null, null, null, null, null]);
assert.ok(setups.drop('Bus board') && setups.save('Another'));
assert.deepEqual(setups.saved().map((x) => x.name), ['Another', 'Bus board (2)'], 'deleted, replaced');
full = true;
assert.equal(setups.save('Too much'), false, 'not kept: said so');
full = false;

// Edited by hand: what doesn't fit starts as new.
{
  const odd = parseSetup({ name: 'odd', at: 'x', lane: 'y', view: { units: ['V', 'A', 'V', 'V'], math: 4 }, scope: { tdiv: 3, pos: 500, sweep: 'SING', trig: { type: 'width', src: EXT_SRC, lo: -1, pattern: 'X1' },
    ch: [{ on: 'yes', vdiv: -1, probe: 100 }, { probe: 100, on: true }], dig: { on: [true], threshold: 90, rate: 5 }, buses: [{ kind: 'par', lines: [1, 1] }, { kind: 'spi', bits: 99, clk: 7 }, { kind: 'nope' }] } })!;
  assert.deepEqual([odd.at, odd.lane, odd.scope.tdiv, odd.scope.pos, odd.scope.sweep, odd.scope.trig.type, odd.scope.ch[0].probe, odd.scope.ch[1].probe, odd.scope.ch.length, odd.view.math], [0, null, 1e-3, 50, 'AUTO', 'edge', 10, 100, 4, undefined]);
  assert.deepEqual([odd.scope.buses[0], odd.scope.buses[1], odd.scope.buses[2], odd.scope.buses.length], [BUS_DEFAULTS.par, { ...BUS_DEFAULTS.spi, clk: 7 }, null, 4]);
  assert.deepEqual([odd.scope.dig.on.length, odd.scope.dig.threshold, odd.scope.dig.rate], [34, 1.4, null]);
}
// On a model with two channels.
{
  const s = setupOf(vb(), 'two', 0, null), on4 = { ...s, scope: { ...s.scope, ch: s.scope.ch.map((c) => ({ ...c, on: true })), trig: { ...s.scope.trig, src: 3 } } }, two = setupState(on4, 2).scope!;
  assert.deepEqual([two.ch.map((c) => c.on), two.trig.src, setupState(on4, 4).scope!.trig.src], [[true, true, false, false], 0, 3]);
}
await io.disconnect();
await close();
passed('check-vb-setup');
process.exit(0);
