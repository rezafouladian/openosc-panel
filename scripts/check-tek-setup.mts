// Self-check for the Tektronix's saved setups (src/tek/setup.ts, io/setups.ts over src/setups.ts): saved, loaded onto a scope in
// another state, which moves settings with one another, and read from files made elsewhere: first through the real bridge to the
// simulator, then pure. Run: `npm run check`.
import { assert, passed } from './assert.mts';
import { until } from './fake-device.mts';
import { FakeTek, bridgedTek } from './tek-fake.mts';

const stored: Record<string, string> = {};
Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: { getItem: (k: string) => stored[k] ?? null, setItem: (k: string, v: string) => { stored[k] = v; } } });
const { chooseLane, chosenLane } = await import('../src/laneHeight.ts');
const { allLines } = await import('../src/lineView.ts');
const { NO_NAMES, NO_SERIAL, SERIAL_DEFAULTS } = await import('../src/serialBus.ts');
const { connect, disconnect, scopeData } = await import('../src/tek/io/index.ts');
const { setBus, showLines } = await import('../src/tek/io/buses.ts');
const { tekSetups: setups } = await import('../src/tek/io/setups.ts');
const { startCond } = await import('../src/tek/busTrig.ts');
const { parseSetup, setupState } = await import('../src/tek/setup.ts');
const { patchTekChannel, patchTekDig, patchTekTrig, TEK_INITIAL, useTek } = await import('../src/tek/store.ts');
const tek = useTek.getState, LANES = 'openosc-panel-tek-lanes', plain = (v: unknown) => JSON.parse(JSON.stringify(v)) as unknown; // −0 as 0

const fake = new FakeTek();
fake.curveMs = 2;
const link = await bridgedTek(fake);
await connect(link.to);
assert.equal(tek().link, 'connected', tek().error ?? '');
// All the settings read twice more: the first reading, asked for after now, has been taken over by the second.
let asked = 0;
{ const unit = fake.unit.bind(fake); fake.unit = (u) => { if (/^:?ZOOm\?$/i.test(u)) asked++; return unit(u); }; }
const reads = async () => { const n = asked; await until(() => asked > n + 1, 'the settings read again'); };

// ---------------------------------------------------------------- one saved
setBus(1, { ...SERIAL_DEFAULTS.par, lines: [1, 0, 2, 3], clk: 5 });
showLines([0, 1, 2], false);
patchTekDig({ thr: [1.1, 2], labels: tek().scope.dig.labels.map((x, k) => (k === 3 ? 'Ready' : x)) });
patchTekChannel(1, { on: true, probeGain: 0.1, scale: 2, pos: -1, offset: 0.5, coupling: 'AC', bw: 20e6, inv: true, deskew: 2e-9, label: 'V "core"' });
tek().patch('scope', { tdiv: 2e-5, recLen: 100_000, delay: 1e-5, acqMode: 'AVE', navg: 8 });
patchTekTrig({ type: 'runt', src: 1, mode: 'NORM', runt: { pol: 'NEG', when: 'MORE', t: 80e-9 } });
patchTekTrig({ levels: [1.2, -3, 0, 0], uppers: [1.2, 4, 0.8, 0.8] });
chooseLane(LANES, 44);
tek().set({ busNames: ['', 'Data', '', ''], lineOrder: [5, ...allLines(16).filter((k) => k !== 5)], math: { ...tek().math, op: 'SUB', scale: 0.5 }, units: ['V', 'A', 'V', 'V'] });
await until(() => fake.trig.levels[1] === -3 && fake.trig.uppers[1] === 4 && fake.trig.mode === 'NORMAL' && fake.ch[1].label === 'V "core"', 'the setup to save');
await reads();
assert.ok(setups.save('  Bus   board '));
const mine = setups.saved()[0], at = plain(tek().scope) as typeof mine.scope;
assert.deepEqual([mine.name, mine.scope, mine.lane], ['Bus board', at, 44], 'whole, through the browser\'s storage');

// ---------------------------------------------------------------- the scope in another state, then loaded
setBus(1, null);
chooseLane(LANES, null);
tek().set({ busNames: NO_NAMES, lineOrder: allLines(16), lineHidden: [], math: { ...tek().math, op: 'OFF' }, units: ['V', 'V', 'V', 'V'] });
patchTekChannel(1, { on: false, probeGain: 1, scale: 0.05, pos: 3, offset: 0, coupling: 'DC', bw: 1e9, inv: false, label: '' });
patchTekDig({ labels: tek().scope.dig.labels.map(() => ''), thr: [1.4, 1.4] });
tek().patch('scope', { tdiv: 1e-3, recLen: 1000, delay: 0, acqMode: 'SAM', run: 'STOP' });
patchTekTrig({ type: 'edge', src: 0, mode: 'AUTO', levels: [0, 5, 0, 0], uppers: [2, 6, 1, 1] });
await until(() => fake.trig.type === 'EDGE' && fake.horiz.recLen === 1000 && !fake.ch[1].on && !fake.acq.on, 'another state');
await reads();
fake.trig.uppers[2] = 7; // on its front panel, just before
const from = fake.log.length;
setups.load(mine);
await until(() => fake.trig.uppers[1] === 4 && fake.trig.levels[1] === -3 && fake.ch[1].scale === 2, 'loaded');
await reads();
assert.deepEqual(plain(tek().scope), { ...at, run: 'STOP' }, 'as saved, but for Run / Stop');
{
  const { scale, pos, offset, gain, inv, label, on } = fake.ch[1];
  assert.deepEqual([scale, pos, offset, gain, inv, label, on, fake.trig.uppers[2], fake.dig.labels[3], fake.horiz.recLen, fake.acq.navg], [2, -1, 0.5, 0.1, true, 'V "core"', true, 0.8, 'Ready', 100_000, 8], 'at the scope');
}
assert.deepEqual([tek().buses[1], tek().busNames[1], tek().lineHidden, tek().lineOrder[0], tek().math.op, tek().math.scale, tek().units[1], chosenLane(LANES)], [mine.view.buses![1], 'Data', [0, 1, 2], 5, 'SUB', 0.5, 'A', 44]);
assert.deepEqual(fake.log.slice(from).filter((x) => /^(AFG|AUX|DVM|RF|ACQ\w*:STATE|ACQ\w*:STOPA)/i.test(x)), [], 'no output, meter or run touched');
assert.equal(tek().error, null);
tek().patch('scope', { run: 'RUN' });
patchTekTrig({ mode: 'AUTO' });
await until(() => scopeData.decoded.some((d) => d.slot === 1 && d.note === '' && !!scopeData.logic), 'its bus decodes');

// ---- An edit made while it loads is kept.
setups.load(mine);
tek().patch('scope', { tdiv: 4e-5 });
await until(() => fake.horiz.scale === 4e-5 && fake.trig.mode === 'NORMAL', 'loaded, with the edit');
await reads();
assert.deepEqual([tek().scope.tdiv, fake.horiz.scale, tek().error], [4e-5, 4e-5, null]);

// ---- The scope's own MATH, and a bus trigger.
tek().patch('scope', { math: { ...tek().scope.math, on: true, fft: false, expr: 'CH1-CH2' } });
{
  const bus = { ...SERIAL_DEFAULTS.uart, src: 1, baud: 115_200 };
  patchTekTrig({ type: 'bus' });
  tek().patch('scope', { busTrig: { n: 2, bus, cond: { ...startCond(bus), on: 'data', data: '0100XXXX01000010' } } });
}
await until(() => fake.math.on && fake.math.def === 'CH1-CH2' && fake.trig.type === 'BUS', 'on');
await reads();
const second = plain(tek().scope) as typeof mine.scope;
assert.equal(second.busTrig.cond.data, '0100XXXX01000010');
assert.ok(setups.save('Another'));
setups.load(mine);
await until(() => !fake.math.on && fake.trig.type !== 'BUS' && tek().math.own === undefined, 'off with the first');
await reads();
assert.equal(tek().math.op, 'SUB', 'the panel\'s own MATH again');
setups.load(setups.saved().find((x) => x.name === 'Another')!);
await until(() => fake.math.on && fake.trig.type === 'BUS' && tek().math.own?.expr === 'CH1-CH2', 'and back');
await reads();
assert.deepEqual(plain(tek().scope), second);
assert.equal(tek().error, null);

// ---- What the scope does not take is said: a probe that tells its own ratio.
Object.defineProperty(fake.ch[1], 'gain', { configurable: true, get: () => 1, set() { /* its own */ } });
await reads();
setups.load(mine);
await until(() => !!tek().error, 'said');
assert.match(tek().error!, /CH2:PRObe:GAIN 0\.1/);
assert.equal(tek().scope.ch[1].probeGain, 1, 'and shown as it is');
tek().set({ error: null });

// ---------------------------------------------------------------- files
const got = setups.fromFile(setups.text(mine))!;
assert.deepEqual([got.setup.name, got.kept, got.setup.scope, got.setup.view], ['Bus board (2)', true, mine.scope, mine.view]);
assert.deepEqual(['', 'null', '{"format":"openosc-panel-vb-setup","name":"x","scope":{}}', '{"format":"openosc-panel-tek-setup","name":"x"}'].map(setups.fromFile), [null, null, null, null], 'the VirtualBench\'s is another');
assert.ok(setups.drop('Bus board') && setups.save('Another'));
assert.deepEqual(setups.saved().map((x) => x.name), ['Another', 'Bus board (2)'], 'deleted, replaced');
disconnect();
await link.close();

// Edited by hand: what doesn't fit starts as new, and no text reaches the scope that could carry a command.
{
  const START = TEK_INITIAL.scope, BAD = 'X"\n;*RST', uart = { kind: 'uart', src: 1 };
  const odd = parseSetup({ name: 'odd', view: { units: 4, buses: [uart] }, scope: {
    ch: [{ on: 'yes', scale: -1, coupling: BAD, label: 'A\n;*RST', bw: '1;*RST' }], tdiv: 0, recLen: 1234, run: 'STOP', fast: true, acqMode: BAD, zoom: { on: true, pos: 101, scale: 1e-6 },
    dig: { on: [true], thr: [1, '2'], labels: ['x'] }, math: { on: true, expr: 'ch1 + "ch2";', of: BAD, src: 9, win: BAD },
    trig: { type: 'sethold', src: 30, levels: [1, null], slope: BAD, sethold: { data: `CH2,D3,${BAD}` }, logic: { inputs: `1${BAD}`, clk: 99 }, video: { line: 1.5 } },
    busTrig: { n: 7, bus: uart, cond: { on: BAD, id: BAD, data: '01', qual: 'EQ', hi: '1' } },
  } })!, { scope } = odd;
  assert.deepEqual(scope.ch, [{ ...START.ch[0], label: 'A;*RST' }], 'quoted as it goes out, on one line');
  assert.deepEqual([scope.tdiv, scope.recLen, scope.run, scope.fast, scope.acqMode, scope.dig, scope.zoom], [START.tdiv, START.recLen, 'RUN', false, 'SAM', START.dig, { on: true, pos: 50, scale: 1e-6 }]);
  assert.deepEqual(scope.math, { ...START.math, on: true, expr: 'CH1+CH2' });
  assert.deepEqual(scope.trig, { ...START.trig, type: 'sethold', sethold: { ...START.trig.sethold, data: 'CH2,D3' } });
  assert.deepEqual(scope.busTrig, { n: 1, bus: { ...SERIAL_DEFAULTS.uart, src: 1 }, cond: startCond(SERIAL_DEFAULTS.uart) });
  assert.deepEqual([odd.view.units, odd.view.buses], [undefined, [{ ...SERIAL_DEFAULTS.uart, src: 1 }, ...NO_SERIAL.slice(1)]]);
}
// On a scope of two channels, 100 MHz, with no lines and no bus trigger.
{
  const now = { ...TEK_INITIAL.scope, ch: TEK_INITIAL.scope.ch.slice(0, 2), run: 'STOP' as const }, info = { channels: 2, lines: 0, bandwidth: 1e8, busTrig: [] };
  const at2 = (trig: Partial<typeof at.trig>) => setupState({ view: {}, scope: { ...at, ch: at.ch.map((c) => ({ ...c, on: true })), trig: { ...at.trig, ...trig }, busTrig: second.busTrig } }, now, info).scope!;
  const a = at2({ type: 'edge', src: 3 });
  assert.deepEqual([a.ch.length, a.ch.map((c) => c.bw), a.trig.src, a.dig === now.dig, a.run, a.trig.levels], [2, [1e8, 20e6], 0, true, 'STOP', at.trig.levels]);
  const b = at2({ type: 'bus', logic: { ...at.trig.logic, inputs: `1${'0'.repeat(19)}`, clk: 9 }, sethold: { ...at.trig.sethold, clk: 2, data: 'CH2,CH4,D0' } }).trig;
  assert.deepEqual([b.type, b.logic.inputs, b.logic.clk, b.sethold.clk, b.sethold.data], ['edge', `10${'X'.repeat(18)}`, -1, 0, 'CH2']);
}
passed('tek-setup');
process.exit(0);
