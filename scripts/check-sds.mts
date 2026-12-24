// Self-check for the Siglent SDS1000X-E side (src/sds): the message framing (a block's ending flag), the text and
// waveform parsing, the settings model, then the panel's I/O end to end through the real bridge (path /sds) to the
// simulator (scripts/sds-fake.mts). Run: `npm run check`.
import { assert, near, passed } from './assert.mts';
import { until } from './fake-device.mts';
import { FakeSds, FakeUsbSds, serveFakeSds } from './sds-fake.mts';
import { fakeWebUsb, noWebUsb } from './fake-usbtmc.mts';
import { localBridge, pageSocket } from './fake-net.mts';
import { Inbox } from '../src/inbox.ts';
import { realMessage, sdsCut, TDIVS, vdivs, viewWindow } from '../src/sds/model.ts';
import { blockOf, codeOf, settingCommands, settingValue, STATUS_QUERY, statusOf, textOf, timeOf, voltOf, type SdsScope } from '../src/sds/model.ts';
import { autoset, clearHistory, clearRef, connect, csvParts, disconnect, freezeRef, loadRefCsv, resetStats, sdsData, setRun, showHistory } from '../src/sds/io/index.ts';
import { patchSdsChannel, patchSdsTrig, SDS_INITIAL, useSds } from '../src/sds/store.ts';
import { levelRange, sdsDragPatch, sdsHandles, sdsWheel, trigAt, yAt } from '../src/sds/views/sdsHandles.ts';

const enc = (s: string) => new TextEncoder().encode(s);
const cat = (...p: Uint8Array[]) => {
  const out = new Uint8Array(p.reduce((n, x) => n + x.length, 0));
  let at = 0;
  for (const x of p) { out.set(x, at); at += x.length; }
  return out;
};
const dec = (b: Uint8Array) => new TextDecoder().decode(b);

// ---------------------------------------------------------------- message framing
{
  const inbox = new Inbox(sdsCut, false, 'SDS link closed');
  assert.equal(realMessage(enc('\r\n')), false);
  assert.throws(() => sdsCut(enc('C1:WF DAT2,#2xx\n')), /block length/);
  // As the link serves it: a message that is only newlines (a block's ending flag) is skipped.
  const next = async () => { for (;;) { const m = await inbox.next(); if (realMessage(m)) return m; } };
  inbox.push(enc('TDIV 5.00E-04S;TRDL -5.90E-04S\n'));
  assert.deepEqual(textOf(await next()), ['TDIV 5.00E-04S', 'TRDL -5.90E-04S']);
  // A block with its ending flag: one 0A for DESC, two for DAT2, then the next message.
  const block = cat(enc('C1:WF DESC,#9000000004'), Uint8Array.from([1, 2, 3, 4]));
  inbox.push(cat(block, enc('\nTDIV 1.00E-03S\n')));
  const m1 = await next();
  assert.equal(dec(m1), dec(block) + '\n', 'the block message, its ending flag left out');
  assert.deepEqual([...blockOf(m1)!], [1, 2, 3, 4]);
  assert.deepEqual(textOf(await next()), ['TDIV 1.00E-03S'], 'the message after the ending flag');
  // The ending flag split from the block, two newlines for DAT2.
  inbox.push(cat(enc('C1:WF DAT2,#9000000002'), Uint8Array.from([7, 8])));
  inbox.push(enc('\n'));
  assert.equal(dec(await next()), 'C1:WF DAT2,#9000000002' + String.fromCharCode(7, 8) + '\n');
  inbox.push(enc('\nTDIV 2.00E-03S\n'));
  assert.deepEqual(textOf(await next()), ['TDIV 2.00E-03S']);
  inbox.push(enc('C2:TRA ON;C2:VDIV'));
  const pending = next();
  const race = await Promise.race([pending.then(() => 'answered'), new Promise((r) => setTimeout(() => r('waits'), 50))]);
  assert.equal(race, 'waits', 'an incomplete message waits');
  inbox.push(enc(' 1.00E+00V\n'));
  assert.deepEqual(textOf(await pending), ['C2:TRA ON', 'C2:VDIV 1.00E+00V']);
}

// ---------------------------------------------------------------- values and waveform decoding
{
  assert.equal(settingValue('TDIV 5.00E-04S'), 500e-6);
  assert.equal(settingValue('SARA 1.00E+09Sa/s'), 1e9);
  assert.equal(settingValue('C1:VDIV 2.00E+00V'), 2);
  assert.equal(settingValue('TRSE EDGE,SR,C1,HT,OFF'), 1, 'the number after the prefix');
  assert.equal(settingValue('TRMD AUTO'), NaN);
  // One byte a sample, signed; 25 codes a division.
  assert.deepEqual([0, 127, 128, 252].map(codeOf), [0, 127, -127, -3]);
  assert.equal(voltOf(2, 0.5, -0.5), 0.54, 'the manual\'s example');
  near(timeOf(0, -5e-9, 5e-9, 1e-9), -40e-9, 1e-18, 'the manual\'s first point');
  near(timeOf(1, -5e-9, 5e-9, 1e-9), -39e-9, 1e-18, 'and the second');
}

// ---------------------------------------------------------------- the settings
{
  const a = 'TDIV 5.00E-04S;TRDL -5.90E-04S;SARA 1.00E+09Sa/s;TRMD AUTO;TRSE EDGE,SR,C2,HT,OFF;'.split(';').filter(Boolean);
  for (let k = 1; k <= 4; k++) a.push(`C${k}:TRA ${k === 1 ? 'ON' : 'OFF'}`, `C${k}:VDIV 2.00E+00V`, `C${k}:OFST -1.00E-01V`, `C${k}:CPL ${k === 1 ? 'A1M' : 'D1M'}`, `C${k}:ATTN ${k === 1 ? 10 : 1}`, `C${k}:BWL OFF`, `C${k}:TRLV 8.80E-01V`, `C${k}:TRSL NEG`, `C${k}:TRCP ${k === 2 ? 'AC' : 'DC'}`);
  const st = statusOf(a);
  assert.equal(st.tdiv, 500e-6);
  assert.equal(st.trdl, -590e-6);
  assert.equal(st.sara, 1e9);
  assert.equal(st.trigMode, 'AUTO');
  const single = [...a, 'SAST Stop'];
  single[3] = 'TRMD SINGLE';
  assert.equal(statusOf(single).trigMode, 'STOPPED', 'single acquisition finished');
  assert.equal(st.depth, -1, 'no MSIZ answer: depth not known');
  assert.equal(statusOf([...a, 'SAST Auto', 'MSIZ 1.4M']).depth, 2, 'memory depth step');
  assert.equal(statusOf([...a, 'SAST Auto', 'MSIZ 7K']).depth, 0, 'and with both of a pair on');
  assert.equal(statusOf([...a, "SAST Trig'd"]).triggered, true);
  assert.equal(statusOf([...a, 'SAST Arm']).triggered, true, 'rearmed between triggers (Normal sweep)');
  assert.equal(statusOf([...a, 'SAST Ready']).triggered, false, 'waiting, untriggered');
  assert.equal(st.src, 1, 'the trigger source');
  assert.deepEqual([st.ch[0].on, st.ch[0].vdiv, st.ch[0].offset, st.ch[0].coupling, st.ch[0].attn, st.ch[1].on], [true, 2, -0.1, 'AC', 10, false]);
  assert.deepEqual([st.levels[0], st.slopes[0], st.couplings[0]], [0.88, 'NEG', 'DC']);
  assert.equal(st.couplings[1], 'AC', 'the trigger source CH2\'s coupling, not CH1\'s');
  assert.equal(statusOf(a.map((x) => x.replace('C2:TRSL NEG', 'C2:TRSL WINDOW'))).slopes[1], 'WINDOW', 'either edge read');
  // Every query after the first is absolute: the scope swallows one without its ':' after some queries (C1:TRCP?).
  assert.ok(STATUS_QUERY.split(';').slice(1).every((p) => p.startsWith(':')), 'no query without its leading colon after another');

  const base = SDS_INITIAL.scope;
  assert.deepEqual(settingCommands(base, { ...base, tdiv: 1e-3 }), ['TDIV 0.001']);
  assert.deepEqual(settingCommands({ ...base, depth: 3 }, { ...base, depth: 1 }), ['MSIZ 140K'], 'depth, one of a pair on');
  const both = { ...base, depth: 3, ch: base.ch.map((c, k) => (k < 2 ? { ...c, on: true } : c)) };
  assert.deepEqual(settingCommands(both, { ...both, depth: 2 }), ['MSIZ 700K'], 'CH1 and CH2 on: the halved family');
  assert.deepEqual(settingCommands({ ...base, depth: 3 }, { ...base, depth: -1 }), [], 'an unknown depth sends nothing');
  assert.deepEqual(settingCommands(base, { ...base, ch: base.ch.map((c, k) => (k === 0 ? { ...c, vdiv: 0.5 } : c)) }), ['C1:VDIV 0.5']);
  assert.deepEqual(settingCommands(base, { ...base, ch: base.ch.map((c, k) => (k === 0 ? { ...c, coupling: 'AC' } : c)) }), ['C1:CPL A1M']);
  assert.deepEqual(settingCommands(base, { ...base, trig: { ...base.trig, src: 2 } }), ['TRSE EDGE,SR,C3,HT,OFF']);
  assert.deepEqual(settingCommands(base, { ...base, trig: { ...base.trig, level: 0.5 } }), ['C1:TRLV 0.05'], 'the level at the input: CH1 has a ×10 probe');
  const x1 = { ...base, ch: base.ch.map((c, k) => (k === 0 ? { ...c, attn: 1 } : c)) };
  assert.deepEqual(settingCommands(x1, { ...x1, trig: { ...x1.trig, level: 0.5 } }), ['C1:TRLV 0.5'], 'at ×1 as it is');
  assert.deepEqual(settingCommands(base, { ...base, trig: { ...base.trig, slope: 'WINDOW' } }), ['C1:TRSL WINDOW']);
  assert.deepEqual(settingCommands(base, { ...base, trigMode: 'STOPPED' }), ['TRMD STOP']);
  assert.deepEqual(settingCommands(base, base), []);
}

// ---------------------------------------------------------------- the plot's handles
{
  const base = SDS_INITIAL.scope;
  const s: SdsScope = {
    ...base, tdiv: 1e-3, trdl: 1e-3,
    ch: base.ch.map((c, k) => (k === 0 ? { ...c, on: true, vdiv: 1, offset: 0.5 } : c)),
    trig: { ...base.trig, src: 0, level: 0.75, slope: 'POS' },
  };
  near(yAt(s.ch[0], 0), 0.5 - 0.5 / 8, 1e-12, '0 V, half a volt down at 1 V/div: 8 divisions high');
  near(yAt(s.ch[0], -0.5), 0.5, 1e-12, 'the offset is the centre');
  assert.equal(yAt(s.ch[0], 100), 0, 'off screen: the top edge');
  near(trigAt(s), 0.5 - 1e-3 / (14 * 1e-3), 1e-12, 'the trigger point of the delay');
  const all = sdsHandles({ ...base, ch: base.ch.map((ch) => ({ ...ch, on: true })) }, 0);
  const tags = all.filter((h) => h.id.startsWith('ch') || h.id === 'math');
  assert.equal(new Set(tags.map((h) => h.style.left)).size, 5, 'all four coincident grabs and math are reachable');
  const g = sdsHandles(s);
  assert.deepEqual(g.map((x) => x.id), ['trig', 'ch0', 'level'], 'the trigger point, the channels on, the level of an on source');
  assert.ok(String(g[1].style.top).includes('43.75'), String(g[1].style.top));
  assert.ok(String(g[2].style.top).includes('34.375'), String(g[2].style.top));
  // Off screen right: its grab stays at the right edge, last (on top).
  const off = { ...s, trdl: -20e-3 };
  assert.equal(sdsHandles(off).at(-1)!.id, 'trig');
  assert.ok(String(sdsHandles(off).at(-1)!.style.left).includes('calc(100% - 22px)'), 'the grab at the right edge');
  assert.deepEqual(sdsHandles({ ...s, ch: s.ch.map((c) => ({ ...c, on: false })) }).map((x) => x.id), ['trig'], 'channels off: only the trigger point');

  // A drag: down a quarter of the height is 2 divisions (2 V at 1 V/div), in steps of a 25th of a division.
  const moved = sdsDragPatch(s, 'ch0', 0.5, 0, 0.25);
  near(moved.ch![0].offset, -1.5, 0.04, 'the offset follows the marker');
  assert.equal(moved.ch![1], s.ch[1], 'other channels unchanged');
  assert.equal(sdsDragPatch(s, 'ch0', 0.5, 0, 20).ch![0].offset, -4.5, 'clamped to the screen');
  // Level: an eighth up is one division (1 V).
  near(sdsDragPatch(s, 'level', 0.75, 0, -0.125).trig!.level, 1.76, 1e-12, 'the level follows its marker');
  assert.deepEqual({ min: levelRange(s).min, max: levelRange(s).max }, { min: -5, max: 4 }, '±4.5 divisions of the source');
  // Trigger point: a tenth of the width right is 1.4 divisions earlier.
  near(sdsDragPatch(s, 'trig', 1e-3, 0.1, 0).trdl!, -4e-4, 1e-12, 'the delay');

  // The wheel: over a channel's marker its V/div, else the time/div.
  assert.deepEqual(sdsWheel(s, 'ch0', 1), { ch: [ { ...s.ch[0], vdiv: 2 }, ...s.ch.slice(1) ] });
  assert.deepEqual(sdsWheel(s, null, 1), { tdiv: 2e-3 });
  assert.deepEqual(sdsWheel(s, 'level', 1), { tdiv: 2e-3 }, 'over the level: the time/div');
  assert.equal(sdsWheel({ ...s, tdiv: TDIVS.at(-1)! }, null, 1), null, 'at the list\'s end');
  // V/div at the probe's tip: the live scope's ranges, 500 µV–10 V at ×1 and 5 mV–100 V at ×10.
  assert.deepEqual([vdivs(1)[0], vdivs(1).at(-1), vdivs(10)[0], vdivs(10).at(-1)], [5e-4, 10, 5e-3, 100]);
  const x10 = { ...s, ch: s.ch.map((c, k) => (k === 0 ? { ...c, attn: 10, vdiv: 10 } : c)) };
  assert.equal(sdsWheel(x10, 'ch0', 1)?.ch?.[0].vdiv, 20, 'a ×10 probe goes past 10 V/div');
  assert.equal(sdsWheel({ ...x10, ch: x10.ch.map((c, k) => (k === 0 ? { ...c, vdiv: 100 } : c)) }, 'ch0', 1), null, 'and stops at 100 V/div');
}

// ---------------------------------------------------------------- end to end: panel → bridge → simulator
{
  const fake = new FakeSds();
  const device = await serveFakeSds(fake, 0);
  const { http, bridge } = await localBridge(undefined, { '/sds': device.port });
  globalThis.WebSocket = pageSocket(bridge);
  const s = () => useSds.getState();

  await connect({ via: 'net', host: '127.0.0.1', bridge });
  await until(() => s().link === 'connected', 'connected');
  assert.equal(s().info?.model, 'SDS1204X-E');
  assert.equal(s().info?.serial, 'SDSMMFCD4R7254');
  const sc = s().scope;
  assert.deepEqual([sc.tdiv, sc.trdl, sc.trig.src, sc.trig.level, sc.ch[0].on, sc.ch[0].vdiv, sc.ch[0].attn, sc.ch[3].on], [500e-6, -590e-6, 0, 0.88, true, 2, 10, true]);
  const snap: SdsScope = JSON.parse(JSON.stringify(sc));

  await until(() => s().frameSeq >= 2, 'two captures');
  const tr = sdsData.traces.find((t) => t.ch === 0)!.frame;
  assert.equal(tr.volts.length, 2000, 'a screenful');
  near(tr.xorig, -4.09e-3, 1e-9, 'the first point: trigger delay − 7 divisions');
  near(tr.xinc, 3500 / 1e9, 1e-15, 'one sample interval × sparsing');
  near(Math.min(...tr.volts), 0, 1e-6, 'the square wave\'s low level');
  near(Math.max(...tr.volts), 3, 0.1, 'its high level');
  near(sdsData.meas.get(0)!.vpp, 3, 0.2, 'the panel\'s own peak-to-peak');
  const wide = sdsData.marks.get(0)!.pwid!;
  near(wide.t1 - wide.t0, sdsData.meas.get(0)!.pwid, 2 * tr.xinc, 'the +Width markers span a pulse');
  s().set({ measMark: '0:vpp' });
  assert.equal(s().measMark, '0:vpp', 'a tapped readout stays');

  // A level on CH1's ×10 probe: written at the input, read back at the tip (a drag snapped back to the top before).
  patchSdsTrig({ level: 2 });
  await until(() => fake.levels[0] === 2, 'the level sent at the input');
  await new Promise((r) => setTimeout(r, 1200));
  assert.equal(s().scope.trig.level, 2, 'and read back where it was put');

  // Memory depth: sent, the rate read back with it; a step kept when CH2 pairs with CH1 (14M → 7M family).
  assert.equal(s().scope.depth, 3, 'depth read at connection');
  s().patch({ depth: 1 });
  await until(() => fake.depth === 1 && s().sara === fake.sara && s().sara < 1e9, 'depth sent, the rate read back');
  patchSdsChannel(1, { on: true });
  await until(() => fake.ch[1].on && s().scope.ch[1].on, 'CH2 on, read back');
  assert.equal(s().scope.depth, 1, 'the step kept with CH2 on (70K)');
  s().patch({ depth: 3 });
  await until(() => fake.depth === 3 && s().scope.depth === 3, 'back to the longest');
  await until(() => sdsData.traces.some((t) => t.ch === 1), 'CH2\'s trace');
  patchSdsChannel(0, { vdiv: 1, coupling: 'AC' });
  await until(() => fake.ch[0].vdiv === 1 && fake.ch[0].cpl === 'A1M' && s().scope.ch[0].vdiv === 1 && s().scope.ch[0].coupling === 'AC', 'V/div and coupling, read back');
  patchSdsTrig({ src: 1, level: 0.5, slope: 'POS' });
  await until(() => fake.src === 1 && fake.levels[1] === 0.5 && fake.slopes[1] === 'POS', 'trigger sent');
  await until(() => s().scope.trig.src === 1 && s().scope.trig.level === 0.5 && s().scope.trig.slope === 'POS', 'trigger read back');

  patchSdsTrig({ coupling: 'HFREJ' });
  await until(() => fake.couplings[1] === 'HFREJ', 'coupling sent to trigger source');
  assert.equal(fake.src, 1, 'the coupling, written through the source, leaves the source as it was');
  await until(() => s().scope.trig.coupling === 'HFREJ', 'coupling read back');

  patchSdsChannel(0, { offset: 4 });
  await until(() => sdsData.traces.find((t) => t.ch === 0)?.frame.clipped === true, 'a trace pushed past the ADC\'s range reads clipped');
  patchSdsChannel(0, { offset: 0 });
  await until(() => sdsData.traces.find((t) => t.ch === 0)?.frame.clipped === false, 'and not once back on screen');
  s().patch({ tdiv: 0.001, trdl: -0.002 });
  await until(() => fake.tdiv === 0.001 && fake.trdl === -0.002, 'decimal timebase and negative delay');
  await until(() => sdsData.traces[0]?.frame.xinc === 7000 / 1e9, 'new sample spacing');
  near(viewWindow(s().scope, { center: 0.75, factor: 2 }).t0, -0.002, 1e-12, 'right half starts at the delay');
  assert.equal(csvParts()![0], 'time (s),CH1 (V),CH2 (V),CH4 (V)\n');
  assert.ok(freezeRef(0));
  const frozen = sdsData.refs[0];
  clearRef(0);
  assert.equal(sdsData.refs[0], null);
  assert.deepEqual(loadRefCsv(csvParts()!.join('')), { chans: [0, 1, 3] });
  near(sdsData.refs[0]!.xorig, frozen!.xorig, 1e-12, 'reference in trigger time');
  s().set({ persist: 500 });
  await until(() => sdsData.persist.records >= 3, 'captures accumulated in persistence');
  // X-Y doesn't show the image: nothing added meanwhile.
  s().set({ xy: true });
  const image = sdsData.persist.records, at = s().frameSeq;
  await until(() => s().frameSeq > at + 2, 'captures in X-Y');
  assert.equal(sdsData.persist.records, image, 'persistence paused in X-Y');
  s().set({ xy: false });
  // A running scope is read only after INR? tells of a new record: none in Normal without a trigger, one for Single.
  fake.untriggered = true;
  setRun('NORMAL');
  await until(() => fake.trmd === 'NORMAL' && s().scope.trigMode === 'NORMAL', 'Normal sweep');
  await new Promise((r) => setTimeout(r, 150));
  const waiting = s().frameSeq, wfs = fake.got.filter((g) => /WF\?/.test(g)).length, asked = fake.inrAsked;
  await new Promise((r) => setTimeout(r, 300));
  assert.equal(s().frameSeq, waiting, 'no frame without a new record');
  assert.equal(fake.got.filter((g) => /WF\?/.test(g)).length, wfs, 'and no waveform read');
  assert.ok(fake.inrAsked > asked + 3, 'INR? polled meanwhile');
  fake.untriggered = false; // a trigger comes
  setRun('SINGLE');
  await until(() => s().frameSeq === waiting + 1, 'Single: one frame');
  await new Promise((r) => setTimeout(r, 200));
  assert.equal(s().frameSeq, waiting + 1, 'and only one');
  setRun('AUTO');
  await until(() => s().frameSeq >= waiting + 3, 'frames again in Auto');
  setRun('STOPPED');
  await until(() => fake.trmd === 'STOP', 'stopped');
  await new Promise((r) => setTimeout(r, 130));
  const held = s().frameSeq, latest = sdsData.traces;
  showHistory(1);
  assert.equal(s().back, 1);
  assert.ok(sdsData.traces !== latest);
  clearHistory();
  assert.equal(s().back, 0);
  assert.equal(sdsData.traces, latest);
  assert.equal(sdsData.history.length, 1);
  s().set({ math: { ...s().math, op: 'SUB' } });
  assert.ok(sdsData.meas.has(4), 'math readouts on stopped record');
  // The view's left is the integral's 0: a zoom of the held trace works it out again. ÷ knows a channel's code.
  s().set({ math: { ...s().math, op: 'INT' } });
  const left = () => { const f = sdsData.math!, w = viewWindow(s().scope, s().zoom); return f.volts[Math.max(0, Math.round((w.t0 - f.xorig) / f.xinc))]; };
  assert.equal(left(), 0, 'the integral is 0 at the screen\'s left');
  const whole = sdsData.math;
  s().set({ zoom: { factor: 5, center: 0.5 } });
  assert.ok(sdsData.math !== whole && left() === 0, 'and at the zoom\'s');
  s().set({ zoom: { factor: 1, center: 0.5 }, math: { ...s().math, op: 'DIV' } });
  const den = sdsData.traces.find((x) => x.ch === 1)!.frame, half = s().scope.ch[1].vdiv / 50;
  assert.ok(den.volts.every((v, i) => !!sdsData.math!.off?.[i] === (Math.abs(v) < half && sdsData.traces.find((x) => x.ch === 0)!.frame.volts[i] !== 0)), '÷: off scale under half a code of CH2');
  s().set({ math: { ...s().math, op: 'SUB' } });
  resetStats();
  await new Promise((r) => setTimeout(r, 130));
  assert.equal(s().frameSeq, held, 'no repeated stopped capture');
  assert.equal(sdsData.stats.size, 0, 'reset while stopped');
  await autoset();
  await until(() => s().scope.trdl === 0 && s().scope.trigMode === 'AUTO', 'autoset refreshed');
  await until(() => (sdsData.stats.get('0:vpp')?.run.n ?? 0) > 1, 'running statistics');
  s().patch({ ch: s().scope.ch.map((c) => ({ ...c, on: false })) });
  await until(() => !sdsData.traces.length, 'last channel disabled clears plot');
  assert.equal(sdsData.meas.size, 0);
  assert.equal(s().measMark, null, 'the marker dropped with its channel');
  assert.equal(csvParts(), null);
  // Put the scope back as it was.
  useSds.getState().set({ scope: snap });
  await until(() => fake.tdiv === snap.tdiv && fake.ch[0].vdiv === snap.ch[0].vdiv && fake.ch[0].cpl === 'D1M' && fake.src === snap.trig.src && !fake.ch[1].on, 'the scope back');

  useSds.getState().set({ cursors: 'T', interp: 'linear' });
  await disconnect();
  await until(() => fake.wfsu.sp === 1 && fake.wfsu.np === 0, 'original transfer setup restored');
  assert.deepEqual(fake.errors, []);
  await device.close();
  await new Promise<void>((ok) => http.close(() => ok()));
}

// ---------------------------------------------------------------- USB: USBTMC through WebUSB (src/io/usbtmc.ts)
{
  const s = () => useSds.getState();
  await connect({ via: 'usb' });
  assert.equal(s().link, 'disconnected');
  assert.match(s().error ?? '', /no WebUSB/);

  const fake = new FakeSds();
  const dev = new FakeUsbSds(fake);
  // A Siglent multimeter granted before: the same vendor ID, not this panel's (no SDS in its name).
  const meter = { ...dev, productId: 0xee3a, productName: 'SDM3055' };
  const usb = fakeWebUsb([meter], dev);
  await connect({ via: 'usb' });
  assert.equal(s().link, 'connected', s().error ?? '');
  assert.equal(usb.picks, 1, 'the chooser: the granted meter is not taken');
  assert.deepEqual([s().cursors, s().interp], ['T', 'linear'], 'the view settings over a reconnection');
  s().set({ cursors: 'OFF', interp: 'sinc' });
  assert.deepEqual(usb.filters, [{ vendorId: 0xf4ec, classCode: 0xfe, subclassCode: 3 }]);
  assert.equal(dev.clears, 0, 'no device clear (it stalls on the scope)');
  assert.equal(s().info?.link, 'USB (USBTMC)');
  const sc = s().scope;
  assert.deepEqual([sc.tdiv, sc.trdl, sc.trig.level, sc.ch[0].vdiv, sc.ch[3].on], [500e-6, -590e-6, 0.88, 2, true], 'the status line read in short messages, answers joined');

  await until(() => s().frameSeq >= 2, 'captures over USB');
  const tr = sdsData.traces.find((t) => t.ch === 0)!.frame;
  assert.equal(tr.volts.length, 2000, 'a screenful: the block parsed with its ending flag in the same message');
  near(Math.max(...tr.volts), 3, 0.1, 'the square\'s high level');
  assert.ok(sdsData.traces.some((t) => t.ch === 3), 'CH4 too');

  patchSdsChannel(0, { vdiv: 1 });
  patchSdsTrig({ slope: 'WINDOW', level: 0.5 });
  await until(() => fake.ch[0].vdiv === 1 && fake.slopes[0] === 'WINDOW' && s().scope.trig.slope === 'WINDOW', 'settings over USB, read back');
  setRun('STOPPED');
  await until(() => fake.trmd === 'STOP' && s().scope.trigMode === 'STOPPED', 'stopped over USB');
  setRun('AUTO');
  await until(() => fake.trmd === 'AUTO', 'running again');
  assert.ok(dev.longest <= 48 && !dev.wedged, `no message over 48 bytes (${dev.longest})`);

  // Disconnect puts the transfer setup back; again, the scope granted before needs no chooser.
  await disconnect();
  await until(() => !dev.opened, 'the device is closed');
  assert.ok(fake.wfsu.sp === 1 && fake.wfsu.np === 0, 'original transfer setup restored');
  await connect({ via: 'usb' });
  assert.equal(s().link, 'connected', s().error ?? '');
  assert.equal(usb.picks, 1, 'no chooser for a scope granted before');

  usb.unplug(dev);
  assert.equal(s().link, 'disconnected');
  assert.match(s().error ?? '', /scope was unplugged/);
  assert.deepEqual(fake.errors, []);
  noWebUsb();
}

passed('SDS1000X-E');
