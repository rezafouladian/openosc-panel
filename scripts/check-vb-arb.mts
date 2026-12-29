// Self-check for the VirtualBench generator's arbitrary waveforms (src/vb/arb.ts, src/vb/io/gen.ts) and its output filter:
// through the real bridge to the simulator (scripts/vb-fake-arb.mts), the generator into CH2. The editor's own parts
// (src/wave.ts) are checked in check-tek-arb.mts. Run: `npm run check`.
import { assert, near, passed, same } from './assert.mts';
import { until } from './fake-device.mts';
import { ArbError } from './vb-fake-arb.mts';
import { linkFakeVb } from './vb-fake-link.mts';
import { arbBytes, arbFit, arbMinHz, arbPoints, arbRate, ARB_MAX } from '../src/vb/arb.ts';
import { connect, disconnect, playArb, scopeData, setArb, setTab, uploadArb, vbBodeSweep } from '../src/vb/io/index.ts';
import { genLevels, genMaxHz, screenWindow } from '../src/vb/model.ts';
import { patchVbChannel, useVb } from '../src/vb/store.ts';
import { PATTERN_DEFAULT } from '../src/arbPatterns.ts';
import { frameWave, uart } from '../src/decode.ts';
import { patternWave, presetWave, traceWave } from '../src/wave.ts';

const vb = useVb.getState;

// ---------------------------------------------------------------- pure
assert.deepEqual([...arbBytes(Float32Array.of(0, 1, -1, 0.5, 3))], [0, 0, 0xff, 0x7f, 0x01, 0x80, 0x00, 0x40, 0xff, 0x7f], 'signed, low byte first, past ±1 held');
assert.deepEqual([...arbPoints(Uint8Array.of(0xff, 0x7f, 0x01, 0x80, 0x00, 0x80, 0, 0), 5)], [1, -1, -1, 0]);
assert.deepEqual([...arbPoints(Uint8Array.of(0xff, 0x7f, 0x01, 0x80), -1)], [-1, 1], 'a negative maximum turns it over');
const fit = arbFit(1000, 'VB-8034'), lv = (amp: number, offset: number, freq: number) => { const f = fit({ amp, offset, freq }); return [f.amp, f.offset, f.freq]; };
assert.deepEqual(lv(1, 0.5, 1000), [1, 0.5, 1000]);
assert.deepEqual(lv(20, 5, 1e6), [20, 2, 125e3], '±12 V in all; 125 MS/s');
assert.deepEqual(lv(30, -3, 1e-9), [24, 0, 0.1], '100 S/s at least');
assert.deepEqual([genMaxHz('VB-8054', 'Arbitrary', 1000), genMaxHz('VB-8012', 'Arbitrary', 1000), arbMinHz(1000), arbRate(1e9, 10, 'VB-8054')], [200e3, 125e3, 0.1, 200e6]);

// Every shape's ±12 V, as the device takes it (live).
assert.deepEqual([genLevels('Sine', 1, 12), genLevels('Square', 30, -4), genLevels('DC', 1, 12), genLevels('DC', 1, -13)].map((l) => [l.amp, l.offset]), [[1, 11.5], [24, 0], [1, 12], [1, -12]]);

// ---------------------------------------------------------------- through the bridge
const stored: Record<string, string> = {}; // Bode keeps its last sweep
Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: { getItem: (k: string) => stored[k] ?? null, setItem: (k: string, v: string) => { stored[k] = v; }, removeItem: (k: string) => { delete stored[k]; } } });
const { fake, target, calls, close } = await linkFakeVb();
const CONF = 'LCI_FGEN_ConfigureArbitraryWaveform', GAIN = `${CONF}GainandOffset`, RATE = `${CONF}SampleRate`, STD = 'LCI_FGEN_ConfigureStandardWaveform';
const sent = () => [CONF, GAIN, RATE, STD].map((m) => calls(m).length);
// What a step sends: [waveforms, levels, rates, standard shapes], once the panel has read the generator back.
const step = async (what: string, act: () => void, want: number[]) => {
  const was = sent(), n = calls('LCI_FGEN_QueryGenerationStatus').length;
  act();
  await until(() => calls('LCI_FGEN_QueryGenerationStatus').length > n && !vb().arb.busy, what);
  await new Promise((r) => setTimeout(r, 30));
  assert.deepEqual(sent().map((x, i) => x - was[i]), want, `${what}: sent`);
};
const isWave = (a: ArrayLike<number> | null, b: ArrayLike<number>, what: string) => same(a, b, 2e-5, what);
const played = () => Float32Array.from(fake.arb.codes, (c) => c / 32767);
// The device's levels and frequency are the page's.
const agree = (what: string) => {
  const g = vb().gen, a = fake.arb;
  near(a.gain * 2 * a.max, g.amp, 1e-9, `${what}: amplitude`);
  near(a.offset + a.gain * a.mod, g.offset, 1e-9, `${what}: offset`);
  near(a.rate / a.codes.length, g.freq, g.freq * 1e-8, `${what}: frequency`);
  assert.deepEqual([g.shape, g.points, a.on, vb().error], ['Arbitrary', a.codes.length, true, null], what);
};

Object.assign(fake.gen, { amp: 5, offset: 1, freq: 10e3 });
await connect(target);
assert.deepEqual([vb().error, vb().gen.shape, vb().gen.amp, vb().gen.filter], [null, 'Sine', 5, true]);
await step('the filter off', () => vb().patch('gen', { filter: false }), [0, 0, 0, 0]);
assert.equal(fake.arb.filter, false);

await step('all of ±12 V', () => vb().patch('gen', { amp: 2, offset: -11 }), [0, 0, 0, 1]);
assert.deepEqual([vb().error, vb().gen.amp, vb().gen.offset], [null, 2, -11]);
const warn = console.warn;
console.warn = () => {};
await step('past it', () => vb().patch('gen', { offset: -11.1 }), [0, 0, 0, 1]);
await until(() => /past ±12 V/.test(vb().error ?? ''), 'refused');
console.warn = warn;
await until(() => vb().gen.offset === -11, 'as the device has it');
vb().set({ error: null });

// Chosen: a sine until there is a waveform, at the page's levels, which go before it so it never plays at others.
await step('levels', () => vb().patch('gen', { amp: 1, offset: 0.25, freq: 1000, out: true }), [0, 0, 0, 1]);
await step('Arbitrary', playArb, [1, 1, 0, 0]);
agree('chosen');
isWave(played(), presetWave('sine', 1000), 'a sine');
const order = fake.calls.map((c) => c.method);
assert.ok(order.lastIndexOf(GAIN) < order.lastIndexOf(CONF), 'levels first');
assert.equal(fake.gen.running, true, 'the output stays on');

// Edits send only themselves; the waveform is not sent again nor read back.
await step('amplitude', () => vb().patch('gen', { amp: 2 }), [0, 1, 0, 0]);
await step('frequency', () => vb().patch('gen', { freq: 50 }), [0, 0, 1, 0]);
agree('edited');
await step('output off', () => vb().patch('gen', { out: false }), [0, 0, 0, 0]);
await step('output on', () => vb().patch('gen', { out: true }), [0, 0, 0, 0]);
const ecg = presetWave('ecg', 400);
setArb({ pending: ecg, match: null });
await step('another waveform', uploadArb, [1, 0, 0, 0]);
agree('uploaded');
isWave(played(), ecg, 'the waveform');
assert.deepEqual([vb().arb.pending, vb().arb.loaded === ecg, calls('LCI_FGEN_QueryArbitraryWaveformBuffer').length], [null, true, 0]);

// The scope sees it: CH2's trace as a waveform is the one sent, with its volts and speed.
await step('1 kHz', () => vb().patch('gen', { freq: 1000, amp: 2, offset: 0.5 }), [0, 1, 1, 0]);
patchVbChannel(1, { on: true, vdiv: 0.5, probe: 1 });
vb().patch('scope', { tdiv: 1e-4, deep: false, trig: { ...vb().scope.trig, src: 1, level: 1 } });
setTab('scope');
const seq = vb().frameSeq;
await until(() => vb().frameSeq > seq + 3 && scopeData.traces.some((x) => x.ch === 1), 'CH2');
const tr = traceWave(scopeData.traces.find((x) => x.ch === 1)!.frame, vb().zoom ?? screenWindow(vb().scope), 500, arbFit(500, 'VB-8034'))!;
near(tr.match.amp!, 2, 0.06, 'the trace\'s Vpp');
near(tr.match.offset!, 0.5, 0.06, 'its middle');
near(tr.match.freq!, 1000, 1, 'a screen a period');
setArb({ pending: tr.points, match: { ...tr.match, amp: 23, offset: 5 }, matching: true });
await step('a trace with its levels', uploadArb, [1, 1, 0, 0]);
agree('from a trace');
assert.deepEqual([vb().gen.amp, vb().gen.offset], [23, 0.5], 'kept to ±12 V');
setArb({ pending: tr.points, match: { amp: 1 }, matching: false });
await step('without them', uploadArb, [1, 0, 0, 0]);
assert.equal(vb().gen.amp, 23);

// A decoder test pattern: its frequency goes with it whatever the trace's switch says, the levels stay; read from CH2's trace.
const hello = patternWave(PATTERN_DEFAULT, { max: ARB_MAX, maxRate: 125e6, step: 0 });
assert.ok('points' in hello);
await step('logic levels', () => vb().patch('gen', { amp: 3.3, offset: 1.65 }), [0, 1, 0, 0]);
setArb({ pending: hello.points, match: { freq: hello.freq, own: true }, matching: false });
await step('a pattern', uploadArb, [1, 0, 0, 0]);
agree('a pattern');
near(vb().gen.freq, 9600 / 70, 1e-5, 'its own frequency');
assert.deepEqual([vb().gen.amp, vb().gen.offset, 'own' in vb().gen], [3.3, 1.65, false]);
patchVbChannel(1, { vdiv: 1 });
vb().patch('scope', { tdiv: 2e-3, trig: { ...vb().scope.trig, src: 1, level: 1.65 } });
const text = () => { const f = scopeData.traces.find((x) => x.ch === 1)?.frame, w = f && frameWave(f, 1.65, 1); return w ? uart(w, { baud: 9600, bits: 8, parity: 'none', idleLow: false }).rows : []; };
await until(() => text().some((x) => x.text === 'Hello' && !x.bad), 'Hello read back');

// A standard shape gets every level (the device would go back to its 5 Vpp); Arbitrary again sends the panel's waveform.
await step('levels down', () => vb().patch('gen', { amp: 0.4, offset: 0.1 }), [0, 1, 0, 0]);
await step('Square', () => vb().patch('gen', { shape: 'Square' }), [0, 0, 0, 1]);
assert.deepEqual([fake.arb.on, fake.arb.codes.length, fake.gen.shape, fake.gen.amp, fake.gen.offset, fake.gen.freq], [false, 0, 1, 0.4, 0.1, vb().gen.freq]);
await step('Arbitrary again', playArb, [1, 1, 0, 0]);
agree('again');
isWave(played(), hello.points, 'the one before');

// More points than the frequency allows: it goes down.
await step('fast', () => vb().patch('gen', { freq: 200e3 }), [0, 0, 1, 0]);
const big = presetWave('chirp', ARB_MAX);
setArb({ pending: big, match: null });
await step('a million points', uploadArb, [1, 0, 0, 0]);
agree('a million points');
near(vb().gen.freq, 125e6 / ARB_MAX, 1e-5, '125 MS/s');
isWave(played(), big, 'all of them');

// Bode over an arbitrary waveform: its sine at the page's levels, then the waveform, the levels and the filter back.
setArb({ pending: ecg, match: null });
await step('for Bode', uploadArb, [1, 0, 0, 0]);
await step('its levels', () => vb().patch('gen', { amp: 1, offset: 0, freq: 300 }), [0, 1, 1, 0]);
const g0 = vb().gen, was = fake.calls.length;
setTab('bode');
vb().set({ bode: { ...vb().bode, inp: 1, out: 3, start: 10e3, stop: 20e3, custom: false, ppd: 5 } });
await vbBodeSweep();
assert.ok(vb().bode.points.length > 0);
const first = fake.calls.slice(was).find((c) => c.method === STD)!.args;
assert.deepEqual([first.Amplitude, first.AmplitudeIsSet, first.DCOffset, first.DCOffsetIsSet], [1, true, 0, true], 'not the device\'s last standard amplitude');
assert.deepEqual(vb().gen, g0);
agree('after Bode');
isWave(played(), ecg, 'after Bode');
setTab('gen');

// Refused: said so, what plays read back, and the new waveform still there to be sent.
const answer = fake.arb.answer.bind(fake.arb);
fake.arb.answer = (m, a) => { if (m === 'FGEN_ConfigureArbitraryWaveform') throw new ArbError(-375900); return answer(m, a); };
const next = presetWave('stairs', 80);
console.warn = () => {};
setArb({ pending: next, match: null });
uploadArb();
await until(() => vb().error !== null && !vb().arb.busy, 'refused');
await until(() => vb().arb.loaded!.length === 400, 'read back');
console.warn = warn;
assert.ok(vb().arb.pending === next);
isWave(vb().arb.loaded, ecg, 'what plays');
fake.arb.answer = answer;
vb().set({ error: null });

// Connected again: the same waveform, read, nothing sent. Then one another program made, 0–5 V at a gain of 1.
await disconnect();
let before = sent();
await connect(target);
agree('connected again');
isWave(vb().arb.loaded, ecg, 'read');
await disconnect();
Object.assign(fake.arb, { max: 2.5, mod: 2.5, gain: 1, offset: 0, rate: 1e6, id: 77 });
await connect(target);
assert.deepEqual([vb().gen.amp, vb().gen.offset, vb().gen.freq], [5, 2.5, 2500]);
assert.deepEqual(sent(), before);
await step('its amplitude', () => vb().patch('gen', { amp: 1 }), [0, 1, 0, 0]);
agree('another program\'s');
setArb({ pending: next, match: null });
await step('ours in its place', uploadArb, [1, 0, 0, 0]);
agree('ours in its place');
near(Math.max(...Array.from(fake.arb.codes, (_, i) => fake.arb.volts((i + 0.5) / fake.arb.rate))), 3, 1e-3, 'the top: 2.5 V + 0.5');
// An empty range (a driver's reset leaves one): the panel's own is sent in its place.
await disconnect();
Object.assign(fake.arb, { max: 0, mod: 0, codes: new Int16Array(1), id: 78 });
await connect(target);
assert.equal(vb().gen.amp, 0);
await step('from nothing', () => vb().patch('gen', { amp: 1 }), [1, 1, 0, 0]);
agree('from nothing');

before = sent();
await disconnect();
assert.deepEqual([sent(), fake.gen.running, fake.arb.on], [before, true, true], 'Disconnect leaves it playing');
await close();
passed('check-vb-arb');
process.exit(0);
