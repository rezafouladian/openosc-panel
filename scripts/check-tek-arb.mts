// Self-check for the Tektronix arbitrary waveform (src/wave.ts, src/tek/arb.ts, src/tek/io/arb.ts): the waveforms built from presets,
// traces, CSVs and strokes, then the edit memory and the slots through the real bridge on both network links.
// Run: `npm run check`.
import { assert, near, passed, same } from './assert.mts';
import { until } from './fake-device.mts';
import { localBridge, pageSocket } from './fake-net.mts';
import { FakeTek, serveFakeTek } from './tek-fake.mts';
import type { Frame } from '../src/frame.ts';
import { afgMatch, ARB_MAX, ARB_RATE, ARB_STEP, pointsLine, pointsOf, slotsOf } from '../src/tek/arb.ts';
import { connect, disconnect, loadArb, recallSlot, saveSlot, scopeData, setArb, setTab, tekBodeStop, tekBodeSweep, uploadArb } from '../src/tek/io/index.ts';
import { viewWindow } from '../src/tek/model.ts';
import { useTek } from '../src/tek/store.ts';
import { PATTERN_DEFAULT } from '../src/arbPatterns.ts';
import { ARB_PRESETS, fullScale, parseWave, patternWave, presetWave, stroke, traceWave, waveCsv, wavePath } from '../src/wave.ts';

const tek = useTek.getState;

// ---------------------------------------------------------------- building
assert.deepEqual([...fullScale([2, 3, 4])!], [-1, 0, 1]);
assert.equal(fullScale([1, 1]), null);
for (const p of ARB_PRESETS) {
  const w = presetWave(p.id, 500);
  assert.deepEqual([w.length, Math.min(...w), Math.max(...w)], [500, -1, 1], `${p.id} fills the amplitude`);
}
// A trace: the part on screen, its volts and speed; what the AFG can't do is clamped; flat or off screen: none.
const f = (v: (t: number) => number, xinc = 1e-6, n = 4000, xorig = -2e-3) => ({ volts: Float32Array.from({ length: n }, (_, i) => v(xorig + i * xinc)), xinc, xorig }) as Frame;
const sine = f((t) => 0.3 + 0.8 * Math.sin(2 * Math.PI * 1000 * t));
const w = traceWave(sine, { t0: 0, span: 1e-3 }, 200, afgMatch('HIGHZ'))!;
near(w.match.amp!, 1.6, 0.001, 'Vpp');
near(w.match.offset!, 0.3, 0.001, 'offset');
near(w.match.freq!, 1000, 0.01, 'one period on screen: its frequency');
same(w.points, Float32Array.from({ length: 200 }, (_, i) => Math.sin((2 * Math.PI * i) / 200)), 0.01, 'one period');
near(traceWave(sine, { t0: -2e-3, span: 4e-3 }, 200, afgMatch('HIGHZ'))!.match.freq!, 250, 0.01, 'four periods on screen');
assert.deepEqual(traceWave(f((t) => (t < 0 ? 40 : -40)), { t0: -1e-3, span: 2e-3 }, 10, afgMatch('FIFTY'))!.match.amp, 2.5, 'at most 2.5 Vpp into 50 Ω');
assert.equal(traceWave(f(() => 1), { t0: 0, span: 1e-3 }, 10, afgMatch('HIGHZ')), null, 'flat');
assert.equal(traceWave(sine, { t0: 1, span: 1 }, 10, afgMatch('HIGHZ')), null, 'none on screen');
// CSV: within ±1 as it is, else scaled; a time column; headings, comments, CRLF and a BOM; what is refused, with the line.
const points = (text: string) => { const r = parseWave(text, ARB_MAX); assert.ok('points' in r, 'error' in r ? r.error : ''); return [...r.points]; };
const error = (text: string) => { const r = parseWave(text, ARB_MAX); assert.ok('error' in r); return r.error; };
assert.deepEqual(points('\uFEFFvalue\r\n# c\r\n0.5\r\n-0.25\r\n\r\n0\r\n'), [0.5, -0.25, 0]);
assert.deepEqual(points('time,CH1,CH2\n0,0,9\n1,5,9\n2,10,9\n'), [-1, 0, 1]);
assert.match(error('0\n1\nx\n'), /line 3: "x"/);
assert.match(error('0\n,\n1\n2'), /at least|not a number/);
assert.match(error('value\n1\n'), /at least 2/);
assert.match(error('5\n5\n5\n'), /the same/);
assert.equal(points(Array.from({ length: ARB_MAX + 5000 }, (_, i) => Math.sin(i / 100)).join('\n')).length, ARB_MAX, 'thinned to what fits');
same(Float32Array.from(points(waveCsv(w.points))), w.points, 1e-6, 'its own CSV back');
// A stroke: a straight line between two places either way, within ±1; a click sets one point.
assert.deepEqual([...stroke(new Float32Array(5), { x: 0.1, y: -1 }, { x: 0.9, y: 1 })], [-1, -0.5, 0, 0.5, 1]);
assert.deepEqual([...stroke(new Float32Array(5), { x: 0.9, y: 1 }, { x: 0.5, y: 0 })], [0, 0, 0, 0.5, 1]);
assert.deepEqual([...stroke(new Float32Array(3), { x: 0.5, y: 0 }, { x: 0.5, y: 7 })], [0, 1, 0]);
assert.deepEqual([...stroke(new Float32Array(3), { x: 0.9, y: 1 }, { x: 5, y: 1 })], [0, 0, 1], 'past the edge');
assert.equal(wavePath(Float32Array.of(1, -1), 800, 200), 'M0.00,0.0H400.00L400.00,200.0H800.00');
assert.ok(!/NaN|Infinity/.test(wavePath(presetWave('noise', ARB_MAX), 800, 200)));
assert.equal(pointsLine(Float32Array.of(1, -0.1, 1 / 3)), 'AFG:ARBitrary:EMEM:POINTS 1,-0.1,0.33333');
same(pointsOf(new Uint8Array(Float32Array.of(0.5, -1).buffer)), [0.5, -1], 0, 'binary');
assert.deepEqual(slotsOf(['"a;b"', '"23-12-26"', '"14:43:29"', '""', '""', '""'])[0], { label: 'a;b', saved: '23-12-26 14:43:29' });

// ---------------------------------------------------------------- on the scope
const fake = new FakeTek();
fake.curveMs = 2;
const device = await serveFakeTek(fake, 0, '127.0.0.1', 0);
const { http, bridge } = await localBridge(device.rpcbindPort, { '/tek': device.port });
globalThis.WebSocket = pageSocket(bridge);
for (const net of ['vxi11', 'socket'] as const) {
  Object.assign(fake.afg, { on: false, fn: 'SINE', freq: 1000, amp: 1, offset: 0 });
  fake.emem.points = Array.from({ length: 100 }, (_, i) => (i < 50 ? 1 : -1));
  fake.slots = [null, null, null, null];
  await connect({ via: 'net', host: '127.0.0.1', bridge, net });
  assert.equal(tek().link, 'connected', tek().error ?? '');
  await until(() => tek().frameSeq >= 2, 'captures');
  setTab('afg');
  // Reading changes nothing, and leaves the query format as the scope's default.
  await loadArb();
  same(tek().arb.loaded, fake.emem.points, 0, 'the scope\'s own waveform');
  assert.deepEqual(tek().arb.slots, Array(4).fill({ label: '', saved: '' }));
  assert.deepEqual([fake.emem.bin, fake.afg.fn, fake.afg.on, tek().arb.busy], [false, 'SINE', false, false]);

  // A preset up: read back as the scope keeps it, playing, the levels and the output left as they are.
  const wave = presetWave('ecg', 1000);
  setArb({ pending: wave, match: null });
  await uploadArb();
  assert.deepEqual([tek().error, tek().arb.pending, tek().afg.fn, fake.afg.fn, fake.afg.amp, fake.afg.on], [null, null, 'ARBITRARY', 'ARBITRARY', 1, false]);
  same(tek().arb.loaded, wave, 3e-5, 'on the scope');
  // Another while it plays: the output stays on.
  tek().patch('afg', { out: true });
  await until(() => fake.afg.on, 'output on');
  setArb({ pending: presetWave('stairs', 64) });
  await uploadArb();
  assert.deepEqual([fake.emem.points.length, fake.afg.on], [64, true]);

  // A trace with its volts and speed; or without them.
  setTab('scope');
  const seq = tek().frameSeq;
  await until(() => tek().frameSeq > seq + 1 && scopeData.traces.length > 0, 'a trace');
  const got = traceWave(scopeData.traces[0].frame, viewWindow(tek().scope), 2000, afgMatch(tek().afg.load))!;
  setTab('afg');
  setArb({ pending: got.points, match: got.match, matching: true });
  await uploadArb();
  near(fake.afg.amp, 2.5, 0.1, 'CH1\'s square: its Vpp');
  near(fake.afg.offset, 1.25, 0.1, 'its middle');
  near(fake.afg.freq, 1 / viewWindow(tek().scope).span, 1, 'a screen a period');
  assert.deepEqual([tek().afg.amp, tek().afg.offset, tek().afg.freq, tek().arb.match].map((x) => x === null || Math.abs(x) >= 0), [true, true, true, true]);
  assert.equal(tek().afg.amp, fake.afg.amp, 'in the panel too, as it was sent');
  setArb({ pending: got.points, match: { amp: 0.1 }, matching: false });
  await uploadArb();
  assert.ok(fake.afg.amp > 2, 'not matched: the levels stay');
  // A decoder test pattern: its frequency goes with it all the same, the levels stay.
  const hello = patternWave(PATTERN_DEFAULT, { max: ARB_MAX, maxRate: ARB_RATE, step: ARB_STEP }), amp = fake.afg.amp;
  assert.ok('points' in hello);
  setArb({ pending: hello.points, match: { freq: hello.freq, own: true }, matching: false });
  await uploadArb();
  assert.deepEqual([fake.emem.points.length, fake.afg.freq, tek().afg.freq, fake.afg.amp, tek().arb.match, tek().error], [1120, 137.1, 137.1, amp, null, null]);

  // The largest, on a slow poll of the settings meanwhile.
  setArb({ pending: presetWave('chirp', ARB_MAX) });
  await uploadArb();
  assert.deepEqual([fake.emem.points.length, tek().arb.loaded?.length, tek().error], [ARB_MAX, ARB_MAX, null]);

  // Slots: saved with a name (its quotes dropped), recalled; an edit under way stays pending.
  setArb({ pending: presetWave('sinc', 300) });
  await uploadArb();
  await saveSlot(2, 'my "sinc"');
  assert.deepEqual([fake.slots[1]?.label, tek().arb.slots?.[1].label, tek().arb.slots?.[0].saved], ['my sinc', 'my sinc', '']);
  setArb({ pending: presetWave('square', 10) });
  await uploadArb();
  tek().patch('afg', { fn: 'SINE' });
  await until(() => fake.afg.fn === 'SINE', 'another function');
  await recallSlot(2);
  assert.deepEqual([tek().arb.loaded?.length, fake.afg.fn, tek().afg.fn], [300, 'ARBITRARY', 'ARBITRARY']);

  // One the scope refuses: said, its waveform and the pending one kept.
  setArb({ pending: Float32Array.of(2, -2, 0) });
  await uploadArb();
  assert.match(tek().error ?? '', /kept its waveform/);
  assert.deepEqual([fake.emem.points.length, tek().arb.pending?.length, tek().arb.busy], [300, 3, false]);
  tek().set({ error: null });

  // One job at a time, and none during a Bode sweep; the function comes back after it.
  setArb({ pending: presetWave('sine', 50) });
  await Promise.all([uploadArb(), recallSlot(2)]);
  assert.equal(fake.emem.points.length, 50, 'the second left out');
  setTab('bode');
  const sweep = tekBodeSweep();
  await until(() => fake.afg.fn === 'SINE', 'sweeping');
  await loadArb();
  setArb({ pending: presetWave('sine', 70) });
  await uploadArb();
  assert.equal(fake.emem.points.length, 50, 'not during a sweep');
  tekBodeStop();
  await sweep;
  assert.deepEqual([fake.afg.fn, fake.emem.points.length], ['ARBITRARY', 50], 'playing again after it');

  // A waveform not uploaded outlives the link; what was read does not.
  assert.deepEqual(fake.events.filter(([k]) => ![120].includes(k)), []);
  disconnect();
  await until(() => tek().link === 'disconnected', 'closed');
  await new Promise((r) => setTimeout(r, 200));
  await connect({ via: 'net', host: '127.0.0.1', bridge, net });
  assert.deepEqual([tek().arb.pending?.length, tek().arb.loaded, tek().arb.slots], [70, null, null]);
  setArb({ pending: null });
  disconnect();
  await new Promise((r) => setTimeout(r, 200));
}
await device.close();
http.close();
passed('tek-arb');
process.exit(0);
