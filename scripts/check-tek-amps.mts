// Self-check for the Tektronix's current channels: a clamp by the scope's own probe gain (src/tek/model.ts), and a probe that
// tells the scope it reads amperes, through the real bridge to the simulator. Run: `npm run check:tek-amps`.
import { assert, near, passed } from './assert.mts';
import { until } from './fake-device.mts';
import { FakeTek, bridgedTek } from './tek-fake.mts';
import * as io from '../src/tek/io/index.ts';
import { dvmUnit } from '../src/tek/model.ts';
import { patchTekChannel, useTek } from '../src/tek/store.ts';

assert.deepEqual([dvmUnit('DC', 'A'), dvmUnit('FREQUENCY', 'A'), dvmUnit('DC', 'V')], ['A', 'Hz', 'V']);
const tek = useTek.getState, fake = new FakeTek();
fake.curveMs = 2;
const device = await bridgedTek(fake);
await io.connect(device.to);
assert.equal(tek().link, 'connected', tek().error ?? '');
const top = () => Math.max(...(io.scopeData.traces.find((x) => x.ch === 0)?.frame.volts ?? [NaN]));
await until(() => Math.abs(top() - 2.5) < 0.1, 'CH1\'s square in volts');
tek().set({ units: ['A', 'V', 'V', 'V'] });
patchTekChannel(0, { probeGain: 0.01, scale: 10 });
await until(() => Math.abs(top() - 25) < 1, 'through 100 mV/A × 10');
near(fake.ch[0].gain, 0.01, 1e-9, 'the gain'); near(fake.ch[0].scale, 10, 1e-6, 'the scale after it, which moves it');
assert.deepEqual([tek().units[0], tek().scope.ch[0].scale], ['A', 10], 'a preamble in volts does not undo the choice');
assert.match(io.csvParts()![0], /CH1 \(A\)/);
patchTekChannel(0, { probeGain: 0.1, scale: 1 });
tek().set({ units: ['V', 'V', 'V', 'V'] });
await until(() => Math.abs(top() - 2.5) < 0.1 && tek().scope.ch[0].scale === 1, 'volts again');
fake.ch[0].yunit = 'A';
patchTekChannel(0, { scale: 2 });
await until(() => tek().units[0] === 'A', 'a current probe put on: followed');
fake.ch[0].yunit = 'V';
patchTekChannel(0, { scale: 1 });
await until(() => tek().units[0] === 'V', 'and taken off');
assert.equal(tek().error, null);
io.disconnect();
await until(() => tek().link === 'disconnected', 'closed');
await device.close();
passed('tek-amps');
process.exit(0);
