// Self-check for the VirtualBench's digital phosphor (src/vb/phosphor.ts, src/vb/io/phosphor.ts): the image's form, and
// reading it frame by frame through the real bridge from the simulator (scripts/vb-fake-phos.mts). Run: `npm run check`.
import { assert, passed } from './assert.mts';
import { until } from './fake-device.mts';
import { linkFakeVb } from './vb-fake-link.mts';
import { packed } from './vb-fake-phos.mts';
import { connect, disconnect, phosphor, phosphorOk, phosphorOn, scopeData, setTab, showHistory, zoomScope } from '../src/vb/io/index.ts';
import type { VbConn } from '../src/vb/io/conn.ts';
import { conns } from '../src/vb/io/core.ts';
import { closeMonitor, openMonitor, zoomReadScope } from '../src/vb/io/deep.ts';
import { hasPhosphor } from '../src/vb/model.ts';
import { levelAt, lz4Block, MAX_COLS, phosphorArgs, readImage } from '../src/vb/phosphor.ts';
import { ENUMS } from '../src/vb/schema.ts';
import { useVb } from '../src/vb/store.ts';
import { VbError } from '../src/vb/thrift.ts';

const vb = useVb.getState;

// ---------------------------------------------------------------- pure
const bytes = (...b: number[]) => Uint8Array.from(b);
assert.deepEqual([...lz4Block(bytes(0x30, 1, 2, 3), 3)!], [1, 2, 3], 'literals alone');
assert.deepEqual([...lz4Block(bytes(0x22, 1, 2, 2, 0, 0x10, 9), 9)!], [1, 2, 1, 2, 1, 2, 1, 2, 9], 'a match that repeats itself');
assert.deepEqual([...lz4Block(bytes(0x40, 1, 2, 3, 4, 4, 0, 0x10, 5), 9)!], [1, 2, 3, 4, 1, 2, 3, 4, 5], 'a match further back');
const long = lz4Block(bytes(0x1f, 7, 1, 0, 255, 1, 0x10, 8), 1 + 15 + 255 + 1 + 4 + 1)!;
assert.ok(long.length === 277 && long.slice(0, 276).every((v) => v === 7) && long[276] === 8, 'a length past 15 and 255');
for (const [d, n, why] of [[bytes(0x30, 1), 3, 'cut short'], [bytes(0x12, 1, 0, 0), 9, 'no distance'], [bytes(0x12, 1, 5, 0), 9, 'before the start'], [bytes(0x30, 1, 2, 3), 4, 'too short'], [bytes(0x30, 1, 2, 3), 2, 'too long']] as const) assert.equal(lz4Block(d, n), null, why);
const noise = Uint8Array.from({ length: 1000 }, (_, i) => (i % 90 < 60 ? 0 : (i * 37) & 255));
assert.deepEqual([...lz4Block(packed(noise).subarray(4), 1000)!], [...noise], 'the simulator\'s own packing');

const two = new Uint8Array(2 * 3 * 128); // two channels, three columns
two[1 * 128 + 64] = 0xa5; // CH1, column 1: rows 128 and 129
two[(3 + 2) * 128 + 127] = 0x0f; // CH3, column 2: row 255
const read = { Channels: [0, 2], VerticalRanges: [], VoltageOffsets: [0.5, 0], RawSamples: packed(two), CoercedSamplePeriod: 3000, T0OffsetFromTrigger: -2e6, AggregatedWaveformCount: 4 };
const img = readImage(read)!;
assert.deepEqual([img.cols, img.count, img.dt, +(img.t0 * 1e6).toFixed(6)], [3, 4, 1e-6, -2.5], 'the first column\'s centre is at −2 µs');
assert.deepEqual([img.ch[0].ch, img.ch[1].ch, img.ch[0].offset], [0, 2, 0.5]);
assert.deepEqual([128, 129, 130].map((y) => levelAt(img.ch[0].cells, 1, y)), [10, 5, 0], 'the even row is the high half');
assert.deepEqual([levelAt(img.ch[1].cells, 2, 255), levelAt(img.ch[1].cells, 2, 254)], [15, 0]);
assert.equal(readImage({ ...read, RawSamples: packed(two.subarray(0, 700)) }), null, 'not whole columns');
assert.equal(readImage({ ...read, RawSamples: bytes(255, 255, 255, 255, 0) }), null, 'a length past any image');
assert.deepEqual([readImage({}), readImage({ ...read, CoercedSamplePeriod: 0 })], [null, null]);

// The capture's ID found by trying the next one, just as its event tells it: counted once. Twice, it named a capture there
// is not, and on a stopped scope no event puts that right: every zoom read refused (the device's FFT then stays on).
{
  let id = 5, tell: ((e: object) => void) | null = null;
  const event = () => { const d = new DataView(new ArrayBuffer(24)); [4, 4, 1, 5, 4, id].forEach((v, i) => d.setUint32(i * 4, v, true)); return { Event: ENUMS.LCI_LCIEvent.DataReady, EventData: new Uint8Array(d.buffer) }; };
  const told = async () => { await until(() => tell !== null, 'the monitor waits'); const t = tell!; tell = null; t(event()); await until(() => tell !== null, 'and again'); };
  const monitor = { closed: false, call: (m: string) => (m === 'LCI_GetNextEvent' ? new Promise((ok) => { tell = ok; }) : Promise.resolve({ InstrumentHandleOut: 1, IsMonitor: true })) };
  const scope = { call: async (m: string, a: { ConfigID: number }) => {
    if (a.ConfigID !== id) throw new VbError(m, -375973, '');
    if (id === 6) await told(); // the event comes while this answer is on its way
    return {};
  } };
  conns.scope = scope as unknown as VbConn;
  let alive = true;
  await openMonitor(monitor as unknown as VbConn, () => alive);
  await told();
  await zoomReadScope({});
  id = 6;
  await zoomReadScope({});
  // No more events: the same ID must do, at the first try.
  const asked: number[] = [];
  conns.scope = { call: async (_m: string, a: { ConfigID: number }) => { asked.push(a.ConfigID); return {}; } } as unknown as VbConn;
  await zoomReadScope({});
  assert.deepEqual(asked, [6], 'the ID counted once');
  alive = false;
  await closeMonitor();
  conns.scope = null;
}

const args = (span: number, rate: number) => phosphorArgs({ t0: -span / 2, span }, rate, 'normal');
assert.deepEqual([args(1e-5, 1.5e9).ZoomSamplePeriod, args(1e-5, 1.5e9).ZoomWindowSize, args(1e-5, 1.5e9).ZoomOffset, args(1e-5, 1.5e9).Gamma], [30, 30_000, 0, 3.972]);
assert.equal(args(1e-7, 1.5e9).ZoomSamplePeriod, 2, 'never finer than the record');
for (const rate of [1.5e9, 3.75e8, 1.0416e7]) for (let span = 1e-7; span < 0.1; span *= 1.37) {
  const a = args(span, rate), native = Math.round(3e9 / rate);
  assert.ok(a.ZoomSamplePeriod % native === 0 && a.ZoomWindowSize / a.ZoomSamplePeriod < MAX_COLS, `${span} s at ${rate}`);
}
assert.deepEqual([hasPhosphor('VB-8012'), hasPhosphor('ADP5250'), hasPhosphor('VB-8034'), hasPhosphor('VB-8054'), hasPhosphor(undefined)], [false, false, true, true, false]);

// ---------------------------------------------------------------- through the bridge
const { fake, target, calls, close } = await linkFakeVb();
const runs = () => calls('LCI_MSO_Run'), images = () => calls('LCI_MSO_ZoomReadPhosphor');
const frames = async (n: number) => { const at = vb().frameSeq; await until(() => vb().frameSeq >= at + n, `${n} frames`); };
const scope = (p: Partial<ReturnType<typeof vb>['scope']>) => vb().patch('scope', p);

await connect(target);
setTab('scope');
scope({ tdiv: 5e-4, deep: false });
await frames(3);
assert.ok(vb().error === null && phosphorOk(vb()) && !phosphorOn(vb()));
assert.deepEqual([images().length, runs().some((c) => c.args.AcquireMultiple)], [0, false], 'off: nothing asked, one waveform a run');

// On, a record of one screen: every frame has its image, of the same window, and merges more than one waveform.
vb().set({ phosphor: true });
await until(() => (scopeData.phos?.count ?? 0) > 1, 'an image of several waveforms');
assert.equal(runs().at(-1)!.args.AcquireMultiple, true);
const p = scopeData.phos!, tr = scopeData.traces[0];
assert.deepEqual([p.ch.map((c) => c.ch), phosphor.error], [scopeData.traces.map((x) => x.ch), null]);
assert.ok(Math.abs(p.t0 + 2.5e-3) < 2 * p.dt && Math.abs(p.cols * p.dt - 5e-3) < 3 * p.dt, `the screen: ${p.t0} ${p.cols * p.dt}`);
// The image lies on the trace: where each column is lit is within the trace's volts there.
let far = 0;
for (let x = 2; x < p.cols; x += 7) {
  const t = p.t0 + (x + 0.5) * p.dt, v = tr.frame.volts[Math.round((t - tr.frame.xorig) / tr.frame.xinc)];
  const lit = Array.from({ length: 256 }, (_, y) => y).filter((y) => levelAt(p.ch[0].cells, x, y));
  const volts = lit.map((y) => p.ch[0].offset + (y - 128) * p.ch[0].perCode), slack = 6 * p.ch[0].perCode;
  if (!(v >= Math.min(...volts) - slack && v <= Math.max(...volts) + slack)) far++;
}
assert.ok(far < p.cols / 7 / 20, `${far} columns off the trace`);
assert.ok(scopeData.history.at(-1)!.phos === scopeData.phos && [...scopeData.meas.keys()].includes(0), 'kept with its capture; the readouts go on');

// Stop: the device, still acquiring, is stopped too; the brightness then reads the same capture again.
vb().set({ run: false });
await until(() => vb().stat === 'STOP' && fake.acq.state === 0, 'the device stopped as well');
const held = scopeData.phos!, seq = vb().frameSeq, n = images().length, ran = runs().length;
vb().set({ phosLevel: 'high' });
await until(() => scopeData.phos !== held, 'the image read again');
assert.deepEqual([images().length, images().at(-1)!.args.Gamma, vb().frameSeq, runs().length], [n + 1, 8, seq, ran], 'the image alone');
assert.equal(scopeData.history.at(-1)!.phos, scopeData.phos);
showHistory(1);
assert.equal(scopeData.phos, scopeData.history.at(-2)!.phos, 'an earlier capture has its own');
showHistory(0);
// Off and on while stopped.
vb().set({ phosphor: false });
assert.equal(phosphorOn(vb()), false);
const before = scopeData.phos;
vb().set({ phosphor: true, phosLevel: 'normal' });
await until(() => scopeData.phos !== before, 'read again when turned on');

// Single: one waveform, so the trace and the image are the same one.
scope({ sweep: 'SING', trig: { ...vb().scope.trig, level: scopeData.meas.get(0)!.mean } });
vb().set({ run: true });
await until(() => !vb().run && vb().stat === 'STOP', 'a single capture');
assert.deepEqual([runs().at(-1)!.args.AcquireMultiple, scopeData.phos!.count], [false, 1]);

// X-Y has no image and asks for none.
vb().set({ xy: true, run: true });
scope({ sweep: 'AUTO' });
await frames(2);
const inXy = images().length;
await frames(2);
assert.deepEqual([images().length, runs().at(-1)!.args.AcquireMultiple], [inXy, false]);
vb().set({ xy: false });

// Deep memory: of the view; stopped, a pan reads it with the window. The simulator can hold a capture's event for a
// second (GetNextEvent's wait is set when it is called), twice in a row now and then: hence the 5 s.
scope({ deep: true });
await until(() => scopeData.thumb !== null && scopeData.phos !== null && Math.abs(scopeData.phos.cols * scopeData.phos.dt - 5e-3) < 1e-4, 'the screen of a long record', 5000);
vb().set({ run: false });
await until(() => vb().stat === 'STOP' && fake.acq.state === 0, 'stopped');
const at = scopeData.phos!.t0;
zoomScope({ pan: 1 });
await until(() => scopeData.phos !== null && Math.abs(scopeData.phos.t0 - at - 5e-3) < 1e-4, 'the image a screen on');

// An answer that is no image: the frames go on without it, and the panel says why.
const sim = fake as unknown as Record<string, unknown>;
sim.MSO_ZoomReadPhosphor = () => ({ Channels: [0] });
vb().set({ run: true });
await until(() => phosphor.error !== null && scopeData.phos === null, 'no image');
await frames(2);
delete sim.MSO_ZoomReadPhosphor;
await until(() => scopeData.phos !== null && phosphor.error === null, 'and back');

await disconnect();
assert.equal(fake.acq.state, 0, 'not left acquiring');

// A model without it: kept off whatever the kept setting says.
fake.product = 30454;
await connect(target);
setTab('scope');
const none = images().length;
await frames(3);
assert.deepEqual([vb().phosphor, phosphorOn(vb()), images().length, runs().at(-1)!.args.AcquireMultiple], [true, false, none, false], 'the VB-8012 has none');
await disconnect();
await close();
passed('check-vb-phos');
process.exit(0);
