// Self-check for the Siglent SDS1000X-E's trigger types and acquisition modes (src/sds/trig.ts): answers read, commands
// written, the plot's two levels, then every type through the real bridge and over USB to the simulator, which takes only
// what the bench scope took (scripts/sds-fake-trig.mts). Run: `npm run check:sds-trig`.
import { assert, near, passed } from './assert.mts';
import { until } from './fake-device.mts';
import { FakeSds, FakeUsbSds, serveFakeSds } from './sds-fake.mts';
import { fakeWebUsb } from './fake-usbtmc.mts';
import { bridgedLan } from './fake-net.mts';
import { depthTaken, settingCommands, STATUS_QUERY, type SdsScope } from '../src/sds/model.ts';
import { levelQuery, levelsOf, LINE_SRC, SDS_TRIG_TIME, TRIG_DEFAULT, triggerCommands, triggerOf, VIDEO_STDS, withLimit, withType, type SdsLimit, type SdsTrig, type SdsTrigType } from '../src/sds/trig.ts';
import { connect, disconnect } from '../src/sds/io/index.ts';
import { patchSdsChannel, patchSdsTrig, SDS_INITIAL, useSds } from '../src/sds/store.ts';
import { levelPatch, plotLevels, sdsDragPatch, sdsHandles } from '../src/sds/views/sdsHandles.ts';
import { acqText, triggerText } from '../src/sds/views/sdsText.ts';

// ---------------------------------------------------------------- answers
{
  const of = (a: string) => triggerOf(`TRSE ${a}`);
  assert.deepEqual(of('EDGE,SR,C2,HT,OFF'), { type: 'edge', name: 'EDGE', src: 1, holdoff: 0 });
  assert.deepEqual(of('EDGE,SR,LINE,HT,TI,HV,1.43E-06S'), { type: 'edge', name: 'EDGE', src: LINE_SRC, holdoff: 1.43e-6 });
  assert.deepEqual(of('GLIT,SR,C1,HT,P2,HV,2.00E-09s,HV2,3.00E-09s'), { type: 'glit', name: 'GLIT', src: 0, t: 2e-9, t2: 3e-9, limit: '2' });
  assert.deepEqual(of('INTV,SR,C4,HT,IL,HV,5uS'), { type: 'intv', name: 'INTV', src: 3, t: 5e-6, limit: 'L' }, 'a time with its unit');
  assert.deepEqual(of('DROP,SR,C4,HT,TI,HV,2.8mS'), { type: 'drop', name: 'DROP', src: 3, t: 2.8e-3 });
  assert.deepEqual(of('TV,SR,C1,STAN,PAL,SYNC,SELECT,LINE,1,FLD,0'), { type: 'tv', name: 'TV', src: 0, std: 'PAL', line: 1 });
  assert.deepEqual(of('TV,SR,C1,STAN,720P/50,SYNC,ANY'), { type: 'tv', name: 'TV', src: 0, std: '720P/50', line: 0 });
  assert.deepEqual(of('PA'), { type: 'other', name: 'PA', src: -1 }, 'a type the panel can\'t set');
  assert.equal(of('EDGE,SR,EX,HT,OFF').src, -1, 'a source it can\'t');
  // The levels, asked apart from the status line: with a video trigger the scope answers SAST? alone.
  assert.equal(levelQuery({ ...TRIG_DEFAULT, src: 1 }), 'C2:TRLV?;:C2:TRSL?;:C2:TRCP?;:SAST?');
  assert.ok(levelQuery({ ...TRIG_DEFAULT, type: 'runt' }).length <= 48, 'one message over USB');
  assert.deepEqual(levelsOf(['C2:TRLV 8.80E-01V', 'C2:TRLV2 -5.00E-01V', 'C2:TRSL WINDOW', 'C2:TRCP AC', 'SAST Auto']), { level: 0.88, lower: -0.5, slope: 'WINDOW', coupling: 'AC' });
  assert.deepEqual(levelsOf(['SAST Ready']), {}, 'none answered: as they were');
  assert.ok(!/TR(LV|SL|CP)/.test(STATUS_QUERY), 'not in the status line, whose answers go by their place');
}

// ---------------------------------------------------------------- commands
const base: SdsTrig = { ...TRIG_DEFAULT, src: 1 };
const TYPES: SdsTrigType[] = ['edge', 'slew', 'glit', 'intv', 'runt', 'drop', 'tv'];
{
  const on = { attn: 1, on: true };
  const from = (p: Partial<SdsTrig>, was: Partial<SdsTrig> = {}, source = on) => triggerCommands({ ...base, ...was }, { ...base, ...was, ...p }, source);
  assert.deepEqual(from({ holdoff: 1.43e-6 }), ['TRSE EDGE,SR,C2,HT,TI,HV,1.43uS'], 'the guide\'s example');
  assert.deepEqual(from({ holdoff: 0 }, { holdoff: 1e-3 }), ['TRSE EDGE,SR,C2,HT,OFF']);
  assert.deepEqual(from({ src: 0 }, { holdoff: 1e-3 }), ['TRSE EDGE,SR,C1'], 'another source keeps the holdoff');
  assert.deepEqual(from({ src: LINE_SRC }), ['TRSE EDGE,SR,LINE']);
  assert.deepEqual(from({ type: 'glit' }), ['TRSE GLIT,SR,C2'], 'a type comes with its own conditions');
  assert.deepEqual(from({ limit: '2', t: 5e-9 }, { type: 'glit', t2: 1e-6 }), ['TRSE GLIT,SR,C2,HT,P2,HV,5nS,HV2,1uS'], 'the guide\'s');
  assert.deepEqual(from({ type: 'drop', src: 3, t: 2.8e-3 }), ['TRSE DROP,SR,C4,HT,TI,HV,2.8mS'], 'the guide\'s');
  assert.deepEqual(from({ t2: 3e-6 }, { type: 'glit', limit: 'S' }), [], 'a second time that does not count: nothing');
  assert.deepEqual(from({ limit: '1' }, { type: 'intv' }), ['TRSE INTV,SR,C2,HT,I1,HV,1uS,HV2,2uS']);
  assert.deepEqual(from({ type: 'tv' }), ['TRSE TV,SR,C2,STAN,NTSC,SYNC,ANY'], 'but video, which would go to NTSC\'s line 1');
  assert.deepEqual(from({ std: 'PAL' }, { type: 'tv' }), ['TRSE TV,SR,C2,STAN,PAL,SYNC,ANY']);
  assert.deepEqual(from({ line: 0 }, { type: 'tv', std: 'PAL', line: 22 }), ['TRSE TV,SR,C2,STAN,PAL,SYNC,ANY'], 'from a line set on the scope to any');
  assert.deepEqual(from({ holdoff: 1 }, { type: 'tv', line: 22 }), [], 'left there otherwise');
  // Levels at the scope's input, the lower only for the types that have one, in an order that never crosses them.
  assert.deepEqual(from({ level: 5, lower: 4 }, { type: 'runt', level: 3, lower: 2 }, { attn: 10, on: true }), ['C2:TRLV 0.5', 'C2:TRLV2 0.4']);
  assert.deepEqual(from({ level: 1, lower: 0 }, { type: 'slew', level: 3, lower: 2 }), ['C2:TRLV2 0', 'C2:TRLV 1']);
  assert.deepEqual(from({ level: 1, lower: 0.5 }), ['C2:TRLV 1']);
  assert.deepEqual(from({ level: 1, slope: 'NEG', coupling: 'AC' }, { type: 'tv' }), [], 'video has no level');
  assert.deepEqual(from({ level: 1 }, { type: 'other' }), [], 'a type set on the scope is left alone');
  assert.deepEqual(from({ level: 1 }, { src: -1 }), [], 'nor a source set there');
  assert.deepEqual(triggerCommands({ ...base, type: 'other', src: -1 }, { ...base, src: 0 }, on), ['TRSE EDGE,SR,C1'], 'out of one');
  assert.deepEqual(from({ holdoff: 1, level: 1, slope: 'NEG' }, {}, { attn: 1, on: false }), [], 'through a channel that is off: nothing (the scope would take the power line)');

  // Over USB a message of ~55 characters hangs the real scope until it is switched off: none is over 48. Nor is a video
  // line or field ever sent, which hung it over the network.
  let longest = 0;
  for (const type of TYPES) for (const limit of ['S', '1'] as SdsLimit[]) for (const std of VIDEO_STDS) for (const line of [0, 300]) {
    const cur: SdsTrig = { ...base, type, limit, t: 123.4e-6, t2: 123.4e-3, std, line, holdoff: 123.4e-6, level: -1.23456e-3, lower: -1.23456e-3 };
    for (const c of triggerCommands({ ...base, type: 'other', std: '' }, cur, on)) {
      longest = Math.max(longest, c.length);
      assert.ok(!/LINE,\d|FLD/.test(c), c);
    }
  }
  assert.ok(longest > 40 && longest <= 48, `the longest command: ${longest}`);

  const scope = { ...SDS_INITIAL.scope, acq: 'SAMPLING' as const };
  assert.deepEqual(settingCommands(scope, { ...scope, acq: 'AVERAGE' }), ['ACQW AVERAGE,16'], 'the guide\'s');
  assert.deepEqual(settingCommands(scope, { ...scope, navg: 64 }), [], 'a count while not averaging');
  assert.deepEqual([0, 1, 2, 3].filter((k) => !depthTaken(k, 'AVERAGE') || !depthTaken(k, 'HIGH_RES')), [3], 'the longest record not for these');
  assert.ok(depthTaken(3, 'PEAK_DETECT') && depthTaken(3, null));
  assert.deepEqual(settingCommands({ ...scope, acq: null }, { ...scope, acq: null, navg: 4 }), [], 'a mode not known');
}

// ---------------------------------------------------------------- edits
{
  const tr: SdsTrig = { ...base, slope: 'WINDOW', level: 1, lower: 2, t: 1e-3, t2: 1e-6 };
  const on = [false, true, true, false];
  assert.deepEqual(withType(tr, 'runt', on), { type: 'runt', src: 1 }, 'the scope keeps each type\'s levels and slope');
  assert.deepEqual(withType({ ...tr, src: 0 }, 'edge', on), { type: 'edge', src: 1 }, 'a source that is off: the first on');
  assert.deepEqual(withType({ ...tr, src: LINE_SRC }, 'glit', on), { type: 'glit', src: 1 }, 'the power line too');
  assert.deepEqual(withType({ ...tr, src: LINE_SRC }, 'edge', on), { type: 'edge', src: LINE_SRC });
  assert.equal(withType({ ...tr, src: -1 }, 'edge', []).src, 0, 'none on: CH1');
  assert.deepEqual(withType({ ...tr, std: '720P/50', line: 9 }, 'tv', on), { type: 'tv', src: 1, line: 0, std: 'NTSC' }, 'a standard TRSE takes');
  assert.deepEqual(withLimit(tr, '2'), { limit: '2', t: 1e-3, t2: 2e-3 }, 'two times in order');
  assert.deepEqual(withLimit({ ...tr, t: SDS_TRIG_TIME.hi }, '1'), { limit: '1', t: 2.1, t2: 4.2 });
  assert.deepEqual(withLimit(tr, 'L'), { limit: 'L' });
}

// ---------------------------------------------------------------- the plot's levels
{
  const s: SdsScope = { ...SDS_INITIAL.scope, trig: { ...TRIG_DEFAULT, type: 'runt', level: 2, lower: -1 } };
  const levels = (x: SdsScope) => sdsHandles(x).map((g) => g.id).filter((id) => id === 'level' || id === 'lower');
  assert.deepEqual(levels(s), ['level', 'lower']);
  assert.deepEqual(plotLevels(s.trig), { src: 0, level: -1, upper: 2 });
  assert.equal(sdsDragPatch(s, 'lower', -1, 0, -0.5).trig!.lower, 2, 'the lower stops at the upper');
  assert.equal(sdsDragPatch(s, 'level', 2, 0, 0.5).trig!.level, -1, 'and the upper at the lower');
  near(sdsDragPatch(s, 'lower', -1, 0, 0.125).trig!.lower, -2, 1e-9, 'a division down');
  assert.deepEqual(levelPatch(s, 'level', 99), { level: 4.5 }, 'the screen\'s end');
  const edge = { ...s, trig: { ...s.trig, type: 'edge' as const } };
  assert.deepEqual([levels(edge), plotLevels(edge.trig), levelPatch(edge, 'level', -3)], [['level'], { src: 0, level: 2 }, { level: -3 }], 'an edge has one, free of the other');
  for (const p of [{ type: 'tv' }, { type: 'other' }, { type: 'edge', src: LINE_SRC }] as Partial<SdsTrig>[]) {
    const x = { ...s, trig: { ...s.trig, ...p } };
    assert.deepEqual([levels(x), plotLevels(x.trig).src], [[], -1], `none for ${JSON.stringify(p)}`);
  }
}

// ---------------------------------------------------------------- in words
{
  const say = (p: Partial<SdsTrig>) => triggerText({ ...TRIG_DEFAULT, level: 1, lower: 0.5, ...p }, ['V', 'A', 'V', 'V']);
  assert.equal(say({}), 'CH1 ↑ 1 V DC');
  assert.equal(say({ type: 'glit', slope: 'NEG', limit: 'L' }), 'CH1 low pulse > 1 µs 1 V DC');
  assert.equal(say({ type: 'runt', limit: '2' }), 'CH1 high runt 1 µs…2 µs 500 mV / 1 V DC');
  assert.equal(say({ type: 'tv', line: 22 }), 'CH1 video NTSC line 22');
  assert.equal(say({ src: LINE_SRC }), 'AC line');
  assert.equal(say({ src: 1, holdoff: 2e-3 }), 'CH2 ↑ 1 A DC · holdoff 2 ms', 'a current channel\'s level, and the holdoff');
  assert.equal(say({ src: LINE_SRC, holdoff: 2e-3 }), 'AC line · holdoff 2 ms');
  assert.equal(say({ type: 'drop', holdoff: 2e-3 }).includes('holdoff'), false, 'the edge trigger\'s alone');
  assert.equal(say({ type: 'other', name: 'PA' }), 'pa');
  assert.deepEqual([acqText({ ...SDS_INITIAL.scope, acq: 'AVERAGE', navg: 64 }), acqText(SDS_INITIAL.scope)], ['Average 64', '']);
}

// ---------------------------------------------------------------- panel → link → simulator
const s = () => useSds.getState(), tr = () => s().scope.trig;
const ON = [true, false, false, true]; // the simulator's channels
// Every type set in the panel, taken by the simulator and read back as set.
async function everyType(fake: FakeSds, over: string) {
  // A frame after an edit is of settings written, read back and taken (a pass is dropped when an edit comes meanwhile).
  // `name`, the scope's own word, comes with the answer.
  const now = () => JSON.stringify({ ...tr(), name: '' });
  const frame = async (p: Partial<SdsTrig>, what: string) => {
    const at = s().frameSeq;
    patchSdsTrig(p);
    const want = now();
    await until(() => s().frameSeq > at, `${over}: ${what}, a frame`);
    return want;
  };
  const set = async (p: Partial<SdsTrig>, what: string) => { const want = await frame(p, what); assert.equal(now(), want, `${over}: ${what}, read back as set`); };
  // A type picked: its own conditions, levels and slope come back with it.
  const pick = async (type: SdsTrigType) => { await frame(withType(tr(), type, ON), type); assert.equal(tr().type, type, over); };
  await set({ holdoff: 1.5e-6, slope: 'WINDOW', level: 1 }, 'edge with holdoff');
  assert.equal(fake.trig.line('TRSE?'), 'TRSE EDGE,SR,C1,HT,TI,HV,1.50E-06s');
  await pick('glit');
  assert.deepEqual([tr().level, tr().slope, tr().limit], [0, 'POS', 'S'], 'its own, not the edge\'s');
  await set({ limit: '2', t: 5e-9, t2: 1e-6, slope: 'NEG' }, 'pulse width');
  assert.equal(fake.trig.line('TRSE?'), 'TRSE GLIT,SR,C1,HT,P2,HV,5.00E-09s,HV2,1.00E-06s');
  await pick('runt');
  await set({ limit: 'L', level: 2, lower: 0.5 }, 'runt, two levels on a ×10 probe');
  assert.deepEqual([fake.trig.levels[0], fake.trig.lowers[0]], [2, 0.5]);
  await set({ level: 0.4, lower: -0.4 }, 'both levels past each other');
  await pick('slew');
  await set({ limit: '1', t: 2e-6, t2: 3e-3 }, 'rise time');
  await pick('intv');
  await frame({ src: 3 }, 'interval on CH4');
  await set({ limit: 'S', t: 7e-6 }, 'its time');
  await pick('drop');
  await set({ t: 2.8e-3 }, 'dropout');
  await pick('tv');
  await set({ std: 'PAL' }, 'video');
  assert.equal(fake.trig.line('TRSE?'), 'TRSE TV,SR,C4,STAN,PAL,SYNC,ANY');
  await pick('glit');
  assert.deepEqual([tr().limit, tr().t, tr().slope], ['2', 5e-9, 'NEG'], 'as it was left');
  await pick('edge');
  assert.deepEqual([tr().holdoff, tr().slope], [1.5e-6, 'WINDOW']);
  await set({ holdoff: 0 }, 'holdoff off');
  await frame({ src: LINE_SRC }, 'the power line');
  assert.equal(tr().src, LINE_SRC);
  await frame({ src: 0 }, 'back on CH1');
  assert.deepEqual([tr().src, tr().level], [0, 1], 'with its level');
  for (const acq of ['PEAK_DETECT', 'HIGH_RES', 'AVERAGE', 'SAMPLING'] as const) {
    s().patch({ acq, navg: 128 });
    await until(() => fake.trig.acq === acq && s().scope.acq === acq, `${over}: ${acq}`);
  }
  assert.equal(fake.trig.navg, 128);
  // Averaging shortens the longest record; it is back after.
  s().patch({ acq: 'AVERAGE' });
  await until(() => s().scope.depth === 2, `${over}: 1.4M while averaging`);
  s().patch({ acq: 'SAMPLING' });
  await until(() => s().scope.depth === 3, `${over}: 14M again`);
  // The source turned off: an edit goes nowhere, and what the scope has is shown again.
  await frame({ src: 3 }, 'CH4');
  patchSdsChannel(3, { on: false });
  await until(() => !fake.ch[3].on && !s().scope.ch[3].on, `${over}: CH4 off`);
  await frame({ holdoff: 1e-3 }, 'an edit through it');
  assert.deepEqual([fake.trig.src, tr().src, tr().holdoff], [3, 3, 0], `${over}: the source kept, nothing sent`);
  patchSdsChannel(3, { on: true });
  await until(() => fake.ch[3].on && s().scope.ch[3].on, `${over}: CH4 on`);
  await frame({ src: 0 }, 'CH1 again');
  assert.ok(!fake.trig.hung, over);
  assert.deepEqual(fake.errors, [], `${over}: nothing the scope would ignore`);
}
{
  const fake = new FakeSds(), lan = await bridgedLan('/sds', await serveFakeSds(fake, 0));
  await connect(lan.to);
  await until(() => s().link === 'connected', 'connected');
  assert.deepEqual([tr().type, s().scope.acq], ['edge', 'SAMPLING'], 'read at connection');
  await everyType(fake, 'network');
  // Changed on the scope: a runt with its lower level, then a type the panel can't set, which it doesn't touch.
  fake.trig.line('TRSE RUNT,SR,C1,HT,P1,HV,1US,HV2,4US');
  fake.trig.lowers.fill(-0.2);
  await until(() => tr().type === 'runt' && tr().lower === -0.2 && tr().limit === '1' && tr().t2 === 4e-6, 'followed');
  // A video line set there: shown, and any line again from the panel.
  fake.trig.tv = { stan: 'PAL', sync: 'SELECT', line: 22, fld: 0 };
  fake.trig.type = 'TV';
  await until(() => tr().type === 'tv' && tr().line === 22 && tr().std === 'PAL', 'a video line, set on the scope');
  patchSdsTrig({ line: 0 });
  await until(() => fake.trig.tv.sync === 'ANY' && tr().line === 0 && tr().std === 'PAL', 'any line');
  fake.trig.type = 'PA';
  await until(() => tr().type === 'other' && tr().name === 'PA', 'a pattern trigger, set on the scope');
  const sent = () => fake.got.filter((g) => /^(TRSE |C\d:TR(LV|SL|CP)\d? )/.test(g)).length, before = sent();
  s().patch({ tdiv: 1e-3 });
  await until(() => fake.tdiv === 1e-3 && s().scope.tdiv === 1e-3, 'another setting');
  assert.deepEqual([sent(), fake.trig.type], [before, 'PA'], 'the trigger left as it is');
  patchSdsTrig(withType(tr(), 'edge', ON));
  await until(() => fake.trig.type === 'EDGE' && tr().type === 'edge', 'and out of it');
  assert.deepEqual(fake.errors, []);
  await disconnect();
  await lan.close();
}
{
  const fake = new FakeSds(), dev = new FakeUsbSds(fake);
  fakeWebUsb([dev], dev);
  await connect({ via: 'usb' });
  assert.equal(s().link, 'connected', s().error ?? '');
  await everyType(fake, 'USB');
  assert.ok(dev.longest <= 48 && !dev.wedged, `no message over 48 bytes (${dev.longest})`);
  await disconnect();
}
passed('sds-trig');
process.exit(0);
