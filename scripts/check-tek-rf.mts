// Self-check for the Tektronix spectrum analyzer (src/tek/rf.ts, src/tek/io/rf.ts): the settings both ways, traces,
// peaks, then the page end to end through the real bridge to the simulator (scripts/tek-fake-rf.mts): the RF input and
// the channels in turn, traces after a change, holds, the scope's own buttons. Run: `npm run check`.
import { assert, near, passed } from './assert.mts';
import { until, settled } from './fake-device.mts';
import { localBridge, pageSocket } from './fake-net.mts';
import { FakeTek, serveFakeTek } from './tek-fake.mts';
import { TONES } from './tek-fake-rf.mts';
import { connect, disconnect, rfAutoLevel, rfData, rfReset, scopeData, setRun } from '../src/tek/io/index.ts';
import { preamble, unscaled } from '../src/tek/model.ts';
import {
  allBelow, captureSeconds, fmtRfHz, levelOf, pointNear, RF_ANSWERS, RF_INITIAL, RF_QUERY, rbwRange, refAt, rfCommands, rfCsv, rfOf, rfPeaks, rfSlack, rfTrace, rfWindow, sameTrace, stepRef, topLevel, zoomSpan, type TekRf,
} from '../src/tek/rf.ts';
import { patchTekChannel, useTek } from '../src/tek/store.ts';

const tek = useTek.getState;
const setRf = (p: Partial<TekRf>) => tek().patch('rf', p);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const on = (...ids: (keyof TekRf['on'])[]) => ({ NORM: false, AVE: false, MAXH: false, MINH: false, ...Object.fromEntries(ids.map((k) => [k, true])) });

// ---------------------------------------------------------------- settings
{
  assert.equal(RF_QUERY.split(';').length, RF_ANSWERS);
  // As the MDO3104 answered it (VERBose off).
  const r = rfOf('1;0;1;0;1.5E+9;3.0E+9;3.0E+6;AUTO;-15.0000;10.0000;0.0E+0;DBM;16'.split(';'));
  assert.deepEqual(r, { on: on('NORM', 'MAXH'), center: 1.5e9, span: 3e9, rbw: 3e6, rbwAuto: true, ref: -15, scale: 10, pos: 0, units: 'DBM', navg: 16 });
  assert.equal(rfOf([]).units, 'DBM', 'no answer: a unit that exists');
  const cmds = (p: Partial<TekRf>, from: Partial<TekRf> = {}) => rfCommands({ ...r, ...from }, { ...r, ...from, ...p });
  assert.deepEqual(cmds({}), []);
  assert.deepEqual(cmds({ on: on('NORM', 'AVE') }), ['SELect:RF_AVErage ON', 'SELect:RF_MAXHold OFF']);
  assert.deepEqual(cmds({ center: 1e8, span: 1e6 }), ['RF:SPAN 1000000', 'RF:FREQuency 100000000'], 'the span first: a centre near an end needs it');
  assert.deepEqual(cmds({ rbwAuto: false }), ['RF:RBW:MODe MANual'], 'manual, at the value it had');
  assert.deepEqual(cmds({ rbwAuto: false, rbw: 1e6 }), ['RF:RBW:MODe MANual', 'RF:RBW 1000000']);
  assert.deepEqual(cmds({ rbwAuto: true }, { rbwAuto: false }), ['RF:RBW:MODe AUTO']);
  assert.deepEqual(cmds({ units: 'DBUV', ref: -15 + 106.9897 }), ['RF:UNIts DBUV'], 'the scope converts its level');
  assert.deepEqual(cmds({ ref: -20, scale: 5, pos: -3, navg: 64 }), ['RF:REFLevel -20', 'RF:SCAle 5', 'RF:POSition -3', 'RF:RF_AVErage:NUMAVg 64']);

  // The windows: inside the input's range, no narrower than 1 kHz.
  assert.deepEqual(rfWindow(1e6, 1e8, 3e9), { span: 1e8, center: 5e7 }, 'not below 0 Hz');
  assert.deepEqual(rfWindow(5e9, 1e8, 3e9), { span: 1e8, center: 2.95e9 });
  assert.deepEqual(rfWindow(1e9, 1e10, 3e9), { span: 3e9, center: 1.5e9 });
  assert.deepEqual(rfWindow(1e9, 1, 3e9), { span: 1e3, center: 1e9 });
  // A wheel notch keeps the frequency under the pointer: a quarter in from the left before and after.
  const z = zoomSpan({ center: 1e9, span: 1e9 }, -1, 3e9, 7.5e8);
  assert.equal(z.span, 5e8);
  near((7.5e8 - (z.center - z.span / 2)) / z.span, 0.25, 1e-9, 'the pointer\'s place');
  assert.equal(zoomSpan({ center: 1.5e9, span: 3e9 }, 1, 3e9).span, 3e9, 'no wider than the input');
  assert.equal(zoomSpan({ center: 1e9, span: 1e3 }, -1, 3e9).span, 1e3);
  assert.deepEqual(rbwRange(3e9), { lo: 15e3, hi: 150e6 });
  assert.equal(rbwRange(1e5).lo, 30);
  // The reference level: 5 dB steps of dBm, whatever the units.
  assert.equal(stepRef({ ref: -15, units: 'DBM' }, 1), -10);
  assert.equal(stepRef({ ref: 20, units: 'DBM' }, 1), 20);
  assert.equal(refAt({ units: 'DBM' }, -33), -35);
  near(stepRef({ ref: 106.9897, units: 'DBUV' }, -1), 101.9897, 1e-6, '0 dBm in dBµV, a step down');
  assert.equal(topLevel({ ref: 0, pos: -3, scale: 10 }), 30, 'the reference level 3 divisions below the top');
  assert.deepEqual([1.5e9, 100.001234e6, 2500, 30, 0].map(fmtRfHz), ['1.5 GHz', '100.001234 MHz', '2.5 kHz', '30 Hz', '0 Hz']);
  // Narrow RBWs: slow captures, and longer waits for every answer while RF is shown.
  near(captureSeconds(100), 3, 1e-9, 's a capture at 100 Hz');
  assert.equal(rfSlack({ ...r, on: on() , rbw: 30 }), 0, 'none with the channels shown');
  assert.ok(rfSlack({ ...r, rbw: 30 }) >= 20_000 && rfSlack({ ...r, rbw: 3e6 }) < 1);
  // A channel's preamble before its first capture: YMULT 1 under a V/div of 100 mV (live), then the real one.
  const pre = (ymult: string) => preamble(`1;8;BIN;RI;MSB;"Ch1, DC coupling, 100.0mV/div, 400.0us/div, 10000 points, Sample mode";10000;Y;LINEA;"s";4.0E-7;-2.0E-3;0;"V";${ymult};0.0E+0;0.0E+0;TIM;ANALOG;0;0;0`.split(';'));
  assert.equal(unscaled(pre('1.0000')), true);
  assert.equal(unscaled(pre('4.0000E-3')), false);
  assert.equal(unscaled(pre('4.0272E-3')), false, 'a probe\'s odd gain, its V/div rounded in the name');
}

// ---------------------------------------------------------------- traces
{
  const raw = new Uint8Array(3 * 4 + 1), view = new DataView(raw.buffer, 1); // off a 4-byte boundary, as in an answer
  [1e-3, 1e-6, 1e-9].forEach((w, i) => view.setFloat32(4 * i, w));
  const tr = rfTrace(raw.subarray(1), 100, 20);
  assert.deepEqual([tr.f0, tr.df, tr.watts.length], [90, 10, 3], 'the first point the start, the last the stop');
  near(levelOf(tr.watts[0], 'DBM'), 0, 1e-4, '1 mW');
  near(levelOf(tr.watts[1], 'DBUV'), 76.99, 0.01, '−30 dBm in dBµV');
  assert.equal(sameTrace(tr, { ...tr, watts: tr.watts.slice() }), true);
  assert.equal(sameTrace(tr, { ...tr, watts: tr.watts.map((x) => x * 2) }), false);
  assert.equal(rfCsv({ NORM: tr, MAXH: tr }, 'DBM'), 'Frequency (Hz),RF_NORMAL (dBm),RF_MAXHOLD (dBm)\n90,0.00,0.00\n100,-30.00,-30.00\n110,-60.00,-60.00\n');
  assert.equal(rfCsv({}, 'DBM'), null);

  const at = (p: Partial<TekRf>) => allBelow(tr, { ...RF_INITIAL, ...p }); // the trace's top: 0 dBm
  assert.deepEqual([at({}), at({ pos: -12 }), at({ ref: 20, scale: 1 }), at({ ref: 20, scale: 2 })], [false, true, true, false], 'below the plot, or not');

  // Peaks: noise with two tones, a shoulder of the first (a 3 dB dip: not one of its own), and the leak at 0 Hz.
  const dbm = Array.from({ length: 751 }, (_, i) => -80 + 6 * Math.sin(i * 1.7) * Math.cos(i * 0.9));
  dbm[0] = -20; dbm[1] = -25; dbm[2] = -45;
  dbm[199] = -40; dbm[200] = -30; dbm[201] = -33; dbm[202] = -31; dbm[203] = -50;
  dbm[600] = -55;
  const t2 = { watts: Float32Array.from(dbm, (l) => 10 ** (l / 10 - 3)), f0: 0, df: 1e6 };
  assert.deepEqual(rfPeaks(t2, 1e6).map((p) => p.hz), [200e6, 600e6]);
  assert.deepEqual(rfPeaks(t2, 1e6, 1).map((p) => p.hz), [200e6]);
  dbm[750] = -35; // the last point, still rising
  assert.deepEqual(rfPeaks({ ...t2, watts: Float32Array.from(dbm, (l) => 10 ** (l / 10 - 3)) }, 1e6).map((p) => p.hz), [200e6, 750e6, 600e6]);
  assert.equal(pointNear(t2, 197e6, 5e6)!.hz, 200e6, 'the highest point within reach');
  assert.equal(pointNear(t2, 197.4e6, 0)!.hz, 197e6, 'the nearest point');
  assert.equal(pointNear(t2, -5e6, 1e6), null);
  // Noise alone: no peaks (as the scope's 751 points: the largest of a few exponentials each).
  let seed = 1;
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  for (let k = 0; k < 50; k++) assert.equal(rfPeaks({ ...t2, watts: Float32Array.from(dbm, () => -Math.log(rnd()) * 1e-10) }, 1e6).length, 0, `noise ${k}`);
}

// ---------------------------------------------------------------- end to end: bridge → simulator, over either link
const fake = new FakeTek();
fake.curveMs = 5;
const device = await serveFakeTek(fake, 0, '127.0.0.1', 0);
const { http, bridge } = await localBridge(device.rpcbindPort, { '/tek': device.port });
globalThis.WebSocket = pageSocket(bridge);
const peaks = () => (rfData.traces.NORM ? rfPeaks(rfData.traces.NORM, tek().rf.rbw).map((p) => Math.round(p.hz / 1e6)) : []);
const no2244 = () => assert.ok(!fake.events.some(([k]) => k === 2244 || k === 410), JSON.stringify(fake.events));

for (const net of ['vxi11', 'socket'] as const) {
  await connect({ via: 'net', host: '127.0.0.1', bridge, net });
  assert.equal(tek().link, 'connected', tek().error ?? '');
  assert.equal(tek().info!.rf, 3e9);
  assert.equal(tek().tab, 'scope');
  patchTekChannel(1, { on: true });
  tek().patch('scope', { dig: { ...tek().scope.dig, on: tek().scope.dig.on.map((_, k) => k === 3) } });
  await until(() => fake.ch[1].on && fake.dig.on[3] && scopeData.traces.length === 2, 'CH1, CH2 and D3 shown');

  // Its page: the RF input in the channels' place, read from its first own capture.
  tek().set({ tab: 'spectrum' });
  await until(() => fake.rf.on.NORM && !!rfData.traces.NORM, 'a spectrum');
  assert.deepEqual(fake.ch.map((c) => c.on), [false, false, false, false]);
  assert.equal(tek().tab, 'spectrum', 'the page stays');
  await until(() => peaks().length === 3, 'the tones found (the one at 200 MHz is within 15 dB of the noise at 3 MHz of RBW)');
  assert.deepEqual(peaks(), [100, 1000, 2400], 'highest first');
  const top = rfPeaks(rfData.traces.NORM!, 3e6)[0];
  near(levelOf(top.watts, 'DBM'), TONES[0][1], 0.5, 'the strongest one\'s level');
  const seq = tek().rfSeq;
  await until(() => tek().rfSeq >= seq + 3, 'new spectra');
  no2244();

  setRf(rfWindow(200e6, 400e6, 3e9));
  await until(() => peaks().length === 2 && peaks()[1] === 200, 'less noise at 400 kHz: the weak one too');
  // A narrower span: every trace shown is at the frequencies it was captured at, never the old data relabelled.
  const wrong: string[] = [];
  const watch = useTek.subscribe(() => {
    const tr = rfData.traces.NORM;
    if (!tr) return;
    const p = rfPeaks(tr, tr.df)[0];
    if (p && Math.abs(p.hz - 100e6) > 2 * tr.df) wrong.push(`${tr.f0} ${tr.df}: ${p.hz}`);
  });
  setRf(rfWindow(100e6, 20e6, 3e9));
  await until(() => fake.rf.span === 20e6 && Math.abs(rfData.traces.NORM!.df - 20e6 / 750) < 1, 'the new span\'s spectrum');
  assert.equal(tek().rf.rbw, 20e3, 'the RBW follows the span');
  setRf(rfWindow(100e6, 2e6, 3e9));
  await until(() => Math.abs(rfData.traces.NORM!.df - 2e6 / 750) < 1, 'and again');
  assert.deepEqual(wrong, []);

  // A slow capture (0.6 s at 500 Hz) is left to end: a CURVe? would start it over, and none would ever come.
  setRf(rfWindow(100e6, 500e3, 3e9));
  await until(() => Math.abs(rfData.traces.NORM!.df - 500e3 / 750) < 1, 'a slow spectrum', 4000);
  const { curves } = fake.rf, slow = tek().rfSeq;
  await until(() => tek().rfSeq >= slow + 2, 'and the next ones', 4000);
  assert.ok(fake.rf.curves - curves <= 3, `a read a capture (${fake.rf.curves - curves})`);
  setRf(rfWindow(100e6, 2e6, 3e9));
  await until(() => Math.abs(rfData.traces.NORM!.df - 2e6 / 750) < 1, 'fast again');

  // Stopped: a change keeps the last spectrum at its own frequencies; Single then makes one capture of the new.
  setRun('STOP');
  await until(() => !fake.acq.on && tek().scope.run === 'STOP', 'stopped');
  await settled(() => tek().rfSeq, 'no spectra while stopped');
  setRf(rfWindow(100e6, 50e6, 3e9));
  await until(() => fake.rf.span === 50e6 && tek().rf.rbw === 50e3, 'the span changed while stopped');
  await sleep(500);
  near(rfData.traces.NORM!.df, 2e6 / 750, 1, 'the capture before it stays');
  assert.deepEqual(wrong, []);
  setRun('RUN');
  await until(() => Math.abs(rfData.traces.NORM!.df - 50e6 / 750) < 1, 'running again: the new span');
  watch();

  // The traces: a hold beside Normal, one turned off no longer asked for, the scope's averages, Reset, Auto level.
  setRf({ on: on('NORM', 'MAXH', 'AVE') });
  await until(() => !!rfData.traces.MAXH && !!rfData.traces.AVE, 'three traces');
  await until(() => rfData.averaged === 16, 'the average counts up');
  assert.ok(rfData.traces.MAXH!.watts.reduce((a, b) => a + b, 0) > rfData.traces.AVE!.watts.reduce((a, b) => a + b, 0), 'max hold over the average');
  setRf({ on: on('AVE') });
  await until(() => !rfData.traces.NORM && !rfData.traces.MAXH && !!rfData.traces.AVE, 'the average alone');
  setRf({ on: on('NORM') });
  await until(() => !!rfData.traces.NORM && !rfData.traces.AVE, 'Normal alone');
  no2244();
  setRf({ rbwAuto: false });
  await until(() => !fake.rf.auto && !tek().rf.rbwAuto, 'manual, the value unchanged');
  await sleep(1200);
  assert.equal(tek().rf.rbwAuto, false, 'and it stays so');
  setRf({ rbwAuto: true });
  await until(() => fake.rf.auto, 'auto again');
  const { resets, autos } = fake.rf;
  rfReset();
  rfAutoLevel();
  await until(() => fake.rf.resets === resets + 1 && fake.rf.autos === autos + 1 && tek().rf.ref === -15, 'Reset and Auto level, its level read back');
  setRf({ ref: -40 });
  await until(() => rfData.clipping, 'too strong for the reference level');
  setRf({ units: 'DBMV', ref: -40 + 46.9897 });
  await until(() => fake.rf.units === 'DBMV', 'the units');
  near(fake.rf.ref, -40, 1e-6, 'the level is the same one');
  setRf({ units: 'DBM', ref: -40 });
  await until(() => fake.rf.units === 'DBM' && tek().rf.ref === -40, 'dBm again');
  setRf({ ref: 0 });
  await until(() => !rfData.clipping, 'back in range');

  // Changed at the scope: a span, then a channel's button (the RF traces go off): the scope's page comes.
  fake.rf.span = 1e9; fake.rf.center = 1e9;
  await until(() => tek().rf.span === 1e9, 'a front-panel span');
  fake.press = () => { fake.rf.off(); fake.ch[0].on = true; };
  await until(() => tek().tab === 'scope', 'a channel turned on at the scope: its page');
  await until(() => scopeData.traces.length === 1, 'its capture');
  fake.press = () => { fake.ch[0].on = false; fake.rf.on.NORM = true; };
  await until(() => tek().tab === 'spectrum' && !!rfData.traces.NORM, 'its RF button: the spectrum\'s page');
  assert.equal(tek().link, 'connected');
  no2244();

  // Back to the scope: the channels it last showed (CH1 alone, turned on at the scope).
  tek().set({ tab: 'scope' });
  await until(() => fake.ch[0].on && !fake.rf.shown() && tek().scope.ch[0].on, 'CH1');
  assert.deepEqual([fake.ch[1].on, fake.dig.on[3]], [false, false], 'not those of the time before');
  patchTekChannel(0, { on: false });
  patchTekChannel(1, { on: true });
  tek().patch('scope', { dig: { ...tek().scope.dig, on: tek().scope.dig.on.map((_, k) => k === 5) } });
  await until(() => !fake.ch[0].on && fake.ch[1].on && fake.dig.on[5], 'CH2 and D5');
  tek().set({ tab: 'spectrum' });
  await until(() => fake.rf.on.NORM && !fake.ch[1].on, 'the spectrum');
  tek().set({ tab: 'scope' });
  await until(() => fake.ch[1].on && fake.dig.on[5], 'CH2 and D5 again');
  assert.equal(fake.ch[0].on, false);
  const frames = tek().frameSeq;
  await until(() => tek().frameSeq > frames && scopeData.traces.length === 1, 'captures');
  near(Math.max(...scopeData.traces[0].frame.volts), 0.5, 0.05, 'CH2 at its own scale, no capture without one drawn');

  // Quickly there and back: the page last picked wins. The generator's and meter's pages leave the mode as it is.
  tek().set({ tab: 'spectrum' });
  tek().set({ tab: 'scope' });
  tek().set({ tab: 'spectrum' });
  await until(() => fake.rf.on.NORM && tek().rf.on.NORM, 'the last pick');
  tek().set({ tab: 'afg' });
  await sleep(300);
  assert.equal(fake.rf.shown(), true);
  tek().set({ tab: 'scope' });
  await until(() => fake.ch[1].on, 'and the scope from there');
  // Stopped while the RF input was shown: no capture of a channel yet, so nothing is drawn as one.
  tek().set({ tab: 'spectrum' });
  await until(() => fake.rf.on.NORM && !!rfData.traces.NORM, 'the spectrum once more');
  setRun('STOP');
  await until(() => !fake.acq.on, 'stopped');
  tek().set({ tab: 'scope' });
  await until(() => fake.ch[1].on, 'CH2 on, never captured');
  await sleep(400);
  assert.ok(scopeData.traces.every((x) => Math.max(...x.frame.volts) < 1), 'no made-up volts');
  setRun('RUN');
  await until(() => scopeData.traces.length === 1 && Math.abs(Math.max(...scopeData.traces[0].frame.volts) - 0.5) < 0.05, 'running: CH2');
  no2244();
  assert.equal(tek().error, null);

  // A channel's button pressed between the pass's two queries: the second stays unanswered (event 2244); a link that can
  // clear the scope goes on.
  if (net === 'vxi11') {
    tek().set({ tab: 'spectrum' });
    await until(() => !!rfData.traces.NORM, 'a spectrum before it');
    fake.rf.asked = () => { fake.rf.off(); fake.ch[1].on = true; };
    await until(() => tek().tab === 'scope' && tek().scope.ch[1].on, 'the scope\'s page all the same', 4000);
    assert.equal(tek().link, 'connected');
    fake.events.length = 0;
    tek().set({ error: null });
  }

  // Connected while it shows the RF input: that page first.
  tek().set({ tab: 'spectrum' });
  await until(() => fake.rf.on.NORM && tek().rf.on.NORM, 'left on the spectrum');
  disconnect();
  await until(() => tek().link === 'disconnected', 'closed');
  await connect({ via: 'net', host: '127.0.0.1', bridge, net });
  assert.equal(tek().tab, 'spectrum');
  await until(() => !!rfData.traces.NORM, 'its spectrum at once');
  tek().set({ tab: 'scope' });
  await until(() => fake.ch[0].on, 'the channels it had are not known: CH1');
  fake.rf = Object.assign(fake.rf, { span: 3e9, center: 1.5e9, auto: true, ref: 0 });
  patchTekChannel(1, { on: false });
  await until(() => !fake.ch[1].on, 'as at first');
  disconnect();
  await until(() => tek().link === 'disconnected', 'closed');
}

// A scope without the RF input (an MSO4000B): not asked about it, no page.
{
  fake.model = 'MSO4104B';
  fake.events.length = 0;
  await connect({ via: 'net', host: '127.0.0.1', bridge, net: 'vxi11' });
  assert.equal(tek().link, 'connected', tek().error ?? '');
  assert.equal(tek().info!.rf, 0);
  assert.deepEqual(tek().rf, RF_INITIAL);
  await until(() => tek().frameSeq >= 2, 'captures');
  assert.ok(!fake.events.some(([k]) => k === 113), JSON.stringify(fake.events));
  disconnect();
  await until(() => tek().link === 'disconnected', 'closed');
}

await device.close();
http.close();
passed('tek-rf');
process.exit(0);
