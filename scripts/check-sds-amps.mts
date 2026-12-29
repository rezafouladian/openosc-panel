// Self-check for the Siglent SDS's current channels: a label of the panel's alone, and power through its MATH, through the real
// bridge to the simulator. Run: `npm run check:sds-amps`.
import { assert, passed } from './assert.mts';
import { until } from './fake-device.mts';
import { CH_MATH_OFF } from '../src/frame.ts';
import { bridgedLan } from './fake-net.mts';
import { FakeSds, serveFakeSds } from './sds-fake.mts';
import { connect, csvParts, disconnect, sdsData } from '../src/sds/io/index.ts';
import { useSds } from '../src/sds/store.ts';

const s = useSds.getState, fake = new FakeSds(), lan = await bridgedLan('/sds', await serveFakeSds(fake, 0));
await connect(lan.to);
await until(() => s().link === 'connected' && sdsData.traces.length > 1, 'connected');
const [a, b] = sdsData.traces.map((x) => x.ch), writes = () => fake.got.filter((g) => !g.includes('?') && !/^(WFSU|:?WFSU)/.test(g)).length;
const before = writes(), units = s().units.map((u, k) => (k === b ? 'A' as const : u));
s().set({ units, math: { ...CH_MATH_OFF, op: 'MUL', a, b } });
await until(() => sdsData.meas.get(4)?.p !== undefined, 'P of its two channels');
const m = sdsData.meas.get(4)!;
assert.ok(Number.isNaN(m.p) || Math.abs(m.p!) <= m.s! * 1.001, `P within S: ${m.p}, ${m.s}`);
assert.match(csvParts()![0], new RegExp(`CH${b + 1} \\(A\\)`));
assert.equal(writes(), before, 'nothing sent to the scope');
await disconnect();
await lan.close();
passed('sds-amps');
process.exit(0);
