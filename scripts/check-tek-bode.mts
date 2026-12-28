// Self-check for the Tektronix Bode sweep (src/tek/io/bode.ts over src/bodeSweep.ts), end to end through the real
// bridge to the simulator (its CH2 the AFG through an RC low-pass, CH4 the AFG): gain and phase against the circuit's,
// ranging, the page and the settings held, Stop, Disconnect and a lost link mid-sweep. Run: `npm run check`.
import { assert, near, passed } from './assert.mts';
import { until, settled } from './fake-device.mts';
import { localBridge, pageSocket } from './fake-net.mts';
import { FakeTek, serveFakeTek } from './tek-fake.mts';
import { bodeRange } from '../src/bodeSweep.ts';
import { TekConn } from '../src/tek/io/conn.ts';
import { bodeKept, connect, disconnect, setTab, tekBodeStop, tekBodeSweep } from '../src/tek/io/index.ts';
import { bodeTdiv, tekBodeEta, vdivs } from '../src/tek/model.ts';
import { patchTekChannel, patchTekLevel, useTek } from '../src/tek/store.ts';

const stored: Record<string, string> = {};
Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: { getItem: (k: string) => stored[k] ?? null, setItem: (k: string, v: string) => { stored[k] = v; }, removeItem: (k: string) => { delete stored[k]; } } });
const tek = useTek.getState;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

// Four periods or more, on the scope's steps; the ranging on its V/div with a probe.
assert.deepEqual([1, 10, 1e3, 50e6].map(bodeTdiv), [0.4, 0.04, 4e-4, 1e-8]);
for (let f = 1; f < 5e7; f *= 1.37) { const n = 10 * bodeTdiv(f) * f; assert.ok(n >= 3.99 && n <= 10.01, `${n} periods at ${f} Hz`); }
near(tekBodeEta([1000]), 0.05 + 0.37 + 1.2 * 4e-3, 1e-9, 's a point at 1 kHz');
assert.deepEqual([bodeRange(vdivs(0.1), 10, 0.5, false), bodeRange(vdivs(0.1), 100, 400, true)], [0.2, null]);

const FC = 10e3;
const fake = new FakeTek();
fake.curveMs = 2;
fake.dutFc = FC;
const device = await serveFakeTek(fake, 0, '127.0.0.1', 0);
const { http, bridge } = await localBridge(device.rpcbindPort, { '/tek': device.port });
globalThis.WebSocket = pageSocket(bridge);
const open = async (net: 'vxi11' | 'socket') => { await connect({ via: 'net', host: '127.0.0.1', bridge, net }); assert.equal(tek().link, 'connected', tek().error ?? ''); };
const setBode = (p: Partial<ReturnType<typeof tek>['bode']>) => tek().set({ bode: { ...tek().bode, ...p } });

// Settings unlike the sweep's, each put back after it.
fake.afg = Object.assign(fake.afg, { fn: 'SQUARE', freq: 2500, amp: 2, offset: 0, noise: true, noisePct: 5 });
fake.trig.levels = [1.2, 0, 0, 0.7];
fake.trig.uppers = [1.2, 0.8, 0.8, 0.8];
fake.ch[2].on = true;
fake.ch[1].bw = 20e6;
const device0 = () => JSON.stringify([fake.ch, fake.horiz, fake.afg, fake.trig.word, fake.trig.levels, fake.trig.uppers, fake.trig.src, fake.acq.stopAfter, fake.acq.on, fake.acq.mode, fake.dvm]);

for (const net of ['vxi11', 'socket'] as const) {
  await open(net);
  await until(() => tek().frameSeq >= 2, 'captures');
  Object.assign(fake.dvm, { mode: 'DC', src: 3, auto: false });
  await until(() => tek().dvm.mode === 'DC' && tek().dvm.src === 3, 'the DVM set at the scope, read');
  const before = device0(), { scope, afg } = tek();
  const asBefore = (what: string) => {
    assert.equal(device0(), before, `${what}: the scope and the AFG as before`);
    assert.deepEqual([tek().scope, tek().afg], [scope, afg], `${what}: the panel's settings too`);
    assert.equal(fake.afg.on, false, `${what}: the output off`);
  };
  setTab('bode');
  setBode({ inp: 3, out: 1, start: 1000, stop: 100_000, custom: false, ppd: 5 });
  const run = tekBodeSweep(), twice = tekBodeSweep();
  await until(() => tek().bode.points.length > 0, 'the first point');
  assert.ok(fake.afg.on, 'the output on');
  assert.deepEqual([fake.ch.map((c) => c.on), fake.ch[1].bw, fake.ch[1].coupling, fake.acq.mode, fake.trig.src, fake.trig.mode, fake.afg.fn, fake.afg.noise], [[false, true, false, true], 1e9, 'AC', 'HIRES', 'LINE', 'NORMAL', 'SINE', false]);
  setTab('scope');
  assert.equal(tek().tab, 'bode', 'the page stays while the sweep runs');
  assert.deepEqual([tek().scope, tek().afg], [scope, afg], 'and the panel\'s settings');
  await Promise.all([run, twice]);
  assert.equal(tek().error, null);
  const pts = tek().bode.points;
  assert.equal(pts.length, 11, '1 kHz to 100 kHz at 5 a decade');
  for (const p of pts) {
    const x = p.f / FC;
    near(p.db, -10 * Math.log10(1 + x * x), 0.05, `gain at ${p.f} Hz`);
    near(p.ph, (-Math.atan(x) * 180) / Math.PI, 0.5, `phase at ${p.f} Hz`);
  }
  asBefore('after a sweep');
  assert.deepEqual(tek().bode.ran, { start: 1000, stop: 100_000, n: 11, ppd: 5, chans: [3, 1] });
  assert.deepEqual([tek().bodeSaved.last.points?.pts, !!stored['openosc-panel-tek-bode'], stored['openosc-panel-vb-bode']], [pts, true, undefined], 'kept, under its own key');

  // Stop ends within the point, also in a long record; the rest goes back.
  setBode({ start: 1, stop: 100 });
  const slow = tekBodeSweep();
  await sleep(700);
  const t0 = performance.now();
  tekBodeStop();
  await slow;
  assert.ok(performance.now() - t0 < 3000, `${performance.now() - t0} ms to stop at 1 Hz`);
  asBefore('after a Stop');

  // The same channel twice: refused, nothing turned on.
  setBode({ inp: 1, out: 1 });
  await tekBodeSweep();
  assert.match(tek().error ?? '', /must be different/);
  asBefore('refused');
  tek().set({ error: null });
  setBode({ inp: 3, out: 1, start: 1000, stop: 100_000 });

  // Without an AC line to trigger on: forced, and the same result.
  fake.lineUp = false;
  const forces = fake.forces;
  setBode({ start: 9000, stop: 11_000, custom: true, count: 2 });
  await tekBodeSweep();
  assert.ok(fake.forces > forces && tek().bode.points.length === 2, 'forced');
  near(tek().bode.points[0].db, -10 * Math.log10(1 + (tek().bode.points[0].f / FC) ** 2), 0.05, 'the same gain');
  fake.lineUp = true;
  asBefore('after the forced one');

  // A scope left stopped is stopped after it, its stop function as it was.
  tek().patch('scope', { run: 'STOP' });
  await until(() => !fake.acq.on, 'stopped');
  await tekBodeSweep();
  assert.deepEqual([fake.acq.on, fake.acq.stopAfter, tek().scope.run], [false, 'RUNSTOP', 'STOP']);
  tek().patch('scope', { run: 'RUN' });
  await until(() => fake.acq.on, 'running');

  // An edit just before the sweep goes out first, and is what is put back.
  patchTekChannel(0, { scale: 2 });
  patchTekLevel('levels', 0, 0.9);
  await tekBodeSweep();
  assert.deepEqual([fake.ch[0].scale, fake.trig.levels[0], tek().scope.ch[0].scale], [2, 0.9, 2]);
  patchTekChannel(0, { scale: 1 });
  patchTekLevel('levels', 0, 1.2);
  await until(() => fake.trig.levels[0] === 1.2 && fake.ch[0].scale === 1, 'as at first');

  // An output that was on stays on, at its own settings.
  tek().patch('afg', { out: true });
  await until(() => fake.afg.on, 'on');
  await tekBodeSweep();
  assert.deepEqual([fake.afg.on, fake.afg.fn, fake.afg.freq, fake.afg.noise], [true, 'SQUARE', 2500, true]);
  tek().patch('afg', { out: false });
  await until(() => !fake.afg.on, 'off');

  // Back on the scope's page: captures again. Then Disconnect mid-sweep: everything is put back before the link closes.
  setTab('scope');
  const seq = tek().frameSeq;
  await until(() => tek().frameSeq > seq + 1, 'captures after a sweep');
  assert.ok(!fake.events.some(([k]) => k === 2244 || k === 410 || k === 113 || k === 221), JSON.stringify(fake.events));
  const last = await settled(device0, 'the settings after the sweep');
  setTab('bode');
  setBode({ start: 1000, stop: 100_000, custom: false, ppd: 20 });
  void tekBodeSweep();
  await until(() => tek().bode.points.length >= 2, 'two points');
  disconnect();
  await until(() => tek().link === 'disconnected', 'disconnected');
  assert.equal(device0(), last, 'Disconnect: the output off and the settings back first');
  await sleep(200);
}

// From the Spectrum page, whose traces turn the channels off: the sweep's channels answer, the traces come back after.
await open('vxi11');
setTab('spectrum');
await until(() => Object.values(tek().rf.on).some(Boolean) && fake.rf.shown() && !fake.ch.some((c) => c.on), 'the spectrum');
await sleep(300);
setTab('bode');
setBode({ inp: 3, out: 1, start: 9000, stop: 11_000, custom: true, count: 2 });
await tekBodeSweep();
assert.equal(tek().bode.points.length, 2, tek().error ?? 'both points');
near(tek().bode.points[0].db, -10 * Math.log10(1 + (tek().bode.points[0].f / FC) ** 2), 0.05, 'their gain');
assert.deepEqual([fake.rf.shown(), fake.ch.map((c) => c.on), fake.afg.on], [true, [false, false, false, false], false], 'the spectrum as before');
setTab('scope');
await until(() => fake.ch[0].on && !fake.rf.shown(), 'and the channels on the scope page');
disconnect();
await until(() => tek().link === 'disconnected', 'closed');
await sleep(200);

// A command that can't be sent is a lost link at once (as a query), not when the socket's close event comes.
{
  let why = '';
  const c = new TekConn({ via: 'net', name: 'closing', send: () => Promise.reject(new Error('link closed')), recv: () => new Promise(() => {}), close() {}, onClose: null });
  c.onClose = (w) => { why = w; };
  await assert.rejects(c.write('ACQuire:STATE ON'), /link closed/);
  assert.deepEqual([c.closed, why], [true, 'link closed'], 'a failed command: the link is lost');
}

// The link lost mid-sweep: what was swept is kept, and the page says the output may still be on.
await open('socket');
setTab('bode');
setBode({ inp: 3, out: 1, start: 1000, stop: 100_000, ppd: 20 });
const lost = tekBodeSweep();
await until(() => tek().bode.points.length >= 3, 'three points');
await device.close();
await lost;
await until(() => tek().link === 'disconnected', 'the link lost');
assert.match(tek().error ?? '', /generator's output may still be on/);
assert.ok((tek().bodeSaved.last.points?.pts.length ?? 0) >= 3, 'kept');
tek().set({ bode: { ...tek().bode, points: [] } });
bodeKept.restore('points');
assert.ok(tek().bode.points.length >= 3, 'and restorable');
http.close();
passed('tek-bode');
process.exit(0);
