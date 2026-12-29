// Self-check for the VirtualBench side (src/vb): the Thrift codec and framing, the model's conversions, then the
// panel's I/O end to end through the real bridge (scripts/vb-bridge.mjs) to the simulator (scripts/vb-fake.mts),
// which listens on 127.0.0.1:9090 (the only port the bridge dials). Run: `npm run check`.
import { assert, near, passed } from './assert.mts';
import { until, settled, within } from './fake-device.mts';
import { DUT_FC, FakeVb, serveFakeVb } from './vb-fake.mts';
import { PERSIST_INFINITE } from '../src/device.ts';
import { MEAS_KEYS, measure, measureWithMarks } from '../src/meas.ts';
import { measMarkOf } from '../src/scopeAnalysis.ts';
import { histogram } from '../src/stats.ts';
import { decimate, REC_MAX } from '../src/recording.ts';
import { localBridge } from './fake-net.mts';
import { createServer } from 'node:http';
import { createConnection, type Socket } from 'node:net';
import { appServer, attachBridge, hello } from './vb-bridge.mjs';
import { decodeCall, decodeReply, encodeCall, encodeReply, messageEnd, rangeOf, VbError } from '../src/vb/thrift.ts';
import { framed, framedCut, type MsgPipe } from '../src/vb/io/pipes.ts';
import { Inbox } from '../src/inbox.ts';
import { VbConn } from '../src/vb/io/conn.ts';
import { logicAt, logicBit } from '../src/lanes.ts';
import { DIG_SRC, EXT_SRC, genMaxHz, jackOf, leastRange, MIN_PRETRIGGER, psLimits, isDigSrc, isLineSrc, productOf, dmmLsd, dmmReads, dmmText, logicPeriod, MAX_POINTS, MAX_RATE, parseLines, PATTERN_ANY, patternOf, patternTerms, pickRate, readLogic, readTraces, refsFromCsv, scopeCsv, TARGET_POINTS, TDIVS, DIVS_X, trigSourceLabel, trigSourceName, trigSourceOf, widthLimits, nextVbZoom, screenWindow, deepWindow, deepRescale, nextTdiv, MATH_KEY } from '../src/vb/model.ts';
import { psTrend, readDetails, readHealth, benchResults, benchText, clearHistory, clearTrend, discardDmm, dmmLog, pauseDmm, recFull, clearPersist, clearRef, connect, disconnect, freezeRef, historyOn, loadRefCsv, showHistory, stepHistory, resetScopeStats, resetZoom, runBench, scopeAuto, scopeData, scopeForce, setTab, trend, zoomScope } from '../src/vb/io/index.ts';
import { patchPsOut, patchVbChannel, useVb, VB_INITIAL } from '../src/vb/store.ts';
import { levelRange, vbDragPatch, vbHandles } from '../src/vb/views/vbHandles.ts';
import { calDue, offCal } from '../src/vb/info.ts';
import { BUS_DEFAULTS, BUS_TYPE, busArgs, busLines, busMark, busOf, parallelOf, readBusBlob, sameOnDevice, withPanelSide, withParallel, type VbBus, STATE, zoomWindow, type VbBus, type VbDecoded } from '../src/vb/bus.ts';
import { ENUMS } from '../src/vb/schema.ts';
import { dataReady, deepRate, joinedSpans, mainRead, readThumb, THUMB_POINTS, zoomLogic, zoomScopeArgs } from '../src/vb/deep.ts';
import { deepOf, devFft } from '../src/vb/io/index.ts';
import { devFftArgs, devSpectrum, DEV_FFT_POINTS } from '../src/vb/devFft.ts';
import { findPeak, spectrumOf } from '../src/fft.ts';
import { bodeRange } from '../src/bodeSweep.ts';
import { bodeSteps, VB_SHAPES, voltsPerCode } from '../src/vb/model.ts';
import { bodeKept, vbBodeStop, vbBodeSweep } from '../src/vb/io/index.ts';
import { NO_SAVED, parseSaved } from '../src/bodeRefs.ts';
import { sweepCsv } from '../src/views/bodeText.ts';

const vb = useVb.getState;
// The browser's storage, in memory (the zoom's view is kept there: io/scope.ts zoomStart).
const stored: Record<string, string> = {};
Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: { getItem: (k: string) => stored[k] ?? null, setItem: (k: string, v: string) => { stored[k] = v; } } });
const ZOOM_KEY = 'openosc-panel-vb-zoom', BODE_KEY = 'openosc-panel-vb-bode';
const set = (p: Parameters<ReturnType<typeof useVb.getState>['set']>[0]) => vb().set(p);

// ---------------------------------------------------------------- bus decoders (bus.ts)
{
  // A blob as the live VB-8034 sends it: Idle, Data A5 at sample 41, Idle at 275 (compression 0), its bytes read raw.
  const blob = new Uint8Array(8 + 9 * 3), v = new DataView(blob.buffer);
  v.setUint32(4, 3, true);
  [[0, 0, 0], [41, 3, 0xa5], [275, 0, 0]].forEach(([s, st, d], j) => { v.setUint32(8 + 4 * j, s, true); blob[8 + 12 + j] = st; v.setUint32(8 + 15 + 4 * j, d, true); });
  const e = readBusBlob(blob)!;
  assert.deepEqual([Array.from(e.stamps), Array.from(e.states), Array.from(e.data)], [[0, 41, 275], [0, 3, 0], [0, 0xa5, 0]], 'a blob\'s entries');
  assert.equal(readBusBlob(Uint8Array.from([0, 0, 1, 0, 4, 0, 0, 0, 3, 2, 1, 0])), null, 'compression 1 (a parallel bus\'s lines): not entries');
  assert.equal(readBusBlob(blob.subarray(0, blob.length - 1)), null, 'a short blob');
  const reply = { TriggerReason: 0, LAT0OffsetFromTrigger: -200e6, CoercedSamplePeriod: 300, BusChannels: [0, 3], BusSampleData: [blob, Uint8Array.from([0xff, 0x80, 0])] };
  const got = decodeReply('LCI_MSO_ZoomReadLogicAnalyzer', encodeReply('LCI_MSO_ZoomReadLogicAnalyzer', 1, reply)) as typeof reply;
  assert.deepEqual(got.BusSampleData.map((b) => Array.from(b)), reply.BusSampleData.map((b) => Array.from(b)), 'blobs come through as bytes (list<binary>)');
  // The window: size and centre from the trigger, in ticks (live: a 2 ms record from −200 µs is 6e6 ticks centred at 800 µs).
  assert.deepEqual(zoomWindow(-200e-6, 1800e-6), { ZoomWindowSize: 6e6, ZoomOffset: 2.4e6 });
  // Readback, as the device answers (enums as numbers).
  const q = { BusEnabled: true, DataChannel: 'mso/d1', ClockChannel: 'mso/d0', SampleEdge: 0, WordLength: 8, DataOrder: 0, FramingMode: 1, ChipSelectPolarity: 1, ChipSelectChannel: 'mso/d3', ClockIdleTime: 2e-5 };
  assert.deepEqual(busOf(BUS_TYPE.SPI, q), BUS_DEFAULTS.spi, 'the default SPI bus reads back as itself');
  assert.deepEqual(busOf(BUS_TYPE.I2C, { BusEnabled: true, DataChannel: 'mso/d7', ClockChannel: 'mso/d6' }), BUS_DEFAULTS.i2c);
  assert.equal(busOf(BUS_TYPE.SPI, { ...q, BusEnabled: false }), null, 'a bus switched off');
  assert.equal(busOf(BUS_TYPE.SPI, { ...q, DataChannel: 'mso/d0:3' }), null, 'not on one line');
  // Labels: data at the word's width, addresses 7-bit with R / W, the I2C conditions.
  const text = (st: number, d: number, bits: number) => busMark(st, d, bits)?.text ?? null;
  assert.deepEqual([text(STATE.Data, 0xa5, 8), text(STATE.Data, 0x1ff, 16), text(STATE.Data, 5, 4), text(STATE.AddrWrite, 0x50, 8), text(STATE.AddrRead, 0x50, 8)],
    ['A5', '01FF', '5', 'W 50', 'R 50']);
  assert.deepEqual([STATE.Start, STATE.ReStart, STATE.Stop, STATE.Ack, STATE.Nack, STATE.Idle].map((s) => text(s, 0, 8)), ['S', 'Sr', 'P', 'A', 'N', null]);
  // Parallel: read back in the device's list order; sent as a comma list.
  assert.deepEqual(busOf(BUS_TYPE.Parallel, { BusEnabled: true, Channels: 'mso/d0:3', DataOrder: 0 }), { kind: 'par', lines: [0, 1, 2, 3], order: 'MSBFirst', clk: null, clkEdge: 'Rising' });
  assert.deepEqual(busOf(BUS_TYPE.Parallel, { BusEnabled: true, Channels: 'mso/d5,mso/d1,mso/d7', DataOrder: 1 }), { kind: 'par', lines: [5, 1, 7], order: 'LSBFirst', clk: null, clkEdge: 'Rising' });
  assert.equal(busOf(BUS_TYPE.Parallel, { BusEnabled: true, Channels: 'bad', DataOrder: 0 }), null);
  assert.deepEqual(busArgs(BUS_DEFAULTS.par)[1], { EnableBus: true, Channels: 'mso/d0,mso/d1,mso/d2,mso/d3,mso/d4,mso/d5,mso/d6,mso/d7', DataOrder: 'LSBFirst' });
  // Values from the lines: D0–D2 as 1, 3, 3 (D5 changes: no new value), 4; the end marker at 9.
  const words = [0b001, 0b011, 0b100011, 0b100, 0b100];
  const lg = { lines: [0, 1, 2, 5], stamps: Uint32Array.from([0, 2, 4, 6, 9]), lo: Uint32Array.from(words), hi: new Uint32Array(5), t0: -1e-6, dt: 1e-7 };
  const par = (lines: number[], order: 'MSBFirst' | 'LSBFirst') => parallelOf(1, { kind: 'par', lines, order, clk: null, clkEdge: 'Rising' }, lg);
  const lsb = par([0, 1, 2], 'LSBFirst');
  assert.deepEqual([Array.from(lsb.stamps), Array.from(lsb.data), lsb.slot, lsb.end], [[0, 2, 6], [1, 3, 4], 1, -1e-6 + 9 * 1e-7], 'D0 bit 0: 1, 3, 4');
  assert.deepEqual(Array.from(lsb.states), [STATE.Data, STATE.Data, STATE.Data]);
  assert.deepEqual(Array.from(par([0, 1, 2], 'MSBFirst').data), [4, 6, 1], 'D0 the MSB');
  assert.deepEqual(Array.from(par([2, 1, 0], 'MSBFirst').data), [1, 3, 4], 'the list D2, D1, D0 with D2 the MSB');
  // Clocked on D3: D0–D2 change a little before each rising edge, through a false value (5) the clock leaves out.
  //   entry:  0    1    2    3    4    5    6    7 (end)
  //   D0–D2:  1    1    5    6    6    6    2    2
  //   D3:     0    1    0    0    1    0    0    1
  const clkWords = [0b0001, 0b1001, 0b0101, 0b0110, 0b1110, 0b0110, 0b0010, 0b1010];
  const clg = { lines: [0, 1, 2, 3], stamps: Uint32Array.from([0, 3, 5, 6, 8, 11, 13, 16]), lo: Uint32Array.from(clkWords), hi: new Uint32Array(8), t0: 0, dt: 1e-6 };
  const clocked = (clkEdge: 'Rising' | 'Falling' | 'Either', clk = 3) => parallelOf(0, { kind: 'par', lines: [0, 1, 2], order: 'LSBFirst', clk, clkEdge }, clg);
  const up = clocked('Rising');
  assert.deepEqual([Array.from(up.stamps), Array.from(up.data)], [[3, 8], [1, 6]], 'at each rising edge, the lines before it (the last edge is the end)');
  assert.deepEqual([Array.from(clocked('Falling').stamps), Array.from(clocked('Falling').data)], [[5, 11], [1, 6]], 'falling edges');
  assert.deepEqual(Array.from(clocked('Either').data), [1, 1, 6, 6], 'both edges');
  assert.deepEqual(Array.from(clocked('Rising', 9).data), [], 'a clock not in the record: no words');
  // The clock is the panel's: the device's bus is the same with or without it, and a read back keeps it.
  const withClk: VbBus = { ...BUS_DEFAULTS.par, clk: 9, clkEdge: 'Either' };
  assert.ok(sameOnDevice(withClk, BUS_DEFAULTS.par) && !sameOnDevice(withClk, { ...BUS_DEFAULTS.par, order: 'MSBFirst' }) && sameOnDevice(null, null));
  assert.deepEqual(busLines(withClk), [0, 1, 2, 3, 4, 5, 6, 7, 9], 'the clock line is turned on with the bus');
  assert.deepEqual(withPanelSide([BUS_DEFAULTS.par, BUS_DEFAULTS.par, null], [withClk, { ...withClk, lines: [1] }, withClk]),
    [withClk, BUS_DEFAULTS.par, null], 'kept while the device is unchanged');
  // A capture's decodes: the device's SPI slot, a stale decode of a slot now parallel replaced, slots off dropped.
  const dev = (slot: number) => ({ ...up, slot, data: Uint32Array.of(0xee) });
  const merged = withParallel([dev(2), dev(1), dev(3)], [null, { ...withClk, lines: [0, 1, 2], clk: 3, clkEdge: 'Rising' }, BUS_DEFAULTS.spi, null], clg);
  assert.deepEqual(merged.map((d) => [d.slot, d.data[0]]), [[1, 1], [2, 0xee]], 'by slot: parallel from the lines, SPI as read');
}

// ---------------------------------------------------------------- codec
{
  // The wire bytes of the call every session starts with (TrafficType 0).
  const call = encodeCall('LCI_GetDeviceInfo', 1, { TrafficType: 0 });
  const hex = Buffer.from(call).toString('hex');
  assert.equal(hex, '80010001' + '00000011' + Buffer.from('LCI_GetDeviceInfo').toString('hex') + '00000001' + '08000100000000' + '00');

  // IsSet flags follow their value; enums go by name; unknown arguments are refused.
  const c = decodeCall(encodeCall('LCI_MSO_ConfigureAnalogChannel', 7, { InstrumentHandle: 4, Channel: 'mso/2', VerticalRange: 4, ProbeAttenuation: 'k10x' }));
  assert.equal(c.method, 'LCI_MSO_ConfigureAnalogChannel');
  assert.equal(c.seq, 7);
  assert.equal(c.args.VerticalRangeIsSet, true);
  assert.equal(c.args.ProbeAttenuation, 10);
  assert.equal(c.args.EnableChannelIsSet, false);
  assert.ok(!('EnableChannel' in c.args), 'an unset value is not sent');
  assert.throws(() => encodeCall('LCI_DMM_Read', 1, { Bogus: 1 }), /unknown argument Bogus/);
  assert.throws(() => encodeCall('LCI_MSO_Autosetup', 1, { InstrumentHandle: 1, Flags: 'Sideways' }), /not a LCI_MSO_AutosetupFlags/);

  // Replies: structs by field name, lists, binary, i64; void; the LCI_Exception with its range.
  const read = { TriggerReason: 0, ScopeRawSamples: new Uint8Array([1, 255, 127]), ScopeChannels: [0], ScopeT0OffsetFromTrigger: -47_000_000, VoltageOffsets: [0.5] };
  const got = decodeReply('LCI_MSO_Read', encodeReply('LCI_MSO_Read', 3, read)) as typeof read;
  assert.deepEqual([...got.ScopeRawSamples], [1, 255, 127]);
  assert.deepEqual(got.ScopeChannels, [0]);
  assert.equal(got.ScopeT0OffsetFromTrigger, -47_000_000);
  assert.deepEqual(got.VoltageOffsets, [0.5]);
  assert.equal(decodeReply('LCI_MSO_Stop', encodeReply('LCI_MSO_Stop', 1, undefined)), undefined);
  assert.equal(decodeReply('LCI_PS_QueryOutputsEnabled', encodeReply('LCI_PS_QueryOutputsEnabled', 1, true)), true);
  const json = '{"signature":"lci","version":1,"descr":[{"usage":1,"interpret":2,"data":0.02},{"usage":2,"interpret":2,"data":0.03},{"usage":3,"interpret":2,"data":3}]}';
  const refused = encodeReply('LCI_PS_ConfigureVoltageOutput', 2, undefined, { code: -375961, json });
  assert.throws(() => decodeReply('LCI_PS_ConfigureVoltageOutput', refused), (e: unknown) =>
    e instanceof VbError && e.code === -375961 && JSON.stringify(rangeOf(e)) === '{"given":0.02,"min":0.03,"max":3}');
  assert.throws(() => decodeReply('LCI_DMM_Read', refused), /reply to LCI_PS_ConfigureVoltageOutput/);

  // The HID stream has no framing: a message is complete only when it parses.
  const msg = encodeReply('LCI_MSO_Read', 1, read);
  let partial = 0;
  for (let k = 0; k < msg.length; k++) if (messageEnd(msg.subarray(0, k)) !== -1) partial++;
  assert.equal(partial, 0, 'no prefix of a message counts as whole');
  assert.equal(messageEnd(new Uint8Array([...msg, 0x80, 1])), msg.length);

  // Both framings deliver whole messages however the bytes are split.
  const two = [encodeReply('LCI_DMM_Read', 1, { Measurement: 1.5 }), encodeReply('LCI_DMM_Read', 2, { Measurement: -2 })];
  for (const [cut, wire, isFramed] of [[framedCut, two.map(framed), true], [messageEnd, two, false]] as const) {
    const all = Buffer.concat(wire.map((w) => Buffer.from(w)));
    for (let split = 1; split < all.length; split += 3) {
      const box = new Inbox(cut, isFramed);
      box.push(all.subarray(0, split));
      box.push(all.subarray(split));
      const out = [await box.next(), await box.next()].map((m) => (decodeReply('LCI_DMM_Read', m) as { Measurement: number }).Measurement);
      assert.deepEqual(out, [1.5, -2]);
    }
  }
  const box = new Inbox(framedCut, true);
  box.end();
  await assert.rejects(box.next(), /closed/);
}

// ---------------------------------------------------------------- model
{
  // The clock: 1.5 GHz ÷ 1, 2, 4 or a multiple of 8, never past the memory, at least the slowest clock.
  for (const via of ['net', 'usb'] as const) {
    for (const tdiv of TDIVS) {
      const acq = tdiv * DIVS_X, rate = pickRate(acq, TARGET_POINTS[via]), d = Math.round(MAX_RATE / rate);
      assert.ok(d === 1 || d === 2 || d === 4 || d % 8 === 0, `divisor ${d} at ${tdiv} s/div`);
      assert.ok(rate * acq <= MAX_POINTS, `memory at ${tdiv} s/div`);
      assert.ok(d <= 98304, `slowest clock at ${tdiv} s/div`);
    }
  }
  assert.equal(pickRate(10e-3, 20_000), MAX_RATE / 752);
  assert.equal(pickRate(100e-9, 20_000), MAX_RATE);

  // V = offset + code × range × probe / 120, channel blocks back to back; ±127 marks a clip.
  const raw = new Int8Array([0, 60, 120, -60, 127, 0, 0, 0]);
  const [a, b] = readTraces({ ScopeRawSamples: new Uint8Array(raw.buffer), ScopeChannels: [0, 2], ScopeSamplePeriodInTriggerTicks: 6, VerticalRanges: [4, 7],
    VoltageOffsets: [0, 1], ProbeAttenuations: [1, 10], ScopeT0OffsetFromTrigger: -1_000_000, ScopeDataFormat: 1 }, 1);
  assert.deepEqual([a.ch, b.ch], [0, 2]);
  assert.deepEqual([...a.frame.volts], [0, 0.5, 1, -0.5]);
  near(b.frame.volts[0], 1 + (127 * 100) / 120, 1e-4, 'CH3: 10 V range × 10 probe, offset 1 V');
  assert.equal(a.frame.clipped, false);
  assert.equal(b.frame.clipped, true);
  near(a.frame.xinc, 2e-9, 1e-15, 'sample period from trigger ticks');

  // Logic: entries (u32 LE sample, u64 LE word, bit k = line k), the last an end marker at the record length.
  {
    const stamps = [0, 10, 25, 40], words: [number, number][] = [[0b1, 0], [0b1000, 0b10], [0b1001, 0], [0b1001, 0]];
    const ts = new DataView(new ArrayBuffer(16)), data = new DataView(new ArrayBuffer(32));
    stamps.forEach((x, i) => { ts.setUint32(i * 4, x, true); data.setUint32(i * 8, words[i][0], true); data.setUint32(i * 8 + 4, words[i][1], true); });
    const lg = readLogic({ LARawTimestamps: new Uint8Array(ts.buffer), LARawData: new Uint8Array(data.buffer), LAChannels: [0, 3, 33], LASamplePeriodInTriggerTicks: 3, LAT0OffsetFromTrigger: -20_000 })!;
    near(lg.dt, 1e-9, 1e-18, 'logic sample period: 3 ticks = 1 ns');
    near(lg.t0, -20e-9, 1e-18, 'logic T0 in ps');
    assert.deepEqual([0, 1, 2].map((j) => logicBit(lg, 0, j)), [1, 0, 1], 'D0 per entry');
    assert.deepEqual([0, 1, 2].map((j) => logicBit(lg, 33, j)), [0, 1, 0], 'CLK1 from the high word');
    assert.equal(logicAt(lg, 3, -20e-9 + 9e-9), 0, 'D3 before its change');
    assert.equal(logicAt(lg, 3, -20e-9 + 10e-9), 1, 'D3 from its change');
    assert.equal(logicAt(lg, 0, -20e-9 + 39e-9), 1, 'the last entry holds to the end');
    assert.equal(logicAt(lg, 0, -20e-9 + 40e-9), null, 'nothing past the record');
    assert.equal(logicAt(lg, 0, -21e-9), null, 'nothing before it');
    assert.equal(readLogic({ LAChannels: [] }), null, 'no lines, no logic');
    // CSV: lines alone, a row per change; with a channel, a row per sample and the lines' levels then.
    const only = scopeCsv([], lg, vb().units)!;
    assert.equal(only[0], 'time (s),D0,D3,CLK1\n');
    assert.equal(only.slice(1).join('').trim().split('\n').length, 3, 'a row per change');
    assert.match(only[1], /^-2\.000000000e-8,1,0,0\n-1\.000000000e-8,0,1,1\n/);
    const mixed = scopeCsv([a], lg, vb().units)!;
    assert.equal(mixed[0], 'time (s),CH1 (V),D0,D3,CLK1\n');
    // CH1's samples are 2 ns apart from −1 µs: all before the logic record's start, so its columns are empty.
    assert.match(mixed[1], /^-1\.000000000e-6,0\.00000,,,\n/);
    assert.equal(scopeCsv([], null, vb().units), null);
    // Reference waveforms from that CSV: the CHn (V) columns as Rn (line columns skipped), times as written.
    const back = refsFromCsv(mixed.join(''));
    assert.ok('refs' in back && [...back.refs.keys()].join() === '0', 'CH1 → R1, the lines skipped');
    if ('refs' in back) {
      const r = back.refs.get(0)!;
      near(r.xorig, a.frame.xorig, 1e-15, 'first time'); near(r.xinc, a.frame.xinc, 1e-15, 'sample period');
      assert.equal(r.volts.length, a.frame.volts.length, 'every sample');
      assert.ok(r.volts.every((v, i) => Math.abs(v - a.frame.volts[i]) < 1e-5), 'the volts');
    }
    const two = refsFromCsv('time (s),CH2 (V),CH4 (V)\n0,1,2\n1e-6,3,4\n');
    assert.ok('refs' in two && [...two.refs.keys()].join() === '1,3' && two.refs.get(3)!.volts[1] === 4, 'CH2 → R2, CH4 → R4');
    assert.ok('error' in refsFromCsv(only.join('')), 'lines alone: no channel to load');
    assert.ok('error' in refsFromCsv('time_s,CH1_V\n0,1\n1,2\n'), 'not this panel\'s CSV (the ZOYI\'s)');
    assert.ok('error' in refsFromCsv('time (s),CH1 (V)\n0,1\n'), 'one row');
    const bad = refsFromCsv('time (s),CH1 (V)\n0,1\n1,x\n');
    assert.ok('error' in bad && bad.error.includes('row 3') && bad.error.includes('"x"'), 'a bad cell named');
  }
  // Top, base and amplitude in the browser (meas.ts topBase): a pulse's flat levels, not its overshoot or a spike.
  {
    const n = 4000, yinc = 0.04, frame = (f: (i: number) => number) =>
      ({ ch: 0 as const, seq: 0, xinc: 1e-6, xorig: 0, volts: Float32Array.from({ length: n }, (_, i) => Math.round(f(i) / yinc) * yinc), scale: { yinc, zero: 0, yref: 0 } });
    const pulse = measure(frame((i) => {
      const p = i % 1000;
      return (p < 500 ? 3.3 : 0) + (p >= 0 && p < 20 ? 0.8 * Math.exp(-p / 5) : 0) + (i === 1700 ? -1.2 : 0) + 0.02 * Math.sin(i * 1.7);
    }));
    near(pulse.top, 3.3, 0.03, 'pulse top: the flat level, not the overshoot');
    near(pulse.base, 0, 0.03, 'pulse base, not the spike');
    near(pulse.amp, 3.3, 0.05, 'amplitude = top − base');
    assert.ok(pulse.max > 3.9 && pulse.min < -1, 'max and min keep the overshoot and spike');
    const sine = measure(frame((i) => 2 * Math.sin((2 * Math.PI * i) / 1000)));
    assert.ok(sine.top > 1.9 && sine.top <= 2 && sine.base < -1.9, `a sine: near its peaks (${sine.top}, ${sine.base})`);
    const flat = measure(frame(() => 1));
    assert.ok(flat.top === 1 && flat.base === 1 && flat.amp === 0, 'a flat line');
  }
  // Trigger sources: channels 0–3, then the lines (D0–D31, CLK0–1).
  assert.equal(trigSourceOf('mso/2'), 1);
  assert.equal(trigSourceOf('mso/d5'), DIG_SRC + 5);
  assert.equal(trigSourceOf('mso/clk1'), DIG_SRC + 33);
  assert.equal(trigSourceOf('trig'), EXT_SRC, 'the TRIG input');
  assert.deepEqual([trigSourceName(EXT_SRC), trigSourceLabel(EXT_SRC), isDigSrc(EXT_SRC), isLineSrc(EXT_SRC), isLineSrc(DIG_SRC + 33)], ['trig', 'TRIG', true, false, true]);
  assert.equal(trigSourceName(DIG_SRC + 32), 'mso/clk0');
  assert.equal(trigSourceLabel(DIG_SRC + 31), 'D31');
  assert.equal(trigSourceLabel(2), 'CH3');
  // Line lists as the daemon gives them back: ranges either way up, spaces after the commas (live VB-8034).
  assert.deepEqual(parseLines('mso/d0:3, mso/clk0:1'), [0, 1, 2, 3, 32, 33]);
  assert.deepEqual(parseLines('mso/d7:5,mso/d0'), [7, 6, 5, 0]);
  assert.equal(parseLines('mso/1'), null);
  assert.equal(parseLines('mso/d40'), null);
  // A pattern's first char is its source's first line: 'mso/d1:0' '1X' sets D1 (live VB-8034).
  assert.equal(patternOf('mso/d1:0', '1x'), 'X1' + 'X'.repeat(32));
  assert.equal(patternOf('mso/d0:31, mso/clk0:1', '0' + 'X'.repeat(32) + '1'), '0' + 'X'.repeat(32) + '1');
  assert.equal(patternOf('mso/d0:7', '1'), null, 'a pattern shorter than its source');
  assert.deepEqual(patternTerms('1X0' + 'X'.repeat(30) + '1'), ['D0=1', 'D2=0', 'CLK1=1']);
  assert.deepEqual(patternTerms(PATTERN_ANY), []);
  // Width limits: the daemon wants lower ≤ upper whatever the mode reads.
  assert.deepEqual(widthLimits('GreaterThanUpperLimit', 5e-4, 1e-4), { LowerLimit: 1e-4, UpperLimit: 1e-4 });
  assert.deepEqual(widthLimits('LessThanLowerLimit', 5e-4, 1e-4), { LowerLimit: 5e-4, UpperLimit: 5e-4 });
  assert.deepEqual(widthLimits('InsideLimits', 5e-4, 1e-4), { LowerLimit: 1e-4, UpperLimit: 5e-4 });
  assert.deepEqual(widthLimits('OutsideLimits', 1e-4, 5e-4), { LowerLimit: 1e-4, UpperLimit: 5e-4 });
  // Zoom of a stopped capture: 1-2-5 steps around the pointer, inside the record (1 ms/div, trigger in the middle).
  const rec = screenWindow({ tdiv: 1e-3, pos: 50 });
  assert.deepEqual(rec, { t0: -5e-3, span: 1e-2 });
  const z1 = nextVbZoom(rec, null, { step: -1, at: 0.5 }, 0)!;
  near(z1.span, 5e-3, 1e-15, 'one step in: 500 µs/div'); near(z1.t0, -2.5e-3, 1e-15, 'around the pointer');
  near(nextVbZoom(rec, null, { step: -1, at: 0 }, 0)!.t0, -5e-3, 1e-15, 'at the left edge: it stays put');
  assert.equal(nextVbZoom(rec, z1, { step: 1, at: 0.5 }, 0), null, 'out to the whole record: no zoom');
  assert.equal(nextVbZoom(rec, null, { step: 1, at: 0.5 }, 0), null, 'never wider than the record');
  near(nextVbZoom(rec, z1, { pan: 1 }, 0)!.t0, 0, 1e-15, 'a pan stops at the record end');
  near(nextVbZoom(rec, z1, { pan: -0.2 }, 0)!.t0, -3.5e-3, 1e-15, 'a pan by screens');
  near(nextVbZoom(rec, { t0: 0, span: 2e-5 }, { step: -1, at: 0.5 }, 1.5e-5)!.span, 1.5e-5, 1e-18, 'no narrower than the least');
  // Deep memory: the record, 16 screens up to 100 ms (never less than the screen), the trigger in its middle.
  const dw = (tdiv: number, pos: number) => Object.values(deepWindow({ tdiv, pos })).map((x) => +x.toPrecision(12));
  assert.deepEqual(dw(5e-4, 10), [-0.04, 0.08], '500 µs/div: 16 screens');
  assert.deepEqual(dw(1e-3, 10), [-0.05, 0.1], '1 ms/div: 100 ms');
  assert.deepEqual(dw(2e-3, 10), [-0.05, 0.1], '2 ms/div: the same record');
  assert.deepEqual(dw(1e-2, 10), [-0.01, 0.1], '10 ms/div: the screen itself, its trigger where the screen has it');
  assert.deepEqual(dw(1, 0), [0, 10]);
  // The overview's buckets joined to their neighbours': an edge on a boundary shows; flat noise stays as it was.
  {
    const j = joinedSpans([0, 0, 5, 5, 0], [0, 0, 5, 5, 0]);
    assert.deepEqual([Array.from(j.lo), Array.from(j.hi)], [[0, 0, 0, 5, 0], [0, 0, 5, 5, 5]], 'each boundary edge drawn once');
    const k = joinedSpans([1, 0.9, 1.05], [1.1, 1.2, 1.15]);
    assert.deepEqual([Array.from(k.lo), Array.from(k.hi)].map((x) => x.map((v) => +v.toFixed(3))), [[1, 0.9, 1.05], [1.1, 1.2, 1.15]], 'noise unchanged');
  }
  // Its view: the time/div's width, a moved one keeping the time at `at` in place, inside the record.
  assert.equal(deepRescale({ tdiv: 2e-3, pos: 10 }, null), null, 'not moved: the screen');
  const rv = (v: { t0: number; span: number } | null) => v && [+v.t0.toPrecision(12), +v.span.toPrecision(12)];
  assert.deepEqual(rv(deepRescale({ tdiv: 2e-3, pos: 10 }, { t0: 0.01, span: 0.01 })), [0.005, 0.02], 'its middle kept');
  assert.deepEqual(rv(deepRescale({ tdiv: 2e-3, pos: 10 }, { t0: 0.04, span: 0.01 }, 1)), [0.03, 0.02], 'kept inside the record');
  assert.equal(deepRescale({ tdiv: 1e-2, pos: 10 }, { t0: 0.01, span: 0.01 }), null, 'the whole record: the screen');
  assert.deepEqual([nextTdiv(1e-3, 1), nextTdiv(1e-3, -1), nextTdiv(1, 1), nextTdiv(TDIVS[0], -1), nextTdiv(1.1e-3, 0)], [2e-3, 5e-4, 1, TDIVS[0], 1e-3]);
  const home = screenWindow({ tdiv: 1e-3, pos: 10 }), deepRec = deepWindow({ tdiv: 1e-3, pos: 10 });
  near(nextVbZoom(deepRec, null, { pan: -10 }, 0, home)!.t0, -0.05, 1e-15, 'a pan from the screen, to the record\'s start');
  assert.deepEqual(nextVbZoom(deepRec, { t0: 0, span: 0.1 }, { pan: 1 }, 0, home), deepRec, 'a view of the whole record stays it');
  near(a.frame.xorig, -1e-6, 1e-15, 'first sample before the trigger');
}

// ---------------------------------------------------------------- deep memory (deep.ts)
{
  // A 0.5 ms record at 1.5 GS/s (2 ticks a sample), 10 % pretrigger; the view: 50 µs from 100 µs.
  assert.equal(deepRate(5e-4), MAX_RATE, '0.5 ms fits the memory at the full rate');
  assert.ok(deepRate(1e-2) * 1e-2 <= MAX_POINTS, '10 ms: the fastest rate that fits');
  const rec = { t0: -5e-5, span: 5e-4 }, args = zoomScopeArgs(rec, { t0: 1e-4, span: 5e-5 }, 1.5e9, 20_000);
  assert.deepEqual([args.ThumbZoomWindowSize, args.ThumbZoomOffset, args.ThumbZoomSamplePeriod], [1_498_500, 600_000, 1500], 'thumbnail: the record, 999 whole buckets');
  // The trigger in the middle of a bucket (an edge there stays in it), the window inside the record, whole samples.
  for (const [r, rate, buckets] of [[rec, 1.5e9, 1000], [{ t0: -0.04, span: 0.08 }, 1.25e7, 1000], [{ t0: -0.05, span: 0.1 }, 1e7 / 0.96, 2980], [{ t0: 0.001, span: 0.01 }, 1e8, 777]] as const) {
    const a = zoomScopeArgs(r, r, rate, 20_000, buckets), start = a.ThumbZoomOffset - a.ThumbZoomWindowSize / 2, native = Math.round(3e9 / rate);
    const at = (-start / a.ThumbZoomSamplePeriod) % 1;
    assert.ok(r.t0 > 0 || Math.abs(at - 0.5) < 1e-6 + 1 / a.ThumbZoomSamplePeriod, `trigger mid-bucket (${at})`);
    assert.ok(start >= r.t0 * 3e9 - 1 && start + a.ThumbZoomWindowSize <= (r.t0 + r.span) * 3e9 + 1, 'inside the record');
    assert.equal(a.ThumbZoomSamplePeriod % native, 0, 'whole samples');
    assert.ok(Math.abs(a.ThumbZoomWindowSize / a.ThumbZoomSamplePeriod / buckets - 1) < 0.01, `~${buckets} buckets`);
  }
  assert.deepEqual([args.MainZoomWindowSize, args.MainZoomOffset, args.MainZoomSamplePeriod], [150_000, 375_000, 7], 'window: centred on the view, ~20 k samples');
  assert.equal(zoomScopeArgs(rec, { t0: 0, span: 1e-6 }, 1.5e9, 20_000).MainZoomSamplePeriod, 2, 'never finer than the record');
  // DataReady records as the live device sends them (keys 0–3 i64, 4 DataID, 5 ConfigID, 7).
  const ev = new DataView(new ArrayBuffer(4 * 16 + 3 * 12));
  [0, 1, 2, 3].forEach((k, i) => { ev.setUint32(i * 16, k, true); ev.setUint32(i * 16 + 4, 8, true); });
  [[4, 50795], [5, 591], [7, 0]].forEach(([k, v], i) => { const o = 64 + i * 12; ev.setUint32(o, k, true); ev.setUint32(o + 4, 4, true); ev.setInt32(o + 8, v, true); });
  assert.deepEqual(dataReady(new Uint8Array(ev.buffer)), { config: 591, data: 50795 });
  assert.equal(dataReady(new Uint8Array(0)), null);
  // PeakDetect: per channel the minimums, then the maximums; codes to volts as Read's.
  const z = { Channels: [0, 2], VerticalRanges: [4, 4], VoltageOffsets: [0, 1], ProbeAttenuations: [1, 1], ScopeDataFormat: 1,
    ThumbRawSamples: Uint8Array.from([-120, 0, 60, 120, 0, 0, 120, 120].map((x) => x & 255)), ThumbCoercedSamplePeriod: 1500, ThumbT0OffsetFromTrigger: -5e7,
    MainRawSamples: Uint8Array.from([0, 120, 0, 0]), MainCoercedSamplePeriod: 2, MainT0OffsetFromTrigger: 1e8 };
  const th = readThumb(z)!;
  near(th.t0, -5e-5, 1e-15);
  assert.deepEqual([th.dt, th.ch.map((c) => c.ch)], [5e-7, [0, 2]]);
  assert.deepEqual([Array.from(th.ch[0].lo), Array.from(th.ch[0].hi), Array.from(th.ch[1].lo), Array.from(th.ch[1].hi)], [[-1, 0], [0.5, 1], [1, 1], [2, 2]], 'mins, then maxs');
  // The lines' zoom read as the live device packs it: 2 bits a line in LAChannels order, the low one the level.
  // D3, D6 and CLK1 (line 33), 3 samples: [D3] [D3 D6 CLK1] [D3 D6 CLK1] → 18 bits.
  const lz = zoomLogic({ LARawTimestamps: new Uint8Array(12), LARawData: Uint8Array.from([0b01000001, 0b01010101, 0b01]), LAChannels: [3, 6, 33], LAT0OffsetFromTrigger: -1e6, CoercedSamplePeriod: 48 })!;
  assert.deepEqual([Array.from(lz.stamps), Array.from(lz.lo), Array.from(lz.hi)], [[0, 1, 3], [8, 72, 72], [0, 2, 2]], 'a change, then the end');
  near(lz.dt, 16e-9, 1e-18);
  near(lz.t0, -1e-6, 1e-15);
  assert.equal(zoomLogic({ LARawTimestamps: new Uint8Array(0), LARawData: new Uint8Array(0), LAChannels: [0] }), null);
  const tr = readTraces(mainRead(z), 1);
  near(tr[0].frame.xorig, 1e-4, 1e-15);
  assert.deepEqual([tr.length, Array.from(tr[0].frame.volts)], [2, [0, 1]], 'the window as a Read');
}

// ---------------------------------------------------------------- end to end: panel → bridge → simulator
const fake = new FakeVb();
const device = await serveFakeVb(fake);
const { http, bridge } = await localBridge();
const Plain = globalThis.WebSocket;
// A page the bridge served: its own origin (Node's WebSocket sends none unless told).
class Page extends Plain {
  constructor(url: string | URL, origin = `http://${bridge}`) { super(url, { headers: { origin } } as never); }
}
const opens = (Socket: typeof WebSocket) => new Promise<boolean>((done) => {
  const ws = new Socket(`ws://${bridge}/vb?host=127.0.0.1`);
  ws.onopen = () => { ws.close(); done(true); };
  ws.onerror = () => done(false);
});
assert.equal(await opens(Page), true, 'the bridge relays for its own pages');
assert.equal(await opens(class extends Page { constructor(u: string | URL) { super(u, 'https://elsewhere.example'); } }), false, 'and refuses other sites');
assert.equal(await opens(Plain), false, 'and clients without an origin');
globalThis.WebSocket = Page;

// --app: the published panel served by the bridge from its site, the last copy kept when the site is down.
{
  const site = createServer((req, res) => {
    const body = req.url === '/panel/' ? 'index' : req.url === '/panel/a.js?v=1' ? 'script' : null;
    res.writeHead(body ? 200 : 404, { 'Content-Type': req.url?.includes('.js') ? 'text/javascript' : 'text/html' });
    res.end(body ?? 'not found');
  });
  await new Promise<void>((ok) => site.listen(0, '127.0.0.1', ok));
  const at = `http://127.0.0.1:${(site.address() as { port: number }).port}`;
  const front = createServer(appServer(`${at}/panel`, null));
  await new Promise<void>((ok) => front.listen(0, '127.0.0.1', ok));
  const get = async (path: string) => {
    const r = await fetch(`http://127.0.0.1:${(front.address() as { port: number }).port}${path}`);
    return [r.status, await r.text(), r.headers.get('content-type')] as const;
  };
  assert.deepEqual(await get('/'), [200, 'index', 'text/html'], '--app serves the site\'s page at /');
  assert.deepEqual(await get('/a.js?v=1'), [200, 'script', 'text/javascript'], 'and its files, query and type kept');
  assert.equal((await get('/missing'))[0], 404, 'and its 404s');
  assert.equal((await get('/%2e%2e/secret'))[0], 404, 'nothing outside the site\'s path: ../ stays inside');
  assert.equal(JSON.parse((await get('/vb/hello'))[1]).bridge, 'virtualbench', 'the bridge still answers /vb/hello');
  await new Promise((ok) => site.close(ok));
  site.closeAllConnections();
  assert.deepEqual(await get('/'), [200, 'index', 'text/html'], 'the site down: the last copy');
  assert.equal((await get('/other'))[0], 502, 'and with no copy and no build, 502');
  front.close();

  // --only: the hello names the families relayed, and another family's path is refused before any dial.
  const all = JSON.parse(hello()), vbOnly = JSON.parse(hello(['vb'])), tekOnly = JSON.parse(hello(['tek']));
  assert.ok(all.vb && all.tek === 4000 && all.vxi11, 'a full bridge says it relays to both');
  assert.ok(vbOnly.vb && vbOnly.tek === undefined, '--only vb: no tek in the hello (the Tektronix card asks for a bridge)');
  assert.ok(tekOnly.vb === false && tekOnly.tek === 4000 && tekOnly.bridge === 'virtualbench', '--only tek: vb false');
  const only = createServer();
  attachBridge(only, { only: ['tek'] });
  await new Promise<void>((ok) => only.listen(0, '127.0.0.1', ok));
  const onlyAt = `127.0.0.1:${(only.address() as { port: number }).port}`;
  const upgrade = (path: string) => new Promise<string>((ok) => {
    const c = createConnection((only.address() as { port: number }).port, '127.0.0.1', () => c.write(`GET ${path}?host=127.0.0.1 HTTP/1.1\r\nHost: ${onlyAt}\r\nOrigin: http://${onlyAt}\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\nSec-WebSocket-Version: 13\r\n\r\n`));
    c.once('data', (d) => { ok(d.toString().split('\r\n')[0]); c.destroy(); });
  });
  assert.equal(await upgrade('/vb'), 'HTTP/1.1 404 Not Found', '--only tek: /vb refused');
  assert.equal(await upgrade('/tek'), 'HTTP/1.1 101 Switching Protocols', '--only tek: /tek relayed');
  only.close();
  only.closeAllConnections();
}

// Plot handles (as the ZOYI scope's): where the tags sit, and what a drag sets.
{
  const s = structuredClone(VB_INITIAL.scope);
  s.ch[0] = { ...s.ch[0], vdiv: 1, offsetDiv: 1 };
  s.ch[2] = { ...s.ch[2], on: true };
  s.trig = { ...s.trig, level: 2 };
  const ids = vbHandles(s, 4).map((g) => g.id);
  assert.deepEqual(ids, ['pos', 'ch0', 'ch2', 'level'], 'position, the channels shown, then the level');
  assert.deepEqual(vbHandles(s, 2).map((g) => g.id), ['pos', 'ch0', 'level'], 'a 2-channel model has no CH3 handle');
  // Up a quarter of the plot is 2 div: CH1's 0 V from +1 to +3 div; the level 2 V up at 1 V/div.
  assert.equal(vbDragPatch(s, 'ch0', 1, 0, -0.25).ch![0].offsetDiv, 3);
  assert.equal(vbDragPatch(s, 'ch0', 1, 0, -1).ch![0].offsetDiv, 4, 'a channel stays within ±4 div');
  assert.equal(vbDragPatch(s, 'level', 2, 0, -0.25).trig!.level, 3, 'the level is clamped to the source\'s screen top (3 V)');
  assert.equal(vbDragPatch(s, 'level', 2, 0, 0.25).trig!.level, 0);
  assert.equal(vbDragPatch(s, 'level', 2, 0, 0.0123).trig!.level, 1.92, 'the level snaps to a 25th of a division');
  assert.equal(vbDragPatch(s, 'pos', 50, 0.2, 0).pos, 70);
  assert.equal(vbDragPatch(s, 'pos', 50, 0.9, 0).pos, 100);
  assert.deepEqual(levelRange(s), { min: -5, max: 3, step: 0.04 });
}

// A connection that hears nothing gives calls up one by one, then the link as lost (here 0.1 s calls, 0.25 s silence).
{
  const sent: Uint8Array[] = [];
  let lostWhy: string | null = null;
  const inbox = new Inbox(framedCut, true);
  const pipe: MsgPipe = {
    via: 'net', send: async (m) => { sent.push(m); }, recv: () => inbox.next(),
    close: (why) => { inbox.end(why); if (why) pipe.onClose?.(why); }, onClose: (why) => { lostWhy = why; },
  };
  const conn = new VbConn(pipe, 250);
  const err = (p: Promise<unknown>) => p.then(() => 'answered', (e: Error) => e.message);
  assert.match(await err(conn.call('LCI_DMM_Read', { InstrumentHandle: 1 }, 100)), /DMM_Read in 0.1 s/);
  // The late reply to the first call is dropped; the second call gets its own.
  const second = conn.call('LCI_DMM_QueryMeasurement', { InstrumentHandle: 1 }, 1000);
  await new Promise((r) => setTimeout(r, 20));
  inbox.push(framed(encodeReply('LCI_DMM_Read', 1, { Measurement: 1, Warning: { code: 0, json: '' } })));
  inbox.push(framed(encodeReply('LCI_DMM_QueryMeasurement', 2, { Function: 0, AutoRange: true, Range: 10 })));
  assert.deepEqual(await second, { Function: 0, AutoRange: true, Range: 10 });
  assert.equal(lostWhy, null);
  for (let i = 0; i < 3 && !conn.closed; i++) await err(conn.call('LCI_DMM_Read', { InstrumentHandle: 1 }, 100));
  assert.equal(conn.closed, true, 'silence past deadMs closes the connection');
  assert.match(lostWhy ?? '', /has not answered for/);
  assert.equal(await err(conn.call('LCI_DMM_Read', { InstrumentHandle: 1 })), 'VirtualBench link closed');
}

await connect({ via: 'net', host: '127.0.0.1', bridge });
assert.equal(vb().link, 'connected', vb().error ?? 'connected');
assert.equal(vb().info?.model, 'VB-8034');
// Device info: the addresses, calibration, temperatures, fan and saved setups.
assert.deepEqual([vb().info?.addrs, vb().info?.mac, vb().info?.iface], [['127.0.0.1', 'fd18::1'], '00:80:2f:00:00:01', 'Ethernet'], 'no link-local address');
{
  const d = await readDetails(), h = await readHealth();
  assert.deepEqual(d.cals.map((c) => [c.inst, c.at, c.months, c.temp]), [['MSO', 1445629884, 12, 48.0625], ['DMM', 1445632325, 12, 47.9375], ['FGEN', 1468540691, 12, 48.0625], ['PS', 1445629978, 12, 48.0625]]);
  assert.deepEqual(d.saved, { names: ['demo.vbconfig', 'bench.vbconfig'], capacity: 12 });
  assert.deepEqual([h.temps.map((x) => [x.id, x.c]), h.fan], [[['ZynqCore', 70.9], ['KintexCore', 70.2], ['Scope', 56], ['DMM', 48], ['FGEN', 50], ['VPSNonIsolated', 35.8125]], 1628.2]);
  assert.deepEqual(h.temps.map((x) => { const off = offCal(d.cals, x); return off && +off.toFixed(2); }), [null, null, 7.94, 0.06, 1.94, -12.25], 'from the temperature at calibration');
  const due = (y: number, m: number, day: number, months: number) => { const x = calDue({ at: new Date(y, m, day, 12).getTime() / 1000, months }); return [x.getFullYear(), x.getMonth(), x.getDate()]; };
  assert.deepEqual([due(2015, 9, 23, 12), due(2024, 0, 31, 1), due(2024, 1, 29, 12), due(2024, 10, 30, 3)], [[2016, 9, 23], [2024, 1, 29], [2025, 1, 28], [2025, 1, 28]], 'the same day, or the month\'s last');
}
// Each model's supply and generator limits (NI's specifications).
assert.deepEqual([30454, 30686, 30900, 31417, 31418, 31419].map((id) => psLimits(productOf(id).model).map((l) => l.i[1])), [[1, 0.5, 0.5], [3, 1, 1], [3, 1, 1], [1, 0.5, 0.5], [3, 1, 1], [3, 1, 1]]);
assert.deepEqual(psLimits('VB-8034').map((l) => l.i[0]), [0.03, 0.01, 0.01], 'the least current limit: 1 % of the range');
assert.deepEqual((['VB-8012', 'VB-8034', 'VB-8054'] as const).map((m) => genMaxHz(m, 'Sine')), [20e6, 20e6, 40e6]);
assert.deepEqual([genMaxHz('VB-8034', 'Square'), genMaxHz('VB-8034', 'Triangle')], [5e6, 1e6]);
// The Digilent Analog Discovery Pro 5000 IDs are the VirtualBenches' counterparts; an unknown one is taken as a VB-8034.
assert.deepEqual([31417, 31418, 31419, 12345].map((id) => [productOf(id).model, productOf(id).channels]),
  [['ADP5250', 2], ['ADP5470', 4], ['ADP5490', 4], ['VB-8034', 4]]);
assert.deepEqual(vb().open, { dmm: true, scope: true, gen: true, ps: true, dig: true });
// Zoom (deep memory) is on from the start over the network; the checks up to its own part below use a screen's record.
await until(() => deepOf(vb()), 'zoom on by default', 5000);
assert.ok((vb().timing?.points ?? 0) > 500_000, `the record at connection is deep memory's (${vb().timing?.points} points)`);
assert.deepEqual([vb().scope.tdiv, vb().scope.pos], [500e-6, 50], 'nothing kept yet: NI\'s 500 µs/div');
near(vb().timing!.points / vb().timing!.rate, deepWindow({ tdiv: 500e-6, pos: 50 }).span, 1e-4, 'its record');
// Another time/div while zoomed at connection: its record, and it stays.
vb().patch('scope', { tdiv: 2e-3 });
await until(() => Math.abs(fake.timing.acq - deepWindow({ tdiv: 2e-3, pos: 50 }).span) < 1e-9, '2 ms/div\'s record on the device', 5000);
await new Promise((r) => setTimeout(r, 600));
assert.equal(vb().scope.tdiv, 2e-3, '2 ms/div stays');
vb().patch('scope', { deep: false, tdiv: 1e-3 });
// The panel sized the record for the link (the simulator starts at the app's 1 M points).
await until(() => (vb().timing?.points ?? Infinity) <= TARGET_POINTS.net * 1.01, `a screen's record (${vb().timing?.points} points)`, 5000);

// Multimeter: readings flow; a function change reaches the device and starts a new trend.
await until(() => vb().dmmCount > 2, 'DMM readings arrive');
vb().patch('dmm', { func: 'RES' });
await until(() => fake.dmm.func === 4 && vb().reading?.over === true, 'resistance on an open input reads OL');
assert.equal(trend.func, 'RES');
vb().patch('dmm', { func: 'DCV', auto: false, range: 100 });
await until(() => fake.dmm.func === 0 && !fake.dmm.auto && fake.dmm.range === 100, 'DC volts, manual 100 V range');

// A reading the meter holds while it settles (live: the first one after switching to AC volts on auto range, 5.2 s)
// is waited for, past the usual 5 s call limit: no error, and a function change made meanwhile goes out after it.
{
  let stalled = false;
  fake.stall = (m) => (m === 'LCI_DMM_Read' && !stalled ? ((stalled = true), 6500) : 0);
  await until(() => stalled, 'a DMM_Read is held');
  vb().patch('dmm', { func: 'DCI', auto: true });
  await new Promise((r) => setTimeout(r, 5500));
  assert.equal(vb().error, null, 'no error at 5.5 s into a held reading');
  assert.equal(vb().link, 'connected');
  await until(() => fake.dmm.func === 2 && vb().dmm.func === 'DCI', 'the function change made during the hold arrives', 5000);
  assert.equal(vb().error, null, 'and still no error');
  const n = vb().dmmCount;
  await until(() => vb().dmmCount > n + 2, 'readings resume after the stall', 5000);
  fake.stall = null;
  vb().patch('dmm', { func: 'DCV', auto: false, range: 100 });
  await until(() => fake.dmm.func === 0 && fake.dmm.range === 100, 'back to DC volts');
}

// A recording already of the new function (as after Restore) is not cleared by the switch, so a Read sent before the
// switch must not reach it: the held DC volts reading (±0.1 mV noise in the simulator) is dropped from the DC current
// trend (±1 µA).
{
  let stalled = false;
  fake.stall = (m) => (m === 'LCI_DMM_Read' && !stalled ? ((stalled = true), 800) : 0);
  await until(() => stalled, 'a DMM_Read is held');
  vb().patch('dmm', { func: 'DCI', auto: true });
  clearTrend(); // a DC current recording, kept through the switch
  await until(() => fake.dmm.func === 2 && trend.stats.n > 3, 'DC current readings recorded', 5000);
  fake.stall = null;
  const vals = Array.from({ length: trend.rec.length }, (_, k) => trend.rec.v(k)).filter((v) => !Number.isNaN(v));
  assert.equal(trend.func, 'DCI');
  assert.ok(vals.every((v) => Math.abs(v) < 5e-6), `no DC volts reading in the DC current trend (${vals.map((v) => v.toExponential(1)).join(' ')})`);
  vb().patch('dmm', { func: 'DCV', auto: false, range: 100 });
  await until(() => fake.dmm.func === 0 && fake.dmm.range === 100, 'back to DC volts');
}

// Distribution: each reading counted at its display digit (5½ digits), never finer than the range's; on the 100 V
// range the simulator's ±0.1 mV noise is all one count, 0.000 V (1 mV a count).
// The trend's typed Y range: what each function reads (DC both signs, the top range).
assert.deepEqual(dmmReads('DCV'), [-300, 300]);
assert.deepEqual(dmmReads('DCI'), [-10, 10]);
assert.deepEqual(dmmReads('ACV'), [0, 265]);
assert.deepEqual(dmmReads('RES'), [0, 1e8]);
assert.deepEqual(dmmReads('CONT'), [0, Infinity]);
near(dmmLsd('DCV', 1.23456, null), 1e-5, 1e-12, '1.23456 V: 10 µV a count');
near(dmmLsd('DCV', 123.456, null), 1e-3, 1e-12, '123.456 V: 1 mV');
near(dmmLsd('DCV', 2e-6, null), 1e-6, 1e-15, 'near 0 on auto: the smallest range\'s digit, 1 µV');
near(dmmLsd('DCV', 2e-6, 100), 1e-3, 1e-12, 'near 0 on the 100 V range: 1 mV');
near(dmmLsd('ACI', 0, 0.5), 5e-6, 1e-15, '0 A on the 0.5 A range');
near(dmmLsd('CONT', 12.3, null), 1e-4, 1e-12, 'no ranges: the value\'s own digit');
// The current input: a manual range names it, auto range stays on the one picked.
const amp = (func: 'DCI' | 'ACI', auto: boolean, range: number, jack: 'mA' | 'A') => ({ func, auto, range, jack });
assert.deepEqual([0.01, 0.1, 1, 10].map((r) => jackOf(amp('DCI', false, r, 'mA'))), ['mA', 'mA', 'A', 'A']);
assert.deepEqual([0.005, 0.05, 0.5, 5].map((r) => jackOf(amp('ACI', false, r, 'A'))), ['mA', 'mA', 'A', 'A']);
assert.deepEqual([jackOf(amp('DCI', true, 10, 'mA')), jackOf(amp('DCI', true, 0.01, 'A'))], ['mA', 'A']);
assert.deepEqual([leastRange(amp('DCI', true, 10, 'mA')), leastRange(amp('DCI', true, 10, 'A')), leastRange(amp('ACI', false, 5, 'mA'))], [0.01, 1, 5]);
// Live: 2 A into the A input reads 0 until the panel picks that input; AC current then starts on it too.
fake.current = { jack: 1, amps: 2 };
vb().patch('dmm', { func: 'DCI', auto: true });
await until(() => fake.dmm.func === 2 && vb().reading !== null && Math.abs(vb().reading!.v) < 1e-3, '2 A into the A input, auto range on mA: about 0');
vb().patch('dmm', { jack: 'A' });
await until(() => fake.dmm.term[0] === 1 && Math.abs((vb().reading?.v ?? 0) - 2) < 1e-3, 'the A input picked: 2 A');
assert.equal(fake.dmm.term[1], 0, 'AC current\'s input not touched yet');
vb().patch('dmm', { func: 'ACV' });
await until(() => fake.dmm.func === 1 && vb().dmm.func === 'ACV', 'AC volts between');
vb().patch('dmm', { func: 'ACI' });
await until(() => fake.dmm.term[1] === 1 && Math.abs((vb().reading?.v ?? 0) - 2) < 1e-3, 'AC current on the same input');
assert.equal(vb().dmm.jack, 'A');
vb().patch('dmm', { jack: 'mA' });
await until(() => fake.dmm.term[1] === 0, 'and back to mA');
fake.current = { jack: 0, amps: 0 };
vb().patch('dmm', { func: 'DCV', auto: false, range: 100 });
await until(() => fake.dmm.func === 0 && fake.dmm.range === 100 && vb().dmm.func === 'DCV', 'back to DC volts');
clearTrend();
await until(() => trend.stats.n > 5, 'readings counted after Clear');
{
  const st = trend.stats, bins = histogram(st.counts, st.lsd);
  near(st.lsd, 1e-3, 1e-12, 'one count is 1 mV on the 100 V range');
  assert.deepEqual([...st.counts.keys()].map((k) => Math.abs(k) < 1e-9), [true], 'the noise is all one count, 0 V');
  assert.equal([...st.counts.values()].reduce((a, b) => a + b), st.n, 'every reading counted once');
  assert.equal(bins.find((b) => Math.abs(b.value) < 1e-9)?.count, st.n, 'and the histogram\'s 0 V bar holds them');
  assert.equal(bins.length, 21, '±10 counts around it');
}
vb().patch('dmm', { func: 'DCV', auto: true });
await until(() => fake.dmm.auto, 'DC volts, auto range');
clearTrend();
await until(() => trend.stats.n > 5, 'readings counted on auto range');
assert.ok(trend.stats.counts.size > 1, `on auto range the noise spreads over the 1 µV counts (${trend.stats.counts.size} values)`);
assert.ok(trend.stats.lsd <= 1e-6 + 1e-15, 'one count 1 µV near 0');

// Gaps: a pause and an overload each leave one (the trend's amber ticks); readings resume after them.
{
  const t0 = Date.now() / 1000;
  pauseDmm(true);
  assert.equal(trend.rec.length - trend.rec.valid, 1, 'a pause is one gap');
  await new Promise((r) => setTimeout(r, 400));
  pauseDmm(false);
  const n = trend.stats.n;
  await until(() => trend.stats.n > n + 1, 'readings resume after the pause');
  const tr = decimate(trend.rec, t0 - 1, Date.now() / 1000 + 1);
  assert.equal(tr.gaps.length, 1, 'the chart has one gap tick');
  assert.ok(tr.gaps[0] >= t0, 'at the pause');
  vb().patch('dmm', { func: 'ACV' });
  vb().set({ dbRef: 0.5 });
  assert.equal(vb().dbRef, 0.5, 'dB rel has its reference on AC volts');
  vb().patch('dmm', { func: 'RES' });
  assert.equal(vb().dbRef, null, 'and loses it on leaving them');
  await until(() => trend.func === 'RES' && vb().reading?.over === true, 'open resistance input: overloads');
  await new Promise((r) => setTimeout(r, 400));
  assert.equal(trend.rec.length, 0, 'overloads from the start: nothing to chart (a gap follows a reading only), the chart says why');
  assert.equal(trend.stats.n, 0, 'nor in the statistics');
  vb().patch('dmm', { func: 'DCV', auto: true });
  await until(() => trend.func === 'DCV' && trend.stats.n > 2, 'back to DC volts');
}
// A saved recording on offer: readings show, and are not recorded until it is restored or discarded. (Storage itself:
// IndexedDB, not in Node; tried in the browser.)
{
  assert.equal(vb().saveState.kind, 'off', 'no IndexedDB here: not saved');
  vb().set({ savedOffer: { func: 'DCV', valid: 10, last: 1, known: true } });
  const n = trend.stats.n, len = trend.rec.length, count = vb().dmmCount;
  await until(() => vb().dmmCount > count + 2, 'readings show while offered');
  assert.equal(trend.stats.n, n, 'not counted');
  assert.equal(trend.rec.length, len, 'nor recorded');
  await discardDmm();
  assert.equal(vb().savedOffer, null, 'Discard ends the offer');
  await until(() => trend.stats.n > n + 1, 'recording carries on');
}
// A full recording: the trend, statistics and CSV stop together; readings still show.
{
  const start = Date.now() / 1000 - REC_MAX;
  clearTrend();
  for (let i = trend.rec.length; i < REC_MAX; i++) trend.rec.push(start + i * 0.5e-3, 1);
  assert.ok(recFull());
  const n = trend.stats.n, count = vb().dmmCount;
  await until(() => vb().dmmCount > count + 2, 'readings still arrive');
  assert.equal(trend.rec.length, REC_MAX, 'nothing more recorded');
  assert.equal(trend.stats.n, n, 'nor counted');
  clearTrend();
  assert.ok(!recFull(), 'Clear starts over');
}
// Logging on a condition (DC volts: the simulator's input follows its supply): armed, a lap, the stop, a function change.
{
  const was = { on: fake.ps.on, v: [...fake.ps.v] };
  const at = async (v: number) => { fake.ps.on = true; fake.ps.v[1] = v; await until(() => Math.abs((vb().reading?.v ?? NaN) - v) < 0.1, `${v} V`); const n = vb().dmmCount; await until(() => vb().dmmCount > n, 'and one more'); }; // Repeat waits for a reading outside
  await at(1);
  await until(() => trend.rec.valid > 1, 'recorded from the start');
  dmmLog.setTrig({ start: { above: true, v: 4 }, stop: { above: false, v: 2 }, repeat: true });
  dmmLog.start();
  const free = trend.rec.valid;
  await at(1.5);
  assert.deepEqual([vb().dmmLog.phase, trend.rec.valid, trend.stats.n, dmmLog.preview.valid > 0], ['armed', free, free, true], 'armed: watched, neither recorded nor counted');
  await at(5);
  assert.equal(vb().dmmLog.phase, 'logging', 'started past 4 V');
  await at(1);
  await at(6);
  assert.deepEqual([vb().dmmLog.phase, trend.rec.sessions.length, trend.rec.sessionLaps()], ['logging', 2, 2], 'Repeat: a second lap');
  vb().patch('dmm', { func: 'RES' });
  await until(() => trend.func === 'RES' && vb().dmmLog.phase === 'free', 'a function change records freely again');
  assert.deepEqual([vb().dmmLog.trig.start, trend.rec.sessions.length], [null, 0]);
  Object.assign(fake.ps, was);
  vb().patch('dmm', { func: 'DCV', auto: true });
  await until(() => trend.func === 'DCV' && trend.stats.n > 2, 'back to DC volts');
}

// Scope: acquires only while shown; CH1 is the 1 kHz 0–5 V square.
assert.equal(vb().frameSeq, 0);
setTab('scope');
await until(() => vb().frameSeq > 2, 'scope frames arrive', 5000);
// The scope page's small panel: read there too, beside the captures, and its reading in a line.
{
  const n = vb().dmmCount, k = scopeData.captures;
  await until(() => vb().dmmCount > n + 3 && scopeData.captures > k + 3, 'the meter is read while the scope captures', 8000);
  await until(() => vb().reading?.over === false, 'a DC reading');
  assert.match(dmmText(vb()), /^DC voltage -?\d+(\.\d+)? [mµ]?V$/);
  assert.equal(dmmText({ ...vb(), dmmPaused: true }), '', 'paused: none');
  assert.equal(dmmText({ ...vb(), reading: null }), '', 'none yet');
  assert.equal(dmmText({ ...vb(), reading: { v: Infinity, at: 0, over: true } }), 'DC voltage OL');
}
let m = scopeData.meas.get(0)!;
near(m.freq, 1000, 5, 'CH1 frequency');
near(m.vpp, 5, 0.3, 'CH1 Vpp');

// The generator on CH2: 10 kHz, 2 Vpp sine.
vb().patch('gen', { freq: 10e3, amp: 2, out: true });
patchVbChannel(1, { on: true, vdiv: 0.5, probe: 1 });
await until(() => fake.gen.running && fake.ch[1].on && scopeData.meas.has(1), 'CH2 shows the generator', 5000);
const seen = vb().frameSeq;
await until(() => vb().frameSeq > seen + 1, 'more frames');
m = scopeData.meas.get(1)!;
near(m.freq, 10e3, 100, 'CH2 frequency');
near(m.vpp, 2, 0.15, 'CH2 Vpp');
// Input impedance and bandwidth limit: their own call, read back; the vertical settings stay.
const calls0 = fake.calls.filter((c) => c.method === 'LCI_MSO_ConfigureAnalogChannel').length;
patchVbChannel(1, { imp: 50, bwLimit: true });
await until(() => fake.ch[1].imp === 1 && fake.ch[1].bw === 20e6, 'CH2 at 50 Ω, 20 MHz on the device');
await until(() => vb().scope.ch[1].imp === 50 && vb().scope.ch[1].bwLimit, 'and read back');
assert.equal(fake.calls.filter((c) => c.method === 'LCI_MSO_ConfigureAnalogChannel').length, calls0, 'no ConfigureAnalogChannel for them');
patchVbChannel(1, { imp: 1e6, bwLimit: false });
await until(() => fake.ch[1].imp === 0 && fake.ch[1].bw === 350e6 && !vb().scope.ch[1].bwLimit, 'back to 1 MΩ, full bandwidth');
// An out-of-range frequency is clamped to the device's limit, which the panel then shows.
vb().patch('gen', { freq: 50e6 });
await until(() => vb().gen.freq === 20e6 && fake.gen.freq === 20e6, 'generator frequency clamped to 20 MHz');

// An edit made while a flush is in flight survives that flush's readback and reaches the device after it.
const handle = fake.handle.bind(fake);
let editedDuring = false;
fake.handle = (conn, method, a) => {
  if (method === 'LCI_FGEN_ConfigureStandardWaveform' && a.Frequency === 2000 && !editedDuring) { editedDuring = true; vb().patch('gen', { amp: 3 }); }
  return handle(conn, method, a);
};
vb().patch('gen', { freq: 2000 });
await until(() => fake.gen.freq === 2000 && fake.gen.amp === 3, 'an edit during a flush goes out after it');
await new Promise((r) => setTimeout(r, 200));
assert.equal(vb().gen.amp, 3, 'the readback did not undo the edit');
assert.equal(vb().gen.freq, 2000);
fake.handle = handle;

// Normal sweep with the level out of reach waits; Force takes one.
vb().patch('scope', { sweep: 'NORM', trig: { ...vb().scope.trig, level: 10 } });
await until(() => fake.trig.level === 10 && vb().stat === 'ARM', 'normal sweep waits for a trigger', 3000);
const waiting = await settled(() => vb().frameSeq, 'no frame without a trigger');
await new Promise((r) => setTimeout(r, 300));
assert.equal(vb().frameSeq, waiting, 'no frame without a trigger');
// The daemon holds each Read ~250 ms without a trigger; a change made meanwhile waits behind it, not longer.
{
  const t0 = Date.now();
  vb().patch('scope', { trig: { ...vb().scope.trig, level: 9 } });
  await within(1000, () => fake.trig.level === 9, 'a change while a Read is held reaches the device');
  assert.ok(Date.now() - t0 < 600, `the change took ${Date.now() - t0} ms`);
  assert.equal(fake.calls.filter((x) => x.method === 'LCI_MSO_QueryAcquisitionStatus').length, 0, 'frames come from held Reads, no status polls');
  await until(() => fake.acq.state === 1, 'armed again on the new level');
}
await scopeForce();
await until(() => vb().frameSeq > waiting, 'Force acquires a frame');
// The status bar's frames/s counts captures (scopeData.captures): on while running, none while stopped.
{
  const c0 = scopeData.captures;
  vb().patch('scope', { sweep: 'AUTO' });
  await until(() => scopeData.captures > c0 + 3, 'captures counted');
  vb().set({ run: false });
  await until(() => vb().stat === 'STOP', 'stopped');
  const c1 = await settled(() => scopeData.captures, 'none while stopped');
  await new Promise((r) => setTimeout(r, 400));
  assert.equal(scopeData.captures, c1, 'none while stopped');
  vb().set({ run: true });
}

// Zoom: only a stopped capture; a setting, Run or Esc (resetZoom) ends it.
{
  zoomScope({ step: -1, at: 0.5 });
  assert.equal(vb().zoom, null, 'no zoom while running');
  vb().set({ run: false });
  await until(() => vb().stat === 'STOP', 'stopped');
  zoomScope({ step: -1, at: 0.5 });
  near(vb().zoom?.span ?? 0, (DIVS_X * vb().scope.tdiv) / 2, 1e-12, 'zoomed in a step');
  zoomScope({ pan: -1 });
  near(vb().zoom?.t0 ?? 1, screenWindow(vb().scope).t0, 1e-12, 'panned to the start');
  resetZoom();
  assert.equal(vb().zoom, null, 'reset');
  zoomScope({ step: -1, at: 0.5 });
  vb().patch('scope', { pos: vb().scope.pos });
  assert.equal(vb().zoom, null, 'a setting ends it');
  zoomScope({ step: -1, at: 0.5 });
  vb().set({ run: false });
  await until(() => vb().stat === 'STOP', 'stopped again');
  zoomScope({ step: -1, at: 0.5 });
  const scopeCalls = () => fake.calls.filter((x) => x.method.startsWith('LCI_MSO')).length, calls = await settled(scopeCalls, 'the stop\'s own calls');
  vb().set({ xy: true });
  assert.equal(vb().zoom, null, 'X-Y ends it');
  zoomScope({ step: -1, at: 0.5 });
  assert.equal(vb().zoom, null, 'no zoom in X-Y');
  await new Promise((r) => setTimeout(r, 100));
  assert.equal(scopeCalls(), calls, 'X-Y is view-only: no call to the scope');
  vb().set({ xy: false, run: true });
}

// Auto with no trigger in reach fires after the panel's timeout (twice the record, at least 40 ms), not the daemon's
// own ~0.5 s: set at connect, and again for a new timebase.
const autoFor = (tdiv: number) => Math.max(0.04, 2 * tdiv * DIVS_X);
assert.equal(fake.autoTimeout, autoFor(vb().scope.tdiv), 'auto-trigger timeout set at connect');
vb().patch('scope', { sweep: 'AUTO' });
const tdiv0 = vb().scope.tdiv;
vb().patch('scope', { tdiv: 1e-3 });
await until(() => fake.autoTimeout === autoFor(1e-3) && fake.timing.acq === 1e-3 * DIVS_X, 'auto-trigger timeout follows the timebase');
{
  await until(() => vb().stat === 'AUTO', 'untriggered frames in Auto');
  const n = vb().frameSeq, t0 = Date.now();
  await until(() => vb().frameSeq >= n + 10, 'ten untriggered frames', 4000);
  const per = (Date.now() - t0) / 10;
  assert.ok(per < 300, `an untriggered frame every ${per.toFixed(0)} ms (record 10 ms, auto timeout 40 ms)`);
}
vb().patch('scope', { tdiv: tdiv0, trig: { ...vb().scope.trig, level: 0 } });
await until(() => fake.autoTimeout === autoFor(tdiv0), 'timeout back with the timebase');

// A clip: the ADC's end codes mark the frame and its measurements; the levels stay out of the statistics, the
// frequency doesn't. CH1's 5 V square at 0.2 V/div is far past its range.
{
  const vdiv0 = vb().scope.ch[0].vdiv;
  patchVbChannel(0, { vdiv: 0.2 });
  await until(() => vb().scope.ch[0].vdiv === 0.2 && scopeData.traces[0]?.frame.clipped === true, 'a clipped frame');
  resetScopeStats();
  const n = vb().frameSeq;
  await until(() => vb().frameSeq >= n + 3, 'three clipped frames');
  assert.equal(scopeData.meas.get(0)?.clipped, true, 'the measurements say clipped');
  const vppStat = scopeData.stats.get('0:vpp');
  assert.ok(vppStat?.run.n === 0 && vppStat.skipped >= 2, 'no Vpp statistics from a clip (left out, counted)');
  assert.ok((scopeData.stats.get('0:freq')?.run.n ?? 0) >= 2, 'frequency statistics through a clip');
  patchVbChannel(0, { vdiv: vdiv0 });
  await until(() => scopeData.traces[0]?.frame.clipped === false && scopeData.meas.get(0)?.clipped === false, 'unclipped again');
}

// The wider readouts: statistics for every one (MEAS_KEYS); phase and delay of CH2–CH4 against CH1; a setting
// starts the statistics over.
{
  const frames = async (k: number) => { const n = vb().frameSeq; await until(() => vb().frameSeq >= n + k, `${k} frames`); };
  patchVbChannel(2, { on: true });
  await until(() => scopeData.meas.has(2), 'CH3 on');
  await frames(4);
  assert.ok(MEAS_KEYS.every((k) => scopeData.stats.has(`0:${k}`)), 'statistics for every readout');
  near(scopeData.stats.get('0:duty')!.run.mean, 50, 1, 'CH1 duty mean 50 %');
  near(scopeData.stats.get('0:amp')!.run.mean, 5, 0.1, 'CH1 amplitude 5 V');
  near(scopeData.meas.get(2)!.freq, 50e3, 50, 'CH3 50 kHz');
  // The simulator's CH3 sine rises through 0 V at each whole millisecond, where CH1's square rises.
  const m3 = scopeData.meas.get(2)!, pt = scopeData.traces.find((x) => x.ch === 2)!.frame.xinc;
  assert.ok(Math.abs(m3.delay) < 2 * pt, `CH3 delay against CH1 about 0: ${m3.delay}`);
  assert.ok(Math.abs(m3.phase) < 1, `CH3 phase about 0°: ${m3.phase}`);
  assert.ok(Number.isNaN(scopeData.meas.get(0)!.phase), 'none for CH1 itself');
  patchVbChannel(2, { vdiv: 0.5 });
  assert.equal(scopeData.stats.size, 0, 'a setting starts the statistics over');
  await frames(2);
  assert.ok(scopeData.stats.size > 0, 'and they come back');
  patchVbChannel(2, { on: false, vdiv: 1 });
  await until(() => !scopeData.meas.has(2), 'CH3 off again');
}

// MATH: two channels combined per sample in the browser, its measurements under MATH_KEY; ÷ R; a source off: none.
{
  patchVbChannel(1, { on: true });
  await until(() => scopeData.traces.length === 2, 'CH1 and CH2 captured');
  vb().set({ math: { ...vb().math, op: 'SUB', a: 0, b: 1 } });
  const same = (m: Float32Array | undefined, x: Float32Array, y: Float32Array, f: (p: number, q: number) => number) =>
    !!m && m.length === x.length && m.every((v, i) => Math.abs(v - f(x[i], y[i])) < 1e-6);
  assert.ok(same(scopeData.math?.volts, scopeData.traces[0].frame.volts, scopeData.traces[1].frame.volts, (p, q) => p - q), 'CH1 − CH2 at once from the held traces');
  const n = vb().frameSeq;
  await until(() => vb().frameSeq > n + 1, 'new frames');
  assert.ok(same(scopeData.math?.volts, scopeData.traces[0].frame.volts, scopeData.traces[1].frame.volts, (p, q) => p - q), 'CH1 − CH2 each frame');
  assert.ok(Number.isFinite(scopeData.meas.get(MATH_KEY)?.vpp), 'MATH measured');
  assert.deepEqual([...scopeData.marks.keys()], [0, 1, MATH_KEY], 'and where, of each source');
  vb().set({ measMark: '4:vpp' });
  assert.equal(measMarkOf(scopeData, vb().measMark)?.src, MATH_KEY, 'MATH\'s Vpp tapped');
  vb().set({ math: { ...vb().math, op: 'MUL', perR: true }, mathR: 50 });
  assert.ok(same(scopeData.math?.volts, scopeData.traces[0].frame.volts, scopeData.traces[1].frame.volts, (p, q) => (p * q) / 50), 'CH1 × CH2 ÷ 50 Ω');
  // The one-channel operations need their input alone; the integral is 0 where the view starts, also after a zoom of the
  // stopped capture, and ends as the input's area over the view.
  vb().set({ math: { ...vb().math, op: 'DIV', perR: false } });
  const [p1, p2] = scopeData.traces.map((x) => x.frame), dv = scopeData.math!;
  assert.ok(dv.volts.every((v, i) => dv.off?.[i] || (p2.volts[i] === 0 ? v === 0 : Math.abs(v - p1.volts[i] / p2.volts[i]) < 1e-3 * Math.abs(v) + 1e-6)), 'CH1 ÷ CH2 per sample');
  vb().set({ run: false, math: { ...vb().math, op: 'INT', b: 2 } });
  const zeroAt = () => { const f = scopeData.math!, w = vb().zoom ?? { t0: -(vb().scope.pos / 100) * 10 * vb().scope.tdiv }; return f.volts[Math.min(f.volts.length - 1, Math.max(0, Math.round((w.t0 - f.xorig) / f.xinc)))]; };
  assert.equal(zeroAt(), 0, 'the integral of CH1, CH3 off: 0 at the screen\'s left');
  const before = scopeData.math, seq = vb().mathSeq;
  zoomScope({ step: -1, at: 0.9 });
  assert.ok(vb().zoom && scopeData.math !== before && vb().mathSeq > seq, 'worked out again as the view moves');
  assert.equal(zeroAt(), 0, 'and 0 at the zoom\'s left');
  resetZoom();
  vb().set({ run: true, math: { ...vb().math, op: 'SUB' } });
  assert.equal(scopeData.math, null, 'a source off: no MATH');
  assert.equal(vb().measMark, null, 'and its marker dropped');
  assert.equal(scopeData.meas.has(MATH_KEY), false, 'nor its measurements');
  vb().set({ math: VB_INITIAL.math, mathR: VB_INITIAL.mathR });
  patchVbChannel(1, { on: false });
  await until(() => scopeData.traces.length === 1, 'CH2 off again');
}

// Persistence: each capture adds once to its channel's grid; a setting of the scope or of the persistence clears it
// (that capture left out); a Stop adds nothing; X-Y none; a finite setting fades (the weights stay under the count).
{
  const p = scopeData.persist, frames = async (k: number) => { const n = vb().frameSeq; await until(() => vb().frameSeq >= n + k, `${k} frames`); };
  vb().set({ persist: PERSIST_INFINITE });
  await frames(1);
  const r0 = p.records;
  await frames(3);
  assert.ok(p.records >= r0 + 3, 'a record a capture');
  assert.ok(p.max[0] > 0 && p.max[1] === 0 && p.grids[1].every((v) => v === 0), 'CH1 only (CH2 off)');
  assert.ok(p.max[0] <= p.records, '∞: never above the count');
  patchVbChannel(0, { offsetDiv: 1 });
  await frames(1);
  assert.ok(p.records <= 1, 'a scope setting clears it');
  await frames(2);
  assert.ok(p.records >= 1, 'and it fills again');
  vb().set({ run: false });
  await until(() => vb().stat === 'STOP', 'stopped');
  const held = await settled(() => p.records, 'nothing while stopped');
  await new Promise((r) => setTimeout(r, 300));
  assert.equal(p.records, held, 'nothing while stopped');
  clearPersist();
  assert.ok(p.records === 0 && p.max.every((m) => m === 0), 'Clear');
  vb().set({ persist: 250, run: true });
  await frames(2);
  await new Promise((r) => setTimeout(r, 1500));
  await until(() => p.records > 10, 'more than ten records');
  assert.ok(p.max[0] < p.records / 2, `250 ms fades: peak ${p.max[0]} of ${p.records} records`);
  vb().set({ xy: true });
  await frames(1);
  const inXy = p.records;
  await frames(3);
  assert.equal(p.records, inXy, 'none in X-Y');
  vb().set({ xy: false });
  await frames(2);
  vb().set({ interp: 'linear' });
  await frames(1);
  assert.ok(p.records <= 1, 'another interpolation clears it (the same samples drawn otherwise)');
  vb().set({ interp: VB_INITIAL.interp, persist: 0 });
  await frames(2);
  assert.equal(p.records, 0, 'off: cleared, none added');
  patchVbChannel(0, { offsetDiv: 0 });
}

// Frame history: every capture kept (≤ 100), newest last; stopped, one shown in the held one's place (readouts and
// MATH from it, the statistics and persistence untouched, the zoom kept); Run goes back; other channels on clear it.
{
  const h = () => scopeData.history, frames = async (k: number) => { const n = vb().frameSeq; await until(() => vb().frameSeq >= n + k, `${k} frames`); };
  vb().set({ persist: PERSIST_INFINITE });
  await frames(4);
  assert.ok(h().length >= 4 && h().at(-1)!.traces === scopeData.traces, 'kept, the held one last');
  assert.equal(historyOn(vb()), false, 'not while running');
  vb().set({ run: false });
  await until(() => vb().stat === 'STOP' && historyOn(vb()), 'stopped');
  const n = h().length, held = scopeData.traces, stats = scopeData.stats.get('0:vpp')!.run.n, recs = scopeData.persist.records, seq = vb().frameSeq;
  zoomScope({ step: -1, at: 0.5 });
  const zoom = vb().zoom;
  showHistory(1);
  assert.ok(vb().scopeBack === 1 && scopeData.traces === h()[n - 2].traces && vb().frameSeq > seq, 'the one before');
  near(scopeData.meas.get(0)!.vpp, measure(h()[n - 2].traces[0].frame).vpp, 1e-9, 'its readouts');
  assert.deepEqual(scopeData.marks.get(0), measureWithMarks(h()[n - 2].traces[0].frame).marks, 'and markers');
  assert.equal(vb().zoom, zoom, 'the zoom kept');
  stepHistory(1);
  assert.equal(vb().scopeBack, 2, 'an older one');
  showHistory(Infinity);
  assert.ok(vb().scopeBack === n - 1 && scopeData.traces === h()[0].traces, 'the oldest');
  stepHistory(1);
  assert.equal(vb().scopeBack, n - 1, 'no further');
  assert.ok(scopeData.stats.get('0:vpp')!.run.n === stats && scopeData.persist.records === recs && h().length === n, 'statistics, persistence, history untouched');
  showHistory(0);
  assert.ok(vb().scopeBack === 0 && scopeData.traces === held, 'the held one again');
  showHistory(3);
  vb().set({ run: true });
  assert.ok(vb().scopeBack === 0 && scopeData.traces === held, 'Run: back to the held one');
  await frames(2);
  patchVbChannel(1, { on: true });
  await until(() => scopeData.traces.length === 2, 'CH2 on');
  await frames(1);
  assert.ok(h().every((c) => c.traces.length === 2), 'other channels on: cleared');
  patchVbChannel(1, { on: false });
  await until(() => scopeData.traces.length === 1, 'CH2 off again');
  await frames(1);
  clearHistory();
  assert.ok(h().length <= 2, 'Clear (the held one, a capture since)');
  await until(() => h().length >= 100, 'a hundred captures', 20_000);
  await frames(3);
  assert.equal(h().length, 100, 'never more than 100');
  vb().set({ persist: 0 });
}

// References: a copy of a channel's capture (not the live buffer), kept across frames and channel changes; cleared.
{
  const seq = vb().refSeq, live = scopeData.traces[0].frame;
  assert.equal(freezeRef(0), true, 'CH1 frozen');
  assert.equal(freezeRef(1), false, 'CH2 has no trace (off)');
  const r1 = scopeData.refs[0]!;
  assert.ok(r1.volts !== live.volts && r1.volts.every((v, i) => v === live.volts[i]), 'a copy of CH1');
  assert.ok(vb().refSeq > seq, 'redrawn');
  const n = vb().frameSeq;
  await until(() => vb().frameSeq > n + 1, 'new frames');
  assert.equal(scopeData.refs[0], r1, 'kept across frames');
  assert.deepEqual(loadRefCsv('time (s),CH3 (V)\n0,1\n1e-6,2\n'), { chans: [2] }, 'CSV into R3');
  assert.ok(scopeData.refs[0] === r1 && scopeData.refs[2]?.volts.length === 2, 'R1 untouched');
  clearRef(0); clearRef(2);
  assert.deepEqual(scopeData.refs, [null, null, null, null], 'cleared');
}

// Auto with nothing connected: the device turns every channel off (warning 374303) and then can't run (−375958).
// The panel puts its settings back and says so; frames keep coming.
{
  const before = vb().scope;
  fake.noSignal = true;
  await scopeAuto();
  fake.noSignal = false;
  assert.match(vb().error ?? '', /no signal/, 'Auto reports finding no signal');
  assert.deepEqual(vb().scope.ch.map((c) => c.on), before.ch.map((c) => c.on), 'the channels stay as they were');
  assert.deepEqual(fake.ch.map((c) => c.on), before.ch.map((c) => c.on), 'and are on again in the device');
  const n = vb().frameSeq;
  await until(() => vb().frameSeq > n + 1, 'frames keep coming after Auto found nothing', 4000);
}
// Every channel off: the scope waits (no Run the device would refuse), and resumes when one comes on.
{
  set({ error: null });
  const ons = vb().scope.ch.map((c) => c.on);
  vb().patch('scope', { ch: vb().scope.ch.map((c) => ({ ...c, on: false })) });
  await until(() => vb().stat === 'STOP' && fake.ch.every((c) => !c.on), 'no channel on: the scope stops');
  const n = await settled(() => vb().frameSeq, 'no channel on');
  await new Promise((r) => setTimeout(r, 400));
  assert.equal(vb().frameSeq, n);
  assert.equal(vb().error, null, 'and reports no error');
  // A device whose channels another program turned off: the refused Run reads them back.
  vb().patch('scope', { ch: vb().scope.ch.map((c, i) => ({ ...c, on: ons[i] })) });
  await until(() => vb().frameSeq > n + 1, 'frames resume with a channel on', 4000);
  fake.ch = fake.ch.map((c) => ({ ...c, on: false }));
  await until(() => vb().scope.ch.every((c) => !c.on) && vb().stat === 'STOP', 'channels turned off elsewhere show as off', 4000);
  assert.equal(vb().error, null, 'without an error');
  vb().patch('scope', { ch: vb().scope.ch.map((c, i) => ({ ...c, on: ons[i] })) });
  await until(() => fake.ch[0].on && vb().frameSeq > n + 3, 'and come back on', 4000);
}
// Pattern and pulse-width triggers, in Normal sweep with D0–D7 on (the simulator's 100 kHz counter) and CH1 the
// ---------------------------------------------------------------- the device's FFT (devFft.ts)
{
  // 80 ms at 12.5 MS/s: 1 M samples, padded to 2^20 (bins of 11.92 Hz); Auto: 1000 resolutions of 12.5 Hz in bins,
  // Full: half the rate in buckets of 128 bins (4096).
  const rec = { t0: -0.04, span: 0.08 }, bin = 12.5e6 / 2 ** 20;
  const auto = devFftArgs(rec, 12.5e6, 1, false, 'Hanning'), full = devFftArgs(rec, 12.5e6, 1, true, 'FlatTop');
  assert.deepEqual([auto.MainZoomWindowSize, auto.MainZoomOffset, auto.FFTChannel, auto.FFTWindowType], [240e6, 0, 1, 'Hanning']);
  near(auto.FFTZoomMaxFrequency, 12500, 1e-6, 'Auto: 1000 resolutions');
  near(auto.FFTZoomDeltaFrequency / bin, 1, 1e-5, 'a bin a point');
  near(full.FFTZoomMaxFrequency, 6.25e6, 1e-3, 'Full: half the rate');
  assert.equal(Math.round(full.FFTZoomDeltaFrequency / bin), 128, 'buckets of 128 bins');
  assert.ok(full.FFTZoomMaxFrequency / full.FFTZoomDeltaFrequency <= DEV_FFT_POINTS, 'at most DEV_FFT_POINTS');
  assert.ok(full.FFTZoomDeltaFrequency / bin > 128, 'a hair over: the device takes whole bins');
  assert.equal(auto.MainZoomSamplePeriod, Math.floor(240e6 / 256), 'a few samples of the window');
  // From past the DC's lobe: Hanning's 2 resolutions are 2.1 bins, so from bin 3 (asked half a bin on).
  near(auto.FFTZoomMinFrequency / bin, 3.5, 1e-9, 'past the DC\'s lobe');
  near(full.FFTZoomMinFrequency / bin, 6.5, 1e-9, 'Flat Top: 5 resolutions, 5.2 bins (the device starts at 0 for buckets so wide)');
  // An answer: 1000 samples at 1 MS/s (bins of 1e6 / 1024 Hz) from bin 3, CH3 second among those on at 1 V × 10; a
  // sine's bin 100 (point 97, |X| = 3 + 4i → 5): amplitude 2 × 5 ÷ 1000 codes.
  const b1 = 1e6 / 1024, re = new DataView(new ArrayBuffer(4 * 200)), im = new DataView(new ArrayBuffer(4 * 200));
  re.setFloat32(4 * 97, 3, true); im.setFloat32(4 * 97, 4, true);
  const d = devSpectrum({ FFTRealSamples: new Uint8Array(re.buffer), FFTImaginarySamples: new Uint8Array(im.buffer), FFTSize: 1000, FFTDeltaFrequency: b1, FFTStartFrequency: 3 * b1,
    VerticalRanges: [3, 4], ProbeAttenuations: [1, 10] }, 1, 1e6, 'Hanning')!;
  assert.deepEqual([d.samples, d.per, d.sp.amp.length, d.sp.from], [1000, 1, 200, 0], 'every point read: no DC in them');
  near(d.sp.x0!, 3 * b1, 1e-9, 'from the start frequency');
  near(d.sp.amp[97], (2 * 5 * voltsPerCode(4, 10)) / 1000, 1e-9, 'peak volts');
  near(d.sp.resHz, 1000, 1e-9);
  near(d.sp.topHz, 5e5, 1e-9);
  near(findPeak(d.sp, 0.01, 'HANN').hz, 100 * b1, 1e-6, 'the peak\'s frequency');
  // Buckets of 8 bins (the device starts at 0): a point at the middle of its bucket, the first (the DC's) left out.
  const c = devSpectrum({ FFTRealSamples: new Uint8Array(re.buffer), FFTImaginarySamples: new Uint8Array(im.buffer), FFTSize: 1000, FFTDeltaFrequency: 8 * b1, FFTStartFrequency: 0 }, 0, 1e6, 'Hanning')!;
  assert.deepEqual([c.per, c.sp.from], [8, 1]);
  near(c.sp.x0!, 4 * b1, 1e-9, 'the first bucket\'s middle');
  // FlatTop's lobe: 5 resolutions, 5.12 bins: from bin 6, the first point past it when the answer starts at bin 3.
  assert.equal(devSpectrum({ FFTRealSamples: new Uint8Array(re.buffer), FFTImaginarySamples: new Uint8Array(im.buffer), FFTSize: 1000, FFTDeltaFrequency: b1, FFTStartFrequency: 3 * b1 }, 0, 1e6, 'FlatTop')!.sp.from, 3);
  assert.equal(devSpectrum({ FFTSize: 1000, FFTDeltaFrequency: 0 }, 0, 1e6, 'Hanning'), null, 'no spectrum');
}

// 1 kHz 0–5 V square. Each frame's trigger is where the condition says; a width out of reach waits.
// Deep memory: the event session; the record fills the memory and is read through the window and the thumbnail (no
// Read); the zoom is live and moves the window; a setting moves the ConfigID and frames go on; the lines come from
// their own zoom read; stopped, a zoom reads the held record again; off, the record is the screen again.
// A fake WebHID interface of the VirtualBench: a connection of its own to the simulator (framed TCP), the reports cut
// and joined as the device does (512 bytes: id 0xD5, u16 LE length, up to 509 bytes of the unframed stream).
class FakeHid {
  opened = false;
  sent = 0;
  calls: string[] = [];
  productName = 'NI VB-8034';
  collections = [{ usagePage: 0xff00, usage: 1 }];
  private sock: Socket | null = null;
  private fns = new Set<(e: { reportId: number; data: DataView }) => void>();
  private out = new Uint8Array(0);
  private back = new Uint8Array(0);
  async open() {
    const sock = createConnection(9090, '127.0.0.1');
    await new Promise<void>((ok, no) => { sock.once('connect', () => ok()); sock.once('error', no); });
    sock.on('data', (d) => {
      this.back = joined(this.back, d);
      for (let n; (n = framedCut(this.back)) > 0;) {
        const msg = this.back.subarray(4, n);
        this.back = this.back.slice(n);
        for (let i = 0; i < msg.length; i += 509) {
          const r = new Uint8Array(511), piece = msg.subarray(i, i + 509);
          r[0] = piece.length & 0xff; r[1] = piece.length >> 8; r.set(piece, 2);
          setTimeout(() => { for (const fn of this.fns) fn({ reportId: 0xd5, data: new DataView(r.buffer) }); });
        }
      }
    });
    this.sock = sock;
    this.opened = true;
  }
  async sendReport(id: number, data: BufferSource) {
    assert.equal(id, 0xd5);
    const d = new Uint8Array(data as ArrayBuffer), n = d[0] | (d[1] << 8);
    assert.equal(d.length, 511, 'a whole report');
    if (n === 0xffff) return;
    if (n === 0xfffe) return void this.sock?.end();
    this.out = joined(this.out, d.subarray(2, 2 + n));
    for (let e; (e = messageEnd(this.out)) > 0;) {
      const msg = this.out.slice(0, e);
      this.out = this.out.slice(e);
      this.sent++;
      this.calls.push(decodeCall(msg).method);
      this.sock!.write(framed(msg));
    }
  }
  async close() { this.sock?.destroy(); this.opened = false; }
  addEventListener(_: 'inputreport', fn: (e: { reportId: number; data: DataView }) => void) { this.fns.add(fn); }
  removeEventListener(_: 'inputreport', fn: (e: { reportId: number; data: DataView }) => void) { this.fns.delete(fn); }
}
const joined = (a: Uint8Array, b: Uint8Array) => { const r = new Uint8Array(a.length + b.length); r.set(a); r.set(b, a.length); return r; };
let hidGranted: FakeHid[] = [];
Object.defineProperty(globalThis.navigator, 'hid', { configurable: true, value: { getDevices: async () => hidGranted, requestDevice: async () => hidGranted } });

async function checkDeep() {
  assert.equal(vb().deepOk, true, 'the event session opened');
  const frames = (n: number, what: string) => { const k = vb().frameSeq; return until(() => vb().frameSeq >= k + n, what, 8000); };
  const calls = (m: string) => fake.calls.filter((c) => c.method === m).length;
  const shows = (t0: number, span: number, what: string) => until(() => {
    const f = scopeData.traces[0]?.frame;
    return !!f && Math.abs(f.xorig - t0) < span * 1e-3 && Math.abs(f.xinc * f.volts.length - span) < span * 0.01;
  }, what, 8000);
  const tdiv0 = vb().scope.tdiv, pos0 = vb().scope.pos, dig0 = vb().scope.dig;
  // 1 ms/div, trigger 10 % in: a 10 ms screen in the record, 100 ms with the trigger in the middle.
  vb().patch('scope', { deep: true, tdiv: 1e-3, pos: 10, sweep: 'AUTO' });
  await until(() => stored[ZOOM_KEY] === JSON.stringify({ tdiv: 1e-3, pos: 10 }), 'the zoom\'s view kept');
  await until(() => near0(fake.timing.acq, 0.1) && near0(fake.timing.pre, 0.05), 'the record: 100 ms, the trigger in its middle');
  await frames(3, 'deep frames');
  assert.deepEqual([vb().scope.tdiv, vb().scope.pos], [1e-3, 10], 'the time/div and trigger position kept when the record is read back');
  const reads = calls('LCI_MSO_Read'), zooms = calls('LCI_MSO_ZoomReadScope');
  await frames(2, 'more deep frames');
  assert.equal(calls('LCI_MSO_Read'), reads, 'the record is never read whole');
  assert.ok(calls('LCI_MSO_ZoomReadScope') >= zooms + 2, 'one zoom read a frame');
  assert.ok((vb().timing?.points ?? 0) > 0.9 * MAX_POINTS, `the memory filled: ${vb().timing?.points}`);
  {
    const th = scopeData.thumb!, f = scopeData.traces[0].frame;
    assert.ok(Math.abs(th.ch[0].lo.length - THUMB_POINTS) <= 5, `the thumbnail: ~1000 buckets (${th.ch[0].lo.length})`);
    assert.ok(th.ch[0].lo.every((v, j) => v <= th.ch[0].hi[j]), 'minimum ≤ maximum');
    assert.ok(th.t0 >= -0.05 - 1e-9 && th.t0 < -0.05 + th.dt, `the thumbnail: from the record's start, within a bucket (${th.t0})`);
    near(((-th.t0 / th.dt) % 1), 0.5, 0.01, 'the trigger in the middle of a bucket');
    near(th.dt * th.ch[0].lo.length, 0.1, 2e-4, 'over all of it');
    near(f.xorig, -1e-3, 1e-7, 'the plot: the screen at its time/div');
    near(f.xinc * f.volts.length, 1e-2, 1e-4, 'and no more');
    assert.ok(f.volts.length >= TARGET_POINTS.net * 0.7 && f.volts.length <= TARGET_POINTS.net * 1.2, `${f.volts.length} samples drawn`);
  }
  // A time/div step is the view's width: 2 ms/div lies in the same 100 ms record, so nothing goes to the device.
  const timings = calls('LCI_MSO_ConfigureTiming');
  zoomScope({ step: 1, at: 0.5 });
  assert.deepEqual([vb().scope.tdiv, vb().zoom], [2e-3, null], 'the wheel steps the time/div');
  await shows(-2e-3, 2e-2, 'the plot widens to 2 ms/div');
  assert.equal(calls('LCI_MSO_ConfigureTiming'), timings, 'the same record: no new timing');
  // A drag moves the view in the record; the Time/div control keeps its middle.
  zoomScope({ pan: 1 });
  near(vb().zoom!.t0, 1.8e-2, 1e-12, 'moved by a view');
  await shows(1.8e-2, 2e-2, 'the plot shows the moved view');
  vb().patch('scope', { tdiv: 1e-3 });
  await until(() => Math.abs((vb().zoom?.t0 ?? 0) - 2.3e-2) < 1e-12 && vb().zoom?.span === 1e-2, 'another time/div keeps the moved view\'s middle');
  await shows(2.3e-2, 1e-2, 'the plot follows');
  assert.equal(calls('LCI_MSO_ConfigureTiming'), timings, 'still the same record');
  // A step to 500 µs/div: 16 screens (80 ms), so a new record; the time at the pointer stays put.
  zoomScope({ step: -1, at: 0 });
  assert.deepEqual([vb().scope.tdiv, vb().zoom?.span], [5e-4, 5e-3]);
  near(vb().zoom!.t0, 2.3e-2, 1e-12, 'anchored at the pointer');
  await until(() => near0(fake.timing.acq, 0.08) && near0(fake.timing.pre, 0.04), 'the record: 80 ms');
  await shows(2.3e-2, 5e-3, 'frames of the new record at the view');
  assert.equal(vb().error, null, vb().error ?? 'no error');
  // A setting moves the ConfigID: the next IDs are tried, frames go on, the view stays.
  const id0 = fake.configId, view = vb().zoom;
  patchVbChannel(0, { vdiv: vb().scope.ch[0].vdiv * 2 });
  await until(() => fake.configId > id0, 'the ConfigID moved');
  await frames(3, 'frames after the setting');
  assert.equal(vb().error, null, vb().error ?? 'no error');
  assert.deepEqual(vb().zoom, view, 'a V/div change keeps the view');
  // The lines: from their own zoom read, over the view.
  vb().patch('scope', { dig: { ...vb().scope.dig, on: vb().scope.dig.on.map((x, k) => k === 0) } });
  await until(() => scopeData.logic?.lines.includes(0) === true, 'the lines in deep memory');
  {
    const lg = scopeData.logic!;
    near(lg.t0, view!.t0, 5 * lg.dt, 'over the view');
    near(lg.t0 + lg.stamps[lg.stamps.length - 1] * lg.dt, view!.t0 + view!.span, 0.02 * view!.span, 'all of it');
    assert.ok(lg.stamps.length > 2, 'the lines change in it');
  }
  // Stopped: a drag and a time/div move over the held record, read again without a capture (its ConfigID still
  // good after the new timing).
  set({ run: false });
  await until(() => vb().stat === 'STOP', 'stopped');
  const runs = calls('LCI_MSO_Run');
  zoomScope({ pan: -1 });
  await shows(1.8e-2, 5e-3, 'the stopped record read at the moved view');
  vb().patch('scope', { tdiv: 1e-3 });
  await shows(1.55e-2, 1e-2, 'and at another time/div');
  assert.equal(calls('LCI_MSO_Run'), runs, 'no capture');
  assert.equal(vb().error, null, vb().error ?? 'no error');
  set({ run: true });
  // The trigger position ends the moved view; deep memory off: the record is a screen again, read whole.
  vb().patch('scope', { pos: 20 });
  await until(() => vb().zoom === null && near0(fake.timing.pre, 0.05), 'the trigger position: back to the screen');
  vb().patch('scope', { deep: false, tdiv: tdiv0, pos: pos0, dig: dig0 });
  await until(() => !deepOf(vb()) && (vb().timing?.points ?? Infinity) <= TARGET_POINTS.net * 1.01, 'deep memory off: a screen\'s record');
  const r0 = calls('LCI_MSO_Read');
  await frames(2, 'frames read whole');
  assert.ok(calls('LCI_MSO_Read') > r0, 'Read again');
}
const near0 = (a: number, b: number) => Math.abs(a - b) <= Math.abs(b) * 1e-9;

// The device's FFT of CH1's 1 kHz 0–5 V square (fundamental 4/π × 2.5 V): the screen's record, then a stopped
// capture read again for another window, then deep memory's whole record; never more than about half the time.
async function checkDevFft() {
  const fftCalls = () => fake.calls.filter((c) => c.method === 'LCI_MSO_ZoomReadScope' && c.args.EnableFFT).length;
  const peakOf = (what: string) => {
    const d = devFft.last!, p = findPeak(d.sp, vb().scope.ch[0].vdiv, 'HANN');
    near(p.hz, 1000, 2 * d.sp.binHz, `${what}: the peak at 1 kHz (${p.hz})`);
    near(p.amp, (4 / Math.PI) * 2.5, 0.08, `${what}: its level (${p.amp})`);
    return p;
  };
  assert.equal(deepOf(vb()), false, 'the screen\'s record');
  const { tdiv, pos } = vb().scope;
  set({ fft: true, fftSrc: 0, fftDev: true, fftDevWin: 'Hanning', fftSpan: 'AUTO', run: true });
  await until(() => devFft.last?.ch === 0 && devFft.last.window === 'Hanning', 'a device spectrum', 8000);
  const d = devFft.last!, n = vb().timing!.points;
  assert.ok(Math.abs(d.samples - n) <= 2, `every sample of the record (${d.samples} of ${n})`);
  assert.equal(d.record, false);
  const own = findPeak(spectrumOf(scopeData.traces[0].frame, 'HANN'), vb().scope.ch[0].vdiv, 'HANN'), dev = peakOf('screen');
  near(dev.amp, own.amp, own.amp * 0.03, `the panel's level alike (${own.amp})`);
  // Paced: a spectrum per its own cost at most.
  const f0 = fftCalls(), c0 = scopeData.captures;
  await until(() => scopeData.captures >= c0 + 12, 'captures', 8000);
  assert.ok(fftCalls() - f0 <= (scopeData.captures - c0) / 2 + 1, `fewer spectra than captures (${fftCalls() - f0} of ${scopeData.captures - c0})`);
  // Stopped: another window reads the held record again.
  set({ run: false });
  await until(() => vb().stat === 'STOP', 'stopped');
  await until(() => fake.fftLeftOn === 0, 'the device\'s FFT turned off after its read (left on, every capture pays for it)');
  const runs = fake.calls.filter((c) => c.method === 'LCI_MSO_Run').length;
  set({ fftDevWin: 'FlatTop' });
  await until(() => devFft.last?.window === 'FlatTop', 'the stopped record, Flat Top');
  peakOf('flat top');
  await until(() => fake.fftLeftOn === 0, 'and off again');
  assert.equal(fake.calls.filter((c) => c.method === 'LCI_MSO_Run').length, runs, 'no capture');
  // Deep memory's whole record (500 µs/div: 80 ms, 1 M samples): its resolution, Auto in bins, Full in buckets.
  vb().patch('scope', { deep: true, tdiv: 5e-4, pos: 50 });
  set({ fftRecord: true, fftDevWin: 'Hanning', run: true });
  await until(() => devFft.last?.record === true && devFft.last.window === 'Hanning' && devFft.last.samples > 0.9e6, 'the whole record\'s spectrum', 20000);
  near(devFft.last!.sp.resHz, 12.5, 0.1, 'resolution 12.5 Hz');
  assert.equal(devFft.last!.per, 1, 'Auto: every bin');
  peakOf('record');
  set({ fftSpan: 'FULL' });
  await until(() => (devFft.last?.per ?? 0) > 1, 'Full: buckets', 20000);
  assert.ok(devFft.last!.sp.amp.length <= DEV_FFT_POINTS + 1, `${devFft.last!.sp.amp.length} points`);
  {
    // The first bucket (0 to 1.5 kHz: the DC and the fundamental) left out: the 3rd harmonic is the peak, to a bucket.
    const d = devFft.last!, p = findPeak(d.sp, vb().scope.ch[0].vdiv, 'HANN');
    assert.equal(d.sp.from, 1, 'the DC\'s bucket left out');
    near(p.hz, 3000, d.sp.binHz, `Full: the 3rd harmonic to a bucket (${p.hz})`);
    near(p.amp, (4 / Math.PI / 3) * 2.5 * 0.92, 0.08, `Full: its level, within Hann's scalloping (3 kHz is 0.34 bin off one: −0.65 dB) (${p.amp})`);
  }
  near(devFft.last!.sp.amp.length * devFft.last!.sp.binHz, 6.25e6, 6.25e6 * 0.01, 'to half the rate');
  assert.equal(vb().error, null, vb().error ?? 'no error');
  // Off: the panel's own again, nothing asked of the device.
  set({ fftDev: false, fftRecord: false, fftSpan: 'AUTO', fft: false });
  assert.equal(devFft.last, null, 'forgotten');
  const f1 = fftCalls(), c1 = scopeData.captures;
  await until(() => scopeData.captures >= c1 + 2, 'captures', 8000);
  assert.equal(fftCalls(), f1, 'no device FFT');
  assert.equal(fake.fftLeftOn, 0, 'none left on');
  vb().patch('scope', { deep: false, tdiv, pos });
}

async function checkPatternAndWidth() {
  const setTrig = (p: object) => vb().patch('scope', { trig: { ...vb().scope.trig, ...p } });
  const frames = async (what: string) => {
    const n = vb().frameSeq;
    await until(() => vb().frameSeq > n + 2 && vb().stat === 'TRIG', what, 4000);
    return scopeData.logic!;
  };
  // D0 = 1, D1 = 1, D2 = 0: the counter reaches 3 (mod 8) once every 80 µs.
  const pattern = '110' + 'X'.repeat(31);
  setTrig({ type: 'pattern', pattern });
  await until(() => fake.trig.type === 3 && fake.pattern.pat === pattern && fake.pattern.src === 'mso/d0:31, mso/clk0:1', 'the pattern over all 34 lines');
  {
    const lg = await frames('frames triggered by the pattern'), at = (k: number, t: number) => logicAt(lg, k, t);
    assert.deepEqual([at(0, 3 * lg.dt), at(1, 3 * lg.dt), at(2, 3 * lg.dt)], [1, 1, 0], 'the pattern holds just after the trigger');
    assert.equal(at(0, -3 * lg.dt) === 1 && at(1, -3 * lg.dt) === 1 && at(2, -3 * lg.dt) === 0, false, 'and not just before');
    assert.equal(vb().scope.trig.type, 'pattern', 'the pattern reads back');
    assert.equal(vb().scope.trig.pattern, pattern);
    assert.equal(vbHandles(vb().scope, 4).some((g) => g.id === 'level'), false, 'no level handle for a pattern');
  }
  fake.pattern = { src: 'mso/d7:0', pat: '1XXXXXXX' }; // another program, the source the other way up
  vb().patch('scope', { dig: { ...vb().scope.dig, threshold: 1.5 } });
  await until(() => vb().scope.trig.pattern === 'XXXXXXX1' + 'X'.repeat(26), 'a pattern over mso/d7:0 reads back as D7');

  // D2 is high 40 µs, low 40 µs. Longer than 30 µs (the lower limit typed past the upper one is sent equal to it).
  setTrig({ type: 'width', src: DIG_SRC + 2, pol: 'Positive', cmp: 'GreaterThanUpperLimit', lo: 100e-6, hi: 30e-6 });
  await until(() => fake.trig.type === 6 && fake.dwidth.src === 'mso/d2' && fake.dwidth.hi === 30e-6 && fake.dwidth.lo === 30e-6, 'a digital pulse width on D2');
  {
    const lg = await frames('frames triggered by a long high pulse on D2');
    assert.deepEqual([logicAt(lg, 2, -35e-6), logicAt(lg, 2, -3 * lg.dt), logicAt(lg, 2, 3 * lg.dt)], [1, 1, 0], 'at the pulse\'s end');
    assert.equal(vb().scope.trig.type, 'width', 'the width trigger reads back');
  }
  setTrig({ pol: 'Negative', cmp: 'LessThanLowerLimit', lo: 50e-6 });
  await until(() => fake.dwidth.pol === 1 && fake.dwidth.cmp === 1 && fake.dwidth.lo === 50e-6, 'a short low pulse');
  {
    const lg = await frames('frames triggered by a short low pulse on D2');
    assert.deepEqual([logicAt(lg, 2, -3 * lg.dt), logicAt(lg, 2, 3 * lg.dt)], [0, 1], 'at the low pulse\'s end');
  }
  setTrig({ pol: 'Positive', cmp: 'GreaterThanUpperLimit', hi: 45e-6 });
  await until(() => fake.dwidth.hi === 45e-6 && vb().stat === 'ARM', 'no pulse that long: Normal waits');
  {
    const n = vb().frameSeq;
    await new Promise((r) => setTimeout(r, 600));
    assert.equal(vb().frameSeq <= n + 1, true, 'no frames while it waits');
  }
  // CH1's high half is 500 µs: between 400 and 600 µs (typed the wrong way round), at 2.5 V.
  setTrig({ src: 0, level: 2.5, cmp: 'InsideLimits', lo: 600e-6, hi: 400e-6 });
  await until(() => fake.trig.type === 5 && fake.awidth.src === 'mso/1' && fake.awidth.level === 2.5 && fake.awidth.lo === 400e-6 && fake.awidth.hi === 600e-6, 'an analog pulse width on CH1');
  {
    await frames('frames triggered by CH1\'s 500 µs pulses');
    const f = scopeData.traces.find((x) => x.ch === 0)!.frame, v = (t: number) => f.volts[Math.round((t - f.xorig) / f.xinc)];
    assert.equal(v(-20e-6) > 4 && v(20e-6) < 1, true, 'CH1 falls at the trigger');
    assert.equal(vb().scope.trig.lo, 400e-6, 'the limits read back in order');
  }
}

// Glitch trigger: a pulse shorter than one logic sample (the simulator's D8: 30 ns every 10 µs). At 1 ms/div a
// sample is ~500 ns, so D8 fires; at 1 µs/div a sample is 1 ns (the lines' rate stops at 1 GS/s), so it waits, as it
// does on D0 (no pulse that short). Set elsewhere, it reads back.
async function checkGlitch() {
  const tdiv0 = vb().scope.tdiv, trig0 = vb().scope.trig;
  const setTrig = (p: object) => vb().patch('scope', { trig: { ...vb().scope.trig, ...p } });
  vb().patch('scope', { tdiv: 1e-3 });
  setTrig({ type: 'glitch', src: DIG_SRC + 8 });
  await until(() => fake.trig.type === 4 && fake.glitch === 'mso/d8', 'a glitch trigger on D8');
  {
    const n = vb().frameSeq;
    await until(() => vb().frameSeq > n + 2 && vb().stat === 'TRIG', 'frames triggered by D8\'s 30 ns pulses', 4000);
    assert.equal(vb().scope.trig.type, 'glitch', 'the glitch trigger reads back');
    assert.equal(logicPeriod(scopeData.logic, null, vb().timing?.rate, 1e-2)! > 30e-9, true, 'the logic sample is longer than the pulse');
    near(logicPeriod(scopeData.logic, null, vb().timing?.rate, 1e-2)!, scopeData.logic!.dt, 1e-15, 'the capture\'s own');
    assert.equal(vbHandles(vb().scope, 4).some((g) => g.id === 'level'), false, 'no level handle for a glitch');
  }
  const waits = async (what: string) => {
    await until(() => vb().stat === 'ARM', what, 4000);
    const n = vb().frameSeq;
    await new Promise((r) => setTimeout(r, 500));
    assert.equal(vb().frameSeq <= n + 1, true, `${what}: no frames`);
  };
  vb().patch('scope', { tdiv: 1e-6 });
  // The panel's timing too: it follows the device's with the readback.
  await until(() => Math.abs(fake.timing.acq - 1e-5) < 1e-12 && !!vb().timing && Math.abs(vb().timing!.points / vb().timing!.rate - 1e-5) < 1e-9, '1 µs/div, read back');
  assert.equal(logicPeriod(null, null, vb().timing?.rate, 1e-5), 1e-9, 'a logic sample of 1 ns at 1 µs/div');
  assert.equal(logicPeriod(scopeData.logic, null, vb().timing?.rate, 1e-5), 1e-9, 'not the last capture\'s, of a 1 ms/div record');
  await waits('a 1 ns logic sample: no glitch is shorter');
  vb().patch('scope', { tdiv: 1e-3 });
  setTrig({ src: DIG_SRC });
  await until(() => fake.glitch === 'mso/d0' && Math.abs(fake.timing.acq - 1e-2) < 1e-12, 'a glitch trigger on D0');
  await waits('D0 has no glitches');
  fake.glitch = 'mso/d5'; // another program; a change of the panel's own reads the trigger back
  vb().patch('scope', { dig: { ...vb().scope.dig, threshold: vb().scope.dig.threshold + 0.05 } });
  await until(() => vb().scope.trig.src === DIG_SRC + 5, 'a glitch trigger set elsewhere reads back');
  vb().patch('scope', { tdiv: tdiv0, trig: trig0, dig: { ...vb().scope.dig, threshold: 1.4 } });
  await until(() => fake.trig.type !== 4, 'the trigger before');
}

// Bus decoding: the simulator's SPI (D10 SCLK, D11 MOSI, D12 CS: A5 3C every 50 µs) and I2C (D13 SDA, D14 SCL: Start,
// W 50, Ack, 3C, Ack, Stop every 100 µs) on slots 1 and 3; each capture's words from one zoom read over the record at
// its own sample period, at their times; a bus set elsewhere reads back; settings off the traffic decode nothing.
async function checkBuses() {
  const dig0 = vb().scope.dig, buses0 = vb().scope.buses, tdiv0 = vb().scope.tdiv;
  const spi: VbBus = { ...BUS_DEFAULTS.spi, clk: 10, data: 11, cs: 12 }, i2c: VbBus = { kind: 'i2c', sda: 13, scl: 14 };
  vb().patch('scope', { tdiv: 20e-6, buses: [spi, null, i2c, null], dig: { ...dig0, on: dig0.on.map((x, k) => x || (k >= 10 && k <= 14)) } });
  await until(() => fake.buses.slots[0]?.type === ENUMS.LCI_MSO_BusType.SPI && fake.buses.slots[2]?.type === ENUMS.LCI_MSO_BusType.I2C, 'SPI on bus0, I2C on bus2');
  {
    const q = fake.buses.slots[0]!.q;
    assert.deepEqual([q.ClockChannel, q.DataChannel, q.ChipSelectChannel, q.WordLength, q.FramingMode, q.ClockIdleTime], ['mso/d10', 'mso/d11', 'mso/d12', 8, 1, 20e-6], 'the SPI settings sent');
  }
  const decoded = async (what: string) => {
    const n = vb().frameSeq;
    await until(() => vb().frameSeq > n + 1 && (scopeData.buses?.length ?? 0) === 2, what, 4000);
    return scopeData.buses!;
  };
  {
    const [a, b] = await decoded('frames carry the decoded buses');
    const lg = scopeData.logic!;
    assert.deepEqual([a.slot, b.slot], [0, 2], 'one decode a slot, by slot');
    near(a.dt, lg.dt, 1e-15, 'read at the record\'s own sample period');
    near(a.t0, lg.t0, lg.dt, 'from the record\'s start');
    near(a.end, lg.t0 + lg.stamps[lg.stamps.length - 1] * lg.dt, 1e-12, 'to its end');
    const marks = (d: VbDecoded, bits: number) => Array.from(d.states, (s, j) => ({ t: d.t0 + d.stamps[j] * d.dt, m: busMark(s, d.data[j], bits) })).filter((x) => x.m);
    const words = marks(a, 8);
    assert.ok(words.length >= 6, 'SPI words in a 200 µs record');
    words.forEach((w, i) => {
      if (w.m!.text === 'A5') assert.equal(words[i + 1] ? words[i + 1].m!.text : '3C', '3C', 'A5 then 3C');
      if (w.m!.text === 'A5') assert.equal(logicAt(lg, 12, w.t + 2 * lg.dt), 0, 'CS low as a word starts');
    });
    const pair = words.findIndex((w, i) => w.m!.text === 'A5' && words[i + 1]?.m!.text === '3C');
    near(words[pair + 1].t - words[pair].t, 9e-6, 2 * lg.dt, '3C 9 µs after A5');
    const i2cText = marks(b, 8).map((x) => x.m!.text).join(' ');
    assert.match(i2cText, /S W 50 A 3C A P/, 'I2C: start, address write, ack, data, ack, stop');
  }
  // Another program's bus on slot 4 reads back; the panel frees its own.
  fake.buses.slots[3] = { type: ENUMS.LCI_MSO_BusType.SPI, q: { BusEnabled: true, DataChannel: 'mso/d1', ClockChannel: 'mso/d0', SampleEdge: 1, WordLength: 12, DataOrder: 1, FramingMode: 0, ChipSelectPolarity: 0, ChipSelectChannel: 'mso/d2', ClockIdleTime: 5e-6 } };
  vb().patch('scope', { buses: [spi, null, null, vb().scope.buses[3]] });
  await until(() => fake.buses.slots[2] === null, 'I2C freed (DeconfigureBus)');
  await until(() => vb().scope.buses[3]?.kind === 'spi', 'a bus set elsewhere reads back');
  assert.deepEqual(vb().scope.buses[3], { kind: 'spi', clk: 0, data: 1, cs: 2, framing: 'idle', csIdle: 'IdleLow', edge: 'Falling', bits: 12, order: 'LSBFirst', idle: 5e-6 }, 'with its settings');
  // 16-bit words: off the traffic (the simulator decodes only its own settings): no words.
  vb().patch('scope', { buses: [{ ...spi, bits: 16 }, null, null, null] });
  await until(() => fake.buses.slots[0]?.q.WordLength === 16 && fake.buses.slots[3] === null, '16-bit words; slot 4 freed');
  {
    const [a] = await decoded('frames after the change').catch(() => [scopeData.buses?.[0]]);
    assert.equal(a && Array.from(a.states).some((s) => s === STATE.Data), false, 'no words');
  }
  // Parallel on D0–D7, the simulator's counter (+1 every 10 µs): values from the capture's lines, no zoom read.
  vb().patch('scope', { buses: [null, BUS_DEFAULTS.par, null, null] });
  await until(() => fake.buses.slots[1]?.type === ENUMS.LCI_MSO_BusType.Parallel && fake.buses.slots[0] === null, 'a parallel bus on bus1');
  assert.deepEqual([fake.buses.slots[1]!.q.Channels, fake.buses.slots[1]!.q.DataOrder], ['mso/d0,mso/d1,mso/d2,mso/d3,mso/d4,mso/d5,mso/d6,mso/d7', 1], 'D0–D7, D0 bit 0');
  const counts = async (what: string, step: (v: number) => number) => {
    const [d] = await decodedOne(what), v = Array.from(d.data), t = Array.from(d.stamps, (s) => d.t0 + s * d.dt);
    assert.equal(d.slot, 1);
    assert.ok(v.length >= 18, `${what}: a value every 10 µs over 200 µs`);
    for (let i = 2; i < v.length; i++) {
      assert.equal(step(v[i]), (step(v[i - 1]) + 1) % 256, `${what}: counts up`);
      near(t[i] - t[i - 1], 10e-6, 2 * d.dt, `${what}: every 10 µs`);
    }
  };
  const decodedOne = async (what: string) => {
    const n = vb().frameSeq;
    await until(() => vb().frameSeq > n + 1 && scopeData.buses?.length === 1, what, 4000);
    return scopeData.buses!;
  };
  const reads = fake.buses.zoomReads;
  await counts('parallel, D7 the MSB', (v) => v);
  assert.equal(fake.buses.zoomReads, reads, 'no zoom read for a parallel bus alone');
  vb().patch('scope', { buses: [null, { ...BUS_DEFAULTS.par, order: 'MSBFirst' }, null, null] });
  await until(() => fake.buses.slots[1]?.q.DataOrder === 0, 'D0 the MSB');
  const rev8 = (v: number) => parseInt(v.toString(2).padStart(8, '0').split('').reverse().join(''), 2);
  await counts('parallel, D0 the MSB', rev8);
  // With SPI on another slot: one zoom read, the device's words and the panel's values by slot.
  vb().patch('scope', { buses: [spi, BUS_DEFAULTS.par, null, null] });
  await until(() => fake.buses.slots[0]?.type === ENUMS.LCI_MSO_BusType.SPI, 'SPI with the parallel bus');
  {
    const [a, b] = await decoded('frames with SPI and parallel');
    assert.deepEqual([a.slot, b.slot], [0, 1]);
    assert.ok(Array.from(a.data).includes(0xa5) && b.data.length >= 18, 'SPI words and parallel values');
  }
  // Another program's parallel bus reads back, lines as listed.
  fake.buses.slots[3] = { type: ENUMS.LCI_MSO_BusType.Parallel, q: { BusEnabled: true, Channels: 'mso/d5,mso/d1,mso/d7', DataOrder: 0 } };
  vb().patch('scope', { dig: { ...vb().scope.dig, threshold: vb().scope.dig.threshold + 0.05 } });
  await until(() => vb().scope.buses[3]?.kind === 'par', 'a parallel bus set elsewhere reads back');
  assert.deepEqual(vb().scope.buses[3], { kind: 'par', lines: [5, 1, 7], order: 'MSBFirst', clk: null, clkEdge: 'Rising' });

  // Clocked on D0 (the counter's bit 0: up every 20 µs), the bus D1–D7: the count's upper bits, one word a clock.
  const clkBus: VbBus = { ...BUS_DEFAULTS.par, lines: [1, 2, 3, 4, 5, 6, 7], clk: 0 };
  vb().patch('scope', { buses: [null, clkBus, null, null] });
  await until(() => fake.buses.slots[1]?.q.Channels === 'mso/d1,mso/d2,mso/d3,mso/d4,mso/d5,mso/d6,mso/d7' && !fake.buses.slots[3], 'D1–D7 on the device');
  const words = async (what: string, every: number) => {
    const [d] = await decodedOne(what), v = Array.from(d.data), t = Array.from(d.stamps, (s) => d.t0 + s * d.dt);
    assert.ok(v.length >= 8, `${what}: words`);
    for (let i = 1; i < v.length; i++) {
      assert.equal(v[i], (v[i - 1] + 1) % 128, `${what}: counts up`);
      near(t[i] - t[i - 1], every, 2 * d.dt, `${what}: a word every ${every * 1e6} µs`);
    }
    return d;
  };
  await words('clocked, rising', 20e-6);
  assert.equal(fake.buses.slots[1]!.q.Channels, 'mso/d1,mso/d2,mso/d3,mso/d4,mso/d5,mso/d6,mso/d7', 'the clock is not the device\'s');
  // A read back (any setting) keeps the clock.
  vb().patch('scope', { dig: { ...vb().scope.dig, threshold: vb().scope.dig.threshold - 0.05 } });
  await until(() => Math.abs(fake.dig.threshold - vb().scope.dig.threshold) < 1e-9, 'threshold sent');
  await new Promise((r) => setTimeout(r, 300));
  assert.deepEqual(vb().scope.buses[1], clkBus, 'the clock survives the read back');
  // Stopped: an edge change re-decodes the capture on screen, without a capture.
  vb().set({ run: false });
  await settled(() => scopeData.captures, 'stopped');
  const held = scopeData.logic, before = scopeData.buses![0].data.length;
  vb().patch('scope', { buses: [null, { ...clkBus, clkEdge: 'Either' }, null, null] });
  await until(() => scopeData.buses?.[0]?.data.length !== before, 'stopped: re-decoded');
  assert.equal(scopeData.logic, held, 'the same capture');
  assert.ok(Math.abs(scopeData.buses![0].data.length - 2 * before) <= 2, 'both edges: twice the words');
  vb().patch('scope', { buses: [null, null, null, null] });
  await until(() => scopeData.buses === null, 'stopped: the lane goes with the bus');
  vb().set({ run: true });

  vb().patch('scope', { tdiv: tdiv0, buses: buses0, dig: dig0 });
  await until(() => fake.buses.slots.every((s) => s === null), 'every bus freed');
  {
    const n = vb().frameSeq;
    await until(() => vb().frameSeq > n + 1, 'frames without buses');
    assert.equal(scopeData.buses, null, 'no decode read without a bus');
  }
}

// Logic analyzer: lines on and read with the channels; at the scope's own rate (set at connect); a digital edge
// trigger; lines alone; the threshold clamped to the device's range; lines turned on elsewhere read back.
{
  const ch0 = vb().scope.ch, trig0 = vb().scope.trig, patchDig = (p: object) => vb().patch('scope', { dig: { ...vb().scope.dig, ...p } });
  assert.equal(fake.dig.auto, true, 'the lines sample at the scope rate');
  patchDig({ on: vb().scope.dig.on.map((_, k) => k < 8 || k === 32) });
  await until(() => fake.dig.on.slice(0, 8).every(Boolean) && fake.dig.on[32] && fake.dig.on.filter(Boolean).length === 9, 'D0–D7 and CLK0 on');
  await until(() => scopeData.logic?.lines.length === 9 && scopeData.traces.length > 0, 'frames carry the lines and the channels');
  {
    const lg = scopeData.logic!, end = lg.stamps.length - 1, rec = lg.stamps[end] * lg.dt;
    const changes = (k: number) => { let n = 0; for (let j = 1; j < end; j++) n += logicBit(lg, k, j) !== logicBit(lg, k, j - 1) ? 1 : 0; return n; };
    near(changes(0), rec * 100e3, 3, 'D0 (50 kHz) changes 100 000 times a second');
    near(changes(1), rec * 50e3, 3, 'D1 half as often');
    near(changes(32), rec * 400e3, 3, 'CLK0 (200 kHz)');
    assert.equal(changes(7) <= Math.ceil(rec * 781.25) + 1, true, 'D7 slowest');
  }
  patchDig({ threshold: 3.5 });
  await until(() => fake.dig.threshold === 3.3 && vb().scope.dig.threshold === 3.3, 'a threshold past 3.3 V is clamped to it');
  patchDig({ threshold: 1.65 });
  await until(() => fake.dig.threshold === 1.65, 'threshold for 3.3 V logic');

  vb().patch('scope', { sweep: 'NORM', trig: { ...vb().scope.trig, src: DIG_SRC + 3, slope: 'Rising' } });
  await until(() => fake.trig.type === 2 && fake.dtrig.src === 'mso/d3' && fake.dtrig.slope === 0, 'digital edge trigger on D3');
  {
    const n = vb().frameSeq;
    await until(() => vb().frameSeq > n + 2 && vb().stat === 'TRIG', 'frames triggered by D3', 4000);
    const lg = scopeData.logic!;
    assert.equal(logicAt(lg, 3, -3 * lg.dt), 0, 'D3 low just before the trigger');
    assert.equal(logicAt(lg, 3, 3 * lg.dt), 1, 'and high just after');
    assert.equal(vb().scope.trig.src, DIG_SRC + 3, 'the digital trigger reads back as itself');
    near(vb().scope.trig.level, trig0.level, 1e-9, 'the analog level kept for later');
  }
  // The TRIG input (the simulator's: the generator's output): a 0–3.3 V square triggers each edge at t = 0, CH2 (the
  // same output) shows it, and the source reads back as TRIG.
  {
    const gen0 = vb().gen, chs = vb().scope.ch;
    vb().patch('gen', { shape: 'Square', freq: 1e3, amp: 3.3, offset: 1.65, duty: 50, out: true });
    vb().patch('scope', { ch: chs.map((c, i) => (i === 1 ? { ...c, on: true, vdiv: 1, offsetDiv: 0 } : c)), trig: { ...vb().scope.trig, src: EXT_SRC, slope: 'Rising' } });
    await until(() => fake.trig.type === 2 && fake.dtrig.src === 'trig' && fake.gen.running && fake.ch[1].on, 'digital edge trigger on TRIG');
    const at0 = async (slope: string) => {
      const n = vb().frameSeq;
      await until(() => vb().frameSeq > n + 2 && vb().stat === 'TRIG' && scopeData.traces.some((x) => x.ch === 1), `frames triggered by TRIG, ${slope}`, 4000);
      const f = scopeData.traces.find((x) => x.ch === 1)!.frame, i0 = Math.round(-f.xorig / f.xinc);
      return [f.volts[i0 - 3] > 1.65, f.volts[i0 + 3] > 1.65];
    };
    assert.deepEqual(await at0('rising'), [false, true], 'the generator low just before t = 0, high just after');
    assert.equal(vb().scope.trig.src, EXT_SRC, 'reads back as TRIG');
    vb().patch('scope', { trig: { ...vb().scope.trig, slope: 'Falling' } });
    await until(() => fake.dtrig.slope === 1, 'falling');
    assert.deepEqual(await at0('falling'), [true, false], 'and on the falling edge');
    vb().patch('gen', gen0);
    vb().patch('scope', { ch: chs, trig: { ...vb().scope.trig, src: DIG_SRC + 3, slope: 'Rising' } });
    await until(() => fake.dtrig.src === 'mso/d3' && fake.gen.running === gen0.out && fake.ch[1].on === chs[1].on, 'back to D3, the generator as it was');
  }
  // A trigger position of 0 %: the record starts at the trigger, sent as one tick of pretrigger at once (0 is refused,
  // and configure's clamp would only send the tick on a second call).
  {
    const pos0 = vb().scope.pos;
    vb().set({ error: null });
    vb().patch('scope', { pos: 0 });
    await until(() => near0(fake.timing.pre, MIN_PRETRIGGER), 'a pretrigger of one tick');
    assert.deepEqual([vb().scope.pos, vb().error], [0, null], 'read back as 0 %, no error');
    vb().patch('scope', { pos: pos0 });
    await until(() => fake.timing.pre > MIN_PRETRIGGER, 'the position back');
  }
  fake.dig.on[20] = true; // another program
  patchDig({ threshold: 1.4 });
  await until(() => vb().scope.dig.on[20] && vb().scope.dig.threshold === 1.4, 'a line turned on elsewhere reads back');
  patchDig({ on: vb().scope.dig.on.map((x, k) => k !== 20 && x) });
  await checkPatternAndWidth();
  await checkGlitch();
  await checkBuses();
  await checkDeep();
  await checkDevFft();

  vb().patch('scope', { sweep: 'AUTO', ch: ch0.map((c) => ({ ...c, on: false })) });
  await until(() => fake.ch.every((c) => !c.on), 'every channel off');
  {
    const n = vb().frameSeq;
    await until(() => vb().frameSeq > n + 2, 'lines alone acquire', 4000);
    assert.equal(scopeData.traces.length, 0, 'no channel traces');
    assert.equal(scopeData.logic?.lines.length, 9);
    assert.equal(vb().error, null, 'and no error');
    const csv = scopeCsv(scopeData.traces, scopeData.logic, vb().units)!;
    assert.match(csv[0], /^time \(s\),D0,D1,D2,D3,D4,D5,D6,D7,CLK0\n$/);
  }
  vb().patch('scope', { ch: ch0, trig: trig0, dig: { ...vb().scope.dig, on: vb().scope.dig.on.map(() => false) } });
  await until(() => fake.dig.on.every((x) => !x) && fake.trig.type === 1 && fake.ch[0].on, 'channels and the analog trigger back, lines off');
  const n = vb().frameSeq;
  await until(() => vb().frameSeq > n + 1 && scopeData.logic === null, 'frames without lines again');
}

setTab('dmm');
await until(() => vb().stat === 'STOP' && fake.acq.state === 0, 'leaving the scope stops it');

// The link benchmark: every test measures, and the scope's settings and the meter are as before afterwards.
{
  const before = vb().scope, timing0 = JSON.stringify(fake.timing), chans0 = JSON.stringify(fake.ch), steps: string[] = [];
  const r = await runBench((x) => steps.push(x));
  assert.equal(benchResults.at(-1), r);
  assert.equal(Number.isFinite(r.rtt.med) && r.rtt.p90 >= r.rtt.med, true, 'round trips timed');
  assert.deepEqual(r.reads.map((x) => x.points), [1_000, 5_000, 20_000, 100_000]);
  assert.equal(r.reads.every((x) => Number.isFinite(x.ms) && x.bytes > x.points * 0.9), true, 'each record read (the rate coerced) and timed');
  assert.equal(r.loops.every((x) => x.fps > 5), true, 'the capture loop ran');
  assert.equal(steps.length, 7, 'progress per step');
  assert.match(benchText([r]), /Read 100,000 pts \| [\d.]+ ms · [\d.]+ MB\/s/);
  assert.equal(vb().scope, before, 'the panel\'s settings untouched');
  assert.equal(JSON.stringify(fake.timing), timing0, 'the device\'s timing put back');
  assert.equal(JSON.stringify(fake.ch), chans0, 'and its channels');
  near(fake.autoTimeout, Math.max(0.04, 2 * before.tdiv * 10), 1e-9, 'and the auto-trigger timeout');
  assert.equal(vb().dmmPaused, false, 'the meter reads again');
}

// Bode: the ranging rule, then the generator into CH2 (its output) and CH4 (the simulator's RC low-pass at DUT_FC):
// gain and phase against the circuit's, the page held while it runs, Stop, and the scope and generator as before.
{
  assert.equal(bodeRange(bodeSteps(10), 10, 25, false), null, 'a peak of 2.5 div keeps the V/div');
  assert.equal(bodeRange(bodeSteps(10), 10, 25, true), 20, 'clipped: a step up');
  assert.equal(bodeRange(bodeSteps(10), 50, 400, true), null, 'clipped at the largest: nothing to step to');
  assert.equal(bodeRange(bodeSteps(10), 10, 0.5, false), 0.2, 'small: the smallest V/div holding it within 3 div');
  assert.equal(bodeRange(bodeSteps(10), 0.2, 0.5, false), null, 'and then kept');

  const scope0 = vb().scope, gen0 = vb().gen, chans0 = JSON.stringify(fake.ch), timing0 = JSON.stringify(fake.timing), auto0 = fake.autoTimeout;
  const asBefore = (what: string) => {
    assert.equal(vb().scope, scope0, `${what}: the panel's scope settings untouched`);
    assert.equal(JSON.stringify(fake.ch), chans0, `${what}: the device's channels put back`);
    assert.equal(JSON.stringify(fake.timing), timing0, `${what}: its timing`);
    assert.equal(fake.autoTimeout, auto0, `${what}: its auto-trigger timeout`);
    assert.deepEqual(vb().gen, gen0, `${what}: the generator's settings as they were`);
    assert.deepEqual([fake.gen.running, fake.gen.freq, fake.gen.shape], [gen0.out, gen0.freq, VB_SHAPES.indexOf(gen0.shape)], `${what}: on the device too`);
  };
  setTab('bode');
  vb().set({ bode: { ...vb().bode, inp: 1, out: 3, start: 1000, stop: 100_000, custom: false, ppd: 5 } });
  const run = vbBodeSweep();
  await until(() => vb().bode.points.length > 0, 'the first point');
  setTab('scope');
  assert.equal(vb().tab, 'bode', 'the page stays while the sweep runs');
  await run;
  const pts = vb().bode.points;
  assert.equal(pts.length, 11, '1 kHz to 100 kHz at 5 a decade: 11 points');
  for (const f of [1e3, 1e4, 1e5]) {
    const p = pts.reduce((b, x) => (Math.abs(Math.log(x.f / f)) < Math.abs(Math.log(b.f / f)) ? x : b));
    const x = p.f / DUT_FC;
    near(p.db, -10 * Math.log10(1 + x * x), 0.3, `gain at ${f} Hz`);
    near(p.ph, (-Math.atan(x) * 180) / Math.PI, 2, `phase at ${f} Hz`);
  }
  assert.equal(vb().bode.running, false);
  asBefore('after a sweep');
  // Kept in the browser with its plan and channels, whatever the settings say after; apart from the ZOYI's.
  const ran = { start: 1000, stop: 100_000, n: 11, ppd: 5, chans: [1, 3] as [number, number] };
  const onDisk = () => parseSaved(stored[BODE_KEY] ?? null);
  assert.deepEqual([vb().bode.ran, vb().bodeSaved.last.points?.pts, onDisk()], [ran, pts, vb().bodeSaved], 'the finished sweep is kept and stored');
  assert.equal(stored['openosc-panel.bode'], undefined, 'nothing under the ZOYI\'s key');
  bodeKept.keep('points', 0, pts.map((p) => ({ f: p.f, v: p.db, ph: p.ph })));
  bodeKept.load('points', 1, 'rc.csv', sweepCsv(pts.slice(0, 4)));
  assert.deepEqual(onDisk().refs.points.map((r) => r?.pts.length), [11, 4], 'R1 kept, R2 from the panel\'s own CSV');
  bodeKept.normalise(0);
  assert.equal(vb().bodeNorm, 0);
  const first = vb().bodeSaved.last.points!;
  // Stopped before its first point: the result shown and the one kept stay as they were.
  const refused = vbBodeSweep();
  vbBodeStop();
  await refused;
  assert.ok(vb().bode.points === pts && vb().bodeSaved.last.points === first, 'a sweep without a point leaves the last result');
  // Stop: the point in progress ends, the rest are left out, and everything goes back.
  vb().set({ bode: { ...vb().bode, start: 100, stop: 100_000, ppd: 20 } });
  const stopping = vbBodeSweep();
  await until(() => vb().bode.points !== pts && vb().bode.points.length >= 2, 'two points');
  vbBodeStop();
  await stopping;
  assert.ok(vb().bode.points.length < 30 && !vb().bode.running, `stopped after ${vb().bode.points.length} of 61 points`);
  asBefore('after a Stop');
  assert.equal(vb().bodeSaved.last.points?.pts.length, vb().bode.points.length, 'a stopped sweep is kept too');
  // An earlier sweep back as the live result, with its plan and channels and not the settings; none while one runs.
  vb().set({ bodeSaved: { ...vb().bodeSaved, last: { points: first } }, bode: { ...vb().bode, inp: 0, out: 2 } });
  bodeKept.restore('points');
  assert.deepEqual([vb().bode.points, vb().bode.ran, vb().bodeRestored.points], [pts, ran, first.time], 'restored');
  assert.deepEqual([vb().bode.inp, vb().bode.out, vb().bode.start], [0, 2, 100], 'the settings stay');
  vb().set({ bode: { ...vb().bode, inp: 1, out: 3 } });
  const again = vbBodeSweep();
  await until(() => vb().bode.points !== pts, 'the new sweep\'s start');
  assert.deepEqual([vb().bodeRestored, vb().bode.points], [{}, []], 'a new sweep: no longer the restored one');
  bodeKept.restore('points');
  assert.deepEqual(vb().bode.points, [], 'no restore while a sweep runs');
  // The link gone mid-sweep clears the page's result; the points it had stay restorable, the references too.
  await until(() => vb().bode.points.length >= 2, 'two points');
  const got = vb().bode.points.length;
  set({ cursors: 'T', fftWin: 'BLACK' });
  await disconnect();
  await again;
  assert.deepEqual([vb().bode.points, vb().bodeRestored, vb().bodeNorm], [[], {}, 0], 'no result after the link, the references as set');
  assert.ok((onDisk().last.points?.pts.length ?? 0) >= got, 'what was swept is kept');
  assert.deepEqual(onDisk().last.points?.ran, { start: 100, stop: 100_000, n: 61, ppd: 20, chans: [1, 3] });
  await connect({ via: 'net', host: '127.0.0.1', bridge });
  assert.equal(vb().bodeSaved.refs.points[0]?.pts.length, 11, 'R1 over a reconnection');
  assert.deepEqual([vb().cursors, vb().fftWin, JSON.parse(stored['openosc-panel-vb-view']).cursors], ['T', 'BLACK', 'T'], 'the view settings too, and kept for a reload');
  set({ cursors: 'OFF', fftWin: 'HANN' });
  bodeKept.clear('points', 0);
  assert.deepEqual([vb().bodeNorm, onDisk().refs.points[0]], [null, null], 'R1 cleared: as measured again');
  bodeKept.load('points', 0, 'x.csv', 'time,volts\n');
  assert.deepEqual([vb().bodeSaved.refs.points[0], /must start with freq_hz/.test(vb().error ?? '')], [null, true], 'another file: refused, with why');
  vb().set({ error: null, bodeSaved: NO_SAVED });
  setTab('dmm');
}

// Supply: a too-low current limit is clamped (+6 V: 30 mA); readouts while on; the DMM measures +25 V.
patchPsOut(0, { i: 0.01 });
await until(() => fake.ps.i[0] === 0.03 && vb().ps.out[0].i === 0.03, '+6 V current limit clamped to 30 mA');
patchPsOut(0, { i: 3 });
patchPsOut(1, { i: 1 });
await until(() => fake.ps.i[0] === 3 && fake.ps.i[1] === 1 && vb().ps.out[0].i === 3, 'a VB-8034 takes 3 A on +6 V and 1 A on +25 V');
patchPsOut(1, { v: 5 });
assert.deepEqual([vb().psCount, psTrend.v[0].length], [0, 0], 'nothing recorded while the outputs are off');
vb().patch('ps', { on: true });
await until(() => vb().psRead !== null && Math.abs(vb().psRead![1].v - 5) < 0.01, 'supply readouts while on');
await until(() => Math.abs((vb().reading?.v ?? 0) - 5) < 0.01, 'the DMM reads the +25 V output');
// Tracking ends with the outputs on: −25 V stays at the level it tracked, not back at the 12 V it was set to before.
patchPsOut(2, { v: -12 });
await until(() => fake.ps.v[2] === -12, '−25 V at 12 V');
vb().patch('ps', { tracking: true });
await until(() => vb().ps.out[2].v === -5, '−25 V follows +25 V');
patchPsOut(1, { v: 3 });
await until(() => vb().ps.out[2].v === -3, 'and its changes');
{
  const levels: number[] = [], set = fake.PS_EnableTracking.bind(fake);
  fake.PS_EnableTracking = (q) => { levels.push(fake.psLevel(2)); set(q); levels.push(fake.psLevel(2)); };
  vb().patch('ps', { tracking: false });
  await until(() => levels.length === 2 && !vb().ps.tracking && vb().ps.out[2].v === -3, 'tracking off');
  assert.deepEqual(levels, [-3, -3], 'no jump');
  patchPsOut(1, { v: 5 });
  await until(() => fake.ps.v[1] === 5 && vb().ps.out[1].v === 5);
  assert.equal(fake.psLevel(2), -3, 'on its own again');
}
// The trend: a row a reading of all three on any page, one row of gaps for a pause of any length, whoever turned them off.
{
  const { v, i } = psTrend, last = () => v[1].length - 1, gaps = () => Array.from({ length: v[0].length }, (_, n) => v[0].v(n)).filter(Number.isNaN).length;
  setTab('dmm');
  const from = vb().psCount;
  await until(() => vb().psCount > from + 2, 'recorded on another page');
  near(v[1].v(last()), 5, 0.01, '+25 V');
  near(v[2].v(last()), -3, 0.01, '−25 V');
  near(i[0].v(last()), 0.00012, 1e-9, 'its current');
  const rows = psTrend.csvRows();
  assert.equal(rows[0], 'Time,ps/+6V (V),ps/+6V (A),ps/+6V (W),ps/+25V (V),ps/+25V (A),ps/+25V (W),ps/-25V (V),ps/-25V (A),ps/-25V (W)');
  assert.match(rows.at(-1)!, /Z,(-?\d+\.\d{5},){3}4\.99710,0\.00012,0\.00060,-3\.00290,0\.00012,0\.00036$/);
  fake.ps.on = false; // by another program
  await until(() => vb().psRead === null && gaps() === 1, 'a gap');
  fake.ps.on = true;
  await until(() => vb().psRead !== null && !Number.isNaN(v[0].v(last())), 'and on');
  vb().patch('ps', { on: false });
  await until(() => !fake.ps.on && vb().psRead === null && gaps() === 2, 'outputs off, no readouts');
  const kept = vb().psCount;
  await new Promise((r) => setTimeout(r, 600));
  assert.equal(vb().psCount, kept, 'no row a reading while off');
  psTrend.clear();
  assert.deepEqual([vb().psCount, v[0].length, psTrend.csvRows().length], [0, 0, 1]);
}

// Disconnect releases every session and leaves the generator running.
await disconnect();
assert.equal(vb().link, 'disconnected');
assert.deepEqual(Object.values(fake.holders), [null, null, null, null]);
assert.equal(fake.gen.running, true);

// NI's app holding the device's SFP session: zoom's event session is refused (−375915), the message names the cause,
// the rest works and the record is a screen's.
// Another model meanwhile, its meter left on the A input: both taken at connection.
fake.sfpReserved = true;
fake.product = 30454;
fake.dmm.term[0] = 1;
await connect({ via: 'net', host: '127.0.0.1', bridge });
assert.deepEqual([vb().info?.model, vb().dmm.func, vb().dmm.jack], ['VB-8012', 'DCV', 'A'], 'a VB-8012 on the A input');
patchPsOut(0, { i: 2 });
await until(() => fake.ps.i[0] === 1 && vb().ps.out[0].i === 1, 'a VB-8012 stops at 1 A on +6 V');
assert.equal(vb().link, 'connected');
assert.equal(vb().deepOk, false, 'no zoom');
assert.match(vb().error ?? '', /another program holds the scope's event session/, 'the cause named');
assert.ok((vb().timing?.points ?? Infinity) <= TARGET_POINTS.net * 1.01, 'a screen\'s record');
await disconnect();
fake.sfpReserved = false;
fake.product = 30686;
fake.dmm.term[0] = 0;

// A range another program set that the panel's V/div doesn't give (as live: 10 V at the tip with ×10, shown as 1 V/div,
// whose own request is 4 V, the simulator's 5): a sweep's put-back sends the device's range again; a change made in
// the panel sends the panel's, and the next put-back keeps that.
fake.ch[2] = { ...fake.ch[2], on: true, probe: 10, range: 10, offset: 0 };
await connect({ via: 'net', host: '127.0.0.1', bridge });
assert.equal(vb().scope.ch[2].vdiv, 1, 'shown as 1 V/div');
setTab('bode');
vb().set({ bode: { ...vb().bode, inp: 1, out: 3, start: 1000, stop: 10_000, custom: false, ppd: 5 } });
await vbBodeSweep();
assert.equal(vb().bode.points.length, 6, 'a short sweep');
assert.deepEqual([fake.ch[2].on, fake.ch[2].range], [true, 10], 'CH3 back on at the device\'s own 10 V');
setTab('scope');
patchVbChannel(2, { offsetDiv: 0.5 });
await until(() => near0(fake.ch[2].offset, -0.5), 'an offset change sent');
assert.equal(fake.ch[2].range, 5, 'with the panel\'s range (4 V, the simulator\'s 5)');
setTab('bode');
await vbBodeSweep();
assert.deepEqual([fake.ch[2].range, fake.ch[2].offset], [5, -0.5], 'the next put-back: the panel\'s');
setTab('dmm');
await disconnect();
fake.ch[2] = { ...fake.ch[2], on: false, offset: 0 };

// An instrument held by another program stays unavailable; the rest work. Zoom comes back at its kept view.
fake.holders.ps = 999;
stored[ZOOM_KEY] = JSON.stringify({ tdiv: 2e-3, pos: 30 });
await connect({ via: 'net', host: '127.0.0.1', bridge });
assert.equal(vb().link, 'connected');
assert.deepEqual([deepOf(vb()), vb().scope.tdiv, vb().scope.pos], [true, 2e-3, 30], 'the kept view at connection');
near(vb().timing!.points / vb().timing!.rate, deepWindow({ tdiv: 2e-3, pos: 30 }).span, 1e-4, 'its record');
assert.deepEqual(vb().open, { dmm: true, scope: true, gen: true, ps: false, dig: true });
assert.match(vb().error ?? '', /power supply: .*-375903/);
await disconnect();
fake.holders.ps = null;

// USB: four HID interfaces (FakeHid), three for the instruments and the fourth for zoom's event session.
{
  const hids = [0, 1, 2, 3].map(() => new FakeHid());
  hidGranted = hids;
  await connect({ via: 'usb' });
  assert.deepEqual([vb().link, vb().via, vb().info?.iface, vb().deepOk], ['connected', 'usb', 'USB', true], 'over USB, with zoom');
  assert.ok(hids.every((h) => h.opened && h.sent > 0), 'each interface used');
  assert.ok(hids[3].calls.includes('LCI_GetNextEvent') && !hids[3].calls.includes('LCI_MSO_Run'), 'the fourth: the event session alone');
  setTab('scope');
  const k = vb().frameSeq;
  vb().patch('scope', { deep: true, tdiv: 1e-3, pos: 10, sweep: 'AUTO', run: true });
  await until(() => near0(fake.timing.acq, 0.1) && vb().frameSeq >= k + 3, 'deep frames over USB', 10000);
  assert.ok(hids[0].calls.includes('LCI_MSO_ZoomReadScope') && !hids[0].calls.includes('LCI_MSO_Read'), 'zoom reads on the scope\'s interface');
  const f = scopeData.traces[0].frame;
  assert.ok(f.volts.length <= TARGET_POINTS.usb * 1.05, `a USB-sized window (${f.volts.length} samples)`);
  near(f.xinc * f.volts.length, 10e-3, 1e-4, 'of the screen: 10 ms');
  set({ fft: true, fftSrc: 0, fftDev: true, fftDevWin: 'Hanning', fftSpan: 'AUTO' });
  await until(() => devFft.last?.window === 'Hanning', 'the device\'s FFT over USB', 10000);
  near(findPeak(devFft.last!.sp, vb().scope.ch[0].vdiv, 'HANN').hz, 1000, 2 * devFft.last!.sp.binHz, 'its peak at 1 kHz');
  set({ fft: false, fftDev: false });
  await disconnect();
  assert.deepEqual(Object.values(fake.holders), [null, null, null, null], 'every session released');
  await until(() => hids.every((h) => !h.opened), 'every interface closed');
  // Three interfaces granted: no zoom (its title says why), the rest works, the record a screen's.
  hidGranted = [0, 1, 2].map(() => new FakeHid());
  await connect({ via: 'usb' });
  assert.deepEqual([vb().link, vb().deepOk, vb().open.scope], ['connected', false, true], 'three interfaces: no zoom');
  assert.ok((vb().timing?.points ?? Infinity) <= TARGET_POINTS.usb * 1.01, 'a screen\'s record');
  await disconnect();
  assert.deepEqual(Object.values(fake.holders), [null, null, null, null]);
}

// A device that is not there: the bridge's reason reaches the panel.
await device.close();
await connect({ via: 'net', host: '127.0.0.1', bridge });
assert.equal(vb().link, 'disconnected');
assert.match(vb().error ?? '', /cannot reach 127\.0\.0\.1:9090/);

http.close();
passed('check-vb');
process.exit(0);
