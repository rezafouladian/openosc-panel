// Self-check for the Siglent SDS1000X-E's trigger types and acquisition modes (src/sds/trig.ts): answers read, commands
// written, the plot's two levels, then every type through the real bridge and over USB to the simulator, which takes only
// what Siglent's programming guide allows (scripts/sds-fake-trig.mts). Run: `npm run check:sds-trig`.
import { assert, near, passed } from './assert.mts';
import { until } from './fake-device.mts';
import { FakeSds, FakeUsbSds, serveFakeSds } from './sds-fake.mts';
import { fakeWebUsb } from './fake-usbtmc.mts';
import { bridgedLan } from './fake-net.mts';
import { settingCommands, type SdsScope } from '../src/sds/model.ts';
import { LINE_SRC, SDS_TRIG_TIME, TRIG_DEFAULT, triggerCommands, triggerOf, VIDEO_STDS, withLimit, withStd, withType, type SdsLimit, type SdsStd, type SdsTrig, type SdsTrigType } from '../src/sds/trig.ts';
import { connect, disconnect } from '../src/sds/io/index.ts';
import { patchSdsTrig, SDS_INITIAL, useSds } from '../src/sds/store.ts';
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
  assert.deepEqual(of('TV,SR,C1,STAN,PAL,SYNC,SELECT,LINE,300,FLD,2'), { type: 'tv', name: 'TV', src: 0, std: 'PAL', line: 300, field: 2 });
  assert.deepEqual(of('TV,SR,C1,STAN,720P/50,SYNC,ANY'), { type: 'tv', name: 'TV', src: 0, std: '720P/50', line: 0, field: 1 });
  assert.deepEqual(of('PA'), { type: 'other', name: 'PA', src: -1 }, 'a type the panel can\'t set');
  assert.equal(of('EDGE,SR,EX,HT,OFF').src, -1, 'a source it can\'t');
}

// ---------------------------------------------------------------- commands
const base: SdsTrig = { ...TRIG_DEFAULT, src: 1 };
const TYPES: SdsTrigType[] = ['edge', 'slew', 'glit', 'intv', 'runt', 'drop', 'tv'];
{
  const from = (p: Partial<SdsTrig>, was: Partial<SdsTrig> = {}, attn = 1) => triggerCommands({ ...base, ...was }, { ...base, ...was, ...p }, attn);
  assert.deepEqual(from({ holdoff: 1.43e-6 }), ['TRSE EDGE,SR,C2,HT,TI,HV,1.43uS'], 'the guide\'s example');
  assert.deepEqual(from({ src: 0 }, { holdoff: 1e-3 }), ['TRSE EDGE,SR,C1,HT,TI,HV,1mS'], 'another source keeps the holdoff');
  assert.deepEqual(from({ src: LINE_SRC }), ['TRSE EDGE,SR,LINE,HT,OFF']);
  assert.deepEqual(from({ type: 'glit', limit: '2', t: 5e-9, t2: 1e-6 }), ['TRSE GLIT,SR,C2,HT,P2,HV,5nS,HV2,1uS'], 'the guide\'s');
  assert.deepEqual(from({ type: 'drop', src: 3, t: 2.8e-3 }), ['TRSE DROP,SR,C4,HT,TI,HV,2.8mS'], 'the guide\'s');
  assert.deepEqual(from({ t2: 3e-6 }, { type: 'glit', limit: 'S' }), [], 'a second time that does not count: nothing');
  assert.deepEqual(from({ limit: '1' }, { type: 'intv' }), ['TRSE INTV,SR,C2,HT,I1,HV,1uS,HV2,2uS']);
  assert.deepEqual(from({ type: 'tv', std: 'PAL', line: 300, field: 2 }), ['TRSE TV,SR,C2,STAN,PAL,SYNC,SELECT', 'TRSE TV,SR,C2,LINE,300,FLD,2']);
  assert.deepEqual(from({ type: 'tv', std: '1080P/50', line: 200 }), ['TRSE TV,SR,C2,STAN,1080P/50,SYNC,SELECT', 'TRSE TV,SR,C2,LINE,200'], 'no field where there is one');
  assert.deepEqual(from({ line: 300 }, { type: 'tv', std: 'CUST', line: 20 }).slice(1), ['TRSE TV,SR,C2,LINE,300', 'TRSE TV,SR,C2,FLD,1'], 'a custom standard\'s field apart');
  // Levels at the scope's input, the lower only for the types that have one, in an order that never crosses them.
  assert.deepEqual(from({ level: 5, lower: 4 }, { type: 'runt', level: 3, lower: 2 }, 10), ['C2:TRLV 0.5', 'C2:TRLV2 0.4']);
  assert.deepEqual(from({ level: 1, lower: 0 }, { type: 'slew', level: 3, lower: 2 }), ['C2:TRLV2 0', 'C2:TRLV 1']);
  assert.deepEqual(from({ level: 1, lower: 0.5 }), ['C2:TRLV 1']);
  assert.deepEqual(from({ level: 1, slope: 'NEG', coupling: 'AC' }, { type: 'tv' }), [], 'video has no level');
  assert.deepEqual(from({ level: 1 }, { type: 'other' }), [], 'a type set on the scope is left alone');
  assert.deepEqual(from({ level: 1 }, { src: -1 }), [], 'nor a source set there');
  assert.deepEqual(triggerCommands({ ...base, type: 'other', src: -1 }, { ...base, src: 0 }, 1), ['TRSE EDGE,SR,C1,HT,OFF'], 'out of one');

  // Over USB a message of ~55 characters hangs the real scope until it is switched off: none is over 48.
  let longest = 0;
  for (const type of TYPES) for (const limit of ['S', '1'] as SdsLimit[]) for (const std of Object.keys(VIDEO_STDS) as SdsStd[]) {
    const cur: SdsTrig = { ...base, type, limit, t: 123.4e-6, t2: 123.4e-3, std, line: 1125, field: 2, holdoff: 123.4e-6, level: -1.23456e-3, lower: -1.23456e-3 };
    for (const c of triggerCommands({ ...base, type: 'other' }, cur, 1)) longest = Math.max(longest, c.length);
  }
  assert.ok(longest > 40 && longest <= 48, `the longest command: ${longest}`);

  const scope = { ...SDS_INITIAL.scope, acq: 'SAMPLING' as const };
  assert.deepEqual(settingCommands(scope, { ...scope, acq: 'AVERAGE' }), ['ACQW AVERAGE,16'], 'the guide\'s');
  assert.deepEqual(settingCommands(scope, { ...scope, navg: 64 }), [], 'a count while not averaging');
  assert.deepEqual(settingCommands({ ...scope, acq: null }, { ...scope, acq: null, navg: 4 }), [], 'a mode not known');
}

// ---------------------------------------------------------------- edits
{
  const tr: SdsTrig = { ...base, slope: 'WINDOW', level: 1, lower: 2, t: 1e-3, t2: 1e-6 };
  assert.deepEqual(withType(tr, 'runt', 0), { type: 'runt', src: 1, slope: 'POS', lower: 1 }, 'either edge is the edge trigger\'s; the lower level under the upper');
  assert.deepEqual(withType({ ...tr, src: LINE_SRC }, 'glit', 2), { type: 'glit', src: 2, slope: 'POS' }, 'the power line too: the first channel on');
  assert.deepEqual(withType({ ...tr, src: LINE_SRC }, 'edge', 2), { type: 'edge', src: LINE_SRC });
  assert.equal(withType({ ...tr, src: -1 }, 'edge', -1).src, 0, 'none on: CH1');
  assert.deepEqual(withLimit(tr, '2'), { limit: '2', t: 1e-3, t2: 2e-3 }, 'two times in order');
  assert.deepEqual(withLimit({ ...tr, t: SDS_TRIG_TIME.hi }, '1'), { limit: '1', t: 2.1, t2: 4.2 });
  assert.deepEqual(withLimit(tr, 'L'), { limit: 'L' });
  assert.deepEqual(withStd({ ...tr, line: 1000, field: 2 }, 'NTSC'), { std: 'NTSC', field: 2, line: 262 });
  assert.deepEqual(withStd({ ...tr, line: 300, field: 2 }, '720P/60'), { std: '720P/60', field: 1, line: 300 });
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
  const say = (p: Partial<SdsTrig>) => triggerText({ ...TRIG_DEFAULT, level: 1, lower: 0.5, ...p });
  assert.equal(say({}), 'CH1 ↑ 1 V DC');
  assert.equal(say({ type: 'glit', slope: 'NEG', limit: 'L' }), 'CH1 low pulse > 1 µs 1 V DC');
  assert.equal(say({ type: 'runt', limit: '2' }), 'CH1 high runt 1 µs…2 µs 500 mV / 1 V DC');
  assert.equal(say({ type: 'tv', line: 22 }), 'CH1 video NTSC line 22');
  assert.equal(say({ src: LINE_SRC }), 'AC line');
  assert.equal(say({ type: 'other', name: 'PA' }), 'pa');
  assert.deepEqual([acqText({ ...SDS_INITIAL.scope, acq: 'AVERAGE', navg: 64 }), acqText(SDS_INITIAL.scope)], ['Average 64', '']);
}

// ---------------------------------------------------------------- panel → link → simulator
const s = () => useSds.getState(), tr = () => s().scope.trig;
// Every type set in the panel, taken by the simulator and read back as set.
async function everyType(fake: FakeSds, over: string) {
  // A frame after an edit is of settings written, read back and taken (a pass is dropped when an edit comes meanwhile).
  // `name`, the scope's own word, comes with the answer.
  const now = () => JSON.stringify({ ...tr(), name: '' });
  const set = async (p: Partial<SdsTrig>, what: string) => {
    const at = s().frameSeq;
    patchSdsTrig(p);
    const want = now();
    await until(() => s().frameSeq > at, `${over}: ${what}, a frame`);
    assert.equal(now(), want, `${over}: ${what}, read back as set`);
  };
  await set({ holdoff: 1.5e-6, slope: 'WINDOW', level: 1 }, 'edge with holdoff');
  assert.equal(fake.trig.line('TRSE?'), 'TRSE EDGE,SR,C1,HT,TI,HV,1.50E-06s');
  await set({ ...withType(tr(), 'glit', 0), limit: '2', t: 5e-9, t2: 1e-6, slope: 'NEG' }, 'pulse width');
  assert.equal(fake.trig.line('TRSE?'), 'TRSE GLIT,SR,C1,HT,P2,HV,5.00E-09s,HV2,1.00E-06s');
  await set({ ...withType(tr(), 'runt', 0), limit: 'L', level: 2, lower: 0.5 }, 'runt, two levels on a ×10 probe');
  assert.deepEqual([fake.trig.levels[0], fake.trig.lowers[0]], [2, 0.5]);
  await set({ level: 0.4, lower: -0.4 }, 'both levels past each other');
  await set({ ...withType(tr(), 'slew', 0), limit: '1', t: 2e-6, t2: 3e-3 }, 'rise time');
  await set({ ...withType(tr(), 'intv', 0), src: 3, limit: 'S' }, 'interval on CH4');
  await set({ ...withType(tr(), 'drop', 0), t: 2.8e-3 }, 'dropout');
  await set({ ...withType(tr(), 'tv', 0), std: '1080I/50', line: 562, field: 2 }, 'a video line');
  assert.equal(fake.trig.line('TRSE?'), 'TRSE TV,SR,C4,STAN,1080I/50,SYNC,SELECT,LINE,562,FLD,2');
  await set({ line: 0, field: 1 }, 'any line');
  await set({ ...withType(tr(), 'edge', 0), src: LINE_SRC, holdoff: 0 }, 'the power line');
  await set({ src: 0 }, 'back on CH1');
  for (const acq of ['PEAK_DETECT', 'HIGH_RES', 'AVERAGE', 'SAMPLING'] as const) {
    s().patch({ acq, navg: 128 });
    await until(() => fake.trig.acq === acq && s().scope.acq === acq, `${over}: ${acq}`);
  }
  assert.equal(fake.trig.navg, 128);
  // A custom standard with one field: a second is refused, the line taken and both read back.
  const errors = fake.errors.length;
  patchSdsTrig({ ...withType(tr(), 'tv', 0), std: 'CUST', line: 300, field: 2 });
  await until(() => fake.errors.length > errors && tr().line === 300 && tr().field === 1, `${over}: a custom line`);
  fake.errors.splice(errors);
  assert.deepEqual(fake.errors, [], `${over}: nothing the guide doesn't allow`);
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
  fake.trig.type = 'PA';
  await until(() => tr().type === 'other' && tr().name === 'PA', 'a pattern trigger, set on the scope');
  const sent = () => fake.got.filter((g) => /^(TRSE |C\d:TR(LV|SL|CP)\d? )/.test(g)).length, before = sent();
  s().patch({ tdiv: 1e-3 });
  await until(() => fake.tdiv === 1e-3 && s().scope.tdiv === 1e-3, 'another setting');
  assert.deepEqual([sent(), fake.trig.type], [before, 'PA'], 'the trigger left as it is');
  patchSdsTrig(withType(tr(), 'edge', 0));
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
