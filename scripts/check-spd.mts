// Self-check for the Siglent SPD3303X side (src/spd): the status word, the commands an edit makes and their order, then the
// panel's I/O end to end through the real bridge (scripts/vb-bridge.mjs, path /spd) to the simulator (scripts/spd-fake.mts).
// Run: `npm run check`.
import { assert, passed } from './assert.mts';
import { until } from './fake-device.mts';
import { localBridge, pageSocket } from './fake-net.mts';
import { FakeSpd, serveFakeSpd } from './spd-fake.mts';
import { hello } from './vb-bridge.mjs';
import { decimals, setupCommands, statusOf, stepOf, together } from '../src/spd/model.ts';
import { allOff, clearTrend, connect, csvRows, disconnect, setCh3, trend } from '../src/spd/io/index.ts';
import { patchOut, patchStep, patchTimer, SPD_INITIAL, useSpd } from '../src/spd/store.ts';

// ---------------------------------------------------------------- the model
{
  const off = { mode: 'ind', cc: [false, false], on: [false, false], timer: [false, false] };
  assert.deepEqual(statusOf('0x4'), off);
  assert.deepEqual([statusOf('0xc').mode, statusOf('0x8').mode], ['ser', 'par'], 'live: series 0xc, parallel 0x8');
  assert.deepEqual(statusOf('0x0194'), { mode: 'ind', cc: [false, false], on: [true, false], timer: [false, true] }, 'the display\'s bit left out');
  assert.deepEqual(statusOf('0x36').cc, [false, true]);
  assert.throws(() => statusOf('12.00'), /status/);
  assert.throws(() => statusOf('0x0'), /status/, 'no mode');
  assert.deepEqual(stepOf('3.46,0.13,2,'), { v: 3.46, i: 0.13, t: 2 });
  assert.throws(() => stepOf('nonsense'), /step/);
  assert.deepEqual([decimals('SPD3303X-E'), decimals('SPD3303X')], [2, 3]);
  assert.deepEqual([together('ind', { v: 5, i: 1 }), together('ser', { v: 5, i: 1 }), together('par', { v: 5, i: 1 })], [null, { v: 10, i: 1 }, { v: 5, i: 2 }]);

  const a = SPD_INITIAL.setup, out = (v: number, i: number, on: boolean) => ({ v, i, on });
  const lit = { ...a, out: [out(5, 1, true), out(3, 0.5, true)] };
  assert.deepEqual(setupCommands(a, a, 2), []);
  assert.deepEqual(setupCommands(a, lit, 2), ['CH1:VOLT 5.00', 'CH1:CURR 1.00', 'CH2:VOLT 3.00', 'CH2:CURR 0.50', 'OUTP CH1,ON', 'OUTP CH2,ON'], 'on only once its levels are set');
  assert.deepEqual(setupCommands(lit, { ...lit, out: [out(30, 3, false), lit.out[1]] }, 3), ['OUTP CH1,OFF', 'CH1:VOLT 30.000', 'CH1:CURR 3.000'], 'off before new levels');
  assert.deepEqual(setupCommands(a, { ...a, mode: 'ser', out: [out(5, 1, false), out(9, 2, false)] }, 2), ['OUTP:TRACK 1', 'CH1:VOLT 5.00', 'CH1:CURR 1.00'], 'CH2 follows: nothing sent for it');
  const both = { ...lit, mode: 'par' };
  assert.deepEqual(setupCommands(both, { ...both, out: both.out.map((o) => ({ ...o, on: false })) }, 2), ['OUTP CH1,OFF'], 'CH1 switches both');
  const steps = a.timer[1].steps.map((s, n) => (n === 2 ? { v: 1.5, i: 0.1, t: 30 } : s));
  assert.deepEqual(setupCommands(a, { ...a, timer: [a.timer[0], { on: true, steps }] }, 2), ['TIME:SET CH2,3,1.50,0.10,30', 'TIME CH2,ON']);
  assert.deepEqual([JSON.parse(hello()).spd, JSON.parse(hello(['sdm'])).spd], [5025, undefined], 'the bridge says it relays to supplies');
}

// ---------------------------------------------------------------- end to end: panel → bridge → simulator
{
  const fake = new FakeSpd();
  fake.errors.push('-113,Undefined header,OLD?');
  const device = await serveFakeSpd(fake, 0);
  const { http, bridge } = await localBridge(undefined, { '/spd': device.port });
  globalThis.WebSocket = pageSocket(bridge);
  const s = () => useSpd.getState();
  const commands = () => fake.got.filter((u) => !u.endsWith('?') && !u.includes('? '));

  await connect({ host: '127.0.0.1', bridge });
  assert.equal(s().link, 'connected', s().error ?? '');
  assert.deepEqual([s().info?.model, s().info?.serial, s().info?.fw], ['SPD3303X-E', 'SPD3XIDX5R2568', '1.01.01.02.07R2']);
  assert.deepEqual(s().setup.out, [{ v: 12, i: 2.1, on: false }, { v: 7.5, i: 1.5, on: false }], 'its settings read');
  await until(() => fake.got.filter((u) => u.startsWith('SYST:STAT')).length > 4, 'watched');
  assert.deepEqual(commands(), [], 'connecting and watching send no command');
  assert.equal(s().error, null, 'an error from before is not the panel\'s');
  assert.deepEqual([s().read, s().count], [[null, null], 0], 'off: nothing measured or recorded');

  // A level, then on: in that order, and measured.
  patchOut(0, { v: 5, i: 1 });
  patchOut(0, { on: true });
  await until(() => s().read[0]?.v === 5, 'on at 5 V');
  assert.deepEqual(commands(), ['CH1:VOLT 5.00', 'CH1:CURR 1.00', 'OUTP CH1,ON']);
  assert.deepEqual([s().read[0], s().read[1]], [{ v: 5, i: 0.5, cc: false }, null]);
  assert.ok(trend.v[0].v(0) !== 12, 'the old readings of the first second are not recorded');
  patchOut(0, { i: 0.2 });
  await until(() => s().read[0]?.cc === true, 'held at the limit');
  assert.deepEqual(s().read[0], { v: 2, i: 0.2, cc: true });
  await until(() => s().count >= 3, 'recorded');
  assert.ok(Number.isNaN(trend.v[1].v(0)), 'CH2 off: no line');
  assert.match(csvRows()[1], /Z,5\.000,0\.500,2\.500,,,$/);

  // Changed at the supply.
  fake.out[1].on = true;
  await until(() => s().setup.out[1].on && s().read[1]?.v === 7.5, 'CH2 turned on at the supply');
  fake.out[0].v = 3;
  await until(() => s().setup.out[0].v === 3, 'a level set at the supply');
  const n = commands().length;
  await new Promise((r) => setTimeout(r, 300));
  assert.equal(commands().length, n, 'read, not sent back');

  // All off, right after an edit that turns an output on, waiting or just gone out: off is the last word.
  await setCh3(true);
  await until(() => fake.ch3, 'CH3 on');
  assert.equal(s().ch3, true, 'as last switched here');
  patchOut(1, { on: false });
  await until(() => !fake.out[1].on, 'CH2 off');
  for (const [ms, v] of [[0, 1], [61, 2], [66, 3], [75, 4]]) {
    patchOut(1, { v, i: 0.5, on: true });
    if (ms) await new Promise((r) => setTimeout(r, ms));
    await allOff();
    await until(() => fake.out[1].v === v && !s().setup.out[1].on && s().read.every((r) => r === null), 'everything off');
    await new Promise((r) => setTimeout(r, 150));
    assert.ok(!fake.out[0].on && !fake.out[1].on && !fake.ch3 && s().ch3 === false, `all off after ${ms} ms`);
  }
  const rows = s().count;
  await new Promise((r) => setTimeout(r, 600));
  assert.ok(s().count <= rows + 1, 'off: a gap, not rows');
  clearTrend();
  assert.deepEqual([s().count, trend.v[0].length], [0, 0]);

  // Series: CH2 follows, and keeps CH1's settings after.
  s().patch({ mode: 'ser' });
  await until(() => fake.mode === 1 && s().setup.out[1].v === s().setup.out[0].v, 'series');
  patchOut(0, { v: 6 });
  await until(() => fake.out[1].v === 6 && s().setup.out[1].v === 6, 'both');
  patchOut(0, { on: true });
  await until(() => s().setup.out[1].on && s().read[1]?.v === 6, 'CH1 turns both on');
  await allOff();
  await until(() => !s().setup.out[0].on && !s().setup.out[1].on, 'both off');
  await new Promise((r) => setTimeout(r, 300));
  assert.deepEqual([s().error, fake.errors.length], [null, 0], 'CH2\'s refused switch is not told');
  s().patch({ mode: 'ind' });
  await until(() => fake.mode === 0, 'independent');
  assert.equal(s().setup.out[1].v, 6);

  // The timer's table, and what the supply makes of it.
  patchStep(0, 1, { v: 3.3, i: 0.25, t: 20 });
  await until(() => fake.timer[0].steps[1].t === 20, 'a step sent');
  assert.deepEqual(fake.timer[0].steps[1], { v: 3.3, i: 0.25, t: 20 });
  patchTimer(0, { on: true });
  await until(() => fake.timer[0].on && s().setup.out[0].on && s().setup.out[0].v === 3.3, 'started: the output on, the step its settings');
  patchTimer(0, { on: false });
  await until(() => !s().setup.out[0].on, 'Stop turns the output off');
  patchStep(0, 1, { t: 1 });
  await until(() => fake.timer[0].steps[1].t === 1, 'a shorter step');
  patchTimer(0, { on: true });
  await until(() => fake.timer[0].on, 'started again');
  await until(() => !s().setup.timer[0].on && !s().setup.out[0].on, 'its end seen, the output off');
  assert.equal(s().setup.out[0].v, 3.3, 'the last step stays');
  fake.timer[1].steps[4].v = 9;
  await until(() => s().setup.timer[1].steps[4].v === 9, 'a step set at the supply', 9000);

  // A value the supply ignores comes back as the supply has it; a refused command is told.
  patchOut(0, { v: 40 });
  await until(() => s().setup.out[0].v === 3.3, 'its own value back');
  fake.errors.push('-108,Parameter not allowed,');
  patchOut(0, { v: 7 });
  await until(() => /Parameter not allowed/.test(s().error ?? ''), 'its error shown');

  // Disconnect changes nothing at the supply.
  patchOut(0, { on: true });
  await until(() => fake.out[0].on, 'on');
  await until(() => s().read[0] !== null, 'read');
  const before = commands().length;
  disconnect();
  await new Promise((r) => setTimeout(r, 200));
  assert.deepEqual([commands().length, fake.out[0].on, s().link], [before, true, 'disconnected']);

  // Another instrument at that address.
  fake.idn = 'Siglent Technologies,SDM3055,X,1';
  await connect({ host: '127.0.0.1', bridge });
  assert.match(s().error ?? '', /not a Siglent SPD3303X/);
  assert.equal(s().link, 'disconnected');
  assert.equal(commands().length, before, 'nothing sent to it');
  await device.close();
  await new Promise<void>((ok) => http.close(() => ok()));
}

passed('SPD3303X');
