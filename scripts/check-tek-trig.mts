// Self-check for the Tektronix trigger types and acquisition modes (src/tek/trig.ts, src/tek/model.ts): the settings
// both ways, then end to end through the real bridge to the simulator (scripts/tek-fake-trig.mts): each type set and
// read back, 2-byte averages, a Single of several captures, FastAcq. Run: `npm run check`.
import { assert, near, passed } from './assert.mts';
import { until, settled } from './fake-device.mts';
import { localBridge, pageSocket } from './fake-net.mts';
import { FakeTek, serveFakeTek } from './tek-fake.mts';
import { connect, disconnect, scopeData, setRun } from '../src/tek/io/index.ts';
import { BUS_TRIG_INITIAL } from '../src/tek/busTrig.ts';
import { ACQ_MODES, acqOf, bytesFor, curveFrame, interpFor, preamble, settingCommands, unscaled, type TekScope } from '../src/tek/model.ts';
import { patchTekLevel, patchTekTrig, TEK_INITIAL, useTek } from '../src/tek/store.ts';
import { COUPLINGS, DIG_SRC, hasFields, hasUpper, LINE_SRC, LOGIC_FNS, NO_INPUTS, TRIG_INITIAL, trigAnswers, trigCommands, trigOf, trigQuery, type TekTrig, type TekTrigType, VIDEO_STDS } from '../src/tek/trig.ts';
import { levelRange, plotLevels, tekDragPatch, tekHandles } from '../src/tek/views/tekHandles.ts';
import { acqText, timeText, trigText } from '../src/tek/views/tekText.ts';

const tek = useTek.getState;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const pattern = (at: Record<number, string>) => [...NO_INPUTS].map((x, i) => at[i] ?? x).join('');

// ---------------------------------------------------------------- the trigger's settings
{
  for (const [n, lines] of [[4, 16], [4, 0], [2, 16], [2, 0]]) assert.equal(trigQuery(n, lines).split(';').length, trigAnswers(n, lines), `${n} channels, ${lines} lines`);
  assert.ok(!/CH[34]|:D\d/.test(trigQuery(2, 0)), 'nothing asked about channels and lines a scope has not (it would not answer)');
  // As the MDO3104 answered, long (VERBose on) and short.
  const long = 'LOGIC;TRANSITION;SETHOLD;CH1;RISE;DC;NORMAL;20.0000E-9;0.0E+0;0.0E+0;800.0000E-3;0.0E+0;100.0000E-6;8.0000E-3;800.0000E-3;800.0000E-3;POSITIVE;OUTSIDE;1.0000E-3;4.0000E-9;1.0000E-3;STAYSLOW;100.0000E-6;POSITIVE;MORETHAN;1.0000E-3;POSITIVE;SLOWER;1.0000E-3;AND;TRUE;1.0000E-3;NONE;RISE;X;X;X;X;X;X;X;X;X;X;X;X;X;X;X;X;X;X;X;X;CH1;RISE;CH2;992.0000E-9;992.0000E-9;NTSC;ALLLINES;1;POSITIVE';
  const brief = 'LOGI;TRAN;SETH;CH1;RIS;DC;NORM;20.0000E-9;0.0E+0;0.0E+0;800.0000E-3;0.0E+0;100.0000E-6;8.0000E-3;800.0000E-3;800.0000E-3;POS;OUT;1.0000E-3;4.0000E-9;1.0000E-3;STAYSL;100.0000E-6;POS;MORE;1.0000E-3;POS;SLOW;1.0000E-3;AND;TRU;1.0000E-3;NON;RIS;X;X;X;X;X;X;X;X;X;X;X;X;X;X;X;X;X;X;X;X;CH1;RIS;CH2;992.0000E-9;992.0000E-9;NTS;ALLL;1;POS';
  const want: TekTrig = {
    type: 'sethold', src: 0, slope: 'RIS', mode: 'NORM', levels: [0, 0, 0.8, 0], uppers: [1e-4, 8e-3, 0.8, 0.8], coup: 'DC', holdoff: 20e-9,
    width: { pol: 'POS', when: 'OUT', t: 1e-3, lo: 4e-9, hi: 1e-3 }, timeout: { pol: 'STAYSL', t: 1e-4 }, runt: { pol: 'POS', when: 'MORE', t: 1e-3 }, rise: { pol: 'POS', when: 'SLOW', t: 1e-3 },
    logic: { inputs: NO_INPUTS, fn: 'AND', when: 'TRU', t: 1e-3, clk: -1, edge: 'RIS' }, sethold: { clk: 0, edge: 'RIS', data: 'CH2', setup: 992e-9, hold: 992e-9 }, video: { std: 'NTS', sync: 'ALLL', line: 1, pol: 'POS' },
  };
  assert.deepEqual(trigOf(long.split(';'), 4, 16), want, 'long words');
  assert.deepEqual(trigOf(brief.split(';'), 4, 16), want, 'short words');
  assert.equal(long.split(';').length, trigAnswers(4, 16));

  const from = (p: Partial<TekTrig>, base: Partial<TekTrig> = {}) => trigCommands({ ...TRIG_INITIAL, ...base }, { ...TRIG_INITIAL, ...base, ...p }).map((c) => c.replace('TRIGger:A:', ''));
  assert.deepEqual(from({}), []);
  assert.deepEqual(from({ type: 'runt', src: 1 }), ['TYPe PULSe', 'PULse:CLAss RUNt', 'EDGE:SOUrce CH2']);
  assert.deepEqual(from({ src: LINE_SRC }), ['EDGE:SOUrce LINE']);
  assert.deepEqual(from({ src: -1 }), [], 'a source the panel does not offer is left alone');
  assert.deepEqual(from({ type: 'edge', coup: 'NOISE' }, { type: 'width' }), ['TYPe EDGE', 'EDGE:COUPling NOISE'], 'the type first: the scope refuses a coupling under another');
  assert.deepEqual(from({ coup: 'AC' }, { type: 'width' }), [], 'and none is sent under another');
  assert.deepEqual(from({ levels: [0, 0.5, 0, 0], uppers: [0, 1, 0, 0] }), ['LEVel:CH2 0.5', 'UPPerthreshold:CH2 1']);
  assert.deepEqual(from({ width: { ...TRIG_INITIAL.width, when: 'WIT', lo: 1e-6, hi: 2e-6 } }), ['PULSEWidth:WHEn WIT', 'PULSEWidth:LOWLimit 0.000001', 'PULSEWidth:HIGHLimit 0.000002'], 'the lower limit first: it pushes the upper');
  assert.deepEqual(from({ logic: { ...TRIG_INITIAL.logic, clk: 2, inputs: pattern({ 0: '1', [DIG_SRC + 3]: '0' }) } }), ['LOGIc:INPut:CLOCk:SOUrce CH3', 'LOGIc:INPut:CH1 HIGH', 'LOGIc:INPut:D3 LOW']);
  assert.deepEqual(from({ sethold: { ...TRIG_INITIAL.sethold, clk: DIG_SRC, data: 'CH2,D1' } }), ['SETHold:CLOCk:SOUrce D0', 'SETHold:DATa:SOUrce CH2,D1']);
  assert.deepEqual(from({}, { sethold: { ...TRIG_INITIAL.sethold, data: '' } }), []);
  assert.deepEqual(from({ type: 'bus' }), ['TYPe BUS'], 'its bus and condition: check-tek-bustrig');
}

// ---------------------------------------------------------------- acquisition, text and markers
{
  const s = (p: Partial<TekScope>): TekScope => ({ ...TEK_INITIAL.scope, ...p });
  assert.deepEqual(acqOf('1;RUNSTOP;ENVELOPE;16;INFINITE;0'.split(';')), { run: 'RUN', acqMode: 'ENV', navg: 16, nenv: 0, fast: false });
  assert.deepEqual(acqOf('1;SEQ;HIR;64;20;1'.split(';')), { run: 'SINGLE', acqMode: 'HIR', navg: 64, nenv: 20, fast: true });
  assert.deepEqual(settingCommands(s({}), s({ acqMode: 'AVE', navg: 64 })), ['ACQuire:MODe AVE', 'ACQuire:NUMAVg 64']);
  assert.deepEqual(settingCommands(s({ nenv: 5 }), s({ acqMode: 'ENV', nenv: 0 })), ['ACQuire:MODe ENV', 'ACQuire:NUMEnv INFInite']);
  assert.deepEqual(settingCommands(s({ fast: true }), s({})), ['ACQuire:FASTAcq:STATE OFF']);
  assert.deepEqual(ACQ_MODES.map(bytesFor), [1, 1, 2, 2, 1]);
  assert.deepEqual(ACQ_MODES.map((m) => interpFor(m, 'sinc')), ['sinc', 'linear', 'sinc', 'sinc', 'linear'], 'low and high pairs are joined straight');
  assert.deepEqual([acqText(s({})), acqText(s({ acqMode: 'AVE', navg: 64 })), acqText(s({ acqMode: 'ENV', nenv: 0 }))], ['Sample', 'Average 64', 'Envelope ∞']);
  assert.ok(timeText(s({ acqMode: 'HIR' })).includes('High resolution') && !timeText(s({})).includes('Sample'), 'named on the plot when not the usual one');

  // 2 bytes: 256 steps a code, the ADC's ends at its codes 127 and −128.
  const p = preamble('2;16;BINARY;RI;MSB;"Ch1, DC coupling, 100.0mV/div, 400.0us/div, 2 points, Hi Res mode";2;Y;LINEAR;"s";4.0E-9;-2.0E-3;0;"V";15.6250E-6;0.0E+0;0.0E+0;TIME;ANALOG;0.0E+0;0.0E+0;0.0E+0'.split(';'));
  const f = (...b: number[]) => curveFrame(new Uint8Array(b), p, 0);
  near(f(0x19, 0x80).volts[0], 0.102, 1e-7, 'code 25.5: 0.102 V');
  assert.deepEqual([f(0x7e, 0xff).clipped, f(0x7f, 0).clipped, f(0x80, 0).clipped], [false, true, true]);
  assert.equal(unscaled(p), false);
  assert.equal(unscaled({ ...p, ymult: 1 / 256 }), true, 'no capture yet, at 2 bytes too');

  const dig = { ...TEK_INITIAL.scope.dig, thr: [1.4, 0.9] as [number, number] };
  const text = (t: Partial<TekTrig>) => trigText({ ...TRIG_INITIAL, levels: [1.2, 0, 0, 0], uppers: [2, 0, 0, 0], ...t }, dig, BUS_TRIG_INITIAL, ['V', 'A', 'V', 'V']);
  const g = TRIG_INITIAL;
  assert.deepEqual([text({ src: 1, levels: [0, 0.2, 0, 0] }), text({ holdoff: 1e-3 }), text({ holdoff: 20e-9 })], ['CH2 ↑ 200 mA', 'CH1 ↑ 1.2 V · holdoff 1 ms', 'CH1 ↑ 1.2 V'], 'amperes; the holdoff above its least');
  assert.deepEqual([
    text({}), text({ src: LINE_SRC }), text({ type: 'width', width: { ...g.width, when: 'MORE', t: 1e-6 } }), text({ type: 'width', width: { ...g.width, pol: 'NEG', when: 'WIT', lo: 1e-6, hi: 2e-6 } }),
    text({ type: 'timeout', timeout: { pol: 'STAYSL', t: 1e-3 }, src: DIG_SRC + 9 }), text({ type: 'runt' }), text({ type: 'rise', rise: { pol: 'NEG', when: 'FAST', t: 1e-8 } }),
    text({ type: 'logic', logic: { ...g.logic, inputs: pattern({ 0: '1', 7: '0' }), clk: 1 } }), text({ type: 'sethold', sethold: { ...g.sethold, data: 'CH2,D0' } }), text({ type: 'video' }), text({ type: 'bus' }),
  ], ['CH1 ↑ 1.2 V', 'AC line ↑', 'CH1 high pulse > 1 µs 1.2 V', 'CH1 low pulse 1 µs…2 µs 1.2 V', 'D9 low > 1 ms 900 mV', 'CH1 high runt 1.2 V / 2 V', 'CH1 ↓ in < 10 ns 1.2 V / 2 V', 'pattern CH1=1 D3=0 CH2 ↑', 'setup/hold CH1 ↑ CH2,D0', 'CH1 video NTSC', 'bus']);

  // Markers: a runt's two levels, dragged each on its own; none for a pattern.
  const runt = s({ ch: TEK_INITIAL.scope.ch.map((c, k) => ({ ...c, on: k === 0, scale: 1, pos: 0, offset: 0 })), trig: { ...g, type: 'runt', levels: [0.5, 0, 0, 0], uppers: [2, 0, 0, 0] } });
  const ids = (x: TekScope) => tekHandles(x).map((h) => h.id);
  assert.deepEqual(ids(runt), ['trig', 'ch0', 'upper', 'level']);
  assert.deepEqual(ids({ ...runt, trig: { ...runt.trig, type: 'logic' } }), ['trig', 'ch0']);
  assert.deepEqual(plotLevels({ ...runt.trig, type: 'width' }), { level: 0.5 });
  assert.deepEqual(plotLevels({ ...runt.trig, type: 'edge', src: DIG_SRC }), {});
  const up = tekDragPatch(runt, 'upper', 2, 0, -0.125).trig!;
  assert.deepEqual([up.levels[0], up.uppers[0]], [0.5, 3], 'a division up, the lower stays');
  assert.deepEqual(levelRange(runt, 0), { min: -4, max: 4, step: 0.04 });
}

// ---------------------------------------------------------------- end to end
const fake = new FakeTek();
const device = await serveFakeTek(fake, 0, '127.0.0.1', 0);
const { http, bridge } = await localBridge(device.rpcbindPort, { '/tek': device.port });
globalThis.WebSocket = pageSocket(bridge);
fake.curveMs = 5;
const setTrig = <K extends 'width' | 'timeout' | 'runt' | 'rise' | 'logic' | 'sethold' | 'video'>(k: K, p: Partial<TekTrig[K]>) => patchTekTrig({ [k]: { ...tek().scope.trig[k], ...p } });
const refused = () => fake.events.filter(([k]) => k === 141 || k === 221 || k === 113 || k === 410);

await connect({ via: 'net', host: '127.0.0.1', bridge, net: 'vxi11' });
assert.equal(tek().link, 'connected', tek().error ?? '');
await until(() => tek().frameSeq >= 2, 'captures');

// Every type: set, on the scope, and read back.
const CLASS: Partial<Record<TekTrigType, [string, string, string]>> = {
  width: ['PULSE', 'PULse:CLAss', 'WIDth'], timeout: ['PULSE', 'PULse:CLAss', 'TIMEOut'], runt: ['PULSE', 'PULse:CLAss', 'RUNt'], rise: ['PULSE', 'PULse:CLAss', 'TRANsition'],
  logic: ['LOGIC', 'LOGIc:CLAss', 'LOGIC'], sethold: ['LOGIC', 'LOGIc:CLAss', 'SETHold'], video: ['VIDEO', 'TYPe', 'VIDeo'], edge: ['EDGE', 'TYPe', 'EDGE'],
};
for (const [type, [kind, path, word]] of Object.entries(CLASS) as [TekTrigType, [string, string, string]][]) {
  patchTekTrig({ type });
  await until(() => fake.trig.type === kind && fake.trig.word[path][1] === word, type);
  await sleep(60);
  assert.equal(tek().scope.trig.type, type, `${type} stays after the read-back`);
}
// Every word of every setting, taken and read back (each was tried on the MDO3104).
const W = ['LESS', 'MORE', 'EQ', 'UNEQ'] as const, P = ['POS', 'NEG', 'EIT'] as const, P2 = ['POS', 'NEG'] as const, E = ['RIS', 'FALL'] as const;
const nth = <T,>(list: readonly T[], i: number) => list[i % list.length];
patchTekTrig({ type: 'edge', src: 0 });
for (let i = 0; i < VIDEO_STDS.length; i++) {
  const std = nth(VIDEO_STDS, i), g = tek().scope.trig;
  patchTekTrig({
    slope: nth(['FALL', 'EITH', 'RIS'], i), coup: nth(COUPLINGS, i), mode: nth(['NORM', 'AUTO'], i), width: { ...g.width, pol: nth(P2, i), when: nth([...W, 'WIT', 'OUT'], i) }, timeout: { ...g.timeout, pol: nth(['STAYSL', 'EIT', 'STAYSH'], i) },
    runt: { ...g.runt, pol: nth(P, i), when: nth([...W, 'OCC'], i) }, rise: { ...g.rise, pol: nth(P, i), when: nth(['FAST', 'EQ', 'UNEQ', 'SLOW'], i) }, logic: { ...g.logic, fn: nth(LOGIC_FNS, i), when: nth(['FALS', ...W, 'TRU'], i), edge: nth(E, i) },
    sethold: { ...g.sethold, edge: nth(E, i) }, video: { std, sync: hasFields(std) ? nth(['ODD', 'EVEN', 'NUM'], i) : nth(['ALLF', 'ALLL', 'NUM'], i), line: 1 + i, pol: nth(P2, i) },
  });
  const want = tek().scope.trig;
  await until(() => fake.trig.line === 1 + i, std);
  await sleep(60);
  assert.deepEqual(tek().scope.trig, want, `${std}: read back as set`);
}
assert.deepEqual(refused(), []);
setTrig('video', { std: 'PAL', sync: 'ODD' });
await until(() => fake.trig.word['VIDeo:SYNC'][1] === 'ODD', 'odd fields');
setTrig('video', { std: 'HD720P60' });
await until(() => tek().scope.trig.video.sync === 'ALLF', 'a progressive standard has no odd fields: the scope takes all of them');
patchTekTrig({ mode: 'AUTO' });

patchTekTrig({ type: 'width' });
setTrig('width', { pol: 'NEG', when: 'WIT', lo: 2e-6, hi: 5e-6 });
await until(() => fake.trig.limits[0] === 2e-6 && fake.trig.limits[1] === 5e-6 && fake.trig.word['PULSEWidth:POLarity'][1] === 'NEGative', 'a width between two limits');
patchTekTrig({ type: 'runt', src: 1 });
patchTekLevel('uppers', 1, 0.6);
patchTekLevel('levels', 1, 0.2);
await until(() => fake.trig.src === 'CH2' && fake.trig.uppers[1] === 0.6 && fake.trig.levels[1] === 0.2, 'a runt on CH2 with two levels');
assert.ok(hasUpper(tek().scope.trig.type));
patchTekLevel('levels', 1, 0.9);
await until(() => fake.trig.levels[1] === 0.9 && tek().scope.trig.uppers[1] === 0.9, 'the lower level above the upper: the scope pushes it, and the panel shows so');
patchTekTrig({ holdoff: 1e-3 });
await until(() => fake.trig.time['HOLDoff:TIMe'][0] === 1e-3, 'holdoff');
patchTekTrig({ holdoff: 100 });
await until(() => tek().scope.trig.holdoff === 8, 'past its end: the scope\'s limit is read back');
patchTekTrig({ type: 'logic', logic: { ...TRIG_INITIAL.logic, fn: 'OR', inputs: pattern({ 0: '1', 1: '0' }) } });
await until(() => fake.trig.inputs.CH1 === 'HIGH' && fake.trig.inputs.CH2 === 'LOW' && fake.trig.word['LOGIc:FUNCtion'][1] === 'OR', 'a pattern');
setTrig('logic', { clk: 0 });
await until(() => fake.trig.clock === 'CH1' && tek().scope.trig.logic.inputs === pattern({ 1: '0' }), 'the clock leaves the pattern, read back');
patchTekTrig({ type: 'sethold' });
setTrig('sethold', { data: 'CH2,D0' });
await until(() => fake.trig.setHold.data.join() === 'CH2,D0', 'two data sources');
setTrig('sethold', { clk: 1 });
await until(() => fake.trig.setHold.clock === 'CH2' && tek().scope.trig.sethold.data === 'D0', 'the clock leaves the data');
assert.deepEqual(refused(), []);
// Back on the edge: the coupling goes after the type, in one edit too.
patchTekTrig({ type: 'edge', src: 0, coup: 'HFR' });
await until(() => fake.trig.type === 'EDGE' && fake.trig.word['EDGE:COUPling'][1] === 'HFRej', 'the coupling');
patchTekTrig({ src: LINE_SRC });
await until(() => fake.trig.src === 'LINE', 'the AC line');
await sleep(60);
assert.equal(tek().scope.trig.src, LINE_SRC);
assert.deepEqual(refused(), [], 'nothing the scope refuses was sent');
// Set at the scope: a bus trigger shows, and stays when something else changes.
fake.trig.word.TYPe[1] = 'BUS';
await until(() => tek().scope.trig.type === 'bus', 'a bus trigger seen');
patchTekTrig({ mode: 'NORM' });
await until(() => fake.trig.mode === 'NORMAL', 'normal');
assert.equal(fake.trig.type, 'BUS');
patchTekTrig({ type: 'edge', src: 0, mode: 'AUTO' });
await until(() => fake.trig.type === 'EDGE' && fake.trig.src === 'CH1' && fake.trig.mode === 'AUTO', 'as at first');

// ---- acquisition modes
const patch = (p: Partial<TekScope>) => tek().patch('scope', p);
const frame = () => scopeData.traces[0].frame;
const mean = (v: Float32Array) => v.reduce((a, b) => a + b, 0) / v.length;
const captures = async (n: number) => { const at = tek().frameSeq; await until(() => tek().frameSeq >= at + n, `${n} captures`); };
await captures(2);
const plain = mean(frame().volts), code = fake.ch[0].scale / 25;
for (const acqMode of ['HIR', 'AVE'] as const) {
  patch({ acqMode });
  await until(() => fake.data.width === 2, `${acqMode}: 2 bytes a point`);
  await captures(3);
  near(mean(frame().volts), plain, code / 2, `${acqMode}: the same volts, not cut down to whole codes`);
}
patch({ navg: 100 });
await until(() => tek().scope.navg === 64, 'a power of two, read back');
patch({ acqMode: 'PEAK' });
await until(() => fake.data.width === 1 && fake.acq.mode === 'PEAKDETECT', 'back to one byte');
await captures(3);
near(frame().volts[1] - frame().volts[0], 4 * code, 1.5 * code, 'pairs: the low, then the high');
// Single: as many captures as the average takes, then stopped.
patch({ acqMode: 'AVE', navg: 4 });
await until(() => fake.acq.navg === 4 && fake.data.width === 2, 'an average of 4');
setRun('SINGLE');
await until(() => tek().scope.run === 'STOP' && !fake.acq.on, 'the Single ends');
assert.ok(fake.acq.count >= 4, `${fake.acq.count} captures taken`);
setRun('RUN');
patch({ acqMode: 'ENV', nenv: 8 });
await until(() => fake.acq.nenv === 8 && fake.acq.mode === 'ENVELOPE', 'an envelope of 8');
patch({ nenv: 0 });
await until(() => fake.acq.nenv === 0, 'without end');
patch({ acqMode: 'SAM' });
await until(() => fake.acq.mode === 'SAMPLE' && fake.data.width === 1, 'sample');
await captures(2);

// FastAcq turned on at the scope: no CURVe? is asked (it would never be answered), the link stays, and off it goes on.
fake.events.length = 0;
fake.acq.fast = true;
fake.horiz.recLen = 1000;
await until(() => tek().scope.fast, 'FastAcq seen'); // 5 s when it came on just before a CURVe?, which is never answered
const still = await settled(() => tek().frameSeq, 'no captures in FastAcq');
await sleep(500);
assert.equal(tek().link, 'connected');
assert.equal(tek().frameSeq, still, 'no captures meanwhile');
assert.ok(refused().length <= 1, `at most the read on its way: ${JSON.stringify(fake.events)}`);
patch({ fast: false });
await until(() => !fake.acq.fast, 'turned off');
await captures(2);

disconnect();
await sleep(200);
await device.close();
http.close();
passed('tek-trig');
process.exit(0);
