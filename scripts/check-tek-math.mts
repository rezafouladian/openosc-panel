// Self-check for the Tektronix scope's own MATH and FFT (src/tek/math.ts, io/math.ts), through the real bridge to the
// simulator (scripts/tek-fake-math.mts). Run: `npm run check`.
import { assert, near, passed } from './assert.mts';
import { until, settled } from './fake-device.mts';
import { FakeTek, bridgedTek } from './tek-fake.mts';
import { findPeak } from '../src/fft.ts';
import { mathInputs, chMathUnit } from '../src/frame.ts';
import { connect, disconnect, scopeData, setRun, setTab, showHistory } from '../src/tek/io/index.ts';
import { asExpr, exprChannels, exprOf, fftOn, mathCommands, mathFits, mathOf, mathSettled, MATH_INITIAL, opOf, scopeSpectrum, waveOn, type TekMathSet } from '../src/tek/math.ts';
import { preamble, settingCommands } from '../src/tek/model.ts';
import { patchTekChannel, TEK_INITIAL, useTek } from '../src/tek/store.ts';

const tek = useTek.getState;
const off = MATH_INITIAL, wave: TekMathSet = { ...off, on: true, expr: 'CH1+CH3' }, fft: TekMathSet = { ...off, on: true, fft: true, src: 2, of: 'CH3' };

// ---------------------------------------------------------------- the settings, as the MDO3104 answered them
{
  assert.deepEqual(mathOf(['1', 'DUAL', '"CH1+CH3"'], off), wave);
  assert.deepEqual(mathOf(['1', 'ADVANCED', '"SQRT(ABS(CH3))"'], off).expr, 'SQRT(ABS(CH3))');
  assert.deepEqual(mathOf(['1', 'FFT', '"FFT(CH3, HANNING, LOGRMS)"'], off), fft);
  assert.equal(mathOf(['1', 'FFT', '"FFT(CH3, HANNING, LOGRMS)"'], wave).expr, 'CH1+CH3', 'the expression before it is kept');
  assert.equal(mathOf(['1', 'FFT', '"FFT(CH1, BLACKMANHARRIS, LINEARRMS)"'], off).win, 'BLACKMANHARRIS');
  assert.deepEqual([mathOf(['1', 'FFT', '"FFT(REF1, HANNING, LOGRMS)"'], off)].map((m) => [m.src, m.of]), [[-1, 'REF1']]);
  assert.equal(mathOf(['0', 'SPECTRUM', '"RF_NORMAL-RF_AVERAGE"'], wave), wave, 'the RF input shown: as it was');

  // No scale with an expression (the scope then chooses it); one with an FFT.
  assert.deepEqual(mathCommands(off, wave), ['MATH:TYPe DUAL', 'MATH:DEFine "CH1+CH3"', 'SELect:MATH ON']);
  assert.deepEqual(mathCommands(wave, { ...wave, expr: 'INTG(CH3)' }), ['MATH:TYPe ADVanced', 'MATH:DEFine "INTG(CH3)"']);
  assert.deepEqual(mathCommands(wave, fft), ['MATH:TYPe FFT', 'MATH:DEFine "FFT(CH3, HANNING, LOGRMS)"', 'MATH:VERTical:SCAle 20', 'MATH:VERTical:POSition 3']);
  assert.deepEqual(mathCommands(fft, { ...fft, on: false }), ['SELect:MATH OFF']);
  assert.deepEqual([mathCommands(wave, { ...wave, win: 'HAMMING' }), mathCommands(off, { ...off, expr: 'CH2' })], [[], []], 'nothing the scope shows');
  const base = TEK_INITIAL.scope;
  assert.deepEqual(settingCommands(base, { ...base, math: { ...off, on: true, expr: 'CH3*2' } }), ['MATH:TYPe ADVanced', 'MATH:DEFine "CH3*2"', 'SELect:MATH ON']);

  for (const [op, a, b, expr] of [['ADD', 0, 1, 'CH1+CH2'], ['SUB', 2, 0, 'CH3-CH1'], ['MUL', 1, 1, 'CH2*CH2'], ['DIV', 3, 2, 'CH4/CH3'], ['INT', 2, 1, 'INTG(CH3)'], ['DIFF', 0, 1, 'DIFF(CH1)']] as const) {
    assert.equal(exprOf({ op, a, b }), expr);
    assert.deepEqual(opOf(expr), { op, a, b });
  }
  assert.deepEqual([exprOf({ op: 'AVG', a: 0, b: 1 }), opOf('CH1+CH2*2'), opOf('CH1+REF1')], [null, null, null]);
  assert.equal(asExpr(' ch1 × 2 − ch2 ÷ "3"; '), 'CH1*2-CH2/3', 'nothing that ends the string or the command');
  assert.equal(asExpr('CH1+'.repeat(50)).length, 128);
  assert.deepEqual(exprChannels('CH3*CH1+CH3-REF2'), [2, 0]);
  const own = { op: 'ADD', a: 0, b: 1, own: { expr: 'CH3', unit: 'V/s' } } as const;
  assert.deepEqual([mathInputs(own), chMathUnit({ ...own, perR: true }, ['V', 'V', 'V', 'V'])], [[], 'V/s'], 'it needs no trace of the panel\'s');
}
// ---------------------------------------------------------------- the preambles, as read live
{
  const pre = (f: string) => preamble(f.split(';'));
  const sum = pre('2;16;BINARY;RI;MSB;"Math, unknown coupling, 5.000V/div, 400.0us/div, 10000 points, Sample mode";10000;Y;LINEAR;"s";400.0000E-9;-2.0000E-3;0;"V";781.2500E-6;-2.0992E+3;0.0E+0;TIME;ANALOG;0;0;0');
  const db = pre('2;16;BINARY;RI;MSB;"Math, unknown coupling, 20.00dB/div, 125.0Ks/div, 10000 points, Sample mode";10000;Y;LINEAR;"s";125.0000;-20.0000E-6;0;"dB";3.1250E-3;19.2000E+3;0.0E+0;TIME;ANALOG;0;0;0');
  const now = { points: 10_000, rate: 2.5e6, scale: 5 };
  assert.deepEqual([mathFits(sum, false, now), mathFits(sum, true, now), mathFits(db, true, now), mathFits(db, false, now)], [true, false, true, false]);
  assert.deepEqual([mathSettled(sum, now), mathSettled(sum, { ...now, scale: 1 }), mathSettled(db, { ...now, scale: 20 })], [true, false, true]);
  assert.equal(mathFits(sum, false, { ...now, rate: 2.5e7 }), false, 'another time/div');
  assert.equal(mathFits({ ...db, yunit: 'V' }, true, now), false, 'an FFT still in the volts before it');
  assert.equal(mathFits(db, true, { ...now, points: 100_000 }), false);
  const sp = scopeSpectrum(Float32Array.from([4.2, 0, 0, 0, -3.0103, -160]), db, 'HANNING');
  near(sp.amp[4], 1, 1e-4, 'dBV rms → volts peak');
  assert.deepEqual([sp.binHz, sp.resHz, sp.from], [125, 250, 4], 'points half a resolution apart, past the DC');
}

// ---------------------------------------------------------------- on the scope
const fake = new FakeTek();
fake.ch[1].on = true;
fake.curveMs = 2;
const device = await bridgedTek(fake);
const link = () => connect(device.to).then(() => assert.equal(tek().link, 'connected', `${tek().error}`));
await link();
const set = (p: Partial<TekMathSet>) => tek().patch('scope', { math: { ...tek().scope.math, ...p } });
const range = () => { const v = scopeData.math?.volts; if (!v) return [NaN, NaN]; let a = Infinity, b = -Infinity; for (const x of v) { a = Math.min(a, x); b = Math.max(b, x); } return [a, b]; };
const spans = (lo: number, hi: number, tol = 0.02) => { const [a, b] = range(); return Math.abs(a - lo) < tol && Math.abs(b - hi) < tol; };

// CH1 the 0–2.5 V square, CH2 a 1 Vpp sine.
set({ on: true, fft: false, expr: 'CH1+CH2' });
await until(() => spans(-0.5, 3), 'the sum');
assert.deepEqual([tek().math.op, tek().math.a, tek().math.b, tek().math.own], ['ADD', 0, 1, { expr: 'CH1+CH2', unit: 'V' }]);
assert.deepEqual([tek().math.scale, tek().math.offsetDiv], [1, -0.3], 'at the scale and position the scope chose');
assert.ok(!fake.log.some((x) => /^MATH:VERT/.test(x)), 'none is sent');
assert.equal(scopeData.math!.volts.length, scopeData.traces[0].frame.volts.length);
near(scopeData.math!.xorig, scopeData.traces[0].frame.xorig, 1e-9, 'on the channels\' time');
await until(() => scopeData.meas.get(4)?.vpp !== undefined, 'its readouts');

// The panel's scale stays; another expression starts at the scope's again, with its unit.
tek().set({ math: { ...tek().math, scale: 2 } });
await new Promise((r) => setTimeout(r, 300));
assert.equal(tek().math.scale, 2);
set({ expr: 'CH1*CH2' });
await until(() => spans(-1.25, 1.25) && tek().math.own?.unit === 'V²', 'the product');
assert.equal(tek().math.op, 'MUL');
// Refused: the one before again, not the type's own last.
set({ expr: 'CH1*(' });
await until(() => tek().scope.math.expr === 'CH1*CH2' && fake.math.def === 'CH1*CH2' && !!tek().error, 'a product again');
tek().set({ error: null });
set({ expr: 'CH1-MEAN(CH1)' });
await until(() => spans(-1.25, 1.25, 0.03) && tek().math.own?.unit === 'V', 'an expression of its own');
patchTekChannel(1, { on: false });
await until(() => !fake.ch[1].on && scopeData.traces.length === 1, 'it came');
await until(() => spans(-1.25, 1.25, 0.03), 'no channel of the panel\'s needed');
patchTekChannel(1, { on: true });

// One it refuses: said, and the last goes on.
set({ expr: 'CH1*(' });
await until(() => tek().scope.math.expr === 'CH1-MEAN(CH1)' && /invalid math/i.test(tek().error ?? ''), 'refused');
tek().set({ error: null });
await until(() => spans(-1.25, 1.25, 0.03), 'it came');

// Another V/div of a source: the scope scales anew, the values stay right.
patchTekChannel(0, { scale: 2 });
for (let k = 0; k < 12; k++) { await new Promise((r) => setTimeout(r, 40)); if (scopeData.math) assert.ok(spans(-1.25, 1.25, 0.05), `values right throughout: ${range()}`); }

// Stopped: another expression of the same capture, and the history keeps each capture's own.
set({ expr: 'CH1+CH2' });
await until(() => spans(-0.5, 3), 'it came');
setRun('STOP');
await until(() => tek().trigState === 'SAVE');
set({ expr: 'CH2-CH1' });
await until(() => tek().math.op === 'SUB' && spans(-3, 0.5), 'stopped');
setRun('RUN');
await until(() => scopeData.history.length > 3, 'it came');
setRun('STOP');
await until(() => tek().trigState === 'SAVE');
await settled(() => tek().frameSeq, 'stopped');
showHistory(1);
assert.ok(tek().back === 1 && scopeData.math === scopeData.history.at(-2)!.own!.frame, 'an older capture with its own');
setRun('RUN');

// Turned off and on at the scope's front panel.
fake.math.press({ on: false });
await until(() => tek().math.op === 'OFF' && !scopeData.math, 'off at the scope');
fake.math.press({ on: true });
await until(() => tek().math.own?.expr === 'CH2-CH1' && !!scopeData.math, 'and on');

// The FFT takes the scope's one MATH: the trace ends, the spectrum opens on its channel.
set({ fft: true, src: 1 });
await until(() => scopeData.ownFft?.src === 1 && !scopeData.math, 'the FFT');
assert.deepEqual([tek().fft, tek().fftSrc, tek().math.op], [true, 1, 'OFF']);
const peak = () => { const d = scopeData.ownFft; return d ? findPeak(d.sp, 0.2, 'HANN') : null; };
near(peak()!.hz, 10_000, 125, 'the sine, within a point');
near(peak()!.amp, 0.5, 0.03, 'its peak volts'); // the simulator reads its spectrum at the nearest padded bin: up to 0.45 dB low
set({ win: 'RECTANGULAR' });
await until(() => scopeData.ownFft?.win === 'RECTANGULAR' && fake.math.win === 'RECTANGULAR', 'its window');
tek().set({ fftSrc: 0 });
await until(() => scopeData.ownFft?.src === 0 && Math.abs(peak()!.hz - 1000) < 125, 'another channel');

// Past 100 k points it is not asked for.
tek().patch('scope', { recLen: 1_000_000, tdiv: 4e-4 });
await until(() => scopeData.traces[0]?.frame.volts.length === 1_000_000, 'a long record', 8000);
const read = await settled(() => fake.math.curves, 'an FFT of 1 M points not asked for');
await new Promise((r) => setTimeout(r, 400));
assert.deepEqual([fake.math.curves, scopeData.ownFft], [read, null], 'an FFT of 1 M points');

// Zoomed into it, an expression is read in the part the channels are.
set({ fft: false, expr: 'CH1+CH2' });
tek().patch('scope', { zoom: { on: true, scale: 1e-5, pos: 50 } });
await until(() => !!scopeData.math && scopeData.math.volts.length < 200_000 && scopeData.math.volts.length === scopeData.traces[0].frame.volts.length, 'its part', 8000);
near(scopeData.math!.xorig, scopeData.traces[0].frame.xorig, 1e-9);
assert.ok(waveOn(tek().scope.math));
tek().patch('scope', { recLen: 10_000, zoom: { ...tek().scope.zoom, on: false } });

// The spectrum page and back: the scope answers for its spectrum's MATH meanwhile.
setTab('spectrum');
await until(() => fake.rf.shown() && tek().rfSeq > 2, 'the RF input');
assert.ok(waveOn(tek().scope.math) && tek().math.own, 'as it was');
setTab('scope');
await until(() => !fake.rf.shown() && spans(-0.5, 3), 'and back');

// Closing the spectrum gives the scope's FFT up.
set({ fft: true, src: 1 });
await until(() => !!scopeData.ownFft, 'it came');
tek().set({ fft: false });
await until(() => !fake.math.on && !tek().scope.math.on, 'closed');
assert.ok(!fftOn(tek().scope.math));

// Found on at the connection.
disconnect();
await until(() => tek().link === 'disconnected', 'closed');
fake.math.press({ on: true, type: 'DUAL', def: 'CH1+CH2' });
await link();
await until(() => tek().math.own?.expr === 'CH1+CH2' && !!scopeData.math, 'found on');
assert.equal(tek().error, null, 'nothing unanswered, no event');
disconnect();
await device.close();
passed('tek-math');
process.exit(0);
