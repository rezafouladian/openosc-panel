// Self-check for the Tektronix's digital lines as the lanes show them (src/tek/lines.ts: the order, lines hidden while a bus
// reads them), its parallel buses (src/parallel.ts), and the names of buses and channels: through the real bridge to the
// simulator. Run: `npm run check`.
import { assert, near, passed } from './assert.mts';
import { until } from './fake-device.mts';
import { FakeTek, bridgedTek } from './tek-fake.mts';
import type { Wave } from '../src/decode.ts';

const stored: Record<string, string> = { 'openosc-panel-tek-view': JSON.stringify({ lineOrder: [0, 0], lineHidden: [2, 2, 16, 'x'], busNames: ['  Data   bus ', 7],
  buses: [{ kind: 'par', lines: [3, 1, 3], clk: 16, clkEdge: 'Up' }, { kind: 'par', lines: [1, 0], clk: 15, clkEdge: 'Either' }] }) };
Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: { getItem: (k: string) => stored[k] ?? null, setItem: (k: string, v: string) => { stored[k] = v; } } });
const { refsFromCsv, logicRuns } = await import('../src/lanes.ts');
const { allLines, movedLine } = await import('../src/lineView.ts');
const { parallel } = await import('../src/parallel.ts');
const { SERIAL_DEFAULTS, serialCsv, serialLines } = await import('../src/serialBus.ts');
const { canTrigger, noTrigger, sameBus } = await import('../src/tek/busTrig.ts');
const { connect, csvParts, disconnect, scopeData } = await import('../src/tek/io/index.ts');
const { setBus, showLines, startBusTrigger } = await import('../src/tek/io/buses.ts');
const { drawnLines } = await import('../src/tek/lines.ts');
const { useTek } = await import('../src/tek/store.ts');
const { DIG_SRC } = await import('../src/tek/trig.ts');
const { savedBuses: sdsBuses } = await import('../src/sds/bus.ts');
const tek = useTek.getState, PAR = SERIAL_DEFAULTS.par;

// ---------------------------------------------------------------- kept in the browser, made good
assert.deepEqual([tek().lineOrder, tek().lineHidden, tek().busNames], [allLines(16), [2], ['Data bus', '', '', '']]);
assert.deepEqual(tek().buses, [PAR, { ...PAR, lines: [1, 0], clk: 15, clkEdge: 'Either' }, null, null]);
assert.deepEqual(sdsBuses([PAR]), [null, null, null, null], 'none on a scope without lines');

// ---------------------------------------------------------------- the values
{
  // D0–D3 a counter, D4 a clock at half its rate.
  const lg = logicRuns(Uint32Array.from({ length: 64 }, (_, i) => (i >> 2) & 15 | ((i >> 3) & 1) << 4), [0, 1, 2, 3, 4], -32e-6, 1e-6);
  const read = (p: object) => parallel(lg, { ...PAR, lines: [3, 2, 1, 0], ...p }), text = (p: object) => read(p).words.map((w) => w.text).join('');
  assert.equal(text({}), '0123456789ABCDEF');
  assert.equal(text({ lines: [0, 1, 2, 3] }), '084C2A6E195D3B7F', 'the other way round');
  assert.equal(text({ lines: [1, 0, 3, 2] }), '048C159D26AE37BF', 'any order');
  assert.equal(text({ clk: 4 }), '159D', 'a rising clock: the lines just before it');
  assert.equal(text({ clk: 4, clkEdge: 'Falling' }), '37B');
  assert.equal(text({ clk: 4, clkEdge: 'Either' }), '13579BD');
  assert.equal(text({ clk: 9 }), '', 'a clock not captured');
  assert.equal(read({ lines: [4, 3, 2, 1, 0] }).words[2].text, '12', 'two digits');
  const d = read({});
  assert.deepEqual([d.rows.length, d.rows[0].late, d.rows[1].late, d.words[15].text], [16, true, false, 'F']);
  near(d.words[1].t, -28e-6, 1e-12); near(d.words[1].end, -24e-6, 1e-12); near(d.words[15].end, 32e-6, 1e-12);
}
assert.deepEqual([serialLines({ ...PAR, lines: [1, 0], clk: 0 }), serialLines({ ...PAR, lines: [1, 0], clk: 4 }), serialLines(SERIAL_DEFAULTS.uart)], [[1, 0], [1, 0, 4], []]);
assert.deepEqual([canTrigger(PAR, ['uart']), !!noTrigger(PAR, ['uart']), sameBus(PAR, SERIAL_DEFAULTS.uart)], [false, true, false]);

// ---------------------------------------------------------------- on the scope
const fake = new FakeTek();
fake.curveMs = 2;
const link = await bridgedTek(fake);
tek().set({ buses: [null, null, null, null], lineHidden: [] });
await connect(link.to);
assert.equal(tek().link, 'connected', tek().error ?? '');
// D0–D3 count up every 100 µs: 16 values in 1.6 ms.
const bit = (k: number): Wave => ({ t0: -1, end: 1, first: 0, edges: Array.from({ length: 16 >> k }, (_, i) => (i + 1) * 100e-6 * 2 ** k) });
fake.bus = { every: 1.6e-3, from: 0, waves: Object.fromEntries([0, 1, 2, 3].map((k) => [DIG_SRC + k, bit(k)])) };
const words = (slot = 0) => scopeData.decoded.find((d) => d.slot === slot)?.words.map((w) => w.text).join('') ?? '';
const onAt = () => tek().scope.dig.on.flatMap((x, k) => (x ? [k] : []));

setBus(0, { ...PAR, lines: [3, 2, 1, 0] });
assert.deepEqual([onAt(), drawnLines(tek())], [[0, 1, 2, 3], [0, 1, 2, 3]], 'its lines turn on');
await until(() => words().includes('0123456789ABCDEF'), 'counted');
assert.equal(scopeData.decoded[0].note, '', 'one read: sure while running');
setBus(0, { ...PAR, lines: [0, 1, 2, 3] });
await until(() => words().includes('084C2A6E195D3B7F'), 'in another order');
// Hidden: nothing changes at the scope, and it goes on.
{
  const scope = tek().scope;
  showLines([0, 1, 2, 3], false);
  assert.deepEqual([drawnLines(tek()), tek().lineHidden, tek().scope === scope], [[], [0, 1, 2, 3], true]);
  const n = tek().frameSeq;
  await until(() => tek().frameSeq > n + 3 && words().includes('084C2A6E195D3B7F'), 'still decoded');
  assert.deepEqual([0, 1, 2, 3, 4].map((k) => fake.dig.on[k]), [true, true, true, true, false], 'on at the scope');
}
showLines([1, 7], true);
tek().set({ lineOrder: movedLine(tek().lineOrder, [1, 7], 7, 0) });
assert.deepEqual(drawnLines(tek()), [7, 1], 'shown again, dragged');
assert.deepEqual(JSON.parse(stored['openosc-panel-tek-view']).lineHidden, [0, 2, 3], 'kept');
await until(() => fake.dig.on[7], 'one that was off turns on');
// The trigger is not put on a parallel bus.
startBusTrigger();
assert.ok(tek().scope.trig.type === 'bus' && tek().scope.busTrig.bus?.kind !== ('par' as string));
tek().patch('scope', { trig: { ...tek().scope.trig, type: 'edge' } });
// The bus goes: its hidden lines turn off, the shown ones stay.
setBus(0, null);
assert.deepEqual([onAt(), tek().lineHidden], [[1, 7], []]);
await until(() => !fake.dig.on[0] && !fake.dig.on[2] && fake.dig.on[1], 'at the scope');

// ---------------------------------------------------------------- names
setBus(1, { ...PAR, lines: [1, 0] });
tek().set({ busNames: ['', 'Address, low', '', ''] });
tek().patch('scope', { ch: tek().scope.ch.map((c, k) => (k === 0 ? { ...c, label: 'V, "core" (A)' } : c)) });
await until(() => words(1).length > 4 && fake.ch[0].label === 'V, "core" (A)', 'named');
assert.match(serialCsv(tek().buses, scopeData.decoded, tek().busNames)!.join(''), /\n[-\d.e+]+,"Address, low",,[0-3],"",\n/);
await until(() => scopeData.traces.length > 0 && !!scopeData.logic, 'a capture');
{
  const csv = csvParts()!.join('');
  assert.ok(csv.startsWith('time (s),CH1 V core (A) (V),D0,'), csv.slice(0, 60));
  const back = refsFromCsv(csv);
  assert.ok('refs' in back && back.refs.get(0)!.unit === 'V', 'loads as a reference');
}
assert.equal(tek().error, null);
disconnect();
await link.close();
passed('tek-lines');
process.exit(0);
