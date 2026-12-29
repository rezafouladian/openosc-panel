// Self-check for current channels and power on the other scopes (src/scopeAnalysis.ts): units and MATH pure,
// then a clamp on the VirtualBench (src/vb/model.ts clamped), which knows ×1 and ×10 alone, through the real bridge to the
// simulator. Run: `npm run check:vb-amps`.
import { assert, near, passed } from './assert.mts';
import { until } from './fake-device.mts';
import type { Frame } from '../src/frame.ts';

const stored: Record<string, string> = {};
Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: { getItem: (k: string) => stored[k] ?? null, setItem: (k: string, v: string) => { stored[k] = v; } } });
const { CH_MATH_OFF, chAcOn, chMath, chMathUnit } = await import('../src/frame.ts');
const { lanesCsv, refsFromCsv } = await import('../src/lanes.ts');
const { analyze, shownRefs } = await import('../src/scopeAnalysis.ts');
const VA = ['V', 'A', 'V', 'V'] as const, VV = ['V', 'V', 'V', 'V'] as const;

// ---------------------------------------------------------------- units, MATH and power, pure
{
  const N = 4000, sine = (amp: number, deg: number): Frame => ({ ch: 0, seq: 1, xinc: 1e-6, xorig: 0, scale: { yinc: amp / 100, zero: 0, yref: 128 },
    volts: Float32Array.from({ length: N }, (_, i) => amp * Math.sin((2 * Math.PI * 4 * i) / N + (deg * Math.PI) / 180)) });
  const v = { ch: 0, frame: sine(10 * Math.SQRT2, 0) }, i = { ch: 1, frame: sine(Math.SQRT2, -60) }, win = { t0: 0, span: N * 1e-6 };
  const mul = { ...CH_MATH_OFF, op: 'MUL', a: 0, b: 1 } as const;
  assert.deepEqual([chMathUnit(mul, VA), chMathUnit({ ...mul, op: 'DIV' }, VA), chMathUnit(mul, VV)], ['W', 'Ω', 'V²']);
  assert.deepEqual([chAcOn({ ...mul, ac: true }, VA), chAcOn({ ...mul, ac: true }, VV)], [false, true], 'a power keeps its mean');
  assert.equal(chMath([v, i], { ...mul, op: 'ADD' }, 1, win, VA), null, 'volts and amperes do not add');
  assert.ok(chMath([v, i], { ...mul, op: 'ADD' }, 1, win, VV));
  const of = (units: readonly ('V' | 'A')[], m = mul as { a: number; b: number }) => {
    const data = { traces: [v, i], meas: new Map(), marks: new Map(), math: null } as Parameters<typeof analyze>[0];
    analyze(data, { math: { ...mul, ...m }, mathR: 1, units: [...units] }, win);
    return data.meas.get(4)!;
  };
  for (const m of [{ a: 0, b: 1 }, { a: 1, b: 0 }]) {
    const p = of(VA, m);
    near(p.p!, 5, 0.02, 'P of 10 V and 1 A, 60° apart'); near(p.s!, 10, 0.02, 'S'); near(p.pf!, 0.5, 0.002, 'PF');
    assert.equal(p.mean, p.p, 'the mean of a power is P');
  }
  assert.equal(of(VV).p, undefined, 'none of two voltages');
  // A reference keeps its unit, through a file too, and shows while its channel reads the same.
  const csv = lanesCsv([v, i], null, String, VA)!.join('');
  assert.equal(csv.split('\n')[0], 'time (s),CH1 (V),CH2 (A)');
  const back = refsFromCsv(csv);
  assert.ok('refs' in back);
  const refs = [back.refs.get(0)!, back.refs.get(1)!, null, null];
  assert.deepEqual(refs.map((r) => r?.unit), ['V', 'A', undefined, undefined]);
  assert.deepEqual([shownRefs(refs, VA), shownRefs(refs, VV)].map((x) => x.map(Boolean)), [[true, true, false, false], [true, false, false, false]]);
}

// ---------------------------------------------------------------- the VirtualBench: a clamp's ratio is the panel's
{
  const { linkFakeVb } = await import('./vb-fake-link.mts');
  const io = await import('../src/vb/io/index.ts');
  const { clamped, clampOf, hwProbe } = await import('../src/vb/model.ts');
  const { patchVbChannel, useVb } = await import('../src/vb/store.ts');
  assert.deepEqual([1, 2, 5, 10, 20, 100, 1000].map((p) => [hwProbe(p), clampOf(p)]), [[1, 1], [1, 2], [1, 5], [10, 1], [10, 2], [10, 10], [10, 100]]);
  const raw = { VoltageOffsets: [0.5, 0.2], ProbeAttenuations: [10, 1] };
  assert.equal(clamped(raw, [0, 2], [{ probe: 10 }, { probe: 100 }, { probe: 1 }]), raw, 'no clamp: the answer as it is');
  assert.deepEqual(clamped(raw, [1, 2], [{ probe: 1 }, { probe: 100 }, { probe: 1 }]), { VoltageOffsets: [5, 0.2], ProbeAttenuations: [100, 1] });

  const vb = useVb.getState, { scopeData } = io, { fake, target, close } = await linkFakeVb();
  const top = () => Math.max(...(scopeData.traces.find((x) => x.ch === 0)?.frame.volts ?? [NaN]));
  await io.connect(target);
  assert.equal(vb().link, 'connected', vb().error ?? '');
  io.setTab('scope');
  // CH1's 0–5 V square, through a probe whose tip the simulator already gives.
  vb().patch('scope', { trig: { ...vb().scope.trig, type: 'edge', src: 0, level: 2 } });
  patchVbChannel(0, { on: true, probe: 1, vdiv: 2, offsetDiv: 0 });
  await until(() => fake.ch[0].probe === 1 && Math.abs(top() - 5) < 0.3 && fake.trig.level === 2, 'the square in volts');
  const range = fake.ch[0].range;
  // 100 mV/A on ×10: the device sees its own ×10, the panel ten times that.
  vb().set({ units: ['A', 'V', 'V', 'V'] });
  patchVbChannel(0, { probe: 100, vdiv: 20, offsetDiv: -1 });
  vb().patch('scope', { trig: { ...vb().scope.trig, level: 20 } });
  await until(() => fake.ch[0].probe === 10 && Math.abs(top() - 50) < 3 && Math.abs(fake.trig.level - 2) < 1e-9, 'fifty amperes, the level at a tenth');
  near(fake.ch[0].range, range, range * 0.01, 'the device\'s range is that of 2 V/div');
  near(fake.ch[0].offset, 2, 1e-9, 'a division of 20 A is 2 V there');
  const set = () => { const { ch, trig } = vb().scope; return [ch[0].probe, ch[0].vdiv, ch[0].offsetDiv, trig.level]; };
  assert.deepEqual(set(), [100, 20, -1, 20], 'the panel\'s settings as set');
  // Another ratio over the same ×10: the trigger's level goes out again, as its volts there are others.
  patchVbChannel(0, { probe: 200, vdiv: 40 });
  await until(() => Math.abs(fake.trig.level - 1) < 1e-9 && Math.abs(top() - 100) < 6, 'the level again, with its clamp');
  patchVbChannel(0, { probe: 100, vdiv: 20 });
  await until(() => Math.abs(fake.trig.level - 2) < 1e-9 && Math.abs(top() - 50) < 3, 'back');
  assert.match(io.csvParts?.()?.[0] ?? 'CH1 (A)', /CH1 \(A\)/);
  // Deep memory reads the window another way.
  vb().patch('scope', { deep: true });
  await until(() => scopeData.thumb !== null && Math.abs(top() - 50) < 3, 'amperes in deep memory', 8000);
  vb().patch('scope', { deep: false });
  await until(() => scopeData.thumb === null && Math.abs(top() - 50) < 3, 'and out of it', 8000);
  // Kept over a reload: the device can not tell it.
  assert.deepEqual(JSON.parse(stored['openosc-panel-vb-clamps']).clamps, [100, null, null, null]);
  await io.disconnect();
  await until(() => vb().link === 'disconnected', 'closed');
  vb().set({ scope: { ...vb().scope, ch: vb().scope.ch.map((c) => ({ ...c, probe: 1 })) } });
  await io.connect(target);
  assert.deepEqual(set(), [100, 20, -1, 20], 'read back through its clamp');
  // The device's probe changed by another program: the clamp no longer holds.
  await io.disconnect();
  await until(() => vb().link === 'disconnected', 'closed');
  Object.assign(fake.ch[0], { probe: 1, range: fake.ch[0].range / 10 });
  await io.connect(target);
  assert.equal(vb().scope.ch[0].probe, 1);
  assert.equal(vb().error, null);
  await io.disconnect();
  await close();
}
passed('vb-amps');
process.exit(0);
