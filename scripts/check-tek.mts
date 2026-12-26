// Self-check for the Tektronix side (src/tek): the SCPI message cut and answers, the preamble and waveform scaling,
// settings to commands, then the panel's I/O end to end through the real bridge (scripts/vb-bridge.mjs, path /tek)
// to the simulator (scripts/tek-fake.mts) on 127.0.0.1:4000. Run: `npm run check`.
import { assert, near, passed } from './assert.mts';
import { until } from './fake-device.mts';
import { FakeTek, FakeUsbTek, serveFakeTek } from './tek-fake.mts';
import { fakeWebUsb, noWebUsb } from './fake-usbtmc.mts';
import { localBridge } from './fake-net.mts';
import { logicAt, logicBit } from '../src/lanes.ts';
import { measureLines } from '../src/lineMeas.ts';
import { BUS_TRIG_INITIAL } from '../src/tek/busTrig.ts';
import { AFG_FUNCS, afgCommands, afgFn, afgOf, bandwidths, dvmCommands, dvmOf, dvmReadingOf, dvmReadQuery, isMeasEvent, lineName, digLogic, digOf, MATH_KEY, chOf, columns, curveFrame, preamble, preambleFits, recordWindow, scpiCut, screenWindow, settingCommands, stepIn, takenWith, TDIVS, units, vdivs, viewWindow, zoomOf, zoomRange, zoomScales, type TekAfg, type TekScope } from '../src/tek/model.ts';
import { DIG_SRC, LINE_SRC, TRIG_INITIAL, trigAnswers, trigCommands, trigOf, trigQuery, trigSrcOf, type TekTrig } from '../src/tek/trig.ts';
import { autoset, clearHistory, clearRef, connect, csvParts, disconnect, dvmCsv, dvmLog, dvmReset, dvmTrend, force, freezeRef, historyOn, loadRefCsv, pauseDvm, scopeData, setRun, showHistory } from '../src/tek/io/index.ts';
import { patchTekChannel, patchTekDig, patchTekLevel, patchTekTrig, TEK_INITIAL, useTek } from '../src/tek/store.ts';
import { PERSIST_INFINITE } from '../src/device.ts';
import { xyAxisOf, xySamples, xyTag, XY_POINTS } from '../src/scopeAnalysis.ts';
import { rpcCall, rpcCut, rpcResults } from '../src/tek/io/vxi11.ts';
import { levelRange, tekDragPatch, tekHandles, tekWheel, trigAt } from '../src/tek/views/tekHandles.ts';
import { chLabel, cursorCells, edgeMark, fmtPoints, fmtRate, runState, timeText, trigText } from '../src/tek/views/tekText.ts';

const tek = useTek.getState;
const enc = (s: string) => new TextEncoder().encode(s);
const cat = (...p: (string | Uint8Array)[]) => {
  const parts = p.map((x) => (typeof x === 'string' ? enc(x) : x));
  const out = new Uint8Array(parts.reduce((n, x) => n + x.length, 0));
  let at = 0;
  for (const x of parts) { out.set(x, at); at += x.length; }
  return out;
};

// ---------------------------------------------------------------- X-Y: the samples on screen, at most XY_POINTS, both
// axes thinned alike; a channel's place from its position and offset; MATH's from its own.
{
  const frame = (n: number, at = 0) => ({ ch: 0, seq: 1, xinc: 1e-6, xorig: at, volts: Float32Array.from({ length: n }, (_, i) => i) });
  assert.deepEqual([...xySamples(frame(10), { t0: 2e-6, span: 3e-6 })], [2, 3, 4, 5], 'the window, both ends');
  assert.equal(xySamples(frame(10)).length, 10, 'every sample without one');
  assert.equal(xySamples(frame(10), { t0: 1, span: 1 }).length, 0, 'none in a window past the record');
  const thin = xySamples(frame(1_000_000));
  assert.ok(thin.length <= XY_POINTS && thin.length > XY_POINTS * 0.9, `thinned: ${thin.length}`);
  assert.ok(thin.every((v, i) => v === i * 50), 'every 50th sample, none made up');
  const ch = [{ on: true, scale: 0.5, offset: 1, pos: 2 }, { on: false, scale: 1, offset: 0, pos: 0 }], math = { scale: 3, offsetDiv: -1 };
  const data = { traces: [{ ch: 0, frame: frame(4) }, { ch: 1, frame: frame(4) }], math: null };
  assert.deepEqual([xyAxisOf(0, ch, data, math)!.offsetDiv, xyAxisOf(0, ch, data, math)!.scale], [0, 0.5], '1 V of offset at 0.5 V/div is the 2 divisions back');
  assert.equal(xyAxisOf(1, ch, data, math), null, 'a channel that is off');
  assert.equal(xyAxisOf(MATH_KEY, ch, data, math), null, 'no MATH');
  assert.equal(xyAxisOf(MATH_KEY, ch, { ...data, math: frame(4) }, math)!.offsetDiv, -1, 'MATH on its own offset');
  assert.deepEqual([0, 1, MATH_KEY].map((k) => xyTag(k, { x: 0, y: 0 })), ['XY', '', '']);
}

// ---------------------------------------------------------------- the message cut
{
  assert.equal(scpiCut(enc('1.0000;0.0E+0;DC\n')), 17);
  assert.equal(scpiCut(enc('1.0000;0.0E+0')), -1, 'no end yet');
  assert.equal(scpiCut(enc('1\n2\n')), 2, 'the first message only');
  // A quoted string may hold ';' and '\n'.
  const q = enc('"Ch1; a\nb";5\n');
  assert.equal(scpiCut(q), q.length);
  assert.equal(scpiCut(enc('"Ch1; a\nb')), -1, 'an open quote waits');
  // A block may hold '\n' and '"'; it is counted, not scanned.
  const data = new Uint8Array([10, 34, 59, 0, 10]);
  const m = cat('1;#15', data, '\n');
  assert.equal(scpiCut(m), m.length);
  assert.equal(scpiCut(m.subarray(0, 6)), -1, 'a block cut short waits');
  assert.equal(scpiCut(m.subarray(0, 4)), -1, 'a block length cut short waits');
  const two = cat('#15', data, '\n', 'next\n');
  assert.equal(scpiCut(two), 9);
  // A '#' inside a text unit is text (e.g. a file name).
  assert.equal(scpiCut(enc('a#9;b\n')), 6);
  assert.throws(() => scpiCut(enc('#0abc\n')), /indefinite/);

  const u = units(cat('1;"x;y";#15', data, ';2.5\n'));
  assert.equal(u.length, 4);
  assert.equal(u[1], '"x;y"');
  assert.deepEqual([...(u[2] as Uint8Array)], [...data]);
  assert.equal(u[3], '2.5');
  const last = units(cat('ok;#12', new Uint8Array([1, 2]), '\n'));
  assert.equal(last.length, 2, 'a block at the end adds no empty answer');
  assert.deepEqual(units(enc('7\n')), ['7']);
}

// VXI-11's RPC framing: a call record-marked as one fragment; a record cut whole across fragments; a reply's results.
{
  const call = rpcCall(7, 11, new Uint8Array([1, 2, 3, 4]));
  const v = new DataView(call.buffer);
  assert.equal(v.getUint32(0), (0x80000000 | (call.length - 4)) >>> 0, 'one last fragment');
  assert.deepEqual([4, 8, 12, 16, 20, 24].map((o) => v.getUint32(o)), [7, 0, 2, 395183, 1, 11], 'xid, CALL, RPC 2, VXI-11 core, version 1, device_write');
  const rec = new Uint8Array([0, 0, 0, 2, 9, 9, 0x80, 0, 0, 1, 9, 0xff]);
  assert.equal(rpcCut(rec.subarray(0, 10)), -1, 'incomplete');
  assert.equal(rpcCut(rec), 11, 'two fragments, the second the last');
  // xid 7, REPLY, MSG_ACCEPTED, AUTH_NULL verifier, SUCCESS, then results [0, 42]
  const words = [7, 1, 0, 0, 0, 0, 0, 42], body = new Uint8Array(4 + 4 * words.length), bv = new DataView(body.buffer);
  bv.setUint32(0, (0x80000000 | (4 * words.length)) >>> 0);
  words.forEach((w, i) => bv.setUint32(4 + 4 * i, w));
  assert.equal(rpcResults(body, 7).getUint32(4), 42, 'the results after the verifier');
  assert.throws(() => rpcResults(body, 8), /out of step/);
}

// The plot's drag handles: where they sit (drawTek's markers) and what a drag sends.
{
  const base = TEK_INITIAL.scope;
  const s: TekScope = { ...base, ch: base.ch.map((c, k) => (k === 1 ? { ...c, on: true, scale: 0.5, pos: 1, offset: 0.5 } : c)), trig: { ...base.trig, src: 1, levels: [0, 0.75, 0, 0] } };
  const g = tekHandles(s);
  assert.deepEqual(g.map((x) => x.id), ['trig', 'ch0', 'ch1', 'level'], 'the trigger point, the channels on, the level of an on source');
  const top = (id: string) => String(g.find((x) => x.id === id)!.style.top);
  assert.ok(top('ch0').includes('50%'), 'CH1\'s 0 V in the middle');
  // CH2: 0 V is (0 − 0.5) / 0.5 + 1 = 0 div from the centre; the level 0.75 V: (0.75 − 0.5) / 0.5 + 1 = 1.5 div up.
  assert.ok(top('ch1').includes('50%'), top('ch1'));
  assert.ok(top('level').includes(`${(0.5 - 1.5 / 8) * 100}%`), top('level'));
  assert.ok(String(g[0].style.left).includes('50%'), 'delay 0: the trigger in the middle');
  assert.equal(tekHandles({ ...s, ch: s.ch.map((c) => ({ ...c, on: false })) }).length, 1, 'channels off: only the trigger point');
  assert.equal(tekHandles({ ...s, trig: { ...s.trig, src: -1 } }).at(-1)!.id, 'ch1', 'a source not a channel: no level');

  // Position: a quarter of the plot down is 2 divisions down, in the slider's steps, within ±5 div.
  assert.equal(tekDragPatch(s, 'ch1', 1, 0, 0.25).ch![1].pos, -1);
  assert.equal(tekDragPatch(s, 'ch1', 1, 0, 0.0123).ch![1].pos, 0.9);
  assert.equal(tekDragPatch(s, 'ch1', 1, 0, -2).ch![1].pos, 5, 'clamped');
  assert.equal(tekDragPatch(s, 'ch1', 1, 0, 0.25).ch![0], s.ch[0], 'other channels unchanged');
  // Level: an eighth up is one division of its source (0.5 V), in 25ths of a division, within its screen.
  near(tekDragPatch(s, 'level', 0.76, 0, -0.125).trig!.levels[1], 1.26, 1e-12, 'a division up');
  near(tekDragPatch(s, 'level', 0.76, 0, -0.1).trig!.levels[1], 1.16, 1e-12, 'on whole steps of 20 mV');
  near(tekDragPatch(s, 'level', 0.76, 0, -0.101).trig!.levels[1], 1.16, 1e-12, 'on whole steps of 20 mV');
  assert.deepEqual(levelRange(s), { min: 0.5 + (-4 - 1) * 0.5, max: 0.5 + (4 - 1) * 0.5, step: 0.02 });
  near(tekDragPatch(s, 'level', 0.75, 0, -5).trig!.levels[1], 2, 1e-12, 'clamped to the screen\'s top');
  // The trigger point: with the delay, a tenth of the plot right is a division earlier on screen (delay − 1 div).
  near(tekDragPatch(s, 'trig', 0, 0.1, 0).delay!, -1e-3, 1e-12, 'the delay');
  assert.equal(tekDragPatch({ ...s, delayOn: false }, 'trig', 50, 0.1, 0).pos, 60, 'the trigger position %');
  assert.equal(tekDragPatch({ ...s, delayOn: false }, 'trig', 50, 0.9, 0).pos, 100, 'clamped');
  // Off screen: the grab stays at the edge, on the trigger's side.
  const off = { ...s, delay: 8e-3 }; // the screen 3–13 ms after the trigger
  near(trigAt(off), -0.3, 1e-12, 'the trigger 3 divisions left of the screen');
  assert.ok(String(tekHandles(off).at(-1)!.style.left).includes('0%'), 'its grab at the left edge');
  assert.equal(tekHandles(off).at(-1)!.id, 'trig', 'on top of the markers pinned in that corner');

  // The wheel: the time/div over the plot (1-2-4), the V/div over a channel's marker (1-2-5 at the probe tip).
  assert.deepEqual(tekWheel(s, null, 1), { tdiv: 2e-3 });
  assert.deepEqual(tekWheel(s, null, -1), { tdiv: 4e-4 });
  assert.deepEqual(tekWheel(s, 'level', 1), { tdiv: 2e-3 }, 'over the level or the trigger point: the time/div');
  assert.equal(tekWheel(s, 'ch1', 1)!.ch![1].scale, 1);
  assert.equal(tekWheel(s, 'ch1', -1)!.ch![1].scale, 0.2);
  assert.equal(tekWheel(s, 'ch1', -1)!.ch![0], s.ch[0], 'the other channels unchanged');
  const tenX = { ...s, ch: s.ch.map((c, k) => (k === 0 ? { ...c, probeGain: 0.1, scale: 1 } : c)) };
  assert.equal(tekWheel(tenX, 'ch0', 1)!.ch![0].scale, 2, 'a 10X probe: its steps at the tip');
  const odd = { ...s, ch: s.ch.map((c, k) => (k === 1 ? { ...c, scale: 0.37 } : c)) }; // set on the scope's knob, fine
  assert.equal(tekWheel(odd, 'ch1', 1)!.ch![1].scale, 0.5, 'a value between steps: the next step');
  assert.equal(tekWheel(odd, 'ch1', -1)!.ch![1].scale, 0.2);
  assert.equal(tekWheel({ ...s, tdiv: 1000 }, null, 1), null, 'the end of the list: nothing');
  assert.equal(tekWheel({ ...s, ch: s.ch.map((c, k) => (k === 1 ? { ...c, scale: 10 } : c)) }, 'ch1', 1), null);
}

// The text on the plot.
{
  const s = { ...TEK_INITIAL.scope, tdiv: 4e-4 };
  assert.equal(timeText(s), '400 µs/div · 2.5 MS/s · 10 k pts', 'the rate from the settings before a capture');
  assert.equal(timeText({ ...s, tdiv: 4e-6, recLen: 1_000_000 }, 2e-10), '4 µs/div · 5 GS/s · 1 M pts', 'the capture\'s own rate past the top one');
  assert.equal(timeText({ ...s, delay: -2.8e-3 }), '400 µs/div · 2.5 MS/s · 10 k pts · delay -2.8 ms');
  assert.equal(timeText({ ...s, delayOn: false, pos: 10 }), '400 µs/div · 2.5 MS/s · 10 k pts · trigger at 10 %');
  assert.equal(timeText({ ...s, delayOn: false }), '400 µs/div · 2.5 MS/s · 10 k pts', 'the trigger in the middle: nothing');
  assert.deepEqual([1000, 1e5, 1.25e6, 2e7].map(fmtPoints), ['1 k', '100 k', '1.25 M', '20 M']);
  assert.deepEqual([500, 2.5e6, 1.5625e9].map(fmtRate), ['500 S/s', '2.5 MS/s', '1.56 GS/s']);
  const dig = { on: Array<boolean>(16).fill(false), thr: [1.4, 0.9] as [number, number] };
  assert.equal(trigText({ ...TRIG_INITIAL, src: 1, slope: 'FALL', levels: [0, 0.12, 0, 0] }, dig, BUS_TRIG_INITIAL), 'CH2 ↓ 120 mV');
  assert.equal(trigText({ ...TRIG_INITIAL, src: -1 }, dig, BUS_TRIG_INITIAL), 'other source');
  assert.equal(trigText({ ...TRIG_INITIAL, src: DIG_SRC + 9 }, dig, BUS_TRIG_INITIAL), 'D9 ↑ 900 mV', 'a line: its group\'s threshold');
  // TRIGger:STATE? as the MDO3104 answered (VERBose on), and short (off).
  // The VirtualBench's words: TRIG, ARM, AUTO, STOP (long and short forms).
  assert.deepEqual(['TRIGGER', 'AUTO', 'READY', 'SAVE', 'ARMED', 'SAV', 'TRIG', 'REA'].map((x) => runState(x, 'RUN')),
    ['TRIG', 'AUTO', 'ARM', 'STOP', 'ARM', 'STOP', 'TRIG', 'ARM']);
  assert.equal(runState('', 'RUN'), null, 'nothing read yet');
  assert.equal(runState('', 'STOP'), 'STOP');
  assert.equal(runState('PARTIAL', 'RUN'), null, 'a word the manual does not list');

  // Channel labels: what is set besides V/div, coupling and probe only when it is not the default.
  const c = TEK_INITIAL.scope.ch[0];
  assert.equal(chLabel(0, c, 1e9), 'CH1 1 V/div DC ×1');
  assert.equal(chLabel(2, { ...c, scale: 0.05, probeGain: 0.1, coupling: 'AC', term: 50, bw: 20e6, offset: -1.5 }, 1e9), 'CH3 50 mV/div AC ×10 · 50 Ω · BW 20 MHz · offset -1.5 V');
  assert.equal(chLabel(0, { ...c, bw: 1e9 }, 1e9), 'CH1 1 V/div DC ×1', 'the full bandwidth: no limit shown');

  // Edge marks: a 10-division screen of 1 V/div at 400 µs/div (−2 to 2 ms), the frame 100 points across it.
  const sc = { tdiv: 4e-4, delayOn: true, delay: 0, pos: 50 };
  const frame = (v: (k: number) => number, xorig = -2e-3, n = 100, clipped = false) =>
    ({ ch: 0 as const, seq: 1, xinc: 4e-5, xorig, volts: Float32Array.from({ length: n }, (_, k) => v(k)), clipped });
  const v1 = { scale: 1, pos: 0, offset: 0 };
  assert.equal(edgeMark(frame(() => 3.9), v1, screenWindow(sc)), '', 'on screen');
  assert.equal(edgeMark(frame(() => 4.01), v1, screenWindow(sc)), '', 'on the edge, within the slack');
  assert.equal(edgeMark(frame((k) => (k === 50 ? 4.5 : 0)), v1, screenWindow(sc)), '↑');
  assert.equal(edgeMark(frame((k) => (k === 50 ? 4.5 : k === 10 ? -4.5 : 0)), v1, screenWindow(sc)), '↕');
  assert.equal(edgeMark(frame(() => 2.5), { scale: 1, pos: -2, offset: 0 }, screenWindow(sc)), '', 'position −2 div: 2.5 V is 0.5 div up');
  assert.equal(edgeMark(frame(() => -2.5), { scale: 1, pos: -2, offset: 0 }, screenWindow(sc)), '↓', 'and −2.5 V is 4.5 div down');
  assert.equal(edgeMark(frame(() => 5.5), { scale: 1, pos: 0, offset: 2 }, screenWindow(sc)), '', 'an offset of 2 V: 5.5 V is 3.5 div up');
  // A record of five screens (−10 to 10 ms): only its samples on screen count.
  assert.equal(edgeMark(frame((k) => (k < 200 || k > 300 ? 9 : 0), -10e-3, 500), v1, screenWindow(sc)), '', 'off screen in time: no arrow');
  assert.equal(edgeMark(frame((k) => (k === 300 ? 9 : 0), -10e-3, 500), v1, screenWindow(sc)), '↑', 'the screen\'s last sample (+2 ms, its right edge)');
  assert.equal(edgeMark(frame(() => 0, -2e-3, 100, true), v1, screenWindow(sc)), 'clip', 'the ADC\'s end codes');

  // Cursors: the screen −2 to 2 ms (400 µs/div, delay 0); A at 30 %, B at 70 %: −0.8 and 0.8 ms, 1.6 ms apart.
  const cs = { ...TEK_INITIAL.scope, tdiv: 4e-4, ch: TEK_INITIAL.scope.ch.map((x, k) => (k === 2 ? { ...x, on: true, scale: 0.05 } : x)) };
  const cur = { a: 0.3, b: 0.7, ya: 0.25, yb: 0.5 };
  const cells = (m: 'T' | 'V' | 'TV' | 'OFF', s = cs) => Object.fromEntries(cursorCells(m, cur, s, screenWindow(s)).map((x) => [x.l, x.v]));
  assert.deepEqual(cells('T'), { A: '-800 µs', B: '800 µs', 'ΔT': '1.6 ms', '1/ΔT': '625.00 Hz' });
  assert.deepEqual(cells('V'), { 'ΔV CH1': '2 V', 'ΔV CH3': '100 mV' }, 'a quarter of the plot: 2 divisions of each channel on');
  assert.deepEqual(Object.keys(cells('TV')), ['A', 'B', 'ΔT', '1/ΔT', 'ΔV CH1', 'ΔV CH3']);
  assert.deepEqual(cells('OFF'), {});
  assert.equal(cells('T', { ...cs, delay: 1e-3 }).A, '200 µs', 'trigger-relative: the delay moves the screen');
  assert.equal(cursorCells('T', { ...cur, b: 0.3 }, cs, screenWindow(cs)).find((x) => x.l === '1/ΔT')!.v, '—', 'no ΔT: no 1/ΔT');
}

// The scope's zoom: ZOOm? (mode; state; scale; position; factor), its commands, the windows, the parts read.
{
  assert.deepEqual(zoomOf(['1', '1', '4.0000E-6', '50.0000', '100.0000']), { on: true, scale: 4e-6, pos: 50 });
  assert.deepEqual(zoomOf(['0', '1', '4.0000E-6', '50.0000', '100.0000']).on, false, 'the mode, not the window\'s state');
  const a = { ...TEK_INITIAL.scope, tdiv: 4e-4 }, z = (p: Partial<TekScope['zoom']>) => ({ ...a, zoom: { ...a.zoom, ...p } });
  assert.deepEqual(settingCommands(a, z({ on: true, scale: 2e-5 })), ['ZOOm:MODe ON', 'ZOOm:ZOOM1:SCAle 0.00002'], 'on first, then its scale');
  assert.deepEqual(settingCommands(z({ on: true }), z({ on: false })), ['ZOOm:MODe OFF', 'ZOOm:ZOOM1:STATE OFF'], 'off: the window\'s state too');
  assert.deepEqual(settingCommands(z({ on: true }), z({ on: true, pos: 80.3333 })), ['ZOOm:ZOOM1:POSition 80.33']);
  // 10 k at 400 µs/div, delay 0: the record −2 to 2 ms at 400 ns (the model's, before a preamble).
  const r = recordWindow(a);
  near(r.t0, -2e-3, 1e-12, 'the record\'s start'); near(r.span, 4e-3, 1e-12, 'its span'); near(r.xinc, 4e-7, 1e-15, 'its interval');
  const v = viewWindow(z({ on: true, scale: 1e-4, pos: 25 }), r);
  near(v.t0, -1.5e-3, 1e-12, 'the zoom at 25 %: centred 1 ms after the record\'s start'); near(v.span, 1e-3, 1e-12, 'ten of its divisions');
  assert.deepEqual(viewWindow(a, r), screenWindow(a), 'off: the screen');
  // The steps the scope took live: 4 µs to 200 µs on that record; 4 ns to 10 µs on 1 M at 4 µs/div (200 µs, 200 ps).
  assert.deepEqual(zoomScales(r), [4e-6, 1e-5, 2e-5, 4e-5, 1e-4, 2e-4]);
  const big = zoomScales({ t0: -1e-4, span: 2e-4, xinc: 2e-10 });
  assert.deepEqual([big[0], big.at(-1)], [4e-9, 1e-5]);
  // The part read: the window (−100 to 100 µs) and one more each side, as DATa:STARt / STOP (1-based).
  assert.deepEqual(zoomRange(z({ on: true, scale: 2e-5, pos: 50 }), r, 10_000), { start: 4251, stop: 5751 });
  assert.deepEqual(zoomRange(z({ on: true, scale: 2e-5, pos: 0 }), r, 10_000).start, 1, 'within the record');
  assert.deepEqual(zoomRange(z({ on: true, scale: 2e-5, pos: 100 }), r, 10_000).stop, 10_000);
  // The overview's columns: a column's minimum and maximum, and its left neighbour's last point.
  const ramp = { ch: 0 as const, seq: 1, xinc: 1, xorig: 0, volts: Float32Array.from({ length: 10 }, (_, k) => k) };
  const cl = columns(ramp, { t0: 0, span: 10, xinc: 1 }, 5);
  assert.deepEqual([...cl.lo], [0, 1, 3, 5, 7]); assert.deepEqual([...cl.hi], [1, 3, 5, 7, 9]);
  assert.ok(Number.isNaN(columns(ramp, { t0: -10, span: 20, xinc: 1 }, 4).lo[0]), 'no points: NaN');
  // Zoomed: the wheel steps the zoom's time/div in its range, the trigger point's grab is gone, the header says so.
  assert.deepEqual(tekWheel(z({ on: true, scale: 2e-5 }), null, 1, r), { zoom: { on: true, scale: 4e-5, pos: 50 } });
  assert.equal(tekWheel(z({ on: true, scale: 2e-4 }), null, 1, r), null, 'at ×2: nothing');
  assert.equal(tekWheel(z({ on: true, scale: 2e-5 }), 'ch0', 1, r)!.ch![0].scale, 2, 'a channel\'s marker: still its V/div');
  assert.ok(!tekHandles(z({ on: true })).some((g) => g.id === 'trig'));
  assert.equal(timeText(z({ on: true, scale: 2e-5 }), undefined, r), '20 µs/div · zoom ×20 (400 µs/div) · 2.5 MS/s · 10 k pts');
}

// The bandwidth choices: the scope's own full bandwidth, whatever the channel's limit is now.
assert.deepEqual(bandwidths(1e9), [20e6, 250e6, 1e9], 'MDO3104');
assert.deepEqual(bandwidths(200e6), [20e6, 200e6], 'a 200 MHz model');
assert.deepEqual(bandwidths(250e6), [20e6, 250e6], 'a 250 MHz model: 250 is Full');

// ---------------------------------------------------------------- preamble and scaling
{
  // As the MDO3104 sent it (CH1, 1 V/div, 400 µs/div, 1 M points).
  const live = '1;8;BIN;RI;MSB;"Ch1, DC coupling, 1.000V/div, 400.0us/div, 1000000 points, Sample mode";1000000;Y;LINEA;"s";4.0000E-9;-2.0000E-3;0;"V";40.0000E-3;0.0E+0;0.0E+0;TIM;ANALOG;0.0E+0;0.0E+0;0.0E+0\n';
  const p = preamble(units(enc(live)));
  assert.equal(p.points, 1_000_000);
  assert.equal(p.xincr, 4e-9);
  assert.equal(p.xzero, -2e-3);
  assert.equal(p.ymult, 0.04);
  assert.equal(p.id, 'Ch1, DC coupling, 1.000V/div, 400.0us/div, 1000000 points, Sample mode');
  assert.ok(p.signed && p.msbFirst && p.bytes === 1);
  assert.throws(() => preamble(units(enc('1;8;ASC;RI\n'))), /unexpected waveform preamble/);
  // VERBose on (the power-on default): the long words, as the MDO3104 sent them.
  const verbose = '1;8;BINARY;RI;MSB;"Ch1, DC coupling, 1.000V/div, 4.000us/div, 10000 points, Sample mode";10000;Y;LINEAR;"s";4.0000E-9;-20.0000E-6;0;"V";40.0000E-3;0.0E+0;0.0E+0;TIME;ANALOG;0.0E+0;0.0E+0;0.0E+0\n';
  assert.equal(preamble(units(enc(verbose))).points, 10_000, 'a verbose preamble');
  assert.throws(() => preamble(units(enc('1;8;ASCII;RI;MSB;"x";1;Y;LINEAR;"s";1;0;0;"V";1;0;0\n'))), /unexpected waveform preamble/);
  // The settings it names: kept only for those.
  assert.deepEqual(takenWith(p.id), { vdiv: 1, tdiv: 4e-4, points: 1_000_000 });
  assert.deepEqual(takenWith('Ch2, AC coupling, 20.00mV/div, 4.000ns/div, 10000 points, Hi Res mode'), { vdiv: 0.02, tdiv: 4e-9, points: 10_000 });
  assert.equal(takenWith('Math, 1.000V/div'), null);
  const at = { vdiv: 1, pos: 0, offset: 0, tdiv: 4e-4, recLen: 1_000_000, delayOn: true, delay: 0, hpos: 50, rate: 2.5e8 };
  assert.ok(preambleFits(p, at));
  assert.ok(!preambleFits(p, { ...at, tdiv: 1e-3 }), 'another timebase');
  assert.ok(!preambleFits(p, { ...at, recLen: 5_000_000 }), 'another record length');
  assert.ok(!preambleFits(p, { ...at, vdiv: 2 }), 'another V/div');
  // Position, offset and the screen's start are not in the WFId: YOFF, YZERO, XZERO (live: position 2 → YOFF 50).
  assert.ok(!preambleFits(p, { ...at, pos: 2 }), 'another position');
  assert.ok(preambleFits({ ...p, yoff: 50 }, { ...at, pos: 2 }), 'its position');
  assert.ok(!preambleFits(p, { ...at, offset: 0.3 }), 'another offset');
  assert.ok(preambleFits({ ...p, yzero: 0.3 }, { ...at, offset: 0.3 }), 'its offset');
  assert.ok(!preambleFits(p, { ...at, delay: 1e-3 }), 'another delay');
  assert.ok(!preambleFits(p, { ...at, delayOn: false, hpos: 20 }), 'another trigger position');
  assert.ok(preambleFits({ ...p, xzero: -0.8e-3 }, { ...at, delayOn: false, hpos: 20 }), 'its trigger position');
  assert.ok(preambleFits({ ...p, xzero: -2e-3 + 2e-9 }, at), 'a sample apart: the same record');
  // A record longer than the screen (the rate at its limit), as the MDO3104 placed it: 1 M points at 4 µs/div,
  // 200 ps apart, from −100 µs (delay 0), −90 µs (delay 10 µs), −40 µs (position 20 %); its WFId names a tenth of it.
  const long = { ...p, id: 'Ch1, DC coupling, 1.000V/div, 20.00us/div, 1000000 points, Sample mode', xincr: 2e-10, xzero: -1e-4 };
  const at4 = { ...at, tdiv: 4e-6, rate: 5e9 };
  assert.ok(preambleFits(long, at4), 'five screens about the trigger');
  assert.ok(preambleFits({ ...long, xzero: -9e-5 }, { ...at4, delay: 1e-5 }), 'centred on the delay');
  assert.ok(preambleFits({ ...long, xzero: -4e-5 }, { ...at4, delayOn: false, hpos: 20 }), 'the trigger at 20 % of the record');
  assert.ok(!preambleFits(long, { ...at4, delay: 1e-5 }), 'not after the delay moved');
  assert.ok(!preambleFits(long, { ...at4, rate: 2.5e9 }), 'nor once more channels halved the rate');
  assert.ok(!preambleFits(p, { ...at4, delay: 0 }), 'nor an earlier capture at a slower timebase');

  const f = curveFrame(new Uint8Array([0, 25, 256 - 25, 100]), { ...p, yoff: 0, yzero: 0.5 }, 3);
  near(f.volts[0], 0.5, 1e-6, 'code 0 is YZERO');
  near(f.volts[1], 1.5, 1e-6, '25 codes a division');
  near(f.volts[2], -0.5, 1e-6, 'signed');
  assert.equal(f.clipped, false);
  assert.equal(f.xorig, -2e-3);
  assert.equal(f.seq, 3);
  assert.equal(curveFrame(new Uint8Array([127]), p, 0).clipped, true, 'the top code clips');
  assert.equal(curveFrame(new Uint8Array([128]), p, 0).clipped, true, 'the bottom code clips');
  const off = curveFrame(new Uint8Array([0]), { ...p, yoff: -50, ptOff: 10 }, 0);
  near(off.volts[0], 2, 1e-6, 'YOFF: the code of 0 V');
  near(off.xorig, -2e-3 - 10 * 4e-9, 1e-15, 'PT_OFF moves the first sample');
  const wide = curveFrame(new Uint8Array([0x01, 0x00, 0xff, 0x00]), { ...p, bytes: 2, ymult: 1 }, 0);
  assert.deepEqual([...wide.volts], [256, -256], '2-byte data, MSB first');
}

// ---------------------------------------------------------------- settings
{
  const c = chOf(['1.0000', '0.0E+0', '0.0E+0', 'DC', '1.0000E+9', '1.0000E+6', '100.0000E-3', '1', '0', '0.0E+0', '""']);
  assert.deepEqual(c, { scale: 1, pos: 0, offset: 0, coupling: 'DC', bw: 1e9, term: 1e6, probeGain: 0.1, on: true, inv: false, deskew: 0, label: '' });
  assert.equal(chOf(['1', '0', '0', 'AC', '2E+7', '50', '1', '0']).coupling, 'AC');

  // The 1-2-4 timebase, 1 ns to 1000 s; V/div 1-2-5 at the BNC, times the probe.
  assert.equal(TDIVS[0], 1e-9);
  assert.ok(TDIVS.includes(4e-4) && !TDIVS.includes(5e-4));
  assert.equal(TDIVS.at(-1), 1000);
  const v10 = vdivs(0.1);
  assert.equal(v10[0], 0.01);
  assert.equal(v10.at(-1), 100);
  assert.ok(v10.includes(1));
  assert.equal(stepIn(TDIVS, 4e-4, 1), 1e-3);
  assert.equal(stepIn(TDIVS, 4e-4, -1), 2e-4);
  assert.equal(stepIn(TDIVS, 5e-4, -1), 4e-4, 'from between two steps');
  assert.equal(stepIn(TDIVS, 5e-4, 1), 1e-3);
  assert.equal(stepIn(TDIVS, 1000, 1), 1000, 'stays at the end');

  const a: TekScope = TEK_INITIAL.scope;
  assert.deepEqual(settingCommands(a, a), []);
  const b: TekScope = { ...a, ch: a.ch.map((x, k) => (k === 1 ? { ...x, on: true, scale: 0.5 } : x)), tdiv: 2e-3, trig: { ...a.trig, levels: [0.3, 0, 0, 0] } };
  assert.deepEqual(settingCommands(a, b), ['SELect:CH2 ON', 'CH2:SCAle 0.5', 'HORizontal:SCAle 0.002', 'TRIGger:A:LEVel:CH1 0.3']);
  // A new source sets its level (each source keeps its own).
  assert.deepEqual(settingCommands(a, { ...a, trig: { ...a.trig, src: 2 } }), ['TRIGger:A:EDGE:SOUrce CH3'], 'each channel keeps its level');
  assert.deepEqual(settingCommands(a, { ...a, trig: { ...a.trig, src: -1 } }), [], 'a source the panel does not offer is left alone');
  assert.deepEqual(settingCommands(a, { ...a, run: 'SINGLE' }), ['ACQuire:STOPAfter SEQuence', 'ACQuire:STATE RUN']);
  // The digital lines: on / off, a group's threshold sent to its first line; a line as the trigger source (its level is
  // the threshold: nothing more is sent).
  const lines = { ...a.dig, on: a.dig.on.map((_, k) => k === 3), thr: [1.4, 0.9] as [number, number] };
  assert.deepEqual(settingCommands(a, { ...a, dig: lines }), ['SELect:D3 ON', 'D8:THReshold 0.9']);
  assert.deepEqual(settingCommands(a, { ...a, trig: { ...a.trig, src: DIG_SRC + 5 } }), ['TRIGger:A:EDGE:SOUrce D5']);
  assert.deepEqual(settingCommands({ ...a, trig: { ...a.trig, src: DIG_SRC + 5 } }, a), ['TRIGger:A:EDGE:SOUrce CH1'], 'back from a line: the channel keeps its level');
  assert.deepEqual([trigSrcOf('D12'), trigSrcOf('D0'), trigSrcOf('D16'), trigSrcOf('CH2'), trigSrcOf('LINE'), trigSrcOf('AUX')], [DIG_SRC + 12, DIG_SRC, -1, 1, LINE_SRC, -1]);
  const d = digOf([...Array.from({ length: 16 }, (_, k) => (k % 5 ? '0' : '1')), '1.4000', '-1.3000']);
  assert.deepEqual(d.on.flatMap((x, k) => (x ? [k] : [])), [0, 5, 10, 15]);
  assert.deepEqual(d.thr, [1.4, -1.3]);
  const named = digOf([...Array<string>(16).fill('0'), '1.4', '1.4', '""', '"SDA; ""x"", y"', ...Array<string>(14).fill('""')]);
  assert.deepEqual([named.labels[1], lineName(named, 1), lineName(named, 0)], ['SDA; "x", y', 'D1 SDA; "x", y', 'D0']);
  assert.deepEqual(settingCommands({ ...a, dig: { ...a.dig, labels: named.labels } }, { ...a, dig: { ...a.dig, labels: named.labels.map((x, k) => (k === 1 ? '' : k === 9 ? 'a "b"' : x)) } }),
    ['D1:LABel ""', 'D9:LABel "a ""b"""']);
  // The collection: 4 bytes a sample, MSB first, bit k = Dk; bits 16–19 (the channels as logic, 0xE0000 live) left out.
  const words = [0xe0000, 0xe0001, 0xe0003, 0xe0003, 0xe0002], blk = new Uint8Array(4 * words.length);
  words.forEach((w, i) => new DataView(blk.buffer).setUint32(4 * i, w));
  const p = preamble(units(enc('4;32;BINARY;RI;MSB;"Digital, unknown coupling, 2.000ms/div, 100000 points, Digital mode";5;Y;LINEAR;"s";200.0000E-9;-10.0160E-3;0;"State";1.0000;0.0E+0;0.0E+0;TIME;ANALOG;0.0E+0;0.0E+0;0.0E+0\n')));
  const lg = digLogic(blk, p, [0, 1]);
  assert.deepEqual([...lg.stamps], [0, 1, 2, 4, 5], 'an entry per change of the lines read, then the end');
  assert.deepEqual([...lg.lo], [0, 1, 3, 2, 2], 'only those lines');
  near(lg.t0, -10.016e-3, 1e-12, 'from XZERO');
  assert.equal(logicAt(lg, 1, -10.016e-3 + 2.5 * 200e-9), 1, 'D1 high in the third sample');
  assert.equal(logicBit(digLogic(blk, p, [0, 1], 10), 0, 1), 1, 'a part keeps its place');
  near(digLogic(blk, p, [0], 10).t0, -10.016e-3 + 10 * 200e-9, 1e-12, 'a part starts at its first point');
  assert.deepEqual(settingCommands({ ...a, run: 'STOP' }, a), ['ACQuire:STOPAfter RUNSTop', 'ACQuire:STATE RUN']);

  assert.deepEqual(screenWindow({ tdiv: 1e-3, delayOn: true, delay: 0, pos: 50 }), { t0: -5e-3, span: 1e-2 });
  assert.deepEqual(screenWindow({ tdiv: 1e-3, delayOn: true, delay: 2e-3, pos: 50 }), { t0: -3e-3, span: 1e-2 });
  assert.deepEqual(screenWindow({ tdiv: 1e-3, delayOn: false, delay: 2e-3, pos: 20 }), { t0: -2e-3, span: 1e-2 });

  // The AFG: its answers in either form (VERBose on: SQUARE, FIFTY; off: SQU, FIF), the edits as commands.
  const live = afgOf(units(enc('PULSE;1.0E+3;1.0000;0.0E+0;30.0000;100.0E-6;50.0000;0;0.0E+0;HIGHZ;0;AFG\n')));
  assert.deepEqual(live, { fn: 'PULSE', freq: 1e3, amp: 1, offset: 0, duty: 30, width: 1e-4, sym: 50, noise: false, noisePct: 0, load: 'HIGHZ', out: false, aux: 'AFG' }, 'the MDO3104\'s answer');
  assert.equal(afgOf(units(enc('PULS;1;1;0;50;1E-6;50;0;0;FIF;1;ATRIG\n'))).fn, 'PULSE', 'the short form');
  for (const [ans, fn] of [['HAVERSIN', 'HAVERSINE'], ['EDECA', 'EDECAY'], ['ARB', 'ARBITRARY'], ['ARBITRARY', 'ARBITRARY'], ['SQU', 'SQUARE'], ['SINC', 'SINC'], ['SINE', 'SINE'], ['LOREN', 'LORENTZ']] as const)
    assert.equal(afgOf([ans]).fn, fn, `${ans} is ${fn}`);
  assert.equal(new Set(AFG_FUNCS.map((x) => x.short)).size, AFG_FUNCS.length);
  const g: TekAfg = TEK_INITIAL.afg;
  assert.deepEqual(afgCommands(g, g), []);
  assert.deepEqual(afgCommands(g, { ...g, out: true, fn: 'SQUARE', amp: 1, load: 'FIFTY' }),
    ['AFG:OUTPut:LOAd:IMPEDance FIFTY', 'AFG:FUNCtion SQUARE', 'AFG:AMPLitude 1', 'AFG:OUTPut:STATE ON'], 'the load first, the output last');
  assert.deepEqual(afgCommands({ ...g, out: true }, { ...g, freq: 2e3 }), ['AFG:OUTPut:STATE OFF', 'AFG:FREQuency 2000'], 'off before the change');
  assert.deepEqual(afgCommands(g, { ...g, aux: 'AFG', noise: true }), ['AFG:NOISEAdd:STATE ON', 'AUXout:SOUrce AFG']);
  assert.equal(afgFn('SINC').amp, 3);

  // The DVM: its settings both ways, a reading line as the MDO3104 answered it, its events told apart.
  assert.deepEqual(dvmOf(['FREQ', 'CH4', '1']), { mode: 'FREQUENCY', src: 3, auto: true });
  assert.deepEqual(dvmOf(['ACDCRMS', 'CH2', '0']), { mode: 'ACDCRMS', src: 1, auto: false });
  assert.deepEqual(dvmCommands({ mode: 'OFF', src: 0, auto: false }, { mode: 'ACRMS', src: 3, auto: true }), ['DVM:SOUrce CH4', 'DVM:MODe ACRMS', 'DVM:AUTORange ON'], 'the source before the mode');
  const ac = { mode: 'ACRMS', src: 3, auto: false } as const;
  assert.match(dvmReadQuery(ac), /FREQuency\?.*:CH4:SCAle\?;\*ESR\?$/);
  assert.ok(!dvmReadQuery({ ...ac, mode: 'DC' }).includes('FREQuency'), 'no frequency asked of DC (552 on each query without a signal)');
  const rd = dvmReadingOf(units(enc('1.415E+00;1.0000E+03;9.91E+37;1.415E+00;1.825E-01;1.415E+00;1.825E-01;500.0000E-3;16\n')), ac);
  assert.deepEqual(rd, { v: 1.415, lsd: 1e-3, freq: 1000, avg: null, max: 1.415, min: 0.1825, infMax: 1.415, infMin: 0.1825, vdiv: 0.5, esr: 16 });
  const early = dvmReadingOf(units(enc('7.091E-01;9.9999E+02;0.0E+0;0.0E+0;0.0E+0;5.207E-01;5.148E-01;500.0000E-3;0\n')), ac);
  assert.deepEqual([early.avg, early.max, early.min, early.lsd], [null, null, null, 1e-4], 'the history before its first period (0s) is none');
  assert.equal(dvmReadingOf(['9.91E+37'], ac).v, null);
  assert.deepEqual(['2224 Measurement error, WAIT calculating', '552 Measurement warning, Frequency too low', '350 Queue overflow', '2244 Source waveform is not active', '113 Undefined header'].map(isMeasEvent), [true, true, true, false, false]);
}

// ---------------------------------------------------------------- end to end: bridge → simulator
const fake = new FakeTek();
fake.curveMs = 5;
const device = await serveFakeTek(fake, 4000, '127.0.0.1', 0); // with VXI-11 (its portmapper on a free port)
const { http, bridge } = await localBridge(device.rpcbindPort);
const net = { via: 'net', host: '127.0.0.1', bridge } as const;
const Plain = globalThis.WebSocket;
// A page the bridge served: its own origin (Node's WebSocket sends none unless told).
globalThis.WebSocket = class extends Plain {
  constructor(url: string | URL) { super(url, { headers: { origin: `http://${new URL(url).host}` } } as never); }
} as typeof WebSocket;

{
  // Connect: identity, headers off, the transfer format, the settings as the scope has them.
  await connect(net);
  assert.equal(tek().link, 'connected', tek().error ?? '');
  assert.deepEqual(tek().info, { maker: 'TEKTRONIX', model: 'MDO3104', serial: 'FAKE0001', fw: 'v1.30', channels: 4, lines: 16, bandwidth: 1e9, via: 'net', link: 'VXI-11', afg: true, dvm: true, rf: 3e9, busTrig: ['uart', 'lin', 'can', 'i2c', 'spi'] });
  assert.equal(fake.headerOn, false);
  assert.equal(fake.data.enc, 'RIBINARY');
  assert.equal(fake.data.stop, 20_000_000, 'the whole record, whatever its length');
  assert.equal(tek().scope.ch[0].probeGain, 0.1);
  assert.equal(tek().scope.ch[0].on, true);
  assert.equal(tek().scope.ch[1].on, false);
  assert.equal(tek().scope.tdiv, 4e-4);
  assert.equal(tek().scope.trig.levels[0], 1.2);
  assert.equal(tek().error, null);

  // Captures: CH1 only (CH2 is off: never asked for, so no event 2244), the whole record, scaled.
  await until(() => tek().frameSeq >= 3, 'captures arrive');
  assert.deepEqual(scopeData.traces.map((t) => t.ch), [0]);
  const f = scopeData.traces[0].frame;
  assert.equal(f.volts.length, 10_000);
  near(f.xinc, 4e-7, 1e-12, 'sample interval');
  near(f.xorig, -2e-3, 1e-9, 'trigger at the centre');
  const hi = Math.max(...f.volts), lo = Math.min(...f.volts);
  near(hi, 2.5, 0.04, 'the square\'s top');
  near(lo, 0, 0.04, 'and its base');
  assert.ok(!fake.events.some(([k]) => k === 2244 || k === 410), JSON.stringify(fake.events));

  // An edit goes out as commands and comes back read: the scope's rounding wins.
  fake.log.length = 0;
  patchTekChannel(1, { on: true, scale: 0.2 });
  await until(() => fake.ch[1].on && fake.ch[1].scale === 0.2, 'CH2 on at 200 mV/div');
  await until(() => scopeData.traces.length === 2, 'two traces');
  near(Math.max(...scopeData.traces[1].frame.volts), 0.5, 0.01, 'CH2 sine peak');

  // The digital lines (the simulator's: a counter of a 100 kHz clock, D0 changing every 10 µs): off at first, so the
  // collection is never asked for; D0–D3 on, read each pass with the channels, as entries.
  assert.deepEqual(tek().scope.dig.on.filter(Boolean), [], 'no line on');
  assert.equal(fake.digCurves, 0, 'the collection is not read with no line on');
  patchTekDig({ on: tek().scope.dig.on.map((_, k) => k < 4) });
  await until(() => fake.dig.on.slice(0, 4).every(Boolean) && scopeData.logic?.lines.length === 4, 'D0–D3 read');
  const seen = tek().frameSeq;
  await until(() => tek().frameSeq >= seen + 3, 'captures with the lines');
  const lg = scopeData.logic!;
  assert.deepEqual(lg.lines, [0, 1, 2, 3]);
  near(lg.dt, 4e-7, 1e-12, 'the lines\' sample interval');
  near(lg.t0, -2e-3, 1e-9, 'their record from the trigger');
  for (const t of [-1.995e-3, -1.25e-4, 3.3e-5, 1.2345e-3]) {
    const n = Math.floor(t * 1e5);
    assert.deepEqual([0, 1, 2, 3].map((k) => logicAt(lg, k, t)), [0, 1, 2, 3].map((k) => (n >> k) & 1), `the counter at ${t}`);
  }
  assert.ok(lg.lo.every((v) => v < 16), 'only the lines read: no bit 16–19');
  assert.ok(Math.abs(lg.stamps.length - 401) <= 2, `an entry per 10 µs over 4 ms (${lg.stamps.length})`);
  near(Math.max(...scopeData.traces[0].frame.volts), 2.5, 0.04, 'CH1 read right after the collection (width 1 again)');
  assert.ok(!fake.events.some(([k]) => k === 2244 || k === 410), JSON.stringify(fake.events));
  // The CSV: the lines' levels beside the channels' volts.
  const csv = csvParts()!;
  assert.equal(csv[0], 'time (s),CH1 (V),CH2 (V),D0,D1,D2,D3\n');
  assert.match(csv[1].split('\n')[0], /^-2\.0+e-3,[-\d.e]+,[-\d.e]+,[01],[01],[01],[01]$/);
  // The lines' readouts: Dk halves D(k−1)'s 50 kHz.
  const rows = measureLines(lg);
  assert.deepEqual(rows.map((m) => m.line), [0, 1, 2, 3]);
  for (const m of rows) {
    near(m.freq, 5e4 / 2 ** m.line, 50, `D${m.line}'s frequency`);
    near(m.duty, 50, 1, `D${m.line}'s duty`);
    near(m.high, 1e-5 * 2 ** m.line, 4e-7, `D${m.line}'s mean high`);
    assert.equal(m.coarse, false);
  }
  // Their labels are the scope's: sent, read back from another program, and in the CSV's header (quoted when it must be).
  patchTekDig({ labels: tek().scope.dig.labels.map((x, k) => (k === 1 ? 'Clock, "A"; 1' : x)) });
  await until(() => fake.dig.labels[1] === 'Clock, "A"; 1', 'D1\'s label sent');
  fake.dig.labels[2] = 'Set there';
  await until(() => tek().scope.dig.labels[2] === 'Set there', 'a line\'s label set by another program');
  assert.equal(tek().scope.dig.labels[1], 'Clock, "A"; 1', 'and the panel\'s own kept');
  await until(() => csvParts()?.[0] === 'time (s),CH1 (V),CH2 (V),D0,"D1 Clock, ""A""; 1",D2 Set there,D3\n', 'named in the CSV');
  patchTekDig({ labels: tek().scope.dig.labels.map(() => '') });
  await until(() => fake.dig.labels.every((x) => !x), 'labels cleared');
  // A threshold and a line as the trigger source: the group's threshold is its level.
  patchTekDig({ thr: [1.65, 1.4] });
  await until(() => fake.dig.thr[0] === 1.65, 'D0–D7\'s threshold sent');
  patchTekTrig({ src: DIG_SRC + 2 });
  await until(() => fake.trig.src === 'D2', 'D2 the trigger source');
  await until(() => tek().scope.trig.src === DIG_SRC + 2 && tek().scope.dig.thr[0] === 1.65, 'read back with its level');
  assert.ok(fake.log.some((x) => /^D0:THR(ESHOLD)? 1\.65$/.test(x)), fake.log.join(' | '));
  // Back as it was: lines off (the collection no longer read), CH1 the source, the threshold.
  patchTekTrig({ src: 0 });
  patchTekDig({ on: tek().scope.dig.on.map(() => false), thr: [1.4, 1.4] });
  await until(() => !fake.dig.on.some(Boolean) && scopeData.logic === null && fake.trig.src === 'CH1', 'lines off');
  await until(() => tek().scope.trig.src === 0 && tek().scope.trig.levels[0] === 1.2, 'CH1 keeps its own level (not the threshold)');
  assert.equal(fake.trig.levels[0], 1.2);
  const reads = fake.digCurves;
  const later = tek().frameSeq;
  await until(() => tek().frameSeq >= later + 3, 'captures without the lines');
  assert.equal(fake.digCurves, reads, 'no collection read with the lines off');
  assert.ok(!fake.events.some(([k]) => k === 2244 || k === 410), JSON.stringify(fake.events));

  // Readouts (meas.ts), of each capture: CH1's 1 kHz square, CH2's 10 kHz sine; statistics per acquisition.
  await until(() => scopeData.meas.size === 2 && (scopeData.stats.get('1:freq')?.run.n ?? 0) >= 3, 'readouts and statistics');
  const m1 = scopeData.meas.get(0)!, m2 = scopeData.meas.get(1)!;
  near(m1.freq, 1e3, 5, 'CH1 frequency');
  near(m1.vpp, 2.5, 0.05, 'CH1 peak to peak');
  near(m1.duty, 50, 1, 'CH1 duty');
  near(m2.freq, 1e4, 50, 'CH2 frequency');
  near(m2.vpp, 1, 0.03, 'CH2 peak to peak');
  assert.ok(Number.isNaN(m1.phase) && Number.isFinite(m2.phase), 'phase: CH2 against CH1');
  near(scopeData.stats.get('0:vpp')!.run.mean, 2.5, 0.05, 'CH1 Vpp statistics');
  const w = scopeData.marks.get(0)!.pwid!;
  near(w.t1 - w.t0, 5e-4, 2e-6, 'CH1 +Width: the markers span a high pulse of the square');
  tek().set({ measPicks: [...tek().measPicks, '1:pwid'], measMark: '1:pwid' });

  // MATH, the panel's own: CH1 + CH2 (the square and the sine), then CH1 − CH2; a readout source of its own, its
  // marker a handle; a change of it starts the statistics over and shows at once.
  const math = { ...tek().math, op: 'ADD', offsetDiv: -1 } as const;
  tek().set({ math });
  assert.ok(scopeData.math, 'MATH at once, from the traces held');
  await until(() => (scopeData.stats.get(`${MATH_KEY}:vpp`)?.run.n ?? 0) >= 2, 'MATH\'s readouts and statistics');
  const mm = scopeData.meas.get(MATH_KEY)!;
  near(mm.mean, 1.25, 0.05, 'CH1 + CH2: the square\'s mean');
  near(mm.vpp, 3.5, 0.1, 'and the sum\'s swing');
  near(mm.freq, 1e3, 5, 'its period, the square\'s');
  assert.ok(Number.isNaN(mm.phase), 'no phase for MATH');
  assert.deepEqual(tekHandles(tek().scope, tek().math).filter((g) => g.id === 'math').map((g) => g.value), [-1], 'MATH\'s marker');
  tek().set({ math: { ...math, op: 'SUB' } });
  assert.equal(scopeData.stats.get(`${MATH_KEY}:vpp`)?.run.n ?? 0, 0, 'another operation starts the statistics over');
  near(scopeData.meas.get(MATH_KEY)!.mean, 1.25, 0.05, 'CH1 − CH2');
  // The square's integral over the screen: its mean (1.25 V) by the time, 0 at the screen's left; AC: level around 0.
  tek().set({ math: { ...math, op: 'INT' } });
  const area = () => { const f = scopeData.math!, scr = screenWindow(tek().scope), i = (tm: number) => Math.round((tm - f.xorig) / f.xinc); return [f.volts[Math.max(0, i(scr.t0))], f.volts[Math.min(f.volts.length - 1, i(scr.t0 + scr.span))], scr.span]; };
  assert.equal(area()[0], 0, 'the integral starts at 0 at the screen\'s left');
  near(area()[1] / area()[2], 1.25, 0.05, 'and ends at the mean × the time');
  tek().set({ math: { ...math, op: 'INT', ac: true } });
  const ig = scopeData.math!, scr = screenWindow(tek().scope), shown = ig.volts.filter((_, i) => { const tm = ig.xorig + i * ig.xinc; return tm >= scr.t0 - ig.xinc / 2 && tm <= scr.t0 + scr.span + ig.xinc / 2; });
  near(shown.reduce((k, v) => k + v, 0) / shown.length / scr.span, 0, 1e-3, 'AC: its mean on screen is 0');
  assert.ok(shown[0] < 0 && shown.at(-1)! > 0, 'so it runs from below 0 to above');
  patchTekChannel(1, { on: false });
  await until(() => scopeData.traces.length === 1, 'CH2 off');
  assert.equal(tek().measMark, null, 'CH2\'s marker dropped with it');
  assert.ok(scopeData.math, 'CH1\'s integral needs CH1 alone');
  tek().set({ math: { ...math, op: 'SUB' } });
  await until(() => scopeData.math === null && !scopeData.meas.has(MATH_KEY), 'MATH needs both sources');
  tek().set({ math: { ...math, op: 'OFF' } });
  patchTekChannel(1, { on: true });
  await until(() => scopeData.traces.length === 2, 'CH2 back');
  // Stopped: the statistics stay, and no capture is counted again.
  setRun('STOP');
  await until(() => !fake.acq.on, 'stopped');
  let kept = -1, at = 0; // the capture on its way may still be counted (late on a loaded machine)
  await until(() => {
    const n = scopeData.stats.get('0:freq')!.run.n;
    if (n !== kept) [kept, at] = [n, performance.now()];
    return tek().trigState.startsWith('SAV') && performance.now() - at > 500;
  }, 'the last capture counted', 10_000);
  assert.ok(kept > 0, 'Stop keeps the statistics');
  assert.ok(kept <= fake.acq.count, `no acquisition counted twice (${kept} of ${fake.acq.count})`);
  await new Promise((r) => setTimeout(r, 1200)); // a settings poll and a pass or two
  assert.equal(scopeData.stats.get('0:freq')!.run.n, kept, 'a stopped capture is not counted again');
  setRun('RUN');
  // A setting starts them over.
  patchTekChannel(1, { scale: 0.25 });
  await until(() => (scopeData.stats.get('1:vpp')?.run.n ?? 0) < kept, 'a setting starts the statistics over');
  await until(() => fake.ch[1].scale === 0.25, 'CH2 at 250 mV/div');
  useTek.getState().patch('scope', { tdiv: 5e-4 });
  await until(() => fake.horiz.scale === 1e-3, 'a typed timebase lands on the scope\'s step');
  await until(() => tek().scope.tdiv === 1e-3, 'and the panel reads the step back');
  await until(() => near5(scopeData.traces[0]?.frame.xinc, 1e-6), 'captures follow the new timebase (fresh preamble)');
  patchTekTrig({ src: 1, slope: 'FALL' });
  patchTekLevel('levels', 1, 0.1);
  await until(() => fake.trig.src === 'CH2' && fake.trig.levels[1] === 0.1 && fake.trig.slope === 'FALL', 'trigger source, level and slope');
  assert.equal(fake.trig.levels[0], 1.2, 'CH1\'s level is kept');

  // A change on the scope's front panel shows in the panel.
  fake.ch[0].scale = 2;
  await until(() => tek().scope.ch[0].scale === 2, 'front-panel change read back', 3000);

  // Time/div and record length back and forth: the scope answers the new settings at once, but its waveform (and
  // preamble) stays the last capture's until the next one. Every trace must end up scaled by its own preamble.
  const fits = () => {
    const s = tek().scope;
    return scopeData.traces.length > 0 && scopeData.traces.every(({ frame: f }) =>
      f.volts.length === s.recLen && Math.abs(f.volts.length * f.xinc - 10 * s.tdiv) < 1e-3 * s.tdiv && Math.abs(f.xorig + 5 * s.tdiv) < 1e-3 * s.tdiv);
  };
  for (const [tdiv, recLen] of [[1e-3, 100_000], [4e-4, 10_000], [1e-3, 10_000], [2e-4, 100_000], [4e-4, 10_000]] as const) {
    useTek.getState().patch('scope', { tdiv, recLen });
    await new Promise((r) => setTimeout(r, 120));
  }
  await until(() => tek().scope.tdiv === 4e-4 && tek().scope.recLen === 10_000 && fake.horiz.recLen === 10_000, 'the last settings are on the scope');
  const seqNow = tek().frameSeq;
  await until(() => tek().frameSeq > seqNow + 3, 'captures after the changes');
  assert.ok(fits(), `each trace spans the screen at the scope's settings: ${scopeData.traces.map(({ frame: f }) => `${f.volts.length} × ${f.xinc}`).join(', ')}`);
  // and the preamble is not read again for every capture once it fits
  fake.preambles = 0;
  await until(() => tek().frameSeq > seqNow + 10, 'more captures');
  assert.equal(fake.preambles, 0, 'a fitting preamble is kept');

  // Position, offset and delay changes: the scope's first answer after one is the last capture (preamble and data),
  // whose YOFF / YZERO / XZERO are the old settings'. Every trace must end up scaled by its own: CH1's square
  // stays 0 to 2.5 V at the screen's start.
  for (const [p, h] of [[{ pos: 2 }, {}], [{ offset: 1 }, {}], [{}, { delayOn: true, delay: 1e-3 }], [{ pos: -1, offset: 0.5 }, {}], [{ pos: 0, offset: 0 }, { delay: 0 }]] as const) {
    patchTekChannel(0, p);
    useTek.getState().patch('scope', h);
    await new Promise((r) => setTimeout(r, 150));
    await until(() => fake.ch[0].pos === tek().scope.ch[0].pos && fake.ch[0].offset === tek().scope.ch[0].offset && fake.horiz.delay === tek().scope.delay, 'on the scope');
    const seq = tek().frameSeq;
    await until(() => tek().frameSeq > seq + 4, 'captures after it');
    const f = scopeData.traces[0].frame, s = tek().scope;
    near(Math.max(...f.volts), 2.5, 0.1, `the square's top after ${JSON.stringify([p, h])}`);
    near(Math.min(...f.volts), 0, 0.1, `and its base after ${JSON.stringify([p, h])}`);
    near(f.xorig, screenWindow(s).t0, 1e-9, `the screen's start after ${JSON.stringify([p, h])}`);
  }

  // A drag: the position goes out while it goes on (at ~60 ms), not only when it stops.
  {
    // The trace goes on under it, every frame at its own capture's scaling; one kept is of one timebase.
    const wrong: string[] = [], from = tek().frameSeq;
    const unwatch = useTek.subscribe((now, was) => {
      if (now.frameSeq === was.frameSeq) return;
      const f = scopeData.traces[0].frame, top = Math.max(...f.volts), base = Math.min(...f.volts), [a, b] = scopeData.history.at(-1)!.traces;
      if (Math.abs(top - 2.5) > 0.1 || Math.abs(base) > 0.1) wrong.push(`${base} to ${top} V`);
      if (b && (a.frame.xinc !== b.frame.xinc || a.frame.xorig !== b.frame.xorig)) wrong.push('two timebases kept as one capture');
    });
    const sent: number[] = [];
    const watchPos = setInterval(() => { if (sent.at(-1) !== fake.ch[0].pos) sent.push(fake.ch[0].pos); }, 10);
    // Up to 2 div up, 1/10 div a step, then to and fro there without a pause until some have gone out (a slow machine sends fewer).
    const drag = async (k: number) => { useTek.getState().patch('scope', tekDragPatch(tek().scope, 'ch0', 0, 0, -k / 80)); await new Promise((r) => setTimeout(r, 25)); };
    for (let k = 1; k <= 18 || (sent.length < 4 && k < 400); k++) await drag(k <= 18 ? k : 17 + (k % 2));
    const along = [...sent];
    await drag(20);
    await until(() => fake.ch[0].pos === 2, 'the drag\'s end on the scope');
    clearInterval(watchPos);
    assert.ok(along.length >= 4, `sent along the way: ${along.join(', ')}`);
    assert.equal(tek().scope.ch[0].pos, 2, 'and kept after the readback');
    patchTekChannel(0, { pos: 0 });
    await until(() => fake.ch[0].pos === 0, 'back to 0');
    for (const [k, scale] of [1, 2, 1, 5, 2].entries()) { patchTekChannel(0, { scale }); useTek.getState().patch('scope', { tdiv: k % 2 ? 4e-4 : 1e-3 }); await new Promise((r) => setTimeout(r, 90)); }
    useTek.getState().patch('scope', { tdiv: 4e-4 });
    await until(() => fake.horiz.scale === 4e-4 && fake.ch[0].scale === 2, 'V/div and time/div back');
    unwatch();
    assert.deepEqual(wrong, [], 'no frame drawn wrong on the way');
    assert.ok(tek().frameSeq - from >= 4, `and it was not held up: ${tek().frameSeq - from} frames`); // ~15 here; it stood still before
  }

  // The scope's zoom into a 1 M record (400 µs/div: −2 to 2 ms at 4 ns): the plot's window read alone, each part's
  // points the record's at the same times; moved while stopped, read again; off, the whole record again.
  {
    const was = { tdiv: tek().scope.tdiv, recLen: tek().scope.recLen, delayOn: tek().scope.delayOn, delay: tek().scope.delay };
    useTek.getState().patch('scope', { tdiv: 4e-4, recLen: 1_000_000, delayOn: true, delay: 0 });
    await until(() => scopeData.traces[0]?.frame.volts.length === 1_000_000 && Math.abs(scopeData.traces[0].frame.xorig + 2e-3) < 1e-9, 'a 1 M record', 15_000);
    const parts0 = fake.parts;
    useTek.getState().patch('scope', { zoom: { on: true, scale: 2e-5, pos: 50 } });
    await until(() => fake.zoom.mode && fake.zoom.state && fake.zoom.scale === 2e-5, 'zoom on, at 20 µs/div, on the scope');
    await until(() => fake.parts > parts0 + 3 && Math.abs((scopeData.traces[0]?.frame.xorig ?? NaN) + 3e-4) < 1e-8, 'the window read and drawn', 10_000);
    const rise = (f: { xorig: number; xinc: number; volts: Float32Array }) => { const i = f.volts.findIndex((x, k) => k > 0 && x > 1.25 && f.volts[k - 1] <= 1.25); return i < 0 ? NaN : f.xorig + i * f.xinc; };
    let f = scopeData.traces[0].frame;
    assert.ok(f.volts.length > 140_000 && f.volts.length < 160_000, `the window and one each side: ${f.volts.length} points`);
    near(f.xorig, -3e-4, 1e-8, 'from 300 µs before the trigger');
    near(rise(f), 0, 4e-9, 'the square rises at the trigger, in the part as in the record');
    assert.equal(scopeData.overview[0].frame.volts.length, 1_000_000, 'the overview: the whole record');
    near(tek().scope.zoom.scale, 2e-5, 1e-12, 'read back');
    // Stopped: the box moved to 75 % (centred 1 ms after the trigger) is read again; the square rises at 1 ms there.
    setRun('STOP');
    await until(() => !fake.acq.on, 'stopped');
    const parts1 = fake.parts;
    useTek.getState().patch('scope', { zoom: { ...tek().scope.zoom, pos: 75 } });
    await until(() => fake.parts > parts1 && Math.abs(scopeData.traces[0].frame.xorig - 7e-4) < 1e-8, 'the new part, while stopped', 10_000);
    f = scopeData.traces[0].frame;
    near(rise(f), 1e-3, 4e-9, 'the next rise, at 1 ms');
    await until(() => Math.abs(fake.zoom.pos - 75) < 1e-9, 'on the scope'); // sent 60 ms later: the part may be drawn first
    setRun('RUN');
    await until(() => fake.acq.on, 'running');
    // Off: both off on the scope, and the whole record drawn again.
    useTek.getState().patch('scope', { zoom: { ...tek().scope.zoom, on: false } });
    await until(() => !fake.zoom.mode && !fake.zoom.state, 'zoom off, its window\'s state too');
    await until(() => scopeData.traces[0]?.frame.volts.length === 1_000_000, 'the whole record again', 10_000);
    await until(() => scopeData.history.length >= 2, 'whole records kept', 10_000);
    const kept = [...new Set(scopeData.history.flatMap((c) => [...c.traces, ...c.overview]).map((x) => x.frame.volts.buffer))].reduce((n, b) => n + b.byteLength, 0);
    assert.ok(kept <= 64 * 2 ** 20, `the history's memory is bounded: ${kept} bytes in ${scopeData.history.length} captures`);
    useTek.getState().patch('scope', was);
    await until(() => fake.horiz.recLen === was.recLen && scopeData.traces[0]?.frame.volts.length === was.recLen, 'the record as before', 15_000);
    assert.ok(!fake.events.some(([k]) => k === 410 || k === 2244), JSON.stringify(fake.events));
  }

  // A record longer than the screen (5 GS/s at its limit): 10 k points at 40 ns/div are 2 µs, 5 screens, about the
  // trigger. Drawn where it lies, and its preamble kept.
  useTek.getState().patch('scope', { tdiv: 4e-8, recLen: 10_000 });
  await until(() => fake.horiz.scale === 4e-8 && tek().scope.tdiv === 4e-8, '40 ns/div');
  await until(() => near5(scopeData.traces[0]?.frame.xinc, 2e-10) && near5(scopeData.traces[0]?.frame.xorig, -1e-6), 'the 2 µs record from −1 µs');
  {
    const seq = tek().frameSeq;
    await until(() => tek().frameSeq > seq + 3, 'captures');
    fake.preambles = 0;
    await until(() => tek().frameSeq > seq + 8, 'more captures');
    assert.equal(fake.preambles, 0, 'a longer record\'s preamble is kept');
  }
  useTek.getState().patch('scope', { tdiv: 4e-4 });
  await until(() => fake.horiz.scale === 4e-4 && near5(scopeData.traces[0]?.frame.xinc, 4e-7), 'back to 400 µs/div');

  // Persistence: each acquisition adds once; a setting clears it, X-Y pauses it.
  {
    const p = scopeData.persist, ink = (k: number) => p.grids[k].reduce((n, w) => n + (w ? 1 : 0), 0);
    const frames = async (k: number) => { const n = tek().frameSeq; await until(() => tek().frameSeq >= n + k, `${k} frames`); };
    assert.equal(p.records, 0, 'off: nothing accumulated');
    tek().set({ persist: PERSIST_INFINITE });
    await until(() => p.records >= 4, 'captures accumulated');
    assert.ok(ink(0) > 1000 && ink(1) > 1000 && ink(2) === 0, 'CH1 and CH2, not CH3 (off)');
    assert.ok(p.records <= fake.acq.count, 'no acquisition twice');
    tek().set({ xy: true });
    const n = p.records;
    await frames(4);
    assert.equal(p.records, n, 'paused in X-Y');
    tek().set({ xy: false });
    patchTekChannel(0, { pos: 1 });
    assert.equal(p.records, 0, 'a moved trace clears it');
    patchTekChannel(0, { pos: 0 });
    await until(() => p.records >= 2, 'and it starts over');
    tek().set({ interp: 'linear' });
    assert.equal(p.records, 0, 'another interpolation too');
    tek().set({ interp: 'sinc' });
  }

  // References and the frame history: stopped, an older capture takes the plot, the readouts and the CSV; the
  // statistics and persistence stay; a setting made then reads the scope's own capture again without leaving it.
  {
    const settled = async () => { // the loop quiet: the held record's last pass is in
      for (let last = -1; last !== tek().frameSeq; await new Promise((r) => setTimeout(r, 900))) last = tek().frameSeq;
    };
    await until(() => scopeData.history.length >= 5, 'captures kept');
    assert.equal(historyOn(tek()), false, 'not steppable while running');
    setRun('STOP');
    await until(() => !fake.acq.on, 'stopped');
    await settled();
    const h = scopeData.history, n = h.length, held = scopeData.traces, stats = scopeData.stats.get('0:vpp')!.run.n, recs = scopeData.persist.records;
    assert.ok(historyOn(tek()) && h.at(-1)!.traces === held && n <= 100, `${n} captures, the scope's own last`);
    h.at(-2)!.traces[0].frame.volts[0] = 9; // the simulator's captures are alike: one marked
    showHistory(1);
    assert.ok(tek().back === 1 && scopeData.traces === h.at(-2)!.traces && scopeData.traces !== held, 'the one before it');
    assert.match(csvParts()![1], /^[^,]*,9[,.\n]/, 'the CSV is of the capture shown');
    tek().set({ math: { ...tek().math, op: 'ADD', a: 0, b: 1 } });
    near(scopeData.math!.volts[7], scopeData.traces[0].frame.volts[7] + scopeData.traces[1].frame.volts[7], 1e-6, 'MATH of the capture shown');
    tek().set({ math: { ...tek().math, op: 'OFF' } });
    showHistory(Infinity);
    assert.equal(tek().back, n - 1, 'the oldest');
    showHistory(-3);
    assert.ok(tek().back === 0 && scopeData.traces === held, 'the scope\'s own again');
    assert.equal(scopeData.persist.records, recs, 'persistence untouched by the steps');
    assert.ok(stats > 0);
    showHistory(2);
    const shown = scopeData.traces, seq = tek().frameSeq;
    patchTekChannel(0, { pos: 0.5 });
    await until(() => tek().frameSeq > seq && fake.ch[0].pos === 0.5, 'the held record read again');
    await settled();
    assert.ok(tek().back === 2 && scopeData.traces === shown, 'the older capture stays on the plot');
    assert.ok(scopeData.history.length <= n + 1, `no capture kept again and again: ${scopeData.history.length} of ${n}`);
    patchTekChannel(0, { pos: 0 });

    assert.equal(freezeRef(0), true, 'CH1 frozen');
    assert.equal(freezeRef(2), false, 'CH3 is off');
    assert.deepEqual([...scopeData.refs[0]!.volts.subarray(0, 50)], [...shown[0].frame.volts.subarray(0, 50)], 'R1: the capture shown');
    assert.deepEqual(loadRefCsv(csvParts()!.join('')), { chans: [0, 1] }, 'its CSV loads as R1 and R2');
    near(scopeData.refs[1]!.xorig, shown[1].frame.xorig, 1e-9, 'in the trigger\'s time');
    clearRef(1);
    assert.deepEqual(scopeData.refs.map((r) => !!r), [true, false, false, false]);

    setRun('RUN');
    assert.equal(tek().back, 0, 'Run goes back to the live capture at once');
    await until(() => fake.acq.on, 'running');
    patchTekChannel(1, { on: false });
    await until(() => scopeData.traces.length === 1, 'CH2 off');
    assert.ok(scopeData.history.every((c) => c.traces.length === 1), 'other channels on: the history starts over');
    patchTekChannel(1, { on: true });
    await until(() => scopeData.traces.length === 2, 'CH2 back');
    clearHistory();
    assert.equal(scopeData.history.length, 1, 'cleared but the last');
    clearRef(0);
    tek().set({ persist: 0 });
  }

  // Stop: no new captures; Single: one more, then stopped.
  setRun('STOP');
  await until(() => !fake.acq.on, 'stopped');
  // The STOP write releases the preambles and wakes one last pass of the held record: let that pass finish (a
  // slower CI can take longer than any fixed wait), then see that the loop is quiet.
  let last = tek().frameSeq, quiet = performance.now();
  for (const end = performance.now() + 15_000; performance.now() < end; ) {
    await new Promise((r) => setTimeout(r, 20));
    if (tek().frameSeq !== last) { last = tek().frameSeq; quiet = performance.now(); }
    else if (performance.now() - quiet >= 1000) break;
  }
  const held = tek().frameSeq;
  await new Promise((r) => setTimeout(r, 300));
  assert.equal(tek().frameSeq, held, 'no captures while stopped');
  setRun('SINGLE');
  await until(() => fake.acq.stopAfter === 'SEQUENCE', 'single sequence');
  await until(() => tek().frameSeq > held && !fake.acq.on, 'one capture, then stopped');
  await until(() => tek().scope.run === 'STOP', 'the panel shows it stopped', 3000);
  setRun('RUN');
  await until(() => fake.acq.on && fake.acq.stopAfter === 'RUNSTOP', 'running again');
  // Force: the scope's FORCE TRIG.
  await force();
  await until(() => fake.forces === 1, 'TRIGger FORCe sent');

  // The AFG and AUX OUT (CH4 is AFG OUT, CH3 AUX OUT in the simulator, as on the bench): read at connection, edits
  // sent with the load first and the output last, what the scope clamps read back, and front-panel changes too.
  {
    assert.deepEqual(tek().afg, { ...TEK_INITIAL.afg }, 'the AFG\'s power-on settings, read');
    useTek.getState().set({ tab: 'afg' });
    await new Promise((r) => setTimeout(r, 100)); // a pass already on its way lands
    const before = tek().frameSeq;
    const sent: string[] = [], unit = fake.unit.bind(fake);
    fake.unit = (text: string) => { if (/^\s*:?(AFG|AUX)/i.test(text) && !text.includes('?')) sent.push(text.trim()); return unit(text); }; // commands, not the read-back
    tek().patch('afg', { fn: 'SQUARE', freq: 1e3, amp: 2, offset: 1, load: 'FIFTY', out: true, aux: 'AFG' });
    await until(() => fake.afg.on && fake.aux === 'AFG', 'the AFG on, AUX OUT its sync');
    assert.equal(sent[0], 'AFG:OUTPut:LOAd:IMPEDance FIFTY', 'the load first');
    assert.equal(sent.at(-1), 'AFG:OUTPut:STATE ON', 'the output last');
    await until(() => tek().afg.amp === 2 && tek().afg.offset === 1, 'into 50 Ω: the levels read back');
    // Past its limits (sinc: 3 Vpp into a high impedance, 1.5 V into 50 Ω): the scope clamps, the panel follows.
    tek().patch('afg', { fn: 'SINC', freq: 10e6, amp: 3 });
    await until(() => tek().afg.fn === 'SINC' && tek().afg.amp === 1.5 && tek().afg.freq === 2e6, 'clamped values read back');
    assert.equal(tek().frameSeq, before, 'no waveforms read on the generator\'s page');
    fake.afg.freq = 5e3; // a change on the scope's front panel
    await until(() => tek().afg.freq === 5e3, 'front-panel change read back', 3000);
    fake.unit = unit;
    // Back on the scope: CH3 shows the sync, CH4 the square.
    tek().patch('afg', { fn: 'SQUARE', freq: 1e3, amp: 2, offset: 0, load: 'HIGHZ' });
    useTek.getState().set({ tab: 'scope' });
    patchTekChannel(2, { on: true, scale: 1 });
    patchTekChannel(3, { on: true, scale: 0.5 });
    await until(() => scopeData.traces.some((t) => t.ch === 2) && scopeData.traces.some((t) => t.ch === 3) && tek().frameSeq > before + 2, 'CH3 and CH4 read');
    const volts = (ch: number) => scopeData.traces.find((t) => t.ch === ch)?.frame.volts ?? new Float32Array();
    await until(() => Math.abs(Math.max(...volts(2)) - 3.3) < 0.05 && Math.max(...volts(3)) < 1.05, 'AUX OUT\'s high, once captured at the new V/div'); // the first may be of before, clipped
    const v4 = volts(3);
    near(Math.max(...v4) - Math.min(...v4), 2, 0.05, 'the AFG\'s 2 Vpp');
    tek().patch('afg', { out: false, aux: 'ATRIGGER' });
    await until(() => !fake.afg.on && fake.aux === 'ATRIGGER', 'output off, AUX OUT the trigger');
    patchTekChannel(2, { on: false });
    patchTekChannel(3, { on: false });
    await until(() => !fake.ch[2].on && !fake.ch[3].on, 'CH3 and CH4 off');
    assert.ok(!fake.events.some(([k]) => k === 113 || k === 2244 || k === 410), JSON.stringify(fake.events));
  }

  // The DVM (CH4 the AFG's 1 kHz sine, 2 Vpp at 0.5 V): read on its page, its events kept off the error toasts, auto
  // range's steps left out of the recording, Reset, the scope's own changes read back.
  {
    tek().patch('afg', { fn: 'SINE', freq: 1e3, amp: 2, offset: 0.5, load: 'HIGHZ', out: true });
    patchTekChannel(3, { scale: 0.5 });
    useTek.getState().set({ tab: 'dvm', error: null });
    tek().patch('dvm', { mode: 'ACRMS', src: 3, auto: false });
    await until(() => fake.dvm.mode === 'ACRMS' && fake.dvm.src === 3 && fake.afg.on, 'DVM settings sent');
    await until(() => tek().dvmCount >= 3, 'DVM readings', 5000); // ~4 a second, after 0.4 s of settling
    near(tek().dvmReading!.v!, 0.7071, 0.002, 'AC RMS of the 2 Vpp sine');
    near(tek().dvmReading!.freq!, 1000, 1, 'its frequency beside it');
    near(dvmTrend.stats.mean, 0.7071, 0.002, 'recorded');
    assert.equal(tek().error, null, 'the DVM\'s events (2224 at each change) are no error');
    // Pause: one gap, nothing read or recorded; Resume goes on. A mode change while paused drops the old mode's chart.
    const unit = fake.unit;
    let reads = 0;
    fake.unit = function (text) { if (/DVM:MEASUrement:VALue\?/i.test(text)) reads++; return unit.call(this, text); };
    await until(() => reads > 1, 'the DVM reads counted', 3000);
    pauseDvm(true);
    const held = tek().dvmCount, len = dvmTrend.rec.length;
    reads = 0;
    assert.ok(Number.isNaN(dvmTrend.rec.v(len - 1)), 'a pause breaks the line');
    await new Promise((r) => setTimeout(r, 600));
    assert.deepEqual([tek().dvmCount, dvmTrend.rec.length], [held, len], 'nothing recorded while paused');
    assert.ok(reads <= 1, `the DVM is not read while paused (one may be on its way): ${reads}`);
    fake.unit = unit;
    pauseDvm(false);
    await until(() => tek().dvmCount > held + 1, 'readings resume', 3000);
    // dB rel's reference: kept in AC RMS, gone on leaving it.
    tek().set({ dbRef: 0.5 });
    assert.equal(tek().dbRef, 0.5);
    pauseDvm(true);
    tek().patch('dvm', { mode: 'DC' });
    assert.equal(tek().dbRef, null, 'the dB reference is gone with AC RMS');
    await until(() => dvmTrend.rec.length === 0 && tek().dvmReading === null, 'the AC chart is not shown as DC while paused', 3000);
    pauseDvm(false);
    await until(() => tek().dvmReading?.v != null && Math.abs(tek().dvmReading!.v! - 0.5) < 0.01 && dvmTrend.key === 'DC:3', 'DC 0.5 V, a new recording', 5000);
    assert.ok(dvmTrend.stats.n < 10 && Math.abs(dvmTrend.stats.mean - 0.5) < 0.01, 'the AC readings are not in it');
    assert.equal(tek().dvmReading?.freq, null, 'no frequency asked of DC');
    // A V/div that clips (live: 0.396 V at 0.2 V/div), then auto range: it climbs a step a second; ranging is a gap.
    patchTekChannel(3, { scale: 0.05 });
    await until(() => (tek().dvmReading?.v ?? 1) < 0.2, 'clipped reading at 50 mV/div', 5000);
    const before = dvmTrend.rec.length - dvmTrend.rec.valid;
    tek().patch('dvm', { auto: true });
    await until(() => tek().dvmRanging, 'ranging shown', 5000);
    await until(() => fake.ch[3].scale === 0.5 && !tek().dvmRanging, 'auto range settles at 500 mV/div', 8000);
    await until(() => tek().scope.ch[3].scale === 0.5, 'the scope page follows the channel\'s V/div');
    assert.ok(dvmTrend.rec.length - dvmTrend.rec.valid > before, 'readings while ranging are gaps');
    near(tek().dvmReading!.v!, 0.5, 0.01, 'DC once settled');
    // Reset; CSV; a change on the scope's front panel; then the scope page's small panel.
    await dvmReset();
    await until(() => fake.log.includes('DVM RESET'), 'DVM RESET sent');
    assert.equal(tek().dvmCount, 0, 'the recording cleared');
    await until(() => dvmTrend.rec.valid >= 2, 'readings after Reset (the first ~0.25 s has none)', 5000);
    assert.match(String(dvmCsv('V')[1]), /^\d{4}-.*,0\.000,0\.5/);
    // Logging on a condition: armed at 0.5 V, started by 0.8 V, stopped back at 0.5 V; the CSV numbers the sessions.
    dvmLog.setTrig({ start: { above: true, v: 0.7 }, stop: { above: false, v: 0.6 } });
    dvmLog.start();
    const armedAt = dvmTrend.rec.valid;
    await until(() => dvmLog.preview.valid >= 2, 'armed: the DVM still read', 3000);
    assert.deepEqual([tek().dvmLog.phase, dvmTrend.rec.valid], ['armed', armedAt], 'and not recorded');
    tek().patch('afg', { offset: 0.8 });
    await until(() => tek().dvmLog.phase === 'logging', 'started past 0.7 V', 4000);
    tek().patch('afg', { offset: 0.5 });
    await until(() => tek().dvmLog.phase === 'stopped', 'stopped under 0.6 V', 4000);
    const rows = dvmCsv('V').map(String);
    assert.deepEqual([rows[0], rows[1].trim().split(',').slice(-2), rows.at(-1)!.trim().split(',').slice(-2)], ['time,seconds,value_V,session,lap\n', ['1', '1'], ['2', '1']]);
    fake.dvm.mode = 'FREQUENCY';
    await until(() => tek().dvmLog.phase === 'free' && tek().dvmLog.trig.start === null, 'a mode change on the scope records freely again', 4000);
    await until(() => tek().dvm.mode === 'FREQUENCY' && Math.abs((tek().dvmReading?.v ?? 0) - 1000) < 1, 'front-panel mode read back and measured', 4000);
    assert.equal(tek().error, null, JSON.stringify(fake.events));
    // Read there too, between the captures and into the same recording, at the DVM's own pace.
    useTek.getState().set({ tab: 'scope' });
    await until(() => dvmTrend.rec.valid > 0, 'the frequency recorded');
    const { first } = dvmTrend.rec, n = tek().dvmCount, seen = tek().frameSeq, from = performance.now();
    await until(() => tek().dvmCount >= n + 4 && tek().frameSeq >= seen + 4, 'readings and captures on the scope page', 5000);
    assert.ok(tek().dvmCount - n <= (performance.now() - from) / 250 + 1, 'four readings a second at most');
    assert.equal(dvmTrend.rec.first, first, 'the recording goes on');
    pauseDvm(true);
    await new Promise((r) => setTimeout(r, 100));
    const paused = tek().dvmCount, before2 = tek().frameSeq;
    await until(() => tek().frameSeq >= before2 + 4, 'captures while the DVM is paused', 5000);
    await new Promise((r) => setTimeout(r, 300));
    assert.equal(tek().dvmCount, paused, 'paused: not read there either');
    pauseDvm(false);
    useTek.getState().set({ tab: 'afg' });
    await new Promise((r) => setTimeout(r, 300));
    const elsewhere = tek().dvmCount;
    await new Promise((r) => setTimeout(r, 500));
    assert.equal(tek().dvmCount, elsewhere, 'no DVM reads on the other pages');
    useTek.getState().set({ tab: 'scope' });
    tek().patch('dvm', { mode: 'OFF', auto: false });
    tek().patch('afg', { out: false });
    await until(() => fake.dvm.mode === 'OFF' && !fake.afg.on, 'DVM and AFG off');
    patchTekChannel(3, { on: false });
  }

  // A channel turned off while the loop reads another (its CURVe? next in line): never asked for, since the scope
  // would not answer it (event 2244; over VXI-11 a timeout and a device clear). Turned off as CH1's read begins.
  {
    const unit = fake.unit.bind(fake);
    let src = '', unanswered = 0, armed = false;
    fake.unit = (text: string) => {
      const m = /^\s*:?DAT(?:A)?:SOU(?:RCE)?\s+CH(\d)/i.exec(text);
      if (m) src = m[1];
      if (armed && /^\s*:?CURV/i.test(text) && src === '1') { armed = false; patchTekChannel(1, { on: false }); }
      const r = unit(text);
      if (r === undefined) unanswered++;
      return r;
    };
    fake.curveMs = 150;
    for (let k = 0; k < 3; k++) {
      patchTekChannel(1, { on: true });
      await until(() => fake.ch[1].on && scopeData.traces.some((t) => t.ch === 1), 'CH2 on and read', 5000);
      armed = true;
      await until(() => !armed && !fake.ch[1].on, 'CH2 turned off while CH1 is read', 5000);
      const seq = tek().frameSeq;
      await until(() => tek().frameSeq > seq + 2, 'captures go on', 5000);
    }
    fake.unit = unit;
    fake.curveMs = 5;
    assert.equal(unanswered, 0, 'no CURVe? of the channel turned off');
    assert.doesNotMatch(tek().error ?? '', /2244|no answer/, 'no error');
  }

  {
    // A position drag: no frame drawn off. A capture landing just before each CURVe? (as on the scope after a change,
    // between the preamble the panel holds or reads and the data) would decode the samples with the last position's
    // offset; such frames are left out, the last good one stays (its volts are the same at any position).
    const unit = fake.unit.bind(fake);
    fake.unit = (u: string) => {
      if (/^\s*:?CURV/i.test(u)) fake.tick();
      return unit(u);
    };
    const bad: string[] = [];
    let seen = tek().frameSeq;
    const watch = setInterval(() => {
      if (tek().frameSeq === seen) return;
      seen = tek().frameSeq;
      const f = scopeData.traces.find((t) => t.ch === 0)?.frame;
      if (!f) return;
      let m = 0;
      for (const v of f.volts) m += v;
      if (Math.abs(m / f.volts.length - 1.25) > 0.05) bad.push((m / f.volts.length).toFixed(3));
    }, 2);
    const p0 = tek().scope.ch[0].pos;
    for (let r = 0; r < 4; r++) {
      for (let k = 0; k <= 25; k++) { patchTekChannel(0, { pos: p0 + (r % 2 ? 1 : -1) * (0.5 - k / 25) }); await new Promise((res) => setTimeout(res, 16)); }
      await new Promise((res) => setTimeout(res, 600));
    }
    patchTekChannel(0, { pos: p0 });
    await until(() => fake.ch[0].pos === p0, 'the last position sent', 2000);
    await new Promise((res) => setTimeout(res, 200)); // and read back
    const n = tek().frameSeq;
    await until(() => tek().frameSeq > n + 3, 'frames go on after the drags', 5000);
    clearInterval(watch);
    fake.unit = unit;
    assert.deepEqual(bad, [], 'CH1\'s mean volts on every frame shown');
  }

  // A refused command shows its error.
  await autoset();
  assert.equal(fake.autosets, 1);
  assert.equal(tek().scope.trig.levels[0], 1.25, 'Autoset\'s settings read back');

  // The scope never answers (a CURVe? of a channel it turned off meanwhile): over VXI-11 that query fails alone (the
  // scope's own timeout, then a device clear), the link stays and captures go on.
  fake.curveMs = 6000;
  await until(() => fake.vxiClears >= 1 && /no answer from the scope/.test(tek().error ?? ''), 'an unanswered query is cleared', 12_000);
  assert.equal(tek().link, 'connected', 'the VXI-11 link stays');
  fake.curveMs = 5;
  {
    const seq = tek().frameSeq;
    await until(() => tek().frameSeq > seq + 2, 'captures go on after the clear', 15_000);
  }

  // A scope (or a bridge) without VXI-11: the socket server instead, where an unanswered query drops the link.
  disconnect();
  await new Promise((r) => setTimeout(r, 300));
  const plain = await localBridge(1); // a portmapper port nothing listens on
  await connect({ via: 'net', host: '127.0.0.1', bridge: plain.bridge });
  assert.equal(tek().link, 'connected', tek().error ?? '');
  assert.equal(tek().info?.link, 'socket server', 'the socket server when VXI-11 is not there');
  await until(() => tek().frameSeq >= 3, 'captures over the socket server');
  fake.curveMs = 6000;
  await until(() => tek().link === 'disconnected', 'an unanswered query drops the socket server\'s link', 12_000);
  assert.match(tek().error ?? '', /no answer from the scope/);
  fake.curveMs = 5;
  plain.http.close();

  // The socket server picked on the connect card: used even where VXI-11 is there.
  await connect({ ...net, net: 'socket' });
  assert.equal(tek().info?.link, 'socket server', 'the socket server when picked');
  await until(() => tek().frameSeq >= 2, 'captures over the picked socket server');
  disconnect();
  await new Promise((r) => setTimeout(r, 300));

  // A scope without the AFG and DVM options (an MDO4000, a DPO): never asked about them (an unknown query goes
  // unanswered).
  fake.hasAfg = false;
  fake.hasDvm = false;
  await connect(net);
  assert.equal(tek().info?.afg, false);
  assert.equal(tek().info?.dvm, false);
  await until(() => tek().frameSeq >= 2, 'captures without the AFG');
  await new Promise((r) => setTimeout(r, 1200)); // a settings poll
  assert.ok(!fake.events.some(([k]) => k === 113), JSON.stringify(fake.events));
  disconnect();
  await new Promise((r) => setTimeout(r, 300));
  fake.hasAfg = true;
  fake.hasDvm = true;

  // Connect again (VXI-11): a clean session, the queue emptied first.
  fake.events.push([410, 'Query INTERRUPTED']);
  fake.esr |= 4;
  await connect(net);
  assert.equal(tek().link, 'connected');
  assert.equal(fake.events.length, 0, 'the earlier session\'s events are cleared at connection');
  await until(() => tek().frameSeq >= 2, 'captures again');
  disconnect();
  await new Promise((r) => setTimeout(r, 200));
  assert.equal(tek().link, 'disconnected');
  assert.ok(!fake.events.some(([k]) => k === 410), 'disconnecting waits for the answer on its way');

  // Not a Tektronix: refused.
  const notTek = new FakeTek();
  (notTek as unknown as { unit: (u: string) => string | null }).unit = (u) => (u.startsWith('*IDN') ? 'RIGOL,DS1054Z,X,1' : null);
  await device.close();
  const other = await serveFakeTek(notTek);
  await connect(net);
  assert.equal(tek().link, 'disconnected');
  assert.match(tek().error ?? '', /not a Tektronix scope/);
  await other.close();

  // Nothing listening: the bridge's reason.
  await connect(net);
  assert.equal(tek().link, 'disconnected');
  assert.ok(tek().error, 'an unreachable scope says so');
}

// ---------------------------------------------------------------- USB: USBTMC through WebUSB
{
  // No WebUSB (Node has no navigator.usb): refused with a reason.
  await connect({ via: 'usb' });
  assert.equal(tek().link, 'disconnected');
  assert.match(tek().error ?? '', /no WebUSB/);

  const fake = new FakeTek();
  fake.curveMs = 5;
  const dev = new FakeUsbTek(fake);
  const usb = fakeWebUsb([], dev);

  // A reply a session left unread: the device clear at connection drops it, so *IDN? gets its own.
  dev.outBuf = Buffer.from('0\n');
  await connect({ via: 'usb' });
  assert.equal(tek().link, 'connected', tek().error ?? '');
  assert.equal(usb.picks, 1, 'the chooser the first time');
  assert.deepEqual(usb.filters, [{ vendorId: 0x0699, classCode: 0xfe, subclassCode: 3 }], 'the chooser lists Tektronix USBTMC devices');
  assert.equal(dev.clears, 1, 'a device clear at connection');
  assert.equal(tek().info?.via, 'usb');
  assert.equal(tek().info?.model, 'MDO3104');
  assert.equal(fake.headerOn, false);
  await until(() => tek().frameSeq >= 3, 'captures over USB');
  const f = scopeData.traces[0].frame;
  assert.equal(f.volts.length, 10_000);
  near(Math.max(...f.volts), 2.5, 0.04, 'the square\'s top over USB');

  // A record larger than one USBTMC read (4 MiB): the answer comes in parts, joined.
  useTek.getState().patch('scope', { recLen: 5_000_000 });
  await until(() => scopeData.traces[0]?.frame.volts.length === 5_000_000, 'a 5 M-point record in parts', 15_000);
  const big = scopeData.traces[0].frame.volts;
  let top = -Infinity, rises = 0;
  for (let i = 1; i < big.length; i++) { top = Math.max(top, big[i]); if (big[i] > 1.25 && big[i - 1] <= 1.25) rises++; }
  near(top, 2.5, 0.04, 'the square\'s top');
  assert.equal(rises, 3, 'joined in order: the 1 kHz square rises at −1, 0 and 1 ms (the window starts on a rise)');
  useTek.getState().patch('scope', { recLen: 10_000 });
  await until(() => scopeData.traces[0]?.frame.volts.length === 10_000, 'back to 10 k points', 10_000);

  // Edits go out over USB too.
  patchTekChannel(1, { on: true });
  await until(() => fake.ch[1].on && scopeData.traces.length === 2, 'CH2 on over USB');
  assert.ok(!fake.events.some(([k]) => k === 410 || k === 2244), JSON.stringify(fake.events));

  // Disconnect, then again: the scope granted before needs no chooser.
  disconnect();
  await until(() => !dev.opened, 'the device is closed');
  await connect({ via: 'usb' });
  assert.equal(tek().link, 'connected');
  assert.equal(usb.picks, 1, 'no chooser for a scope granted before');

  // No answer (the scope never sends one): the link drops, the device is closed, and a new session clears it.
  fake.curveMs = 6000;
  await until(() => tek().link === 'disconnected', 'an unanswered query drops the USB link', 12_000);
  assert.match(tek().error ?? '', /no answer from the scope/);
  assert.equal(dev.opened, false);
  // The answer comes late, asked for and unread: stuck on bulk IN, and no control request answered until it is read.
  await until(() => dev.tail !== null, 'the late answer is stuck on bulk IN', 3000);
  fake.curveMs = 5;
  const clears = dev.clears;
  await connect({ via: 'usb' });
  assert.equal(tek().link, 'connected', tek().error ?? '');
  assert.equal(dev.tail, null, 'drained at connection');
  assert.equal(dev.clears, clears + 1, 'then cleared');
  await until(() => tek().frameSeq >= 2, 'captures after the clear');

  // Unplugged: the link says so.
  usb.unplug(dev);
  assert.equal(tek().link, 'disconnected');
  assert.match(tek().error ?? '', /unplugged/);
  assert.equal(usb.listeners.size, 0, 'the link stops listening');

  // Stuck with nothing to drain it (a part that never ends): the clear gives up with a reason, no endless wait.
  dev.tail = Buffer.alloc(0);
  const stuckRead = dev.transferIn.bind(dev);
  dev.transferIn = async (ep: number, n: number) => (dev.tail?.length === 0 ? new Promise(() => {}) : stuckRead(ep, n));
  const t0 = performance.now();
  await connect({ via: 'usb' });
  assert.equal(tek().link, 'disconnected');
  assert.match(tek().error ?? '', /USB interface does not answer/);
  assert.ok(performance.now() - t0 < 3000, 'within a few seconds');
  dev.shutdown();
  noWebUsb();
}

function near5(got: number | undefined, want: number) { return got !== undefined && Math.abs(got - want) < Math.abs(want) * 1e-6; }

http.close();
passed('check-tek');
process.exit(0);
