// Self-check for the Tektronix channels' inversion, deskew and label (src/tek/model.ts asSeen, turned), and for its
// multimeter recording's copy in the browser (src/meterSave.ts), through the real bridge to the simulator.
// Run: `npm run check`.
import { assert, near, passed } from './assert.mts';
import { until } from './fake-device.mts';
import { fakeIndexedDb } from './fake-idb.mts';
import { FakeTek, bridgedTek } from './tek-fake.mts';
import { connect, disconnect, dvmSaving, dvmTrend, scopeData, setRun, setTab } from '../src/tek/io/index.ts';
import { asLabel, asSeen, chOf, seenLevel, settingCommands, turned, type Preamble, type TekScope } from '../src/tek/model.ts';
import { patchTekChannel, TEK_INITIAL, useTek } from '../src/tek/store.ts';
import { levelRange, tekDragPatch, tekHandles } from '../src/tek/views/tekHandles.ts';
import { chLabel } from '../src/tek/views/tekText.ts';

const tek = useTek.getState;
const base = TEK_INITIAL.scope;
const withCh1 = (p: Partial<TekScope['ch'][number]>): TekScope => ({ ...base, ch: base.ch.map((c, k) => (k ? c : { ...c, ...p })) });

// ---------------------------------------------------------------- the settings
{
  const c = chOf(['1', '0', '0', 'DC', '1E9', '1E6', '1', '1', '1', '1.2400E-9', '"a;b ""q"""']);
  assert.deepEqual([c.inv, c.deskew, c.label], [true, 1.24e-9, 'a;b "q"']);
  assert.deepEqual(settingCommands(base, withCh1({ inv: true, deskew: -5e-9, label: 'Clock "A"' })), ['CH1:INVert ON', 'CH1:DESKew -5e-9', 'CH1:LABel "Clock ""A"""']);
  assert.equal(asLabel('  5 µs, 50 Ω, 20 °C\n'), '5 us, 50 Ohm, 20 C', 'plain ASCII only');
  assert.equal(asLabel('x'.repeat(40)).length, 32);
  assert.equal(chLabel(0, withCh1({ label: 'Clock', inv: true, deskew: 5e-9 }).ch[0], 1e9, 'V'), 'CH1 “Clock” 1 V/div DC ×1 · inverted · deskew 5 ns');
}
// ---------------------------------------------------------------- inverted: volts, marks and drags
{
  // Live: CH3 at 1 V/div, position 1 div, offset 0.5 V: 3.27 V in gave code 95, inverted −45; YOFF 25, YZERO 0.5 both times.
  const p = { ymult: 0.04, yoff: 25, yzero: 0.5 } as Preamble;
  const volts = (code: number, taken: boolean, inv: boolean) => { const q = turned(p, taken, inv); return (code - q.yoff) * q.ymult + q.yzero; };
  near(volts(95, false, false), 3.3, 1e-9, 'as it comes');
  near(volts(-45, true, true), -3.3, 1e-9, 'inverted: the input negated');
  near(volts(95, false, true), -3.3, 1e-9, 'inverted since a stopped capture');
  near(volts(-45, true, false), 3.3, 1e-9, 'and turned back');

  const s: TekScope = { ...withCh1({ on: true, scale: 1, pos: 1, offset: 0.5, inv: true }), trig: { ...base.trig, src: 0, levels: [2, 0, 0, 0] } };
  // The input's v is drawn at pos − (v − offset) ÷ scale: 0 V 1.5 divisions up, the 2 V level half a division down.
  const top = (id: string) => parseFloat(/([\d.]+)%/.exec(String(tekHandles(s).find((g) => g.id === id)!.style.top))![1]);
  near(top('ch0'), (0.5 - 1.5 / 8) * 100, 1e-9, '0 V');
  near(top('level'), (0.5 + 0.5 / 8) * 100, 1e-9, 'the level');
  const c = asSeen(s.ch[0]);
  near((seenLevel(s.ch[0], 2) - c.offset) / c.scale + c.pos, -0.5, 1e-9, 'the canvas draws it there too');
  near(tekDragPatch(s, 'level', 2, 0, -1 / 8).trig!.levels[0], 1, 1e-9, 'a division up: a volt less');
  const r = levelRange(s);
  assert.deepEqual([r.min, r.max], [-2.5, 5.5], 'the input volts on screen');
  near(tekDragPatch(s, 'level', 2, 0, -5).trig!.levels[0], -2.5, 1e-9, 'stops at the top');
}

// ---------------------------------------------------------------- on the scope
const idb = fakeIndexedDb();
Object.assign(globalThis, { indexedDB: idb.indexedDB, window: globalThis, addEventListener: () => {}, removeEventListener: () => {} });
Object.defineProperty(globalThis, 'document', { configurable: true, value: { visibilityState: 'visible', addEventListener() {}, removeEventListener() {} } });
const fake = new FakeTek();
fake.curveMs = 2;
const device = await bridgedTek(fake);
const link = async () => {
  await connect(device.to);
  assert.equal(tek().link, 'connected', tek().error ?? '');
};
await link();

// CH2 turned off and on again while CH1 is read: on in the status before and in the panel, and off at the scope, which would
// leave its CURVe? unanswered (the link lost).
patchTekChannel(1, { on: true });
await until(() => scopeData.traces.length === 2, 'CH2 on');
fake.curveMs = 150;
for (let k = 0; k < 4; k++) {
  const seq = tek().frameSeq;
  fake.press = () => { patchTekChannel(1, { on: false }); setTimeout(() => patchTekChannel(1, { on: true }), 145); };
  await until(() => tek().frameSeq > seq + 1 && fake.ch[1].on, 'captures go on', 9000);
}
assert.deepEqual([fake.events.filter(([e]) => e === 2244).length, tek().link, tek().error], [0, 'connected', null], 'never asked while off');
fake.curveMs = 2;
patchTekChannel(1, { on: false });
await until(() => scopeData.traces.length === 1, 'CH2 off');

// CH1: the 0–2.5 V square. Its lowest and highest volts, and its first rising (or, inverted, falling) edge after −60 µs.
const span = () => { const v = scopeData.traces.find((x) => x.ch === 0)?.frame.volts; return v ? [Math.min(...v), Math.max(...v)] : [NaN, NaN]; };
const spans = (lo: number, hi: number) => { const [a, b] = span(); return Math.abs(a - lo) < 0.1 && Math.abs(b - hi) < 0.1; };
patchTekChannel(0, { offset: 0.5, pos: 1 });
await until(() => spans(0, 2.5), 'the square as it comes');
patchTekChannel(0, { inv: true });
await until(() => fake.ch[0].inv && spans(-2.5, 0), 'inverted, the offset accounted for');
await new Promise((r) => setTimeout(r, 300));
assert.ok(spans(-2.5, 0), 'and it stays');
setRun('STOP');
await until(() => !fake.acq.on && scopeData.history.length > 1, 'stopped');
patchTekChannel(0, { inv: false });
await until(() => !fake.ch[0].inv && spans(0, 2.5), 'a stopped capture turned back, which the scope itself does not do');
assert.ok(scopeData.history.length <= 1, 'the captures before it are gone: they are the other way up');
fake.ch[0].inv = true;
await until(() => tek().scope.ch[0].inv && spans(-2.5, 0), 'inverted at the scope while stopped');
setRun('RUN');
await until(() => fake.acq.on, 'running');
await new Promise((r) => setTimeout(r, 400));
assert.ok(spans(-2.5, 0), 'the next captures, made inverted');
patchTekChannel(0, { inv: false, offset: 0, pos: 0 });
await until(() => spans(0, 2.5), 'back');

// The deskew moves the trace earlier; the label goes both ways.
const edge = () => { const f = scopeData.traces[0]?.frame, v = f?.volts ?? []; for (let i = 1; i < v.length; i++) if (v[i - 1] < 1.25 && v[i] >= 1.25) return f!.xorig + i * f!.xinc; return NaN; };
tek().patch('scope', { tdiv: 1e-7 });
await until(() => Math.abs((scopeData.traces[0]?.frame.xinc ?? 0) - 2e-10) < 1e-13 && Math.abs(edge()) < 1e-9, 'the edge at the trigger');
patchTekChannel(0, { deskew: 50e-9, label: 'Clock; "A"' });
await until(() => Math.abs(edge() + 50e-9) < 1e-9, '50 ns earlier');
// At 100 ns/div the record outgrows the screen: its captures are known all the same, so they count at once.
await until(() => (scopeData.stats.get('0:vpp')?.run.n ?? 0) >= 3, 'the statistics count them');
const last = tek().frameSeq;
const preambles = fake.preambles;
await until(() => tek().frameSeq >= last + 5, 'more captures');
assert.equal(fake.preambles, preambles, 'without reading the preamble each time');
assert.equal(fake.ch[0].label, 'Clock; "A"');
fake.ch[0].label = 'Set there';
await until(() => tek().scope.ch[0].label === 'Set there', 'a label set by another program');
patchTekChannel(0, { deskew: 1.2345e-9 });
await until(() => Math.abs(tek().scope.ch[0].deskew - 1.24e-9) < 1e-15, 'rounded by the scope');

// ---------------------------------------------------------------- the multimeter's recording
setTab('dvm');
tek().patch('dvm', { mode: 'DC' });
await until(() => dvmTrend.rec.valid >= 3, 'readings');
const kept = dvmTrend.rec.valid, first = dvmTrend.rec.first;
disconnect(); // saves, as leaving the page does
await until(() => (idb.dbs.get('openosc-panel-tek-dvm-FAKE0001')?.get('meta')?.size ?? 0) > 0, 'its copy, by the scope\'s serial');
dvmTrend.rec.clear();
await link();
assert.equal(tek().savedOffer, null, 'the DVM still in its mode: nothing to ask');
assert.ok(tek().restored!.valid >= kept && dvmTrend.rec.first === first, 'carried on');
assert.equal(dvmTrend.stats.n, tek().restored!.valid, 'with its statistics');
setTab('dvm');
await until(() => dvmTrend.rec.valid > tek().restored!.valid, 'new readings into it');
const whole = dvmTrend.rec.valid;
disconnect();
await until(() => tek().link === 'disconnected', 'closed');
// Another mode set at the scope meanwhile: offered, and nothing is recorded over it.
Object.assign(fake.dvm, { mode: 'FREQUENCY', auto: false });
await link();
setTab('dvm');
assert.deepEqual([tek().savedOffer?.setup.mode, tek().savedOffer?.known], ['DC', true]);
await until(() => tek().dvmReading?.v != null, 'a frequency shown');
assert.equal(dvmTrend.rec.valid, 0, 'not recorded');
await dvmSaving.restore();
await until(() => fake.dvm.mode === 'DC', 'the DVM back in its mode');
await until(() => dvmTrend.rec.valid > whole, 'and recording on');
assert.deepEqual([tek().savedOffer, dvmTrend.rec.first], [null, first]);
// Discarded: gone for good.
disconnect();
await until(() => tek().link === 'disconnected', 'closed');
fake.dvm.mode = 'ACRMS';
await link();
assert.ok(tek().savedOffer);
await dvmSaving.discard();
assert.equal(tek().savedOffer, null);
disconnect();
await until(() => tek().link === 'disconnected', 'closed');
fake.dvm.mode = 'DC';
await link();
assert.deepEqual([tek().savedOffer, tek().restored], [null, null]);
assert.equal(tek().error, null);
disconnect();
await device.close();
passed('tek-chan');
process.exit(0);
