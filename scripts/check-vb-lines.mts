// Self-check for the VirtualBench's logic analyzer extras: the lines' readouts (src/lineMeas.ts), the lines' sample rate
// set by hand (src/vb/io/logic.ts) and the buses' names (src/serialBus.ts busTag): first pure, then through the real
// bridge to the simulator, whose D8 has a 30 ns pulse every 10 µs. Run: `npm run check`.
import { assert, near, passed } from './assert.mts';
import { until } from './fake-device.mts';
import { linkFakeVb } from './vb-fake-link.mts';

const stored: Record<string, string> = { 'openosc-panel-vb-view': JSON.stringify({ lineNames: ['  Chip   select ', null, 'y'.repeat(50), 'A, "B"'], busNames: ['  Flash   chip ', 7, 'x'.repeat(40)] }), 'openosc-panel-vb-logicrate': '{"rate":125000000}' };
Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: { getItem: (k: string) => stored[k] ?? null, setItem: (k: string, v: string) => { stored[k] = v; } } });
const { messagesCsv } = await import('../src/busRows.ts');
const { measureLine, measureLines } = await import('../src/lineMeas.ts');
const { asLineName, BUS_DEFAULTS, lineNamesOf } = await import('../src/vb/bus.ts');
const { busNamesOf, busTag } = await import('../src/serialBus.ts');
const { asBusName } = await import('../src/names.ts');
const io = await import('../src/vb/io/index.ts');
const { digLabel, lineText, LOGIC_RATES, logicPeriod, logicRateOk, scopeCsv } = await import('../src/vb/model.ts');
const { useVb } = await import('../src/vb/store.ts');
const { vbLanes } = await import('../src/vb/views/vbBus.ts');
const vb = useVb.getState, { scopeData } = io;

// ---------------------------------------------------------------- readouts: D0 changing at these samples (1 µs each)
const US = 1e-6;
const line = (first: number, edges: number[], n = 1000) => measureLine({ lines: [0], stamps: Uint32Array.from([0, ...edges, n]),
  lo: Uint32Array.from([0, ...edges, n], (_, j) => first ^ (Math.min(j, edges.length) & 1)), hi: new Uint32Array(edges.length + 2), t0: -500 * US, dt: US }, 0)!;
const check = (m: ReturnType<typeof line>, edges: number, freq: number, duty: number, high: number, low: number, what: string) => {
  assert.equal(m.edges, edges, what);
  for (const [got, want] of [[m.freq, freq], [m.duty, duty], [m.high, high * US], [m.low, low * US]]) {
    if (Number.isNaN(want)) assert.ok(Number.isNaN(got), `${what}: ${got}`); else near(got, want, Math.abs(want) * 1e-9 + 1e-15, what);
  }
};
check(line(0, [100, 125, 200, 225, 300, 325]), 6, 1e4, 25, 25, 75, 'low first: rising to rising');
check(line(1, [100, 125, 200, 225, 300, 325]), 6, 1e4, 75, 75, 25, 'high first');
check(line(0, [100, 125, 200]), 3, 1e4, 25, 25, 75, 'one whole period');
check(line(1, [100, 175, 200]), 3, 1e4, 25, 25, 75, 'one rising edge: between the falling ones');
check(line(0, [100, 125]), 2, NaN, NaN, 25, NaN, 'a pulse alone: its width');
check(line(0, [100]), 1, NaN, NaN, NaN, NaN, 'an edge alone');
check(line(0, [100, 110, 200, 230, 400, 420]), 6, 2 / 300e-6, 40 / 3, 20, 130, 'uneven: the means');
assert.deepEqual([line(0, []), line(1, [])].map((m) => [m.level, m.edges, m.coarse]), [[0, 0, false], [1, 0, false]], 'holds a level');
assert.deepEqual([line(0, [100, 102, 200]).coarse, line(0, [100, 103, 200]).coarse], [true, false], 'a pulse of two samples is rough');
assert.equal(measureLine({ lines: [1], stamps: Uint32Array.of(0, 5), lo: Uint32Array.of(0, 0), hi: Uint32Array.of(0, 0), t0: 0, dt: US }, 0), null, 'a line not captured');

// ---------------------------------------------------------------- names
assert.deepEqual(busNamesOf(['a', null, ' b  c ']), ['a', '', 'b c', '']);
assert.equal(busNamesOf('a'), undefined);
assert.equal(asBusName(`${'x'.repeat(15)}  y`).length, 15, 'no space left at the end');
assert.deepEqual([busTag('spi', 0, ['Flash']), busTag('spi', 0, ['']), busTag('i2c', 2, [])], ['Flash', 'SPI 1', 'I2C 3']);
const row = { slot: 0, t: 0, end: 1, id: '', data: 'A5', text: '', bad: '' as const };
assert.equal(messagesCsv([row], () => 'a,"b"')![1], '0.000000000e+0,"a,""b""",,A5,"",\n', 'a name with a comma or a quote');
assert.deepEqual(vb().busNames, ['Flash chip', '', 'x'.repeat(16), ''], 'kept over a reload, made good');
assert.deepEqual(vbLanes({ buses: [BUS_DEFAULTS.spi, BUS_DEFAULTS.i2c, null, null], serial: vb().serial, names: vb().busNames }, null, []).map((l) => l.label), ['Flash chip', 'I2C 2']);

// The lines' names: beside their numbers, one each for D0–D31 and CLK0–CLK1, a CSV column's too.
assert.deepEqual([vb().lineNames.length, ...vb().lineNames.slice(0, 5)], [34, 'Chip select', '', 'y'.repeat(32), 'A, "B"', ''], 'kept over a reload, made good');
assert.deepEqual([lineNamesOf({}), asLineName(' 5 µs  clock ')], [undefined, '5 µs clock']);
assert.deepEqual([0, 1, 33].map((k) => lineText(vb().lineNames, k)), ['D0 Chip select', 'D1', 'CLK1']);
assert.equal(lineText([], 32), digLabel(32), 'none typed');
{
  const lg = { lines: [0, 1, 3], stamps: Uint32Array.of(0, 5), lo: Uint32Array.of(0, 0), hi: Uint32Array.of(0, 0), t0: 0, dt: US };
  assert.equal(scopeCsv([], lg, vb().units, vb().lineNames)![0], 'time (s),D0 Chip select,D1,"D3 A, ""B"""\n');
}

// ---------------------------------------------------------------- the sample rate
assert.deepEqual([1e9, 15.26e3, 1e4, 2e9, NaN, null, '1'].map(logicRateOk), [true, true, false, false, false, false, false]);
const { fake, target, close } = await linkFakeVb();
fake.dig.auto = false; fake.dig.rate = 250e6; // as NI's app leaves it
await io.connect(target);
io.setTab('scope');
assert.deepEqual([fake.dig.auto, fake.dig.rate, vb().scope.dig.rate], [false, 125e6, 125e6], 'this browser\'s choice, not the last program\'s');
assert.deepEqual([vb().busNames[0], vb().lineNames[0]], ['Flash chip', 'Chip select'], 'a connection keeps the names');

const setDig = (p: object) => vb().patch('scope', { dig: { ...vb().scope.dig, ...p } });
const only = (...ks: number[]) => vb().scope.dig.on.map((_, k) => ks.includes(k));
const captured = async (dt: number, what: string) => {
  await until(() => Math.abs((scopeData.logic?.dt ?? 0) / dt - 1) < 1e-6 && scopeData.logic!.lines.includes(8), what, 5000);
  return new Map(measureLines(scopeData.logic!).map((m) => [m.line, m]));
};
vb().patch('scope', { deep: false, tdiv: 20e-6, dig: { ...vb().scope.dig, on: only(0, 1, 8, 9), rate: null } });
{
  await until(() => fake.dig.auto && vb().scope.dig.rate === null, 'Automatic');
  await until(() => !!scopeData.logic && Math.abs(scopeData.logic.dt * vb().timing!.rate - 1) < 1e-6 && scopeData.logic.lines.length === 4, 'the lines at the scope\'s rate');
  near(logicPeriod(scopeData.logic, null, vb().timing!.rate, 200e-6)!, scopeData.logic!.dt, 1e-15);
}
const slow = LOGIC_RATES.find((r) => r === 10e6)!;
setDig({ rate: slow });
{
  const m = await captured(1 / slow, 'the lines at 10 MS/s');
  near(m.get(0)!.freq, 50e3, 50e3 * 0.01); near(m.get(0)!.duty, 50, 1);
  near(m.get(1)!.high, 20e-6, 0.2e-6);
  assert.deepEqual([m.get(9)!.level, m.get(9)!.edges], [0, 0]);
  // A 30 ns pulse against samples 100 ns apart: by the capture's phase it falls between them, or is one sample wide and marked rough.
  const p = m.get(8)!;
  assert.ok(p.edges < 38 || (p.coarse && Math.abs(p.high - 100e-9) < 1e-9), `a 30 ns pulse missed, or one sample wide: ${JSON.stringify(p)}`);
  assert.equal(JSON.parse(stored['openosc-panel-vb-logicrate']).rate, slow, 'kept in the browser');
  assert.equal(logicPeriod(scopeData.logic, null, vb().timing!.rate, 200e-6), 1 / vb().timing!.rate, 'back to Automatic: not the last capture\'s rate by hand');
  assert.equal(logicPeriod(scopeData.logic, slow, vb().timing!.rate, 1), 1 / slow);
}
setDig({ rate: 500e6 });
{
  const m = (await captured(2e-9, 'the lines at 500 MS/s')).get(8)!;
  near(m.freq, 100e3, 100); near(m.high, 30e-9, 2e-9); near(m.duty, 0.3, 0.03);
  assert.equal(m.coarse, false);
}
setDig({ rate: 300e6 });
await until(() => vb().scope.dig.rate === 500e6, 'a rate between: what the device took');
setDig({ rate: 125e6 });
await until(() => fake.dig.rate === 125e6 && vb().scope.dig.rate === 125e6, 'whole ticks: taken as sent');

// Decoding at a fast rate: the zoom read stays about an Automatic record's size, and the words are the same.
vb().patch('scope', { buses: [{ ...BUS_DEFAULTS.spi, clk: 10, data: 11, cs: 12 }, null, null, null], dig: { ...vb().scope.dig, rate: 500e6, on: only(8, 10, 11, 12) } });
await until(() => scopeData.logic?.dt === 2e-9 && (scopeData.buses?.length ?? 0) === 1 && io.shownMessages().length > 1, 'decoded at 500 MS/s', 8000);
near(scopeData.buses![0].dt, 10e-9, 1e-12, '100,000 samples read as 20,000');
assert.ok(io.shownMessages().filter((m) => !m.bad).every((m) => m.data === 'A5 3C') && io.shownMessages().some((m) => !m.bad));

// Deep memory: a slow rate by hand is where its zoom read starts (finer is refused); a fast one shows in a short window.
vb().patch('scope', { buses: [null, null, null, null], deep: true, tdiv: 5e-6, dig: { ...vb().scope.dig, rate: 1e6 } });
await until(() => scopeData.thumb !== null && Math.abs((scopeData.logic?.dt ?? 0) - 1e-6) < 1e-12, 'a window at 1 MS/s', 8000);
vb().patch('scope', { tdiv: 5e-6, dig: { ...vb().scope.dig, rate: 125e6 } });
await until(() => Math.abs((scopeData.logic?.dt ?? 0) - 8e-9) < 1e-12, 'a window at 125 MS/s', 8000);
near(measureLines(scopeData.logic!).find((m) => m.line === 8)!.high, 30e-9, 8e-9);

// Set by another program: read back with the next change.
fake.dig.rate = 250e6;
setDig({ threshold: 1.5 });
await until(() => vb().scope.dig.rate === 250e6, 'another program\'s rate');
await io.disconnect();
vb().set({ busNames: ['', 'Sensor', '', ''], lineNames: vb().lineNames.map((x, k) => (k === 33 ? 'Clock' : x)) });
assert.equal(JSON.parse(stored['openosc-panel-vb-view']).lineNames[33], 'Clock');
assert.deepEqual(JSON.parse(stored['openosc-panel-vb-view']).busNames, ['', 'Sensor', '', '']);
await close();
passed('check-vb-lines');
process.exit(0);
