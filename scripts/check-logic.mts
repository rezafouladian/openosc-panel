// Self-check for the pure logic: typed frequency, DMM scaling, Bode maths/plan/restore,
// scope measurements and generator command order. Run: `npm run check`.
import { assert, near, passed } from './assert.mts';
import { readdirSync, readFileSync } from 'node:fs';
import { mock } from 'node:test';
import { angleWidth, servoDuty, servoWidth, widthAngle, genHalvesScope, bodeEta, bodePlan, nextSignal, rssiOf, signalText, signalWarning, SIGNAL_NONE, bodeRangeError, bodeSlow, bodeSweepPlan, bodeMaxHz, decidesHigh, dmmFormatter, dmmLimits, dmmScale, hazard, interleaveBlockers, scaleFor, shownWorkspace, TIMEBASES, VDIV_MV, WORKSPACES, SHAPES, type TrigType, perDivText, probeText, type Unit, parseHoldoff } from '../src/device.ts';
import { decDiff, parseDecCsv, parseDecRes } from '../src/io/decoder.ts';
import { DEC_DEFAULTS, DEC_FIELDS, DEC_PROTOCOLS, decArg, decFields, decMatch, decOptions, decProtocol, decProtocols, decReadFields, decRefusal, decValue, sbusChannels, ws2812Led, decLevelCh, type DecKey } from '../src/decoder.ts';
import { nearest, dbLevel, dmmRangeText, dmmValueText, fmtCharge, fmtDuration, fmtStable, fmtTime, type DmmFormat, parseHz, parseSI, startsFreqEntry } from '../src/format.ts';
import { addMeas, approxFreq, hasMarks, measure, measureWithMarks, phaseDelay, type MeasKey, type MeasStat, powerOf } from '../src/meas.ts';
import { dropMark, measMarkOf } from '../src/scopeAnalysis.ts';
import { drawMeasMarks } from '../src/views/measMarks.ts';
import { addStat, emptyStats, fitLevels, histogram, spanAtLeast, stdDev, windowExtent, heldIdx, fitTrendZoom, stepTrendZoom } from '../src/stats.ts';
import { harmonics, FFT_WINDOWS, fftNotes, fftSpanHz, findPeak, peakIn, peakNear, spectrum, spectrumOf, type FftWindow, type Thd } from '../src/fft.ts';
import { CH_MATH_OFF, chMath, followsView, AutoChoice, autoInputs, shownAs, pointTime, triggered, avgThin, mathFrame, mathScaleNear, MATH_SCALES, mathUnit, OFF_SCALE, type MathOp, type MathSet, interpAt, trigShift, INTERPS, xyAxis, xyPair, xySource, meanNear, xyRatio, type Frame, refFits, type Units } from '../src/frame.ts';
import { bodeResults, impedance, normalise, rHint, zResonance, bodeTone, unwrapPhase, wrap180, type ZPt } from '../src/bodeMath.ts';
import { NO_SAVED, parseSaved, refFromCsv, savedJson, type BodeSaved } from '../src/bodeRefs.ts';
import { bodeKept } from '../src/bodeSaved.ts';
import { refsFromCsv, scopeCsv } from '../src/scopeCsv.ts';
import { errorToast } from '../src/io/errors.ts';
import { loadRefCsv, scopeData, mathReadouts, startMath } from '../src/io/scopeData.ts';
import { parseFrame, parseMeas } from '../src/io/scope.ts';
import { trigText } from '../src/views/trigText.ts';
import { scopeDiff, trigDiff } from '../src/io/scopeSettings.ts';
import { screenWindow } from '../src/io/scopeZoom.ts';
import { clearHold, genRestore, type Saved, parseTone, pointCmds, frameSpan, rerange, scopeRestore, sweepScope, toneSpans } from '../src/io/bode.ts';
import { dmmDiff } from '../src/io/dmm.ts';
import { endpointTenths, loopValue, mappedText, parseLoopSet, parseOptions, percentShown, percentText, type LoopSet } from '../src/loop.ts';
import { curveTracePlan, genDiff, parseGen } from '../src/io/gen.ts';
import { arbBlock, codesOf, fromTrace, parseArbCsv, PRESETS, presetTable, rateError } from '../src/arb.ts';
import { currentRefusal, initialTheme, mathBlocker, mathSet, mathShown, mathUnitOf, MEAS_MAX, MEAS_PICKS, powerBlocker, powerShown, resolveTheme, THEMES, unsavedData, useDev, type State } from '../src/store.ts';
import { loadPrefs, parsePrefs } from '../src/prefs.ts';
import { create } from 'zustand';
import type { Persist } from '../src/device.ts';
import { analysisDefaults } from '../src/scopeAnalysis.ts';
import { ANALYSIS_VIEW, keepView, PLOT_VIEW } from '../src/viewPrefs.ts';
import { setSound, setTestRef } from '../src/dmmtest.ts';
import { decimate, flushPlan, Recording, REC_MAX } from '../src/recording.ts';
import { junctionWindow, tcOf } from '../src/thermocouple.ts';
import { chartKey, measuredAs } from '../src/dmmlog.ts';
import { addRecord, clearPersistence, colourize, newPersistence, PERSIST_COLS, PERSIST_ROWS } from '../src/persist.ts';
import { dragPatch, plotHandles } from '../src/views/plotHandles.ts';
import { wrap } from '../src/views/png.ts';
import { cellText, sweepCells, sweepCsv, zCells, zCsv } from '../src/views/bodeText.ts';
import { shownMeasPicks, stepAt, timebaseSteps, toggleMeasPick, typeChange } from '../src/views/screens.ts';
import { capsModel, fwAtLeast, fwHas, genMaxHz, MODELS, ONE_INPUT, openoscCaps, probesFor, SQUARE_ONLY } from '../src/caps/openosc.ts';
// A board's record with no firmware level read: the uncapped limits (genMaxHz without dacCap).
const C = (m: 'ZT702S' | 'ZT703S' | 'ZT706S') => openoscCaps(m, undefined), G = (m: 'ZT702S' | 'ZT703S' | 'ZT706S') => C(m).gen;

// --- parseHz: k/K kilo, m milli, M mega; junk is null --------------------------------------
for (const [text, hz] of [
  ['10k', 1e4], ['10K', 1e4], ['10 kHz', 1e4], ['2.5MHz', 2.5e6], ['500 mHz', 0.5], ['1e3', 1e3],
  ['1.0000 kHz', 1e3], ['.5k', 500], ['50', 50], ['1.2.3', null], ['abc', null], ['', null], ['0', null], ['-5', null],
] as const) {
  assert.equal(parseHz(text), hz, `parseHz("${text}")`);
}

// --- parseSI: the one notation for typed numbers; unit optional, any case; m milli, M mega -----
for (const [text, unit, v] of [
  ['50us', 's', 50e-6], ['50 µs', 's', 50e-6], ['50 μs', 's', 50e-6], ['1.2ms', 's', 0.0012], ['2e-6', 's', 2e-6],
  ['1 S', 's', 1], ['5 m', 's', 0.005], ['3Ms', 's', 3e6], ['-1.5 V', 'V', -1.5], ['1G', 'Hz', 1e9], ['7 ns', 's', 7e-9],
  ['38.4k', '', 38400], ['2M', '', 2e6], ['5 Hz', 's', null], ['5 ss', 's', null], ['5 x', 's', null], ['us', 's', null], ['1e', 's', null], ['5 constructor', 's', null],
] as const) {
  assert.equal(parseSI(text, unit), v, `parseSI("${text}", ${unit})`);
}

// --- startsFreqEntry: a digit or "." typed on the Generator view goes to the frequency field;
// shortcuts (Cmd/Ctrl+1 switches browser tabs) and every other key stay where they are ------
for (const [key, mods, starts] of [
  ['0', {}, true], ['7', {}, true], ['.', {}, true],
  ['k', {}, false], ['-', {}, false], [' ', {}, false], ['Enter', {}, false], ['Tab', {}, false], ['F1', {}, false],
  ['1', { ctrlKey: true }, false], ['1', { metaKey: true }, false], ['1', { altKey: true }, false],
] as const) {
  assert.equal(startsFreqEntry({ key, ctrlKey: false, metaKey: false, altKey: false, ...mods }), starts, `startsFreqEntry("${key}", ${JSON.stringify(mods)})`);
}

// --- scaleFor: every range of the meter, unit and decimals as its screen shows them (OpenOSC
// dmm/ranges.cpp, both models) -------------------------------------------------------------
for (const [base, ranges] of [
  ['V', [[2.5, 'V', 4], [25, 'V', 3], [250, 'V', 2], [1000, 'V', 1], [750, 'V', 1], [6.6, 'V', 4], [66, 'V', 3], [660, 'V', 2]]],
  ['V', [[0.025, 'mV', 3], [0.25, 'mV', 2], [0.066, 'mV', 3], [0.66, 'mV', 2]]],
  ['A', [[2.5, 'A', 4], [10, 'A', 3], [6.6, 'A', 4], [0.025, 'mA', 3], [0.25, 'mA', 2], [0.066, 'mA', 3], [0.66, 'mA', 2]]],
  ['Ω', [[250, 'Ω', 2], [2500, 'kΩ', 4], [25e3, 'kΩ', 3], [250e3, 'kΩ', 2], [2.5e6, 'MΩ', 4], [25e6, 'MΩ', 3], [250e6, 'MΩ', 1]]],
  ['Ω', [[660, 'Ω', 2], [6600, 'kΩ', 4], [66e3, 'kΩ', 3], [660e3, 'kΩ', 2], [6.6e6, 'MΩ', 4], [66e6, 'MΩ', 3]]],
  ['F', [[9.999e-9, 'nF', 3], [99.99e-9, 'nF', 2], [999.9e-9, 'nF', 1], [9.999e-6, 'µF', 3], [99.99e-6, 'µF', 2], [999.9e-6, 'µF', 1], [9.999e-3, 'mF', 3], [99.99e-3, 'mF', 2]]],
  ['V', [[1, 'V', 4]]], // dmmScale's fallback before the ranges arrive
] as const) {
  for (const [ref, unit, dp] of ranges) {
    const s = scaleFor(ref, base);
    assert.deepEqual([s.unit, s.dp], [unit, dp], `scaleFor(${ref}, ${base})`);
    near(s.lsd, s.div * 10 ** -dp, 1e-18, `scaleFor(${ref}, ${base}).lsd`);
  }
}

// --- dmmScale: no range list (continuity, diode, Type K) → one layout, as on the meter -------
for (const [func, rangeMax, unit, dp] of [
  ['CONT', undefined, 'Ω', 2], ['DIOD', undefined, 'V', 3], ['TEMP', undefined, '°C', 1],
  ['RES', 2500, 'kΩ', 4], ['VDC', 1000, 'V', 1], ['VDC', undefined, 'V', 4],
] as const) {
  const s = dmmScale(func, rangeMax);
  assert.deepEqual([s.unit, s.dp], [unit, dp], `dmmScale(${func}, ${rangeMax})`);
  near(s.lsd, s.div * 10 ** -dp, 1e-18, `dmmScale(${func}, ${rangeMax}).lsd`);
}

assert.deepEqual([dmmScale('TEMP', undefined, true).unit, dmmScale('DIOD', undefined, true).unit], ['°F', 'V'], 'only temperature follows °F');

// --- DMM running stats: match a full rescan, counts keyed by display count -----------------
{
  const vals = [1.2344, 1.2345, 1.2345, 1.2346, 1.2345, 1.2391], lsd = 1e-4;
  let st = emptyStats();
  for (const v of vals) st = addStat(st, v, lsd);
  const mean = vals.reduce((a, b) => a + b) / vals.length;
  near(st.mean, mean, 1e-12, 'stats mean');
  near(stdDev(st), Math.sqrt(vals.reduce((a, v) => a + (v - mean) ** 2, 0) / vals.length), 1e-12, 'stats σ (population)');
  assert.deepEqual([st.n, st.min, st.max, st.counts.size], [6, 1.2344, 1.2391, 4], 'stats n/min/max/distinct');
  // 1.2345 ×3 is the centre, ±10 bins shown; 1.2391 is 46 counts out, still inside ±100.
  const bins = histogram(st.counts, lsd);
  const at = (v: number) => bins.find((b) => Math.round(b.value / lsd) === Math.round(v / lsd));
  assert.deepEqual([at(1.2345)?.count, at(1.2391)?.count, bins.reduce((a, b) => a + b.count, 0)], [3, 1, 6], 'histogram counts');
  near(bins[0].value, 1.2335, 1e-9, 'histogram left edge = centre − 10 counts');
  st = addStat(st, 1.3, lsd); // 655 counts out: an over-range edge bin, the window doesn't stretch
  const wide = histogram(st.counts, lsd);
  assert.deepEqual([wide.at(-1)?.kind, wide.at(-1)?.count, wide.length], ['over', 1, bins.length + 1], 'histogram over-range bin');
  near(wide.at(-1)!.value - wide.at(-2)!.value, lsd, 1e-12, 'over bin sits one step past the window (unique ordinal x)');
  assert.equal(histogram(new Map(), lsd, 5).length, 21, 'empty histogram frames the live value');
}

// --- dmmDiff: the 4-20 mA loop is a function of its own (CONF:LOOP, firmware 0.23.30)
{
  const base = useDev.getState().dmm;
  assert.deepEqual(dmmDiff({ ...base, func: 'MADC' }, { ...base, func: 'LOOP' }), ['CONF:LOOP']);
}

// --- 4-20 mA loop (firmware 0.23.30 current_loop.cpp; numbers from its docs/DMM_CURRENT_LOOP.md)
{
  const def: LoopSet = { preset: 1, low: 0, high: 1000, unit: 0, whole: false, zeroBased: false, sqrt: false, namur: false, scaled: false };
  const units = ['Auto', '%', '°F', '°C', 'psi', 'bar', 'Pa', 'kPa', '"WC', 'CFM', 'GPM', 'ppm', '%RH', 'Hz', 'A', 'kW'];
  const at = (ma: number | null, s: Partial<LoopSet> = {}) => loopValue(ma === null ? null : ma / 1000, { ...def, ...s });
  const pct = (ma: number, s: Partial<LoopSet> = {}) => percentText(at(ma, s).percent);
  const mapped = (ma: number, s: Partial<LoopSet> = {}) => mappedText(at(ma, s).mapped, { ...def, ...s }, units);
  const tag = (ma: number | null, s: Partial<LoopSet> = {}) => at(ma, s).tag;
  // values
  assert.equal(mapped(12), '50.0%', 'default span: 12 mA is 50.0%');
  assert.equal(pct(3.5), '-3.1%');
  assert.equal(pct(21), '106.3%');
  assert.equal(mapped(12, { low: 320, high: 2120, unit: 2 }), '122.0 °F');
  assert.equal(pct(12, { low: 320, high: 2120, unit: 2 }), '50.0%');
  assert.equal(pct(8, { sqrt: true }), '50.0%', 'square root: 8 mA is 50% flow');
  assert.equal(pct(2, { sqrt: true }), '0.0%', 'square root saturates below the span');
  assert.equal(mapped(8, { low: 1000, high: 0 }), '75.0', 'inverse loop, no unit off 0..100');
  assert.equal(mapped(12, { low: 0, high: 200000, unit: 9, whole: true }), '10000 CFM');
  assert.equal(mapped(12, { low: -400, high: 1000, unit: 3 }), '30.0 °C');
  assert.equal(mapped(12, { high: 2500 }), '125.0', 'Auto on another span: no unit');
  assert.equal(mapped(12, { high: 2000, unit: 1 }), '100.0%');
  assert.equal(mapped(12, { high: 1000, unit: 12 }), '50.0%RH', '%RH attaches like %');
  assert.equal(pct(3.995), '0.0%', 'never -0.0');
  assert.equal(mapped(3.9999, { high: 200000, unit: 9, whole: true }), '0 CFM', 'never -0');
  assert.equal(pct(0.4, { zeroBased: true }), '2.0%', '0-20 mA input');
  assert.equal(percentShown(def), false, 'Auto on 0..100: the percentage once');
  assert.equal(percentShown({ ...def, high: 2000, unit: 1 }), false, 'unit %: once');
  assert.equal(percentShown({ ...def, low: 320, high: 2120, unit: 2 }), true);
  // tags, in classify's order, bounds with its epsilon
  assert.equal(tag(12), null);
  assert.equal(tag(0.4), 'OPEN');
  assert.equal(at(0.4).percent, null, 'OPEN: no values');
  assert.equal(tag(-0.5), 'OPEN');
  assert.equal(tag(1), 'LOW', '1.0 mA is not OPEN');
  assert.equal(tag(3.8), 'LOW');
  assert.equal(tag(4), null);
  assert.equal(tag(20), null);
  assert.equal(tag(20.5), 'HIGH');
  const namur = { namur: true };
  assert.equal(tag(3, namur), 'FAULT LO');
  assert.equal(tag(3.6, namur), 'FAULT LO');
  assert.equal(tag(3.8, namur), 'LOW');
  assert.equal(tag(21, namur), 'FAULT HI');
  assert.equal(tag(21.5, namur), 'FAULT HI');
  assert.equal(tag(20.5, namur), 'HIGH');
  assert.equal(tag(-1.5, namur), 'LOW', 'reverse current is LOW before NAMUR');
  // within the meter's 1 nA tolerance a bound still counts as its own side
  assert.equal(tag(3.9999995), null);
  assert.equal(tag(20.0000005), null);
  assert.equal(tag(0.9999995), 'LOW');
  assert.equal(tag(3.6000005, namur), 'FAULT LO');
  assert.equal(tag(20.9999995, namur), 'FAULT HI');
  assert.equal(tag(0.4, { zeroBased: true, namur: true }), null, '0-20 mA skips OPEN and NAMUR');
  assert.equal(tag(null), null, 'OL / REL: no tag');
  assert.equal(at(null).mapped, null);
  // endpoints typed in units → tenths on the step, half away from zero
  assert.equal(endpointTenths(12.5, true), 130);
  assert.equal(endpointTenths(-12.5, true), -130);
  assert.equal(endpointTenths(12.35, false), 124);
  assert.equal(endpointTenths(-0.04, false), 0);
  assert.equal(endpointTenths(100000, false), 1000000);
  assert.equal(endpointTenths(200000, false), null);
  assert.equal(endpointTenths(NaN, false), null);
  // replies
  const rows = ['3,"-40..100 °C"', '-400', '1000', '3,"°C"', '0,"0.1"', '0,"4-20 mA"', '1,"Square root"', '1,"On"', '1,"Scaled"'];
  assert.deepEqual(parseLoopSet(rows), { preset: 3, low: -400, high: 1000, unit: 3, whole: false, zeroBased: false, sqrt: true, namur: true, scaled: true });
  assert.equal(parseLoopSet(rows.map((r, i) => (i === 1 ? '-113,"Undefined header"' : r))), null, 'an error is not a number');
  assert.equal(parseLoopSet(rows.map((r, i) => (i === 3 ? '-113,"Undefined header"' : r))), null, 'nor a choice');
  assert.equal(parseLoopSet(rows.slice(1)), null);
  assert.deepEqual(parseOptions(`12,2,"Custom","0..5 'WC"`), { total: 12, names: ['Custom', '0..5 "WC'] });
  assert.equal(parseOptions('-113,"Undefined header"'), null);
}

// --- dmmDiff cold junction: a value selects Manual on the meter; NONE (back to DC mV) is never sent
{
  const base = useDev.getState().dmm;
  assert.deepEqual(dmmDiff({ ...base, func: 'TEMP', cj: null }, { ...base, func: 'TEMP', cj: 21.5 }), ['SYST:DMM:TEMP:CJUN 21.5'], 'cj set');
  assert.deepEqual(dmmDiff({ ...base, func: 'TEMP', cj: 21.5 }, { ...base, func: 'TEMP', cj: null }), [], 'cj cleared sends nothing');
}

// --- 0.22 level thermocouple type: before CONF:TEMP (the first reading is of that type), never below the level
{
  const base = { ...useDev.getState().dmm, func: 'VDC' as const, tcType: null };
  assert.deepEqual(dmmDiff(base, { ...base, func: 'TEMP', tcType: 'J' }, true), ['SYST:DMM:TEMP:TYPE J', 'CONF:TEMP'], 'type, then CONF');
  assert.deepEqual(dmmDiff({ ...base, func: 'TEMP', tcType: 'J' }, { ...base, func: 'TEMP', tcType: null }, true), ['SYST:DMM:TEMP:TYPE K'], 'back to K, no CONF');
  assert.deepEqual(dmmDiff(base, { ...base, func: 'TEMP', tcType: 'J' }, false), ['CONF:TEMP'], 'below the level: never TYPE');
  assert.deepEqual(['K', 'j', ' N\n', 'X', 'NAN', undefined].map(tcOf), [null, 'J', 'N', undefined, undefined, undefined], 'TYPE? replies');
  assert.deepEqual((['K', 'B', 'J', 'T'] as const).map(junctionWindow), [null, [0, 100], [-40, 100], [-40, 100]], 'junction windows (SCPI_DESKTOP.md)');
}

// --- DMM value text: release firmware keeps the range's prefix; the 0.22 level gives each R/C value its own
// prefix as the meter's screen (display_prefix.hpp examples); dmmFormatter picks per firmware and function
{
  const t = (f: DmmFormat, v: number, sc: ReturnType<typeof scaleFor>, extra = 0) => Object.values(f(v, sc, extra)).join(' ');
  const mohm = scaleFor(6e6, 'Ω'), kohm = scaleFor(6e4, 'Ω'), mf = scaleFor(0.06, 'F'), volt = scaleFor(6, 'V');
  assert.deepEqual([t(dmmRangeText, 670000, mohm), t(dmmRangeText, 0.022, mf)], ['0.6700 MΩ', '22.00 mF'], 'release firmware: as before');
  assert.equal(t(dmmValueText, 670000, mohm), '670.0 kΩ', '0.6700 MΩ → 670.0 kΩ');
  assert.equal(t(dmmValueText, 0.022, mf), '22000 µF', 'µF is the largest');
  assert.equal(t(dmmValueText, 900, mohm), '900 Ω', 'a 100 Ω digit pads whole zeros');
  assert.equal(t(dmmValueText, 0, mohm), '0 Ω', 'zero in the digit\'s unit');
  assert.deepEqual([t(dmmValueText, -670000, mohm), t(dmmValueText, -20, mohm)], ['-670.0 kΩ', '0 Ω'], 'REL: sign by magnitude, never -0');
  assert.deepEqual([t(dmmValueText, 950, kohm), t(dmmValueText, 1020, kohm)], ['950 Ω', '1.020 kΩ'], 'statistics on one 1 Ω digit');
  assert.equal(t(dmmValueText, 9e-11, scaleFor(9.999e-9, 'F')), '90 pF', 'capacitance down to pF (1 pF digit)');
  assert.equal(t(dmmValueText, 1.2345, volt), '1.2345 V', 'not R or C: the range format');
  assert.equal(t(dmmValueText, 670000, mohm, 2), '670.000 kΩ', 'statistics extra decimals');
  assert.deepEqual(
    [dmmFormatter(true, 'RES'), dmmFormatter(true, 'CAP'), dmmFormatter(true, 'CONT'), dmmFormatter(false, 'RES'), dmmFormatter(false, 'CAP')],
    [dmmValueText, dmmValueText, dmmRangeText, dmmRangeText, dmmRangeText], 'per value only for R and C, where the device has it');
}

// --- measuredAs: only the meter's temperature has a type
assert.deepEqual(
  [measuredAs('TEMP', 'J'), measuredAs('MVDC', 'J'), measuredAs('TEMP', null)],
  [{ func: 'TEMP', tc: 'J' }, { func: 'MVDC', tc: null }, { func: 'TEMP', tc: null }],
);

// --- dB rel reference: kept on AC V <-> AC mV (both volts), cleared on any other function ---------
{
  const st = useDev.getState(), dmm = st.dmm, func = (f: typeof dmm.func) => st.set({ dmm: { ...useDev.getState().dmm, func: f } });
  func('VAC'); st.set({ dmmDbRef: 1 });
  func('MVAC');
  assert.equal(useDev.getState().dmmDbRef, 1, 'AC V to AC mV keeps the reference');
  func('VDC');
  assert.equal(useDev.getState().dmmDbRef, null, 'DC V clears the reference');
  func('VAC');
  assert.equal(useDev.getState().dmmDbRef, null, 'and it stays cleared back on AC V');
  st.set({ dmm });
}

// --- heldIdx: the point a stepped line draws under the cursor, not the nearest one ---------------
{
  const t = [0, 10, 20, 20, 30]; // 20 twice: where a gap starts (value repeated, then null)
  assert.equal(heldIdx(t, 1, 9), 0, 'just before a step: still the earlier reading');
  assert.equal(heldIdx(t, 1, 14), 1, 'after it');
  assert.equal(heldIdx(t, 2, 21), 3, 'inside a gap: its null, whichever duplicate is nearest');
  assert.equal(heldIdx(t, 3, 19), 1, 'before a gap');
  assert.equal(heldIdx(t, 4, 30), 4, 'on the last point');
  assert.equal(heldIdx(t, 0, -1), null, 'before the line starts');
  assert.equal(heldIdx(t, 4, 31), null, 'past its end');
}

// --- DMM trend zoom: inside the recording, at least 1 s, never wider than the recording -----------
{
  const first = 0, last = 100;
  assert.deepEqual(stepTrendZoom([0, 100], 'in', first, last), [25, 75], '+ halves around the centre');
  assert.deepEqual(stepTrendZoom([25, 75], 'out', first, last), [0, 100], '- doubles around the centre');
  assert.deepEqual(stepTrendZoom([0, 100], 'out', first, last), [0, 100], '- stops at the whole recording');
  assert.deepEqual(stepTrendZoom([40, 60], 'right', first, last), [50, 70], '> moves half a span later');
  assert.deepEqual(stepTrendZoom([80, 100], 'right', first, last), [80, 100], '> stops at the last reading');
  assert.deepEqual(stepTrendZoom([10, 30], 'left', first, last), [0, 20], '< stops at the first reading');
  assert.deepEqual(stepTrendZoom([50, 51], 'in', first, last), [50, 51], '+ stops at 1 s');
  assert.deepEqual(fitTrendZoom([50.4, 50.6], first, last), [50, 51], 'a 0.2 s drag widens to 1 s around its centre');
  assert.deepEqual(fitTrendZoom([99.9, 100], first, last), [99, 100], 'widened at the end: stays inside');
  assert.deepEqual(fitTrendZoom([0, 0.2], 0, 0.5), [0, 1], 'a recording under 1 s: 1 s from its first reading');
}

// --- windowExtent: what a stepped trend draws inside the window, including the value held into it ---
{
  const t = [0, 1, 2, 3], v = [5, 1, 9, 2];
  assert.deepEqual(windowExtent(t, v, 1.5, 2.5), [1, 9], 'inside, plus the one held at the left edge');
  assert.deepEqual(windowExtent(t, v, 10, 20), [2, 2], 'only a value held from before the window');
  assert.deepEqual(windowExtent(t, v, -5, 0.5), [5, 5], 'later readings are outside');
  assert.deepEqual(windowExtent([0, 1, 1], [5, 5, null], 10, 20), [Infinity, -Infinity], 'a gap holds nothing');
  assert.deepEqual(windowExtent([], [], 0, 1), [Infinity, -Infinity], 'no data');
}

// --- chartKey: the identity of readings, thermocouple type included ---
assert.equal(chartKey('TEMP', false, 'J'), chartKey('TEMP', false, 'J'), 'the same function, unit and type');
assert.notEqual(chartKey('TEMP', false, 'J'), chartKey('TEMP', false, null), 'another thermocouple type');
assert.notEqual(chartKey('TEMP', false, null), chartKey('TEMP', true, null), 'another temperature unit');

// --- fitLevels: the trend's Y span for the trigger levels with the readings ---
{
  const none: [number, number] = [Infinity, -Infinity];
  assert.equal(fitLevels([0, 1], 0.5, [], 0.01), null, 'no levels: Auto Y');
  assert.deepEqual(fitLevels(none, 0, [1], 0.01), [0, 1], 'open probes at 0 V and Start at 1 V: both');
  assert.deepEqual(fitLevels([0.2, 0.4], 0, [1, 5], 0.01), [0.2, 5], 'Stop above Start: up to the higher');
  assert.deepEqual(fitLevels([3, 4], 3.5, [2.5], 0.01), [2.5, 4], 'a level below the readings');
  assert.deepEqual(fitLevels(none, 3.3, [3.3], 0.04), [3.28, 3.32], 'a level at the reading: at least the span');
  assert.deepEqual(fitLevels(none, null, [1], 0.04), [0.98, 1.02], 'no readings at all: the level');
}

// --- bodePlan: log-spaced, both ends included ---------------------------------------------
{
  const p = bodePlan(10, 100_000, 10);
  assert.equal(p.length, 41);
  near(p[0], 10, 1e-9, 'plan start');
  near(p.at(-1)!, 100_000, 1e-6, 'plan stop');
  near(p[10], 100, 1e-9, 'plan one decade in');
}

// --- bodeRangeError: from 1 Hz, Start under Stop, Stop at least 1 % above ------------------
{
  assert.equal(bodeRangeError(25, 150_000), null, 'a typical custom range');
  assert.equal(bodeRangeError(39_000, 42_000), null, 'a narrow span around a resonance');
  assert.equal(bodeRangeError(1, 1.01), null, 'exactly 1 % from the floor');
  assert.match(bodeRangeError(0.5, 1000)!, /below 1/, 'under 1 Hz');
  assert.match(bodeRangeError(5000, 1000)!, /must be below Stop/, 'Start above Stop');
  assert.match(bodeRangeError(1000, 1000)!, /must be below Stop/, 'Start equal to Stop');
  assert.match(bodeRangeError(40_000, 40_300)!, /1 % above Start: 40\.400 kHz/, 'under 1 %');
}

// --- WAV:TONE? (bve#614): the meter's reply, its gate and the range it asks for -----------------------
{
  // replies from a ZT703S on 0.23.31 (RC band-pass, owner bench 0.50.0)
  const ok = parseTone('17356,-2.36807156e+1,-7.99584427e+1,3.77423239e+0,0,4.42587398e+1,2.20449941e+1')!;
  assert.deepEqual([ok.seq, +ok.db.toFixed(3), +ok.ph.toFixed(3), ok.flags], [17356, -23.681, -79.958, 0]);
  const weak = parseTone('17278,-5.45240517e+1,NAN,3.74683881e+0,8,4.5787028e+1,2.70682424e+1')!;
  assert.ok(weak.flags === 8 && Number.isNaN(weak.ph) && Number.isFinite(weak.db), 'flag 8: gain kept, phase NAN');
  assert.equal(parseTone('NAN'), null, 'no record in time: not a reply');
  // 25 codes a division at 1 V/div: 12.5 codes peak = 1 div p-p, under 1.5 → one range finer; flag 2 → coarser
  const tone = { seq: 1, db: -6, ph: -45, flags: 0, peaks: [50, 12.5] };
  assert.deepEqual(rerange(toneSpans(tone, [1, 1], 25), [1, 1], [1, 1]), [1, 0.5]);
  assert.deepEqual(rerange(toneSpans({ ...tone, flags: 2, peaks: [50, 125] }, [1, 1], 25), [1, 1], [1, 1]), [1, 2], 'CH2 clip flag');
  assert.deepEqual(rerange(toneSpans({ ...tone, peaks: [NaN, NaN] }, [1, 1], 25), [1, 1], [1, 1]), [1, 1], 'no peaks: no range change');
  // the tone estimate follows the bench (USB 1 Hz 17.7 s, 13 Hz 1.72 s) and is shorter than the record reads'
  near(bodeEta([1], { ...C('ZT703S'), tone: true }, 'usb'), 17.7, 0.5, '1 Hz tone point');
  near(bodeEta([13], { ...C('ZT703S'), tone: true }, 'usb'), 1.72, 0.1, '13 Hz tone point');
  const low = bodePlan(1, 100_000, 10);
  assert.ok(bodeEta(low, { ...C('ZT703S'), tone: true }, 'usb') < bodeEta(low, C('ZT703S')), 'tone sweep estimated faster than records');
  near(bodeEta(bodePlan(100, 223_214, 50), { ...C('ZT703S'), tone: true }, 'usb'), 45, 45 * 0.3, 'owner bench: 100 Hz–223 kHz at 50 a decade took ~45 s');
}

// --- bodeSweepPlan: Custom spreads a total, Presets keep points a decade, Stop capped -------
{
  const b = { start: 38_000, stop: 76_000, custom: false, ppd: 50, count: 100 };
  assert.equal(bodeSweepPlan(b, 223_214).length, 16, '38–76 kHz at 50 a decade: the 16 points reported');
  const c = bodeSweepPlan({ ...b, custom: true }, 223_214);
  assert.equal(c.length, 100, 'Custom: the total asked for');
  near(c[0], 38_000, 1e-9, 'custom start');
  near(c.at(-1)!, 76_000, 1e-6, 'custom stop');
  near(bodeSweepPlan({ ...b, custom: true }, 50_000).at(-1)!, 50_000, 1e-6, 'Stop capped at the ceiling');
}

const frame = (ch: 0 | 1, n: number, xinc: number, fn: (t: number, i: number) => number): Frame =>
  ({ ch, seq: 1, xinc, xorig: -n * xinc * 0.3, volts: Float32Array.from({ length: n }, (_, i) => fn(-n * xinc * 0.3 + i * xinc, i)) });

// --- bodeEta: from each point's record, so slow points dominate --------------------------
{
  const low = bodePlan(1, 100_000, 10), eta = bodeEta(low, C('ZT703S')), slow = bodeEta(low.filter((f) => f < 10), C('ZT703S'));
  assert.ok(slow > eta / 2, `points below 10 Hz dominate: ${slow} of ${eta} s`);
  assert.ok(bodeEta(bodePlan(1000, 100_000, 10), C('ZT703S')) < 120, 'a 1 kHz–100 kHz sweep stays under 2 min');
  assert.ok(bodeEta([1000], C('ZT706S')) > bodeEta([1000], C('ZT703S')), 'ZT706S waits for its module');
  // Wi-Fi, 0.22.20, ZT703S (2048-sample points): measured sweeps within 15 %.
  const wifi = (plan: number[], s: number, what: string) => near(bodeEta(plan, C('ZT703S'), 'wifi') / s, 1, 0.15, `Wi-Fi ETA, ${what} (${s} s)`);
  wifi(bodeSweepPlan({ start: 100, stop: 223_214, custom: false, ppd: 50, count: 0 }, 223_214), 49, '100 Hz–223 kHz, 50 a decade');
  wifi(bodeSweepPlan({ start: 10, stop: 223_214, custom: false, ppd: 10, count: 0 }, 223_214), 19.2, '10 Hz–223 kHz, 10 a decade');
  wifi([1, 2, 4, 8], 34.4, '1, 2, 4, 8 Hz');
  wifi(bodeSweepPlan({ start: 30_000, stop: 66_000, custom: true, ppd: 10, count: 50 }, 223_214), 14.8, '30–66 kHz, 50 points');
  assert.equal(bodeEta([1000], C('ZT703S'), 'ble'), bodeEta([1000], C('ZT703S'), 'wifi'), 'Bluetooth as Wi-Fi');
}

// --- bodeSlow: the plan's 10 Hz point is slow, the next ones up aren't -------------------
{
  const p10 = bodePlan(1, 100_000, 10), p50 = bodePlan(1, 100_000, 50);
  assert.ok(p10[10] > 10 && bodeSlow(p10[10]), `the 10 Hz point (${p10[10]}) is slow`);
  assert.ok(!bodeSlow(p10[11]) && !bodeSlow(p50[51]), `${p10[11]} and ${p50[51]} Hz are not slow`);
  assert.ok(bodeSlow(1), '1 Hz is slow');
}

// --- bodeResults: the meter's rules, on responses whose answers are known in closed form ----
{
  const wrap = (d: number) => d - 360 * Math.ceil((d - 180) / 360);
  // Points as the sweep stores them: phase wrapped to (-180, 180].
  const sweep = (fs: number[], db: (f: number) => number, ph: (f: number) => number) => fs.map((f) => ({ f, db: db(f), ph: wrap(ph(f)) }));
  const deg = (r: number) => (r * 180) / Math.PI;
  const p10 = bodePlan(10, 100_000, 10);
  const lp = (fc: number, k = 0) => sweep(p10, (f) => k - 10 * Math.log10(1 + (f / fc) ** 2), (f) => -deg(Math.atan(f / fc)));
  const off = (want: number) => (got: number | null) => Math.abs((got ?? NaN) / want - 1);
  const rcDb0 = (f: number) => -10 * Math.log10(1 + (f / 1000) ** 2);

  const rc = bodeResults(lp(1000));
  assert.equal(rc.centre?.f, 10, 'low-pass: the peak is the first point');
  assert.ok(off(1000)(rc.f2) < 0.02, `low-pass f2 ${rc.f2}`);
  assert.ok(rc.f1 === null && rc.bw === null && rc.gm === null && rc.pm === null, 'low-pass: no f1, bandwidth or margins');

  const gain = bodeResults(lp(1000, 20));
  assert.ok(off(1000)(gain.f2) < 0.02, `+20 dB low-pass: f2 at +17 dB, got ${gain.f2}`);

  const hp = bodeResults(sweep(p10, (f) => 10 * Math.log10((f / 1000) ** 2 / (1 + (f / 1000) ** 2)), (f) => 90 - deg(Math.atan(f / 1000))));
  assert.ok(off(1000)(hp.f1) < 0.02 && hp.f2 === null && hp.bw === null, `high-pass f1 ${hp.f1}, f2 ${hp.f2}`);

  // Second order, Q = 1 at 1 kHz: the band-pass's 3 dB points and the notch's are the same pair.
  const x = (f: number) => f / 1000, edge = Math.sqrt(1.25);
  const bp = bodeResults(sweep(p10, (f) => 6 - 10 * Math.log10(1 + ((1 - x(f) ** 2) / x(f)) ** 2), (f) => 90 - deg(Math.atan2(x(f), 1 - x(f) ** 2))));
  assert.ok(off(1000 * (edge - 0.5))(bp.f1) < 0.03 && off(1000 * (edge + 0.5))(bp.f2) < 0.03, `band-pass f1 ${bp.f1}, f2 ${bp.f2}`);
  assert.ok(bp.centre?.notch === false && off(1000)(bp.bw) < 0.03, `band-pass bandwidth ${bp.bw}`);

  const nx = (f: number) => f / 1100; // off the plan's grid, so no point sits in the null
  const notch = bodeResults(sweep(p10, (f) => 20 * Math.log10(Math.abs(1 - nx(f) ** 2) / Math.hypot(1 - nx(f) ** 2, nx(f))), () => 0));
  assert.ok(notch.centre?.notch && off(1100 * (edge - 0.5))(notch.f1) < 0.03 && off(1100 * (edge + 0.5))(notch.f2) < 0.03, `notch ${JSON.stringify(notch)}`);

  // Swept from inside the skirts (bench CSV, 15–40 kHz): neither end is a passband, so no f1/f2 under them.
  const skirts = bodeResults(sweep(bodePlan(15_000, 40_000, 115), (f) => 20 * Math.log10(Math.abs(1 - (f / 27_000) ** 2) / Math.hypot(1 - (f / 27_000) ** 2, f / 27_000 / 2)), () => 0));
  assert.ok(skirts.centre?.notch && skirts.f1 === null && skirts.f2 === null && skirts.ref.join() === 'start,stop', `notch inside its skirts ${JSON.stringify(skirts)}`);
  const inside = bodeResults(sweep(p10, (f) => 20 * Math.log10(Math.abs(1 - nx(f) ** 2) / Math.hypot(1 - nx(f) ** 2, nx(f))), () => 0).filter((p) => p.f > 700));
  assert.ok(inside.ref.join() === 'start,notch' && inside.f1 === null && off(1100 * (edge + 0.5))(inside.f2) < 0.03, `notch swept from its slope ${JSON.stringify(inside)}`);

  const dip = bodeResults([0, 0, -4, 0, 0].map((db, i) => ({ f: 10 ** (i + 1), db, ph: 0 })));
  assert.ok(dip.centre && !dip.centre.notch && dip.centre.f === 10, 'a 4 dB dip in a passband is not a notch');

  const above = lp(1000).filter((p) => p.f > 2000), part = bodeResults(above);
  assert.ok(part.centre?.f === above[0].f && part.f1 === null, 'partial sweep above the corner: peak at its first point, no f1');
  // Started on the slope, the highest point is no passband: 3 dB under it would be the −6 dB point (1.72 kHz here).
  for (const start of [300, 1000, 2000]) {
    const r = bodeResults(sweep(bodePlan(start, 100_000, 10), rcDb0, () => 0));
    assert.ok(r.ref[0] === 'start' && r.f2 === null && r.bw === null, `low-pass swept from ${start} Hz: no f2, got ${JSON.stringify(r)}`);
  }
  assert.equal(bodeResults(sweep(bodePlan(100, 100_000, 10), rcDb0, () => 0)).ref[0], 'passband', 'a decade under the corner is flat enough');
  const hpLate = bodeResults(sweep(bodePlan(10, 1000, 10), (f) => 10 * Math.log10((f / 1000) ** 2 / (1 + (f / 1000) ** 2)), () => 0));
  assert.ok(hpLate.ref[0] === 'stop' && hpLate.f1 === null, `high-pass swept up to its corner: no f1, got ${JSON.stringify(hpLate)}`);

  // 4 / (1 + j f/100)^3: phase −180° at √3·100 Hz with |H| = 0.5 (GM 6.02 dB); 0 dB at x = √(4^(2/3) − 1).
  const p20 = bodePlan(10, 100_000, 20), xg = Math.sqrt(4 ** (2 / 3) - 1);
  const ol = bodeResults(sweep(p20, (f) => 20 * Math.log10(4) - 30 * Math.log10(1 + (f / 100) ** 2), (f) => -3 * deg(Math.atan(f / 100))));
  near(ol.gm!.v, 20 * Math.log10(2), 0.5, 'open loop gain margin');
  assert.ok(off(100 * Math.sqrt(3))(ol.gm!.f) < 0.03, `gain margin at ${ol.gm!.f}`);
  near(ol.pm!.v, 180 - 3 * deg(Math.atan(xg)), 1, 'open loop phase margin');
  assert.ok(off(100 * xg)(ol.pm!.f) < 0.03, `phase margin at ${ol.pm!.f}`);

  // Q = 2 at 1 kHz, peaking 6 dB: the −3 dB point is under the passband (DC) gain, where
  // x⁴ + (1/Q² − 2)x² − 1 = 0, not under the peak (which the meter uses: 22 % low).
  const q2 = (f: number) => 1 - (f / 1000) ** 2, s2 = (f: number) => f / 2000, bq = 1 / 4 - 2;
  const xc = Math.sqrt((-bq + Math.sqrt(bq * bq + 4)) / 2);
  const plp = bodeResults(sweep(p10, (f) => -10 * Math.log10(q2(f) ** 2 + s2(f) ** 2), (f) => -deg(Math.atan2(s2(f), q2(f)))));
  assert.ok(plp.ref[0] === 'passband' && off(1000 * xc)(plp.f2) < 0.02 && plp.f1 === null && plp.bw === null, `peaked low-pass ${JSON.stringify(plp)}`);
  const php = bodeResults(sweep(p10, (f) => 40 * Math.log10(f / 1000) - 10 * Math.log10(q2(f) ** 2 + s2(f) ** 2), (f) => 180 - deg(Math.atan2(s2(f), q2(f)))));
  assert.ok(off(1000 / xc)(php.f1) < 0.02 && php.f2 === null, `peaked high-pass f1 ${php.f1}`);

  // A stopband flattening into the noise floor is no passband: deeper than 20 dB under the peak.
  const floor = (pts: { f: number; db: number; ph: number }[]) => pts.map((p) => ({ ...p, db: Math.max(p.db, -50) }));
  const lpFloor = bodeResults(floor(sweep(bodePlan(10, 1e6, 10), (f) => -10 * Math.log10(1 + (f / 1000) ** 2), () => 0)));
  assert.ok(lpFloor.ref[0] === 'passband' && off(1000)(lpFloor.f2) < 0.02, `low-pass into the floor: f2 ${lpFloor.f2}`);
  const bpFloor = bodeResults(floor(sweep(bodePlan(0.01, 1e8, 10), (f) => -10 * Math.log10(1 + ((1 - x(f) ** 2) / x(f)) ** 2), () => 0)));
  assert.ok(bpFloor.ref[0] === 'peak' && off(1000 * (edge - 0.5))(bpFloor.f1) < 0.03 && off(1000 * (edge + 0.5))(bpFloor.f2) < 0.03, `band-pass into the floor ${JSON.stringify(bpFloor)}`);

  // Roll-off: the slope over the last decade swept, not over the last few points.
  const rcDb = (f: number) => -10 * Math.log10(1 + (f / 1000) ** 2);
  near(bodeResults(lp(1000)).slope!, rcDb(100_000) - rcDb(10_000), 0.05, 'roll-off to 100 kHz');
  near(bodeResults(sweep(bodePlan(10, 2000, 10), rcDb, () => 0)).slope!, rcDb(2000) - rcDb(200), 0.05, 'roll-off ending at 2 kHz');
}

// --- impedance: Z = R·H/(1 − H) recovers a known part; series model, the reliable range, the resonance -----
{
  // The point the sweep would store for part Z (re + j·im) behind R: H = Z / (R + Z).
  const pt = (f: number, re: number, im: number, r: number) => {
    const dr = r + re, d2 = dr * dr + im * im, hr = (re * dr + im * im) / d2, hi = (im * dr - re * im) / d2;
    return { f, db: 20 * Math.log10(Math.hypot(hr, hi)), ph: (Math.atan2(hi, hr) * 180) / Math.PI };
  };
  const w = (f: number) => 2 * Math.PI * f;
  const c1 = impedance(pt(1592, 0, -1 / (w(1592) * 1e-6), 100), 100);
  near(c1.z, 100, 0.1, '1 µF at 1592 Hz: |Z|');
  near(c1.th, -90, 0.01, '1 µF: phase');
  near(c1.c, 1e-6, 1e-9, '1 µF: C');
  assert.ok(Number.isNaN(c1.l) && c1.ok, '1 µF: no L, reliable');
  const esr = impedance(pt(1592, 0.5, -100, 100), 100);
  near(esr.rs, 0.5, 1e-6, 'ESR 0.5 Ω');
  near(1 / esr.q, 0.005, 1e-6, 'D 0.005');
  const ind = impedance(pt(10_000, 2, w(10_000) * 1e-3, 10), 10);
  near(ind.l, 1e-3, 1e-7, '1 mH at 10 kHz: L');
  near(ind.q, (w(10_000) * 1e-3) / 2, 0.01, '1 mH + 2 Ω: Q');
  assert.ok(Number.isNaN(ind.c), 'inductive: no C');
  const res = impedance(pt(1000, 100, 0, 100), 100);
  assert.ok(Math.abs(res.z - 100) < 1e-6 && Math.abs(res.th) < 1e-6, `100 Ω behind 100 Ω: ${res.z} Ω ${res.th}°`);
  assert.equal(impedance(pt(1000, 10_000, 0, 10), 10).ok, false, '10 kΩ behind 10 Ω: over 10 R, unreliable');
  assert.equal(impedance({ f: 1000, db: -45, ph: 0 }, 100).ok, false, 'a −45 dB point is unreliable');
  // Series RLC: 1 µF, 1 mH, 0.3 Ω → 5033 Hz, |Z| = 0.3 Ω there.
  const fs = bodePlan(100, 100_000, 50), zs = fs.map((f) => impedance(pt(f, 0.3, w(f) * 1e-3 - 1 / (w(f) * 1e-6), 10), 10));
  const sr = zResonance(zs), f0 = 1 / (2 * Math.PI * Math.sqrt(1e-9));
  assert.ok(sr && Math.abs(sr.f / f0 - 1) < 0.01, `series RLC resonance ${sr?.f} vs ${f0}`);
  assert.ok(sr && Math.abs(sr.z - 0.3) < 1e-3, `|Z| at resonance is R (${sr?.z})`);
  assert.equal(zResonance(fs.map((f) => impedance(pt(f, 0.1, -1 / (w(f) * 1e-6), 100), 100))), null, 'a capacitor alone: no crossing');
  const at = (f: number, x: number) => ({ f, x, rs: 2 }) as ZPt;
  assert.deepEqual(zResonance([at(1e3, -1), at(2e3, 0)]), { f: 2e3, z: 2 }, 'X = 0 on the last point is the resonance');

  // Loss floor |x|·(tan 1° + 2 %·|x|/r): good L, unresolvable ESR, a point still `ok`.
  const coil = impedance(pt(10_000, -1, 371, 371), 371);
  assert.ok(coil.ok && !coil.lossOk, 'coil behind 371 Ω: reliable |Z|, loss under the floor');
  near(coil.floor, 13.9, 0.05, 'coil behind 371 Ω: floor');
  const far = impedance(pt(10_000, 40, 371, 10), 10);
  assert.ok(!far.lossOk, '40 Ω ESR read behind 10 Ω: under the floor');
  near(far.floor, 282, 0.5, 'coil behind 10 Ω: floor');
  const cap = impedance(pt(1592, 5, -100, 100), 100);
  assert.ok(cap.lossOk, '5 − j100 behind 100 Ω: loss resolved');
  near(cap.floor, 3.75, 0.01, '5 − j100 behind 100 Ω: floor');
  // The bound holds inside the window: at 5 R, CH2 0.16 dB low and 1° late move a 2 Ω ESR by less than the floor
  // (at the 10 R edge, both errors at their worst, it is ~at the floor: an "about", not a guarantee).
  const p0 = pt(10_000, 2, 500, 100), skewed = impedance({ ...p0, db: p0.db - 0.16, ph: p0.ph - 1 }, 100);
  assert.ok(skewed.ok && Math.abs(skewed.rs - 2) > 10 && Math.abs(skewed.rs - 2) < skewed.floor, `5 R, 0.16 dB + 1°: rs ${skewed.rs} within floor ${skewed.floor}`);
  // Past the window the floor fails (2 % low at 37 R: ESR 2 → ~174 Ω, floor ~113 Ω), so the point claims no loss.
  const p1 = pt(10_000, 2, 371, 10), past = impedance({ ...p1, db: p1.db + 20 * Math.log10(0.98) }, 10);
  assert.ok(past.rs > past.floor && !past.lossOk, `37 R: rs ${past.rs} over floor ${past.floor}, yet no loss claimed`);

  // rHint: split past the 1000× window, else the median moved so every point is ok, only when r is off.
  const zl = (...z: number[]) => z.map((v) => ({ z: v }) as ZPt);
  assert.deepEqual(rHint([impedance(pt(1000, 10_000, 0, 10), 10)], 10), { r: 10_000 }, '10 kΩ behind 10 Ω: try 10 kΩ');
  assert.deepEqual(rHint(zl(10, 1e3, 1e5), 100), { split: true }, '10 Ω…100 kΩ: split');
  assert.deepEqual(rHint(zl(10, 180, 3200), 10), { r: 320 }, 'median 180 moved up to 3.2k/10');
  assert.deepEqual(rHint(zl(240, 240, 240), 30), { r: 240 }, 'all ok at 8 R: try 240 Ω');
  assert.equal(rHint(zl(50, 120, 300), 100), null, 'R near |Z|: no hint');
  assert.equal(rHint([], 100), null, 'nothing swept: no hint');
}

// --- bodeTone: −6 dB / −45° with DC, non-whole periods, generator 0.1 % off the request ----
{
  const req = 37, f = req * 1.001, w = 2 * Math.PI * f, n = 20_000, xinc = 2.5e-5; // 18.5 periods
  const inp = frame(0, n, xinc, (t) => 1.0 * Math.cos(w * t) + 0.2);
  const out = frame(1, n, xinc, (t) => 0.5 * Math.cos(w * t - Math.PI / 4) - 0.1);
  const r = bodeTone(inp, out, req);
  near(r.db, 20 * Math.log10(0.5), 0.05, 'tone gain dB');
  near(r.ph, -45, 0.2, 'tone phase deg');
  near(r.f, f, f * 1e-4, 'tone frequency is the played one');
  near(bodeTone(out, inp, req).ph, 45, 0.2, 'tone phase sign flips');
  // 8-bit samples (25 codes/div at 1 V/div) with ±0.5 code of noise before rounding.
  let seed = 1;
  const rnd = () => ((seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31) - 0.5;
  const q = (x: number) => Math.round(x / 0.04 + rnd()) * 0.04;
  const qi = frame(0, n, xinc, (t) => q(1.0 * Math.cos(w * t) + 0.2)), qo = frame(1, n, xinc, (t) => q(0.5 * Math.cos(w * t - Math.PI / 4) - 0.1));
  const rq = bodeTone(qi, qo, req);
  near(rq.db, 20 * Math.log10(0.5), 0.1, 'quantised tone gain dB');
  near(rq.ph, -45, 0.5, 'quantised tone phase deg');
}

// --- unwrapPhase: no step over 180° between neighbours ------------------------------------
assert.deepEqual(unwrapPhase([-170, 175, 160]), [-170, -185, -200]);
assert.deepEqual(unwrapPhase([10, -20, -90, -150]), [10, -20, -90, -150]);
assert.deepEqual(unwrapPhase([170, -170]), [170, 190]);
assert.deepEqual(unwrapPhase([]), []);
assert.deepEqual(unwrapPhase([42]), [42]);

// --- spanAtLeast: Bode and DMM axes never magnify noise, never cut data --------------------------
{
  const [lo, hi] = spanAtLeast(-0.12, -0.03, 6);
  assert.ok(hi - lo >= 6 - 1e-9 && lo <= -0.12 && hi >= -0.03, `flat gain axis ${lo}…${hi}`);
  assert.deepEqual(spanAtLeast(-40, 0, 6), [-40, 0]);
  assert.deepEqual(spanAtLeast(Number.NaN, Number.NaN, 90), [-45, 45]);
}

// --- measure: 1 kHz square, 30 % duty, 0…3.3 V --------------------------------------------
{
  const sq = frame(0, 4096, 1e-6, (t) => (((t * 1000) % 1 + 1) % 1 < 0.3 ? 3.3 : 0));
  const m = measure(sq);
  near(m.freq, 1000, 10, 'square freq');
  near(m.duty, 30, 1, 'square duty');
  near(m.vpp, 3.3, 1e-6, 'square vpp');
  near(m.mean, 0.99, 0.05, 'square mean');
  near(m.max, 3.3, 1e-6, 'square max');
  near(m.acRms, 3.3 * Math.sqrt(0.3 * 0.7), 0.05, 'square AC RMS');
  near(m.edges, 4, 0, 'square rising edges (4 periods)');

  // A 4-sample ramp off the sample grid: 10–90 % is 3.2 samples. Whole samples read 5.
  const ramp = frame(0, 400, 1, (t) => Math.min(1, Math.max(0, (t - 0.5) / 4)));
  near(measure(ramp).rise, 3.2, 0.25, 'rise time interpolated between samples');
}

// --- measure: pulse widths at 50 %, interpolated, complete pulses only, noise is not a pulse --------
{
  const at = (vals: number[], yinc?: number): Frame =>
    ({ ch: 0, seq: 1, xinc: 1e-6, xorig: 0, volts: Float32Array.from(vals), ...(yinc ? { scale: { yinc, zero: 0, yref: 128 } } : {}) });
  const clamp = (x: number) => Math.min(1, Math.max(0, x));
  const len = (n: number, fn: (i: number) => number) => Array.from({ length: n }, (_, i) => fn(i));
  // 4-sample ramps off the grid: 50 % at 50.3 and 120.7, so 70.4 samples high.
  const pulse = len(200, (i) => clamp((i - 48.3) / 4) - clamp((i - 118.7) / 4));
  let m = measure(at(pulse));
  near(m.pwid / 1e-6, 70.4, 0.01, '+Width of one pulse, crossings interpolated');
  near(m.pt, 1e-6, 0, 'time per point of the measured frame, for the "≈" mark');
  assert.ok(Number.isNaN(m.nwid), `−Width with no complete low pulse: ${m.nwid}`);
  m = measure(at(pulse.map((v) => 1 - v)));
  near(m.nwid / 1e-6, 70.4, 0.01, '−Width of one low pulse');
  assert.ok(Number.isNaN(m.pwid), `+Width with no complete high pulse: ${m.pwid}`);
  // Cut by the screen edge: high from the start, or still high at the end.
  for (const cut of [len(200, (i) => (i < 60 ? 1 : 0)), len(200, (i) => (i >= 150 ? 1 : 0))]) {
    m = measure(at(cut));
    assert.ok(Number.isNaN(m.pwid) && Number.isNaN(m.nwid), `a cut pulse is not measured: ${m.pwid}, ${m.nwid}`);
  }
  // PWM, high 20, 30, 40 samples, low 30 between: means 30 and 30.
  const highs = [[20, 40], [70, 100], [130, 170]];
  m = measure(at(len(200, (i) => (highs.some(([r, f]) => i >= r && i < f) ? 1 : 0))));
  near(m.pwid / 1e-6, 30, 0.01, '+Width mean over three pulses');
  near(m.nwid / 1e-6, 30, 0.01, '−Width mean over the two complete low pulses');
  m = measure(at(len(200, () => 0.5)));
  assert.ok(Number.isNaN(m.pwid) && Number.isNaN(m.nwid), 'flat trace has no widths');
  // ±3 counts of noise (yinc 10 mV) spans 6 counts: under the 12-count guard. A 32-count (1 div) pulse with
  // the same noise is measured.
  const noise = (i: number) => (((i * 7919) % 7) - 3) * 0.01;
  m = measure(at(len(200, (i) => 0.5 + noise(i)), 0.01));
  assert.ok(Number.isNaN(m.pwid) && Number.isNaN(m.nwid), `noise read as pulses: ${m.pwid}, ${m.nwid}`);
  m = measure(at(len(200, (i) => (i >= 50 && i < 100 ? 0.32 : 0) + noise(i)), 0.01));
  near(m.pwid / 1e-6, 50, 1, '+Width of a 1-div pulse in noise');
  // PEAK columns: one holding an edge reads 50 % of the real envelope wherever the edge is. A pulse inside
  // two columns (no column wholly high) is narrower than the trace can show: "—", not two columns (bench:
  // 93.5 µs read ≈ 417 µs at 10 ms/div). One with whole high columns is still measured.
  const peakAt = (cols: (0 | 0.5 | 1)[]): Frame => {
    const lo = Float32Array.from(cols, (c) => (c === 1 ? 3.1 : -0.2)), hi = Float32Array.from(cols, (c) => (c ? 3.1 : -0.2));
    return { ch: 0, seq: 1, xinc: 1e-6, xorig: 0, volts: lo.map((l, i) => (l + hi[i]) / 2), lo, hi, scale: { yinc: 0.0375, zero: 0, yref: 128 } };
  };
  const cols = (edge: number[], full: number[]) => len(100, (i) => (full.includes(i) ? 1 : edge.includes(i) ? 0.5 : 0));
  m = measure(peakAt(cols([50, 51], [])));
  assert.ok(Number.isNaN(m.pwid), `a pulse narrower than a column is not measured: ${m.pwid}`);
  m = measure(peakAt(cols([39, 61], len(21, (i) => 40 + i))));
  near(m.pwid / 1e-6, 22, 1, '+Width of a PEAK pulse with whole high columns');
}

// --- measureWithMarks: markers where the readout was measured, on the frame's time axis ------------------
{
  // Rise: a 4-sample ramp from sample 10, xorig 5 s: 10 % at 10.4, 90 % at 13.6; the markers' distance is the readout.
  const ramp: Frame = { ch: 0, seq: 1, xinc: 1, xorig: 5, volts: Float32Array.from({ length: 400 }, (_, i) => Math.min(1, Math.max(0, (i - 10) / 4))) };
  const { meas, marks } = measureWithMarks(ramp), r = marks.rise!;
  near(r.t1 - r.t0, meas.rise, 1e-9, 'rise markers span the rise time');
  near(r.t0, 5 + 10.4, 1e-6, "10 % crossing on the frame's time axis");
  assert.deepEqual([+r.v0.toFixed(6), +r.v1.toFixed(6)], [0.1, 0.9], 'rise marker levels 10/90 %');
  // Widths: a pulse cut by the left edge, then high 20, 30, 40 samples: the markers bracket the first complete one.
  const highs = [[0, 10], [40, 60], [90, 120], [150, 190]];
  const pwm: Frame = { ch: 0, seq: 1, xinc: 1e-6, xorig: 0, volts: Float32Array.from({ length: 200 }, (_, i) => (highs.some(([a, b]) => i >= a && i < b) ? 1 : 0)) };
  const w = measureWithMarks(pwm).marks;
  near(w.pwid!.t0 / 1e-6, 39.5, 1e-6, '+Width markers start at the first complete pulse, not the cut one');
  near((w.pwid!.t1 - w.pwid!.t0) / 1e-6, 20, 1e-6, '+Width markers span that one pulse');
  near(w.nwid!.t0 / 1e-6, 9.5, 1e-6, '−Width markers at the first complete low pulse');
  near(w.pwid!.v0, 0.5, 1e-6, 'width markers at 50 %');
  const flat = measureWithMarks({ ch: 0, seq: 1, xinc: 1, xorig: 0, volts: new Float32Array(100).fill(0.5) }).marks;
  assert.deepEqual(flat, { rise: null, pwid: null, nwid: null }, 'a flat trace has no markers');
  // PEAK: the markers come from the same midpoints the width does.
  const cols = Array.from({ length: 100 }, (_, i) => (i > 39 && i < 61 ? 1 : i === 39 || i === 61 ? 0.5 : 0));
  const lo = Float32Array.from(cols, (c) => (c === 1 ? 3.1 : -0.2)), hi = Float32Array.from(cols, (c) => (c ? 3.1 : -0.2));
  const peak = measureWithMarks({ ch: 0, seq: 1, xinc: 1e-6, xorig: 0, volts: lo.map((l, i) => (l + hi[i]) / 2), lo, hi, scale: { yinc: 0.0375, zero: 0, yref: 128 } });
  near(peak.marks.pwid!.t1 - peak.marks.pwid!.t0, peak.meas.pwid, 1e-12, 'PEAK: one pulse, markers span the readout');
  assert.deepEqual(['rise', 'vpp', 'amp', 'mean', 'freq', 'period', 'duty', 'acRms', 'edges', 'phase'].map(hasMarks), [true, true, true, true, false, false, false, false, false, false], 'readouts with markers');
}

// A ÷ trace: the readouts leave its off-scale points out, the markers stay where the trace is.
{
  // 0 to 1 in 4 samples from sample 60; samples 10–29 off scale before it (then: inside it).
  const v = Array.from({ length: 200 }, (_, i) => Math.min(1, Math.max(0, (i - 60) / 4)));
  const div = (from: number, to: number): Frame => {
    const off = Uint8Array.from(v, (_, i) => (i >= from && i < to ? 1 : 0));
    return { ch: 0, seq: 1, xinc: 1, xorig: 0, volts: Float32Array.from(v, (x, i) => (off[i] ? 1e30 : x)), off };
  };
  const r = measureWithMarks(div(10, 30)).marks.rise!;
  near(r.t0, 60.4, 1e-4, 'the 10 % crossing where it is, not 20 samples early');
  near(r.t1, 63.6, 1e-4, 'and the 90 % one');
  assert.equal(measureWithMarks(div(61, 63)).marks.rise, null, 'an edge with off-scale points inside: no marker');
}

// The other scopes' marker (scopeAnalysis): the tapped pick's source and readouts, dropped as the ZOYI's below.
{
  const m = measureWithMarks({ ch: 0, seq: 1, xinc: 1, xorig: 0, volts: Float32Array.from({ length: 100 }, (_, i) => (i > 40 ? 1 : 0)) });
  const data = { meas: new Map([[3, m.meas]]), marks: new Map([[3, m.marks]]) };
  assert.deepEqual(measMarkOf(data, '3:rise'), { src: 3, key: 'rise', meas: m.meas, marks: m.marks }, 'CH4\'s rise');
  assert.deepEqual([measMarkOf(data, '0:rise'), measMarkOf(data, null)], [null, null], 'a source without readouts, and no tap: none');
  const kept = (measMark: string, on: number[], op: 'OFF' | 'SUB' | 'INT' = 'OFF') => {
    let dropped = false;
    dropMark({ measMark, measPicks: ['1:vpp', '4:vpp'], math: { ...CH_MATH_OFF, op, a: 2, b: 3 }, scope: { ch: [0, 1, 2, 3].map((i) => ({ on: on.includes(i) })) }, set: () => { dropped = true; } });
    return !dropped;
  };
  assert.deepEqual([kept('1:vpp', [1]), kept('1:vpp', [0]), kept('1:rise', [1])], [true, false, false], 'a channel: while on and picked');
  assert.deepEqual([kept('4:vpp', [2, 3], 'SUB'), kept('4:vpp', [2], 'SUB'), kept('4:vpp', [2], 'INT'), kept('4:vpp', [2, 3])], [true, false, true, false], 'MATH: while on with its sources');
}

// The drawing, on a canvas that notes its lines and labels: a 100 × 80 plot, 1 V a 10 px, 10 s across.
{
  const m = measureWithMarks({ ch: 0, seq: 1, xinc: 0.1, xorig: 0, volts: Float32Array.from({ length: 100 }, (_, i) => (i >= 40 && i < 60 ? 1 : 0)) });
  const drawn = (key: MeasKey, at: number, span = 10, Y = (v: number) => 40 - 10 * v) => {
    const xs: number[] = [], labels: string[] = [];
    const g = { beginPath() {}, stroke() {}, setLineDash() {}, moveTo: (x: number) => { xs.push(x); }, lineTo() {}, measureText: () => ({ width: 0 }), fillText: (s: string) => { labels.push(s); } };
    drawMeasMarks(g as unknown as CanvasRenderingContext2D, 100, 80, Y, '#000000', { key, ...m }, { at, span }, 1);
    return { xs: xs.filter((x) => x !== 0).map((x) => +x.toFixed(3)), labels };
  };
  assert.deepEqual(drawn('pwid', 0), { xs: [39.5, 59.5], labels: ['50 %'] }, '+Width: its two crossings');
  assert.deepEqual([drawn('pwid', 7).labels, drawn('pwid', -20).labels, drawn('pwid', 5).labels], [['← 50 %'], ['→ 50 %'], ['50 %']], 'off the plot on a side: the label points there; half on it: none');
  assert.deepEqual(drawn('vpp', 7), { xs: [], labels: ['Max', 'Min'] }, 'a level has no place in time');
  assert.deepEqual(drawn('max', 0, 10, (v) => 40 - 100 * v).labels, ['↑ Max'], 'above the plot');
  assert.deepEqual(drawn('freq', 0), { xs: [], labels: [] }, 'frequency: nothing');
}

// --- scopeMark: the focused readout is dropped when its readout or its trace goes, and stays dropped -------
{
  const st0 = useDev.getState(), on = (c: boolean) => st0.scope.ch.map((ch, i) => (i ? ch : { ...ch, on: c }));
  const ch = (c: boolean) => useDev.setState({ scope: { ...useDev.getState().scope, ch: on(c) as typeof st0.scope.ch } });
  ch(true);
  useDev.setState({ scopeMeas: ['0:rise', '0:vpp'], scopeMark: '0:rise' });
  assert.equal(useDev.getState().scopeMark, '0:rise', 'a chosen readout of a shown channel stays focused');
  useDev.setState({ scopeMeas: ['0:vpp'] });
  assert.equal(useDev.getState().scopeMark, null, 'removed in Measure: focus dropped');
  useDev.setState({ scopeMeas: ['0:rise', '0:vpp'] });
  assert.equal(useDev.getState().scopeMark, null, 'chosen again: the markers do not come back unasked');
  useDev.setState({ scopeMark: '0:vpp' });
  ch(false);
  assert.equal(useDev.getState().scopeMark, null, 'channel off: focus dropped');
  useDev.setState({ scopeMeas: ['2:vpp'], scopeMark: '2:vpp', math: { ...st0.math, op: 'OFF' } });
  assert.equal(useDev.getState().scopeMark, null, 'MATH not shown: focus dropped');
  useDev.setState({ scope: st0.scope, scopeMeas: st0.scopeMeas, math: st0.math, scopeMark: null });
}

// --- phaseDelay: CH2 vs CH1 at rising 50 % crossings; phase as Bode (lag negative), delay in time order ------
{
  const T = 1e-3, sine = (deg: number) => (t: number) => Math.sin(2 * Math.PI * (t / T) + (deg * Math.PI) / 180);
  const pair = (deg: number) => phaseDelay(frame(0, 4096, 1e-6, sine(0)), frame(1, 4096, 1e-6, sine(deg)));
  let r = pair(-45);
  near(r.phase, -45, 0.5, 'CH2 lagging 45°: phase −45 (as Bode)');
  near(r.delay / T, 1 / 8, 0.002, 'CH2 lagging 45°: delay +T/8');
  r = pair(30);
  near(r.phase, 30, 0.5, 'CH2 leading 30°: phase +30');
  near(r.delay / T, -1 / 12, 0.002, 'CH2 leading 30°: delay −T/12');
  near(pair(-270).phase, 90, 0.5, 'a 270° lag reads +90°');
  r = phaseDelay(frame(0, 4096, 1e-6, sine(0)), { ...frame(1, 4096, 1e-6, sine(-45)), seq: 2 });
  assert.ok(Number.isNaN(r.phase) && Number.isNaN(r.delay), `two records are never compared: ${r.phase}, ${r.delay}`);
  // Near ±180° the per-edge delays straddle ±T/2: averaged as one cluster, never cancelling to 0.
  near(Math.abs(pair(179).phase), 179, 1, 'phase near 180° does not average to 0');
  // One edge each, 30 samples (30 ns) apart: a delay, no period, so no phase.
  const step = (at: number): Frame => ({ ch: 0, seq: 1, xinc: 1e-9, xorig: 0, volts: Float32Array.from({ length: 400 }, (_, i) => Math.min(1, Math.max(0, (i - at) / 4))) });
  r = phaseDelay(step(100), { ...step(130), ch: 1 });
  near(r.delay, 30e-9, 1e-11, 'one edge pair: delay 30 ns');
  assert.ok(Number.isNaN(r.phase), `one CH1 edge has no period: phase ${r.phase}`);
  // A flat CH2 (±3 counts of noise at 10 mV a count) has no edge to measure.
  const flat: Frame = { ch: 1, seq: 1, xinc: 1e-6, xorig: 0, volts: Float32Array.from({ length: 4096 }, (_, i) => (((i * 7919) % 7) - 3) * 0.01), scale: { yinc: 0.01, zero: 0, yref: 128 } };
  r = phaseDelay(frame(0, 4096, 1e-6, sine(0)), flat);
  assert.ok(Number.isNaN(r.phase) && Number.isNaN(r.delay), `flat CH2: ${r.phase}, ${r.delay}`);
  // The 45° lag as 1024 PEAK columns of a 65 536-sample record (about 4 periods): within ±2°.
  const peak = (ch: 0 | 1, deg: number): Frame => {
    const n = 65536, k = 64, xinc = (4 * T) / n, f = sine(deg), lo = new Float32Array(n / k), hi = new Float32Array(n / k);
    for (let b = 0; b < n / k; b++) {
      lo[b] = Infinity; hi[b] = -Infinity;
      for (let i = b * k; i < (b + 1) * k; i++) { const v = f(i * xinc); lo[b] = Math.min(lo[b], v); hi[b] = Math.max(hi[b], v); }
    }
    return { ch, seq: 1, xinc: xinc * k, xorig: 0, lo, hi, volts: lo.map((l, i) => (l + hi[i]) / 2) };
  };
  near(phaseDelay(peak(0, 0), peak(1, -45)).phase, -45, 2, 'PEAK columns: 45° lag within ±2°');
  // Unevenly spaced pulses, CH2 3 samples later: each CH1 rise pairs with its own CH2 rise, not one a period away.
  const rises = Array.from({ length: 400 }, (_, k) => 40 * k + ((k * 7) % 23));
  const train = (ch: 0 | 1, shift: number): Frame => {
    const volts = new Float32Array(40 * 400 + 40);
    for (const at of rises) volts.fill(1, at + shift, at + shift + 10);
    return { ch, seq: 1, xinc: 1e-6, xorig: 0, volts };
  };
  near(phaseDelay(train(0, 0), train(1, 3)).delay, 3e-6, 1e-12, 'uneven pulses: delay 3 samples');
}

// --- MATH: sample by sample from one acquisition's pair; its own 1-2-5 scale -------------------------
{
  const a = frame(0, 8, 1e-6, (t) => 2 + t * 1e6), b = { ...frame(1, 8, 1e-6, () => 0.5), win: { first: 3, end: 11, interval: 1e-6, start: 3, len: 8 } };
  const ms = (op: MathOp, r = 1, input: 0 | 1 = 0, pts = 16, ac = false, recDt = NaN): MathSet => ({ op, r, input, pts, ac, recDt });
  const mf = (x: Frame, y: Frame, op: MathOp, r = 1) => mathFrame([x, y], ms(op, r))!;
  const at = (op: 'ADD' | 'SUB' | 'MUL', i: number) => mf(a, b, op).volts[i];
  assert.deepEqual([at('ADD', 7), at('SUB', 7), at('MUL', 7)], [a.volts[7] + 0.5, a.volts[7] - 0.5, a.volts[7] * 0.5], 'ADD, SUB, MUL per sample');
  const m = mf(a, b, 'SUB');
  assert.deepEqual([m.xorig, m.xinc, m.seq, m.volts.length, m.lo], [a.xorig, a.xinc, a.seq, 8, undefined], 'the pair\'s time axis, samples only');
  // The same square wave on both probes: CH1−CH2 is flat, not a band as wide as the edges.
  const sq = frame(0, 4096, 1e-6, (t) => (((t * 1000) % 1 + 1) % 1 < 0.5 ? 3.3 : 0));
  near(measure(mf(sq, { ...sq, ch: 1 }, 'SUB')).vpp, 0, 0, 'common-mode square: CH1−CH2 flat');
  assert.deepEqual([mathScaleNear(1 * 0.5), mathScaleNear(0.7), mathScaleNear(3.3), mathScaleNear(1e12), mathScaleNear(1e-15)], [0.5, 0.5, 5, 1e9, 1e-12], '1-2-5 steps, nearest on a log scale, clamped');
  assert.deepEqual([MATH_SCALES[0], MATH_SCALES.at(-1), MATH_SCALES.length, mathScaleNear(1 / 1e6), mathScaleNear(1 / 100), mathScaleNear(1e-3 * 2e-3), mathScaleNear(1 / 1e-3)], [1e-12, 1e9, 64, 1e-6, 0.01, 2e-6, 1000], '1 p … 1 G a division: µA, V·s at fast timebases, kV/s fit');
  // ÷ R: CH1−CH2 over a series resistor is its current; CH1×CH2 ÷ R a power.
  const v = (x: number) => frame(0, 4, 1e-6, () => x), cur = mf(v(1.3), { ...v(1), ch: 1 }, 'SUB', 100).volts[2];
  near(cur, 3e-3, 1e-9, 'SUB 0.3 V ÷ 100 Ω = 3 mA');
  near(mf(v(2), { ...v(3), ch: 1 }, 'MUL', 10).volts[0], 0.6, 1e-6, 'MUL 2 V × 3 V ÷ 10 Ω = 0.6 W');
  // X-Y sources: channels with their own scale/offset; MATH from the same pair, on its scale; MATH off → null.
  const pair: [Frame, Frame] = [v(1.3), { ...v(1), ch: 1 }], chs = [{ scale: 0.5, offsetDiv: 1 }, { scale: 0.2, offsetDiv: -2 }];
  const mx = { ...ms('SUB', 100), scale: 0.01, offsetDiv: 0.5 };
  const y = xySource(pair, 'MATH', chs, mx)!, x = xySource(pair, 'CH2', chs, mx)!;
  near(y.v[1], 3e-3, 1e-9, 'MATH axis: (CH1 − CH2) ÷ R of the same pair');
  assert.deepEqual([y.scale, y.offsetDiv, x.v[0], x.scale, x.offsetDiv], [0.01, 0.5, 1, 0.2, -2], 'each axis keeps its own scale and offset');
  assert.equal(xySource(pair, 'MATH', chs, null), null, 'MATH not shown: no axis');
  // Redraws of one held pair reuse its MATH; another R or pair computes it again.
  assert.equal(xySource(pair, 'MATH', chs, mx)!.v, y.v, 'same pair and MATH: the same samples, not recomputed');
  const r10 = xySource(pair, 'MATH', chs, { ...mx, r: 10 })!.v;
  assert.ok(r10 !== y.v, 'another R: computed again');
  near(r10[1], 0.03, 1e-8, 'another R: (CH1 − CH2) ÷ 10 Ω');
  near(xySource([v(2), { ...v(1), ch: 1 }], 'MATH', chs, { ...mx, r: 10 })!.v[0], 0.1, 1e-7, 'another pair: computed again');
  // The samples near the pointer, averaged, in pixels on a 100 × 80 canvas (1 V a division, 0 V at the centre).
  const ax = xyAxis(1, 0, 100, 10), ay = xyAxis(1, 0, 80, 8), px = [0, 2, 2.2, -3], py = [0, 1, 0.8, -2];
  assert.deepEqual([meanNear(px, py, ax, ay, 80, 50, 40, 5, 0), meanNear(px, py, ax, ay, 80, 21, 61, 5, 0), meanNear(px, py, ax, ay, 80, 95, 5, 5)],
    [{ x: 0, y: 0, n: 1 }, { x: -3, y: -2, n: 1 }, null], 'k = 0: the nearest sample itself; none within 5 px → null');
  const two = meanNear(px, py, ax, ay, 80, 71, 30, 5, 1)!;
  assert.deepEqual([two.n, +two.x.toFixed(2), +two.y.toFixed(2)], [3, 1.4, 0.6], 'k = 1: the nearest (index 1) and its neighbours 0 and 2');
  // A flat curve with ±2-code flicker (owner bench: diode off, ±0.38 mA): the pointer on the band's top edge must
  // still read about 0, not the top samples' +2 codes.
  // At 10 px a volt one code is 0.2 V = 2 px: the band is ±4 px, the radius 5 px, as on the bench (±5 px, 12 px).
  const n = 400, code = 0.2, bx = Array.from({ length: n }, (_, i) => -4 + (i / n) * 8), by = Array.from({ length: n }, (_, i) => [2, -2, 0, 1, -1][i % 5] * code);
  const edge = meanNear(bx, by, ax, ay, 80, 50, 40 - 2 * code * 10, 5)!;
  assert.ok(Math.abs(edge.y) < code / 4, `pointer on the band's top edge: mean ${edge.y.toFixed(3)} V, a code is ${code}`);
  assert.deepEqual([xyRatio(0.62, 4.8e-3, 1e-4).toFixed(1), Number.isNaN(xyRatio(0.2, 5e-5, 1e-4))], ['129.2', true], 'V ÷ A; under one ADC step of current: NaN');
  // Units by the channels' types, ÷ R off and on: it applies to two voltages only, however long it was left on.
  const OPS: MathOp[] = ['ADD', 'SUB', 'MUL', 'DIV', 'INT', 'DIFF', 'AVG'];
  const table = (units: Units, perR: boolean, input: 0 | 1 = 0) => OPS.map((op) => mathUnit(op, perR, units, input) || '×').join(' ');
  assert.deepEqual([table(['V', 'V'], false), table(['V', 'V'], true)], ['V V V² × V·s V/s V', 'A A W × V·s V/s V'], 'two voltages');
  assert.deepEqual([table(['A', 'A'], false), table(['A', 'A'], true)], Array(2).fill('A A A² × A·s A/s A'), 'two currents: ÷ R changes nothing');
  assert.deepEqual([table(['V', 'A'], false), table(['V', 'A'], true, 1)].map((r) => r.split(' ').slice(2).join(' ')), ['W Ω V·s V/s V', 'W Ω A·s A/s A'], 'V and A: power, resistance, the input\'s own');
  assert.equal(mathUnit('DIV', false, ['A', 'V'], 0), 'S', 'A ÷ V');
  // ÷: off scale under half a CH2 code (the meter's rule), sign from CH1 × CH2 (CH1's at 0), 0 ÷ 0 = 0.
  const sc = { yinc: 0.04, zero: 0, yref: 0 }, ch1 = frame(0, 5, 1e-6, () => 1), ch2v = [0.5, 0.01, -0.01, 0, 0];
  const ch2 = { ...frame(1, 5, 1e-6, (_, i) => ch2v[i]), scale: sc }, zero = { ...ch1, volts: Float32Array.from([1, 1, 1, 1, 0]) };
  const d = mathFrame([zero, ch2], ms('DIV'))!;
  assert.deepEqual([d.volts[0], ...[1, 2, 3].map((i) => d.volts[i] / Math.fround(OFF_SCALE)), d.volts[4], [...d.off!]], [2, 1, -1, 1, 0, [0, 1, 1, 1, 0]], 'ratio: 1 V ÷ 0.5 V = 2; ±0.01 V < half of 40 mV and 0 off scale with signs; 0 ÷ 0 = 0');
  near(measure(d).vpp, 2, 1e-9, 'readouts over the on-scale samples only (2 and 0)');
  assert.equal(Number.isNaN(measure(mathFrame([ch1, { ...ch2, volts: new Float32Array(5) }], ms('DIV'))!).mean), true, 'all off scale: no reading');
  assert.equal(mathFrame([ch1, ch2], ms('DIV'))!.off?.length, 5, 'flags as long as the frame');
  // Integral: V·s, 0 at the screen's left edge (win.start), trapezoid; one channel alone is enough.
  const W = (first: number, start: number, len: number, interval = 1e-6) => ({ first, end: first + 100, start, len, interval });
  const dc = { ...frame(0, 11, 1e-6, () => 1), win: W(0, 0, 10) }, ig = mathFrame([dc], ms('INT'))!;
  assert.deepEqual([ig.volts[0], +ig.volts[10].toPrecision(6)], [0, 1e-5], 'DC 1 V over 10 µs: 0 → 10 µV·s');
  const ig2 = mathFrame([{ ...dc, win: W(0, 2, 8) }], ms('INT'))!;
  assert.deepEqual([+ig2.volts[0].toPrecision(6), ig2.volts[2], +ig2.volts[3].toPrecision(6)], [-2e-6, 0, 1e-6], 'an edge sample before the screen: 0 at win.start, negative before it');
  assert.equal(mathFrame([dc], ms('INT', 1, 1)), null, 'its input absent: no MATH');
  assert.equal(mathFrame([{ ...dc, lo: dc.volts, hi: dc.volts }], ms('INT')), null, 'PEAK columns: no MATH');
  // Derivative: V/s over 1/300 of the screen, centred, one-sided at the ends.
  const ramp = (n: number, win: ReturnType<typeof W>) => ({ ...frame(0, n, 1e-6, (_, i) => i * 1e-3), win });
  const df = mathFrame([ramp(3000, W(0, 0, 3000))], ms('DIFF'))!;
  assert.deepEqual([df.volts[0], df.volts[1500], df.volts[2999]].map((x) => +x.toPrecision(4)), [1000, 1000, 1000], 'ramp 1 mV/µs: 1 kV/s everywhere, ends included');
  const ex = mathFrame([{ ...ramp(3001, W(0, 0.4, 3000)), volts: Float32Array.from({ length: 3001 }, (_, i) => (i === 1510 ? 1 : 0)) }], ms('DIFF'))!;
  assert.deepEqual([ex.volts[1505] !== 0, ex.volts[1504]], [true, 0], 'one column (3000 / 300 = 10 samples, ±5), not changed by the edge sample');
  // Moving average: Points record samples at the record spacing; a stride-4 read averages Points / 4 of its samples.
  const step = (stride: number) => ({ ...frame(0, 64, 4e-6, (_, i) => (i < 32 ? 0 : 1)), xinc: stride * 1e-6, win: W(0, 0, 64 * stride) });
  const av = mathFrame([step(4)], ms('AVG', 1, 0, 16))!.volts;
  assert.deepEqual([av[0], av[30], av[31], av[32], av[33], av[34], av[63]], [0, 0, 0.25, 0.5, 0.75, 1, 1], '16 record samples = 4 read: a 4-sample ramp centred half a sample early, edges repeat');
  assert.deepEqual([...mathFrame([step(16)], ms('AVG', 1, 0, 16))!.volts.slice(30, 34)], [0, 0, 1, 1], 'span 1 read sample (< 1.5): the input passes through');
  assert.deepEqual([avgThin(step(16), 16), avgThin(step(4), 16), avgThin({ ...step(4), win: undefined }, 16, 1e-6), avgThin({ ...step(4), win: undefined }, 16)], [true, false, false, true], 'thin from the frame\'s own spacing; record rate only without win');
  // MATH coupling AC: the result less its mean on screen; the input untouched; off-scale ratio samples left out.
  const tri = { ...frame(0, 400, 1e-6, (_, i) => 0.07 + (Math.abs((i % 100) - 50) - 25) / 25), win: W(0, 0, 400) };
  const dcI = mathFrame([tri], ms('INT'))!.volts, acI = mathFrame([tri], ms('INT', 1, 0, 16, true))!.volts;
  const flat = mathFrame([{ ...tri, volts: tri.volts.map((x) => x - 0.07) }], ms('INT'))!.volts;
  near(dcI[399] - flat[399], 0.07 * 399e-6, 1e-9, 'DC: a 70 mV offset adds a 70 mV·s/s ramp to the integral');
  near(acI.reduce((a, x) => a + x, 0) / acI.length, 0, 1e-9, 'AC: the integral averages 0 on screen');
  near(acI[399] - acI[0], dcI[399] - dcI[0], 1e-9, 'AC moves the trace, keeps its shape (a ramp stays a ramp: the meter subtracts the mean only)');
  assert.equal(tri.volts[0], Math.fround(0.07 + 1), 'the input frame is not changed');
  const acD = mathFrame([zero, ch2], ms('DIV', 1, 0, 16, true))!;
  assert.deepEqual([acD.volts[0], acD.volts[4], acD.volts[1] / Math.fround(OFF_SCALE)], [1, -1, 1], 'AC ratio: mean of the on-scale 2 and 0 removed, off-scale kept');
  // The other scopes' MATH (chMath): the same results from their traces, by the time on screen where the trace runs past it.
  const chTrace = (volts: number[], xorig = 0): Frame => ({ ch: 0, seq: 1, xinc: 1e-6, xorig, volts: Float32Array.from(volts) });
  const cm = (p: Partial<typeof CH_MATH_OFF>, traces: { ch: number; frame: Frame }[], view: { t0: number; span: number; code?: () => number }, r2 = 1) => chMath(traces, { ...CH_MATH_OFF, ...p }, r2, view, ['V', 'V', 'V', 'V']);
  const long = chTrace(Array(41).fill(1), -20e-6), on = { t0: -5e-6, span: 10e-6 }, ch3 = [{ ch: 2, frame: long }];
  const ci = cm({ op: 'INT', a: 2, b: 3 }, ch3, on)!;
  assert.deepEqual([ci.volts[15], +ci.volts[25].toPrecision(6), +ci.volts[0].toPrecision(6)], [0, 1e-5, -1.5e-5], 'CH3\'s integral alone (CH4 off): 0 at the screen\'s left, 15 samples into the record');
  near(cm({ op: 'INT', a: 2, ac: true }, ch3, on)!.volts[20], 0, 1e-12, 'AC: the mean on screen off (the ramp 0 at the screen\'s middle), not the record\'s');
  assert.equal(cm({ op: 'INT', a: 1 }, ch3, on), null, 'its input off: none');
  near(cm({ op: 'INT', a: 2, ac: true }, ch3, { t0: 1, span: 1 })!.volts.reduce((a, x) => a + x, 0), 0, 1e-9, 'no trace on screen: the mean of all of it');
  const pulse = [{ ch: 0, frame: chTrace(Array.from({ length: 6001 }, (_, i) => (i === 3000 ? 1 : 0))) }];
  const wide = (span: number) => cm({ op: 'DIFF' }, pulse, { t0: 0, span })!.volts.reduce((k, x) => k + (x !== 0 ? 1 : 0), 0);
  assert.deepEqual([wide(6000e-6), wide(600e-6)], [2, 2], 'a derivative of a 1-sample pulse: its two sides');
  const reach = (span: number) => cm({ op: 'DIFF' }, pulse, { t0: 0, span })!.volts.findIndex((x) => x !== 0);
  assert.deepEqual([reach(6000e-6), reach(600e-6)], [2990, 2999], 'over a 300th of the screen: narrower as the view does');
  const st = Array.from({ length: 64 }, (_, i) => (i < 32 ? 0 : 1));
  assert.deepEqual([...cm({ op: 'AVG', pts: 4 }, [{ ch: 0, frame: chTrace(st) }], on)!.volts.slice(30, 35)], [0, 0.25, 0.5, 0.75, 1], 'the average counts the trace\'s own samples');
  const pq = [{ ch: 0, frame: chTrace([1, 1, 0]) }, { ch: 1, frame: chTrace([0.5, 0.01, 0]) }], full = { t0: 0, span: 2e-6 };
  const q = (code?: number) => cm({ op: 'DIV', perR: true }, pq, { ...full, ...(code && { code: () => code }) }, 50)!;
  assert.deepEqual([q(0.04).volts[0], [...q(0.04).off!], q(0.04).clipped], [2, [0, 1, 0], true], '÷: under half a code off scale (clipped); ÷ R is not its');
  assert.deepEqual([q().off, Math.round(q().volts[1])], [undefined, 100], 'without a code only an exact 0 is off scale');
  near(cm({ op: 'SUB', perR: true, ac: true }, pq, full, 50)!.volts.reduce((a, x) => a + x, 0), 0, 1e-7, '÷ R and AC together');
  assert.deepEqual((['OFF', 'SUB', 'DIV', 'AVG', 'INT', 'DIFF'] as const).map((op) => followsView({ ...CH_MATH_OFF, op })), [false, false, false, false, true, true], 'which follow a move of the view');
  assert.deepEqual([followsView({ ...CH_MATH_OFF, op: 'SUB', ac: true }), followsView({ ...CH_MATH_OFF, ac: true })], [true, false], 'any does with AC');
  // X-Y: an off-scale ratio sample is NaN there (no edge to clamp to; out of the hover mean).
  const xyDiv = xySource([zero, ch2], 'MATH', chs, { ...ms('DIV'), scale: 1, offsetDiv: 0 })!.v;
  assert.deepEqual([xyDiv[0], ...[1, 2, 3].map((i) => Number.isNaN(xyDiv[i])), xyDiv[4]], [2, true, true, true, 0], 'X-Y ratio: off-scale samples NaN');
  // Contract devices (no win): the record spacing from the rate, in X-Y as in Y-T.
  const bare = { ...step(4), win: undefined }, bare2 = { ...bare, ch: 1 as const };
  const xyAvg = xySource([bare, bare2], 'MATH', chs, { ...ms('AVG', 1, 0, 16, false, 1e-6), scale: 1, offsetDiv: 0 })!.v;
  assert.deepEqual([xyAvg[31], xyAvg[32]], [0.25, 0.5], 'X-Y moving average without win: averaged from recDt');
  // X-Y: a one-channel MATH from the pair's input.
  near(xySource(pair, 'MATH', chs, { ...ms('AVG', 1, 1, 2), scale: 1, offsetDiv: 0 })!.v[0], 1, 1e-9, 'X-Y MATH of CH2 alone');
}

// --- Power of a voltage and a current channel: whole cycles of generated 8-bit samples, at many phases on screen
{
  const N = 6000, W = 2 * Math.PI;
  const adc = (ch: 0 | 1, scale: number, f: (x: number) => number): Frame => { // x: 0…1 across the screen; 25 codes a division
    const yinc = scale / 25;
    return { ch, seq: 1, xinc: 1e-6, xorig: 0, scale: { yinc, zero: 0, yref: 128 }, volts: Float32Array.from({ length: N }, (_, i) => Math.max(-128, Math.min(127, Math.round(f(i / N) / yinc))) * yinc) };
  };
  const sine = (rms: number, cyc: number, deg: number) => (x: number) => rms * Math.SQRT2 * Math.sin(W * cyc * x + (deg * Math.PI) / 180);
  const VA = ['V', 'A'] as const, AV = ['A', 'V'] as const, phases = Array.from({ length: 24 }, (_, k) => k * 15);
  const power = (cyc: number, at: number, lag: number, sign = 1) => powerOf([adc(0, 5, sine(10, cyc, at)), adc(1, 0.5, sine(sign, cyc, at - lag))], VA);
  const close = (r: ReturnType<typeof powerOf>, p: number, s: number, pf: number, what: string) => {
    near(r.p, p, 0.015 * Math.abs(s), `${what}: P`); near(r.s, s, 0.015 * s, `${what}: S`); near(r.pf, pf, 0.015, `${what}: PF`);
  };
  for (const at of phases) {
    close(power(5, at, 0), 10, 10, 1, `in phase, from ${at}°`);
    close(power(2.4, at, 60), 5, 10, 0.5, `60° lag, 2.4 cycles from ${at}°`);
    close(power(5, at, 0, -1), -10, 10, -1, `clamp reversed, from ${at}°`);
    const duty = 0.25, pulses = powerOf([adc(0, 5, () => 12), adc(1, 0.5, (x) => ((x * 3.6 + at / 360) % 1 < duty ? 1.9 : 0))], VA);
    near(pulses.p, 12 * 1.9 * duty, 0.015 * 12 * 1.9 * duty, `DC supply, pulsed current from ${at}°`);
  }
  // 1.4 cycles, each channel crossing upwards once: nothing to measure over. Seen from 90°: rising at 270° of the cycle.
  assert.deepEqual(power(1.4, 90, 0), { p: NaN, s: NaN, pf: NaN }, 'no whole cycle');
  const pair = [adc(0, 0.5, sine(1, 5, -60)), adc(1, 5, sine(10, 5, 0))];
  close(powerOf(pair, AV), 5, 10, 0.5, 'CH1 the current');
  close(powerOf([adc(0, 2, () => 5), adc(1, 1, () => 2)], VA), 10, 10, 1, 'DC');
  const off = powerOf([adc(0, 5, sine(10, 5, 0)), adc(1, 0.5, (x) => 0.05 + 0.02 * Math.sin(999 * x))], VA);
  assert.deepEqual([Number.isNaN(off.pf), Number.isFinite(off.p)], [true, true], 'load off: 2.5 steps of offset and noise, no PF');
  assert.deepEqual([off.weak, powerOf([adc(0, 200, sine(10, 5, 0)), adc(1, 0.5, sine(1, 5, 0))], VA).weak, power(5, 0, 0).weak, power(1.4, 90, 0).weak], [1, 0, undefined, undefined], 'the channel to blame for no PF');
  assert.deepEqual(powerOf([pair[0], { ...pair[1], seq: 2 }], AV), { p: NaN, s: NaN, pf: NaN }, 'two records: none');
}

// --- Channel types: ratio texts, MATH with a current, Bode and curve tracer refusals, decoder levels
{
  const keep = useDev.getState(), g = useDev.getState, caps = openoscCaps('ZT703S', '0.24.6');
  assert.deepEqual([probeText(10, 'V'), ...[10, 100, 1000].map((p) => probeText(p, 'A')), perDivText({ vdivMv: 200, probe: 10, unit: 'A' })], ['×10', '100 mV/A', '10 mV/A', '1 mV/A', '2 A/div']);
  assert.deepEqual([typeChange(caps, { probe: 100 }, 'A'), typeChange(caps, { probe: 20 }, 'A'), typeChange(caps, { probe: 1 }, 'A'), typeChange(caps, { probe: 1000 }, 'V')],
    [{ unit: 'A', probe: 100, probeWas: 100 }, { unit: 'A', probe: 10, probeWas: 20 }, { unit: 'A', probe: 10, probeWas: 1 }, { unit: 'V', probe: 1000, probeWas: 1000 }], 'a shared ratio stays, else the first');
  const there = typeChange(caps, { probe: 1 }, 'A'), back = typeChange(caps, { ...there, probe: 100 }, 'V');
  assert.deepEqual([back.probe, typeChange(caps, back, 'A').probe], [1, 100], '×1 → 10 mV/A → ×1 → 10 mV/A');
  const types = (a: Unit, b: Unit) => g().patch('scope', { ch: g().scope.ch.map((c, i) => ({ ...c, on: true, unit: [a, b][i], probe: [a, b][i] === 'A' ? 10 : 1, vdivMv: i ? 200 : 1000 })) as State['scope']['ch'] });
  useDev.setState({ caps, link: 'disconnected', mathIn: 0, mathR: 100, mathAc: true, math: { op: 'OFF', scale: 1, offsetDiv: 0, perR: false } });
  types('V', 'V');
  startMath({ op: 'MUL', perR: true });
  assert.deepEqual([g().math.scale, mathSet(g()).r, mathUnitOf(g()), mathSet(g()).ac, powerShown(g())], [0.002, 100, 'W', false, false], 'V × V ÷ R: 0.2 V² ÷ 100 Ω, a power without AC');
  assert.equal(powerBlocker(g()), 'Set one channel to Current, the other to Voltage', 'V × V: what P needs');
  g().patch('math', { offsetDiv: 2 });
  types('V', 'A');
  assert.equal(powerBlocker(g()), null, 'V and A: P can be turned on');
  assert.deepEqual([g().math.scale, g().math.offsetDiv, mathSet(g()).r, mathUnitOf(g()), mathSet(g()).ac, powerShown(g()), g().mathAc, g().math.perR], [2, 0, 1, 'W', false, true, true, true],
    'CH2 to Current: 1 V × 2 A a division from the middle, no ÷ R, no AC; both choices kept');
  // The mean of a power with AC left on is the real power (AC would take it out).
  const one = (ch: 0 | 1, v: number): Frame => frame(ch, 64, 1e-6, () => v);
  near(measure(mathFrame([one(0, 5), one(1, 2)], mathSet(g()))!).mean, 10, 1e-5, 'mean of a power, AC saved');
  // Over 2.4 cycles the screen's own mean is off: Mean and P say the same.
  const wave = (ch: 0 | 1, a: number): Frame => frame(ch, 1000, 1e-6, (_, i) => a * Math.sin((2 * Math.PI * 2.4 * i) / 1000)), cut = [wave(0, 5), wave(1, 2)], product = mathFrame(cut, mathSet(g()))!;
  const both = mathReadouts(product, cut, () => false).meas;
  assert.ok(Math.abs(measure(product).mean - both.p!) > 0.05 && both.mean === both.p, `one mean of a power: ${both.mean}, ${both.p}`);
  const why = (op: MathOp) => mathBlocker(g(), op);
  assert.deepEqual([why('ADD'), why('SUB'), why('MUL'), why('DIV')], [...Array(2).fill("V and A can't be added"), null, null], 'V ± A blocked in the menu');
  g().patch('math', { op: 'SUB' });
  assert.deepEqual([mathShown(g()), powerShown(g())], [false, false], 'and in force');
  types('A', 'A');
  assert.deepEqual([mathShown(g()), mathUnitOf(g()), mathSet(g()).ac], [true, 'A', true], 'two currents: shown again, AC back');
  startMath({ op: 'INT' }, { mathIn: 1 });
  g().patch('math', { offsetDiv: 1 });
  types('V', 'A');
  assert.equal(g().math.offsetDiv, 1, 'a type MATH does not use: its scale stays');
  // currentRefusal: on or off, a missing CH2 aside.
  assert.deepEqual([currentRefusal(['V', 'V'], 2), currentRefusal(['V', 'A'], 1), currentRefusal(['V', 'A'], 2)], [null, null, 'CH2 is set to Current: set it to Voltage on the Oscilloscope tab.']);
  // The channel of a decoder level (OpenOSC decode_settings.cpp).
  const lv = (k: DecKey, p: Partial<typeof DEC_DEFAULTS>) => decLevelCh(k, { ...DEC_DEFAULTS, ...p });
  assert.deepEqual([lv('thr1', { src: 'CHAN2' }), lv('thr2', {})], [0, 1], 'CH1 and CH2 levels');
  assert.deepEqual([lv('thr', { prot: 'UART', src: 'CHAN1' }), lv('thr', { prot: 'UART', src: 'CHAN2' }), lv('hyst', { prot: 'UART', src: 'CHAN2' }), lv('hyst', { prot: 'I2C', src: 'CHAN2' })], [0, 1, 1, 0], 'one line: its source; two lines: CH1\'s hysteresis');
  assert.deepEqual([lv('canThr', { prot: 'CAN', canSrc: 'CHAN2' }), lv('hyst', { prot: 'CAN', canSrc: 'DIFF' }), lv('hyst', { prot: 'CAN', canSrc: 'CHAN2' }), lv('hyst', { prot: 'RS485', rs485Src: 'DIFF' })], [0, 0, 1, 0], 'a difference is CH1\'s');
  assert.match(decRefusal('thr1', 1e9, DEC_DEFAULTS, 'A')!, / A to .* A$/, 'a refused level names A');
  useDev.setState({ scope: keep.scope, math: keep.math, mathIn: keep.mathIn, mathR: keep.mathR, mathAc: keep.mathAc, caps: keep.caps, link: keep.link });
}

// --- One MAJOR.MINOR.PATCH in VERSION, the same as package.json's (the footer shows VERSION: it once went out empty)
{
  const file = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
  assert.match(file('VERSION'), /^\d+\.\d+\.\d+\n?$/, 'VERSION is one version number');
  assert.equal(file('VERSION').trim(), JSON.parse(file('package.json')).version, 'VERSION and package.json agree');
}

// --- Curve trace plan: both channels DC on one V/div and probe sized for the sweep, a triangle at 20 Hz, ~4 periods
{
  const st = useDev.getState(), ch = [{ ...st.scope.ch[0], coup: 'AC' as const, vdivMv: 1000, probe: 1 }, { ...st.scope.ch[1], coup: 'DC' as const, vdivMv: 200, probe: 10 }] as typeof st.scope.ch;
  const p3 = curveTracePlan({ caps: openoscCaps('ZT703S', undefined), scope: { ...st.scope, ch }, gen: st.gen, mathR: 100 });
  assert.deepEqual(p3.scope.ch.map((c) => [c.coup, c.vdivMv, c.probe, c.offsetDiv]), [['DC', 500, 1, -3], ['DC', 500, 1, -3]], 'ZT703S: 2.6 V in 7 div at ×1 → 500 mV/div, both alike');
  assert.deepEqual([p3.gen, p3.scope.tb, p3.math.scale, p3.xyAxes], [{ shape: 'TRI', freq: 20, prof: 'CUST', low: 0, high: 4095 }, 20e-3, 5e-3, { x: 'CH2', y: 'MATH' }], 'full DAC range, 20 ms/div, 0.5 V ÷ 100 Ω = 5 mA/div');
  assert.equal(p3.mathAc, false, 'MATH coupling DC: AC would shift the current axis');
  const p6 = curveTracePlan({ caps: openoscCaps('ZT706S', undefined), scope: { ...st.scope, ch }, gen: { ...st.gen, amp: 5 }, mathR: 10 });
  assert.deepEqual([p6.scope.ch[0].vdivMv, p6.gen, p6.math.scale], [1000, { shape: 'TRI', freq: 20 }, 0.1], 'ZT706S: 5 V amplitude → 1 V/div, amplitude left alone');
}

// --- addMeas: Welford per channel and readout; a clipped level and a missing value are left out and
// counted, time readouts stand through a clip ----------------------------------------------------
{
  const base = measure(frame(0, 4096, 1e-6, (t) => (((t * 1000) % 1 + 1) % 1 < 0.3 ? 3.3 : 0)));
  const stats = new Map<string, MeasStat>();
  for (const vpp of [1, 2, 3, 4]) addMeas(stats, 1, { ...base, vpp });
  const r = stats.get('1:vpp')!.run;
  assert.deepEqual([r.n, r.mean, r.min, r.max], [4, 2.5, 1, 4], 'n, mean, min, max of 1…4');
  near(stdDev(r), Math.sqrt(1.25), 1e-12, 'population σ of 1…4');
  addMeas(stats, 1, { ...base, vpp: 9, clipped: true });
  addMeas(stats, 1, { ...base, freq: NaN });
  assert.deepEqual([stats.get('1:vpp')!.run.max, stats.get('1:vpp')!.skipped], [4, 1], 'a clipped Vpp is left out, counted');
  assert.deepEqual([stats.get('1:freq')!.run.n, stats.get('1:freq')!.skipped], [5, 1], 'a clip keeps the frequency; NaN is left out, counted');
  assert.equal(stats.get('0:vpp'), undefined, 'channels apart');
}

// --- spectrum: every sample, mean removed; a bin-centred 1.5 V sine on 2 V reads 1.5 V ------
{
  const L = 3000, N = 4096, bin = 256, phase = (i: number) => (2 * Math.PI * bin * i) / N;
  const v = Float32Array.from({ length: L }, (_, i) => 1.5 * Math.sin(phase(i)) + 2);
  for (const w of FFT_WINDOWS) {
    const amp = spectrum(v, w);
    assert.equal(amp.length, N / 2, `${w}: ${L} samples padded to ${N}`);
    near(amp[bin], 1.5, 0.03, `${w} sine amplitude within 2 %`);
    near(amp[0], 0, 0.02, `${w} DC removed`);
  }
  const tail = Float32Array.from({ length: L }, (_, i) => (i < 2048 ? 0 : Math.sin(phase(i))));
  assert.ok(spectrum(tail, 'RECT')[bin] > 0.2, 'samples past the last power of two contribute');

  const dt = 1 / 6.25e6;
  const amp = spectrum(Float32Array.from({ length: 62_500 }, (_, i) => Math.sin(2 * Math.PI * 150e3 * i * dt)), 'HANN');
  let top = 1;
  for (let k = 2; k < amp.length; k++) if (amp[k] > amp[top]) top = k;
  near(top / (2 * amp.length * dt), 150e3, 48, '150 kHz at 6.25 MSa/s peaks at 150 kHz');
}

// --- findPeak: interpolated between bins; withheld or ≈ where it can't be trusted -----------
const wave = (L: number, fn: (i: number) => number): Frame =>
  ({ ch: 0, seq: 1, xinc: 1e-6, xorig: 0, volts: Float32Array.from({ length: L }, (_, i) => fn(i)) });
// 1 V sine with `periods` periods in L samples, so its frequency is `periods` resolutions.
const tonePk = (L: number, periods: number, win: FftWindow, phase = 0) => {
  const s = spectrumOf(wave(L, (i) => Math.sin((2 * Math.PI * periods * i) / L + phase) + 0.5), win);
  return { s, p: findPeak(s, 1, win) };
};
{
  for (const [win, tol] of [['HANN', 0.05], ['BLACK', 0.05], ['HAMM', 0.06]] as const) {
    let worstHz = 0, worstLevel = 0;
    for (const L of [1000, 600]) { // barely and heavily zero-padded
      for (let periods = 5; periods < L / 2 - 2.1; periods += 0.37) {
        for (const phase of [0, 1, 2]) {
          const { s, p } = tonePk(L, periods, win, phase);
          assert.deepEqual([p.withheld, p.approxHz], [null, false], `${win} L=${L} ${periods} periods`);
          if (periods >= 5.1) assert.equal(p.approxLevel, false, `${win} L=${L} ${periods} periods is exact`); // boundary ± the error
          worstHz = Math.max(worstHz, Math.abs(p.hz / s.resHz - periods));
          worstLevel = Math.max(worstLevel, Math.abs(p.amp - 1));
        }
      }
    }
    near(worstHz, 0, 0.1, `${win} worst frequency error in resolutions`);
    near(worstLevel, 0, tol, `${win} worst level error`);
  }
  for (const phase of [0, 1, 2, 3]) assert.equal(tonePk(1000, 1.5, 'HANN', phase).p.withheld, 'low', `1.5 periods, phase ${phase}`);
  const few = tonePk(1000, 3, 'HANN').p;
  assert.deepEqual([few.withheld, few.approxHz, few.approxLevel, few.fewPeriods], [null, false, true, true], '3 periods');
  assert.equal(tonePk(1000, 499, 'HANN').p.withheld, 'limit', '1 resolution below half rate');
  const rect = tonePk(1000, 20.5, 'RECT').p;
  assert.deepEqual([rect.withheld, rect.approxHz, rect.approxLevel, rect.fewPeriods], [null, true, true, false], 'Rect is approximate');
  const noise = spectrumOf(wave(1000, (i) => 0.01 * Math.sin(i * i * 12.9898)), 'HANN');
  assert.equal(findPeak(noise, 1, 'HANN').withheld, 'none', 'noise far below vdiv/50');

  const { s } = tonePk(1000, 20.3, 'HANN'), at = (20.3 * s.resHz) / s.binHz;
  near(peakIn(s.amp, 14, 22)!.bin, at, 0.1, 'a range holding the peak off-centre finds it');
  assert.equal(peakIn(s.amp, 14, 18)!.bin, 18, 'a range on the slope gives its highest bin, not an extrapolation');
  assert.equal(peakIn(Float32Array.of(9, 1, 2, 1), 0, 3)!.bin, 2, 'never bin 0');
  assert.equal(peakIn(s.amp, s.amp.length, s.amp.length + 5), null, 'a range past the end is empty');
}

// --- fftNotes: one id per condition, in the order the panel lists them -----------------------
{
  const peak = tonePk(1000, 20.5, 'HANN').p; // 20.5 kHz
  const fine = { samples: 1000, screen: 1000, clipped: false, swing: 4, vdiv: 1, peak, spanHz: 1e5, wireless: false, thd: null };
  const thd = (why: Thd['why']): Thd => ({ hz: 1e3, rms: 1, top: 10, rel: [], pct: 1, why });
  assert.deepEqual(fftNotes(fine), [], 'nothing wrong, no notes');
  for (const [change, ids] of [
    [{ screen: 2000 }, ['partial']],
    [{ screen: 2000, wireless: true }, ['partialLink']],
    [{ wireless: true }, []],
    [{ clipped: true }, ['clipped']],
    [{ swing: 0.25 }, ['small']],
    [{ samples: 63, screen: 63, peak: null }, ['few']],
    [{ peak: { ...peak, withheld: 'low', fewPeriods: true } }, ['low']],
    [{ peak: { ...peak, withheld: 'limit' } }, ['limit']],
    [{ peak: { ...peak, fewPeriods: true } }, ['periods']],
    [{ peak: { ...peak, approxHz: true } }, ['rect']],
    [{ spanHz: 1e4 }, ['beyond']],
    [{ thd: thd('small') }, ['thdSmall']],
    [{ thd: thd('limit') }, ['thdLimit']],
    [{ thd: thd('aperiodic') }, []],
    [{ thd: thd(null) }, []],
    [{ spanHz: 1e4, peak: { ...peak, withheld: 'none' } }, []],
    [{ spanHz: 1e4, screen: 2000, clipped: true, peak: { ...peak, fewPeriods: true, approxHz: true } }, ['partial', 'clipped', 'periods', 'rect', 'beyond']],
  ] as const) {
    assert.deepEqual(fftNotes({ ...fine, ...change }), ids, ids.join() || 'no signal is not "beyond the view"');
  }
  // The Wi-Fi case at 2 ms/div: the middle 8 192 of 64 516 samples at 3.2258 MS/s, as the note words its times.
  const xinc = 1 / 3.2258e6;
  assert.deepEqual([fmtTime(8192 * xinc), fmtTime(64516 * xinc)], ['2.54 ms', '20 ms']);
}

// --- harmonics: THD by fit, on 8-bit codes with ~1 code of noise --------------------------------
{
  let seed = 7;
  const noise = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647 - 0.5; }; // ±0.5, σ ≈ 0.29
  // n codes around 128: a sine of amplitude A codes with `periods` periods, plus harmonics {h: share of A}.
  const sig = (n: number, periods: number, A: number, hs: Record<number, number>, xinc = 1e-6, extra = (_t: number) => 0): Frame => {
    const volts = new Float32Array(n);
    let clipped = false;
    for (let i = 0; i < n; i++) {
      const t = (2 * Math.PI * periods * i) / n;
      let y = A * Math.sin(t + 0.3) + extra(t);
      for (const [h, r] of Object.entries(hs)) y += A * r * Math.sin(Number(h) * t + Number(h));
      const c = Math.min(255, Math.max(0, Math.round(128 + y + 3 * noise())));
      clipped ||= c === 0 || c === 255;
      volts[i] = c - 128;
    }
    return { ch: 0, seq: 1, xinc, xorig: 0, volts, scale: { yinc: 1, zero: 0, yref: 128 }, clipped };
  };
  // The spectrum's guess, 0.3 resolution off (its peak is within 0.1).
const thdOf = (f: Frame, periods: number) => harmonics(f, (periods + 0.3) / (f.volts.length * f.xinc));
  const want = 100 * Math.hypot(0.01, 0.005);
  for (const [n, periods, tol] of [[65536, 20.37, 0.05], [65536, 2.5, 0.1], [8192, 20.37, 0.05], [4000, 2.53, 0.1]] as const) {
    const t = thdOf(sig(n, periods, 100, { 3: 0.01, 5: 0.005 }), periods);
    near(t.pct, want, tol, `1 % H3 + 0.5 % H5, ${n} samples, ${periods} periods`);
    near(t.rel[3], 0.01, 0.0005, `H3 alone, ${n} samples, ${periods} periods`);
    assert.equal(t.why, null);
    near(t.hz * n * 1e-6, periods, 0.001, 'the fundamental, refined from the guess');
  }
  // 300 periods in 65 536: averaged in blocks of 8, H10 at 0.37 cycles per block (gain 0.80, divided out).
  near(thdOf(sig(65536, 300, 100, { 10: 0.01 }), 300).rel[10], 0.01, 0.0005, 'block averaging is corrected at H10');
  // A fast signal is fitted on every sample of the record: a second tone 3 resolutions away is not one periodic signal.
  near(thdOf(sig(65536, 1500.3, 100, { 2: 0.02 }), 1500.3).pct, 2, 0.05, '2 % H2 at 1500 periods');
  assert.equal(thdOf(sig(65536, 1500.3, 75, {}, 1e-6, (t) => 40 * Math.sin((t * 1503.3) / 1500.3)), 1500.3).why, 'aperiodic', 'two close tones, fast');
  // A square's odd harmonics to H9 (1/h): 42.9 %, the rest (~22 % of H1) left over but periodic.
  const square = thdOf(sig(65536, 20.37, 90, {}, 1e-6, (t) => 90 * ((Math.PI / 4) * Math.sign(Math.sin(t + 0.3)) - Math.sin(t + 0.3))), 20.37);
  near(square.pct, 100 * Math.hypot(1 / 3, 1 / 5, 1 / 7, 1 / 9), 1.5, 'square wave');
  assert.equal(square.why, null, 'a square is one periodic signal');
  assert.equal(thdOf(sig(65536, 20.37, 55, {}, 1e-6, (t) => 55 * Math.sin(1.37 * t)), 20.37).why, 'aperiodic', 'two unrelated equal tones');
  assert.equal(thdOf(sig(65536, 20.37, 140, {}), 20.37).why, 'clipped', 'a sine past the ADC rails');
  assert.equal(thdOf(sig(65536, 20.37, 20, {}), 20.37).why, 'small', '40 codes peak-to-peak');
  assert.equal(thdOf(sig(65536, 20.37, 40, {}), 20.37).why, null, '80 codes peak-to-peak is enough');
  assert.equal(thdOf(sig(4000, 1.5, 100, {}), 1.5).why, 'periods', '1.5 periods');
  // 15 kHz at 250 kSa/s: half the rate 125 kHz, 0.9 of it 112.5 kHz → H7 is the last counted.
  const fast = thdOf(sig(8000, 480, 100, { 3: 0.01 }, 4e-6), 480);
  assert.deepEqual([fast.top, fast.why, Number.isNaN(fast.rel[8])], [7, null, true], '15 kHz at 250 kSa/s');
  assert.equal(thdOf(sig(8000, 1900, 100, {}, 4e-6), 1900).why, 'limit', '59.4 kHz: H2 past 0.9 × half the rate');
}

// --- fftSpanHz: Auto shows 1000 resolution steps, never past half the sample rate ------------
{
  const at = (samples: number, xinc: number) => spectrumOf({ ch: 0, seq: 1, xinc, xorig: 0, volts: new Float32Array(samples) }, 'HANN');
  const slow = at(62_500, 1 / 6.25e6); // 1 ms/div: 10 ms on screen
  near(fftSpanHz(slow, 'AUTO'), 100_000, 1e-6, 'Auto span for 10 ms at 6.25 MSa/s');
  near(fftSpanHz(slow, 'FULL'), 3.125e6, 1e-6, 'Full span is half the sample rate');
  near(fftSpanHz(at(1000, 1e-6), 'AUTO'), 500_000, 1e-6, 'Auto stops at half the sample rate');
}

// --- peakNear: what a marker reads; nothing above half the sample rate -----------------------
{
  const { s } = tonePk(1000, 20.3, 'HANN'); // 20.3 kHz, resolution 1 kHz
  const on = peakNear(s, 19_500, 1000)!;
  near(on.hz, 20_300, 100, 'a marker next to a peak reads the peak');
  near(on.amp, 1, 0.05, 'and its level');
  assert.equal(peakNear(s, 600_000, 1000), null, 'above half the sample rate there is no value');
  assert.equal(peakNear(s, NaN, 1000), null, 'an unplaced marker reads nothing');
  const square = spectrumOf(wave(2000, (i) => ((i % 100) < 50 ? 1 : -1)), 'HANN'); // 10 kHz
  const a = peakNear(square, 10_000, 500)!, b = peakNear(square, 30_000, 500)!;
  near(b.hz - a.hz, 20_000, 50, 'ΔF from the fundamental to the third harmonic');
  near(20 * Math.log10(b.amp / a.amp), -9.5, 0.3, 'their level difference in dB');
}

// --- fmtStable: a reading hovering at a prefix edge keeps its unit and its width --------------
{
  const seq = (vals: number[], unit: string, digits: number) => {
    let exp: number | undefined;
    return vals.map((v) => { const r = fmtStable(v, unit, digits, exp); exp = r.exp; return r.text; });
  };
  assert.deepEqual(seq([1000.2, 999.8, 1000, 951, 940, 1000.1], 'Hz', 5),
    ['1.0002 kHz', '0.9998 kHz', '1.0000 kHz', '0.9510 kHz', '940.00 Hz', '1.0001 kHz']);
  assert.deepEqual(seq([0.1, 0.10004, 1.2, 0, -0.05], 'V', 4), ['100.0 mV', '100.0 mV', '1.200 V', '0.000 V', '-50.00 mV']);
  assert.equal(fmtStable(999.996, 'Hz', 5).text, '1.0000 kHz', 'rounding up to 1000 moves the prefix');
  assert.equal(fmtStable(NaN, 'V', 4, -3).text, '—');
  assert.equal(fmtStable(0, 'V', 4).text, '0.000 V', 'zero on the first call (grounded input, cursors together)');
  assert.equal(fmtStable(2e-7, 's', 4).text, '200.0 ns');
}

// --- firmware gating: version compare and the ZT703S DAC limit from 0.21.8 -------------------
for (const [fw, min, want] of [
  ['0.21.9', '0.21.9', true], ['0.21.10', '0.21.9', true], ['0.21.8', '0.21.9', false], ['0.22.0', '0.21.9', true],
  ['0.21.9-dirty', '0.21.9', true], ['', '0.21.9', false], [undefined, '0.21.8', false],
] as const) {
  assert.equal(fwAtLeast(fw, min), want, `fwAtLeast(${fw}, ${min})`);
}
assert.equal(genMaxHz('ZT703S', '0.21.8').SIN, 223_214);
assert.equal(genMaxHz('ZT703S', '0.21.8').POS, 223_214);
assert.equal(genMaxHz('ZT703S', '0.21.8').HALF, 129_000);
assert.equal(genMaxHz('ZT703S', '0.21.7').SIN, 343_999);
assert.equal(genMaxHz('ZT706S', '0.21.9').SIN, 10_000_000);
assert.equal(genMaxHz('ZT703S', undefined).SIN, 343_999, 'unknown firmware keeps the old ceiling');
// fwHas: each feature from its version; below the minimum or unreadable, none.
for (const [fw, f, want] of [
  ['0.21.19', 'qualTrig', true], ['0.22.4', 'qualTrig', true], ['0.21.14', 'qualTrig', false],
  ['0.21.14', 'desktop', true], ['0.21.7', 'desktop', false], ['0.21.4', 'min', true],
  ['0.21.3', 'min', false], ['0.20.9', 'min', false], ['garbage', 'min', false], [undefined, 'desktop', false],
  ['0.22.12', 'v022', true], ['0.22.15', 'v022', true], ['0.23.0', 'v022', true], ['0.22.11', 'v022', false],
  ['0.21.19', 'v022', false], [undefined, 'v022', false],
  ['0.23.7', 'v023', true], ['0.23.10', 'v023', true], ['0.23.6', 'v023', false], ['0.22.20', 'v023', false],
  ['0.23.30', 'loop', true], ['0.23.32', 'loop', true], ['0.23.29', 'loop', false],
] as const) {
  assert.equal(fwHas(fw, f), want, `fwHas(${fw}, ${f})`);
}
// SYST:CAP? (0.23 level): the board from MODEL=, nothing for a reply without a model this panel knows.
const CAP_0_23_10 = 'MODEL=ZT703S,FW=0.23.10,CHAN=2,REC=524288,GEN=DAC,DMM=25000,INTL=SEL,PAR=1,UPL=1,INST=1,DATA=WAVE;ENV;VIEW;MEAS;SPEC;BODE;DEC;CONT;MENU;LOOKS;BODECTL,CAL=ZERO;GAIN;INT';
assert.equal(capsModel(CAP_0_23_10), 'ZT703S');
assert.equal(capsModel('FW=0.23.10,MODEL=ZT706S,CHAN=2'), 'ZT706S');
assert.equal(capsModel('FW=0.23.10,CHAN=2'), null, 'no MODEL field');
assert.equal(capsModel('MODEL=ZT708X,FW=0.24.0'), null, 'unknown board');
assert.equal(capsModel('NAN'), null, 'a stale or refused reply');
// ZT702S (its port's SYST:CAP?): one input, a square-only generator, no Bode.
assert.equal(capsModel('MODEL=ZT702S,FW=0.23.19-702s-dev.20261207.4,CHAN=1,REC=32768,GEN=PIN,DMM=9999,INTL=NONE,PAR=1,UPL=1,INST=1,DATA=WAVE;ENV;VIEW;MEAS;SPEC;DEC;CONT;MENU;LOOKS,CAL=ZERO;GAIN'), 'ZT702S');
assert.deepEqual((['ZT702S', 'ZT703S', 'ZT706S'] as const).map((m) => MODELS[m].channels === 1), [true, false, false]);
assert.deepEqual(SHAPES.filter((s) => MODELS.ZT702S.maxHz[s.id] > 0).map((s) => s.id), ['SQU'], 'ZT702S: a square only');
{
  // MATH: one input is the reason on a ZT702S (its CH2 reads off), ahead of "needs CH1 and CH2 on".
  const st = useDev.getState(), ch = [st.scope.ch[0], { ...st.scope.ch[1], on: false }] as typeof st.scope.ch;
  const why = (model: 'ZT702S' | 'ZT703S') => mathBlocker({ caps: openoscCaps(model, '0.23.19-702s'), scope: { ...st.scope, ch }, math: st.math, mathIn: 0 });
  assert.deepEqual([why('ZT702S'), why('ZT703S')], [ONE_INPUT, 'MATH needs CH1 and CH2 on']);
  // Per operation: two-channel ones need both; a one-channel one its input, or (to be picked) either channel.
  const caps = openoscCaps('ZT703S', '0.23.19'), at = (op: MathOp, mathIn: 0 | 1, pick?: boolean, on = [true, false]) =>
    mathBlocker({ caps, scope: { ...st.scope, ch: st.scope.ch.map((c, i) => ({ ...c, on: on[i] })) as typeof ch }, math: { ...st.math, op }, mathIn }, pick ? op : undefined);
  assert.deepEqual([at('DIV', 0), at('INT', 0), at('INT', 1), at('INT', 1, true), at('INT', 0, true, [false, false])],
    ['MATH needs CH1 and CH2 on', null, 'MATH needs CH2 on', null, 'MATH needs CH1 or CH2 on'], 'one-channel MATH with CH2 off: on CH1, refused on CH2, pickable (the input moves)');
}
// Wireless signal: the meter's own grading (signal_levels.hpp) and the panel's warning (≤ -81 dBm or a stall).
assert.deepEqual(['-60', '-61', '-75', '-76'].map((d) => signalText(+d)), ['-60 dBm (Good)', '-61 dBm (Fair)', '-75 dBm (Fair)', '-76 dBm (Weak)']);
assert.deepEqual([rssiOf('-73,NAN,0', 'wifi'), rssiOf('-73,-58,0', 'ble'), rssiOf('-73,NAN,0', 'ble'), rssiOf('NAN,NAN,0', 'wifi'), rssiOf('', 'wifi')], [-73, -58, null, null, null]);
{
  const poll = (s: typeof SIGNAL_NONE, ...steps: [number | null, number][]) => steps.reduce((x, [dbm, ms]) => nextSignal(x, dbm, ms), s);
  assert.equal(poll(SIGNAL_NONE, [-80, 20]).warn, false, '-80 dBm, in time: no warning');
  assert.equal(poll(SIGNAL_NONE, [-81, 20]).warn, true, '-81 dBm warns');
  assert.equal(poll(SIGNAL_NONE, [-70, 1500]).warn, true, 'a 1.5 s answer is a stall');
  assert.equal(poll(SIGNAL_NONE, [null, Infinity]).warn, true, 'no answer is a stall');
  assert.equal(poll(SIGNAL_NONE, [-73, 20], [null, Infinity]).dbm, -73, 'a lost poll keeps the last level');
  assert.equal(poll(SIGNAL_NONE, [null, 20]).warn, false, 'no level, in time: no warning');
  const bad = poll(SIGNAL_NONE, [-84, 20]);
  assert.equal(poll(bad, [-75, 20]).warn, true, 'one good poll is not recovery');
  assert.equal(poll(bad, [-75, 20], [-75, 20]).warn, false, 'two good polls clear it');
  assert.equal(poll(bad, [-75, 20], [-84, 20], [-75, 20]).warn, true, 'good polls must be consecutive');
  const hidden = { ...bad, hidden: true };
  assert.equal(poll(hidden, [-84, 20], [-86, 20]).hidden, true, 'hidden stays hidden while it lasts');
  const back = poll(hidden, [-75, 20], [-75, 20], [-84, 20]);
  assert.deepEqual([back.warn, back.hidden], [true, false], 'after recovery a new episode shows again');
  // The warning's text: the level when there is one, the remedy that fits the link; none hidden, none over USB.
  const weak = { ...SIGNAL_NONE, dbm: -84, warn: true };
  assert.equal(signalWarning(weak, 'wifi'), 'Wi-Fi link unstable (-84 dBm): the panel may freeze or drop. Move the meter closer to the router, or raise Wi-Fi TX power on the meter (Settings → Wireless Module).');
  assert.equal(signalWarning({ ...weak, dbm: null }, 'ble'), 'Bluetooth link unstable: the panel may freeze or drop. Move the meter closer to this computer.');
  assert.deepEqual([signalWarning({ ...weak, hidden: true }, 'wifi'), signalWarning(weak, 'usb'), signalWarning({ ...weak, warn: false }, 'wifi')], [null, null, null]);
}
assert.deepEqual(interleaveBlockers(4 | 8 | 64), ['timebase', 'not CH1 alone', 'generator DAC']);
// Probe picker: 20 and 200 from the 0.22 level only (the firmware refuses them before, -222).
assert.deepEqual(probesFor('0.22.12'), [1, 10, 20, 50, 100, 200, 500, 1000, 10000]);
assert.deepEqual(probesFor('0.21.19'), [1, 10, 50, 100, 500, 1000, 10000]);
assert.deepEqual(probesFor('0.22.11'), probesFor(undefined), '0.22.11 is not the 0.22 level');

// --- screenWindow: 10 div around the trigger; untriggered (origin 0 or rounding dust) uses TRIG:POS
{
  const tb = 20e-6; // 20 µs/div → 200 µs screen = 2000 samples at 100 MSa/s
  const s = { tb, trig: { src: 1, slope: 'POS', level: 0, nrej: false, pos: 50 } } as const;
  const at = (first: number, end: number) => ({ first, end, start: first, len: end - first });
  assert.deepEqual(screenWindow(65536, 1e-7, -1e-7 * 30000, s), at(29000, 31000), 'triggered at 30000');
  assert.deepEqual(screenWindow(65536, 1e-7, 0, s), at(31767, 33767), 'untriggered: the pretrigger point, as a triggered record (32767)');
  assert.deepEqual(screenWindow(65536, 1e-7, -1e-7 * 32767, s), at(31767, 33767), 'triggered at the pretrigger point: the same window');
  assert.deepEqual(screenWindow(65536, 1e-7, -1e-21, s), at(31767, 33767), 'origin rounding dust is untriggered');
  // A reference (trigger-relative time) on an untriggered trace (xorigin 0: time 0 = the record's start): the screen
  // starts pos·len before the trigger point either way (limitations.md: REF not drawn / blinking with the level off).
  for (const origin0 of [0, -1e-7 * 30000]) {
    const w = screenWindow(65536, 1e-7, origin0, s), f = { ch: 0 as const, seq: 1, xinc: 1e-7, xorig: origin0 + 1e-7 * w.first, volts: new Float32Array(w.end - w.first), win: { ...w, interval: 1e-7 } };
    near(f.xorig + (w.start - w.first) * 1e-7 - trigShift(f, 65536, 50), -1e-4, 1e-12, `screen start in trigger time, origin0 ${origin0}`);
  }
  // Bench 0.30.0: a stopped record viewed at a slower timebase: all of it, at its place on the longer screen.
  const rounded = (w: ReturnType<typeof screenWindow>) => [w.first, w.end, Math.round(w.start * 1e6) / 1e6, Math.round(w.len * 1e6) / 1e6];
  assert.deepEqual(rounded(screenWindow(1000, 1e-7, 0, s)), [0, 1000, -501, 2000], 'record shorter than the screen: its pretrigger point (499) centred, untriggered');
  assert.deepEqual(rounded(screenWindow(1000, 1e-7, -1e-7 * 300, s)), [0, 1000, -700, 2000], 'record shorter than the screen: its trigger at TRIG:POS');
  // Bench, 0.30.0: Single at 500 µs/div (620 ns a sample), then 100 ns/div: 1.6 samples on a 1 µs screen.
  const z = screenWindow(262144, 6.2e-7, -6.2e-7 * 100000, { ...s, tb: 1e-7 });
  assert.deepEqual([z.first, z.end], [99999, 100002], 'sparse: the samples around the screen, one past each edge');
  assert.ok(Math.abs(z.start - (100000 - 0.5 * 1e-6 / 6.2e-7)) < 1e-9 && Math.abs(z.len * 6.2e-7 - 1e-6) < 1e-15, 'sparse: the screen is exactly 1 µs, centred on the trigger');
}

// --- pointTime: a PEAK bucket sits at the centre of its samples, so a WAV:VIEW? frame of 1-sample buckets (always
// pairs) draws each sample where a WAV:FRAM? sample frame does: a stopped zoom alternating the two stays put
{
  const win = { first: 100, end: 140, interval: 1e-8, start: 100, len: 40 };
  const plain = { ch: 0, seq: 1, xinc: 1e-8, xorig: 1e-6, volts: new Float32Array(40), win } as Frame;
  const pairs = { ...plain, lo: new Float32Array(40), hi: new Float32Array(40) } as Frame;
  assert.equal(pointTime(pairs, 7), pointTime(plain, 7), '1-sample buckets: the sample itself');
  const four = { ...pairs, xinc: 4e-8 } as Frame; // samples 4i..4i+3 → centre 4i + 1.5
  assert.ok(Math.abs(pointTime(four, 2) - (1e-6 + 9.5e-8)) < 1e-18, `4-sample bucket: its centre (${pointTime(four, 2)})`);
}

// --- triggered: a Single stopped under Roll settings keeps its trigger (bench 0.30.0); a rolling record has none
{
  const f = (first: number, xorig: number) => ({ ch: 0, seq: 1, xinc: 1e-7, xorig, volts: new Float32Array(4), win: { first, end: first + 4, interval: 1e-7, start: first, len: 4 } }) as Frame;
  assert.equal(triggered(f(0, -1e-7 * 300)), true, 'whole record, trigger at sample 300');
  assert.equal(triggered(f(200, -1e-7 * 100)), true, 'a window from sample 200, trigger at 300');
  assert.equal(triggered(f(0, 0)), false, 'untriggered (a rolling record): origin 0');
  assert.equal(triggered(f(0, -1e-21)), false, 'origin rounding dust is untriggered');
  assert.equal(triggered({ ...f(0, -1e-5), win: undefined }), false, 'no window: taken as untriggered');
}

// --- parseFrame: WAV:FRAM? block with a STR channel and a PEAK channel (bytes may be 0x0a) -----
{
  const enc = new TextEncoder();
  const head = enc.encode('42,2\nCHAN1,0,0,3,1,1e-6,-2e-6,0,0.1,0,128\nCHAN2,0,1,2,1,2e-6,0,0,0.5,-28,128\n');
  const data = Uint8Array.from([128, 138, 10, /* CH2 pairs */ 10, 120, 100, 110]);
  const fr = parseFrame(Uint8Array.from([...head, ...data]));
  assert.equal(fr.length, 2);
  assert.deepEqual([fr[0].ch, fr[0].seq, fr[0].xinc, fr[0].xorig], [0, 42, 1e-6, -2e-6]);
  assert.deepEqual([...fr[0].volts].map((v) => +v.toFixed(3)), [0, 1, -11.8]);
  assert.equal(fr[0].lo, undefined, 'STR frame has no envelope');
  assert.deepEqual([...fr[1].lo!], [-45, 0], 'PEAK min: (code − 128 − (−28)) × 0.5');
  assert.deepEqual([...fr[1].hi!], [10, 5]);
  assert.deepEqual([...fr[1].volts], [-17.5, 2.5], 'PEAK volts = bucket midpoint');
  assert.throws(() => parseFrame(Uint8Array.from([...head, 1, 2])), /cut short/);
  // Swap CH1/CH2: the meter's CHAN2 block is the screen's CH1 (its own xinc and samples), whatever order they come in
  const sw = parseFrame(Uint8Array.from([...head, ...data]), true);
  assert.deepEqual(sw.map((f) => [f.ch, f.xinc]), [[1, 1e-6], [0, 2e-6]], 'swapped: CHAN1 block is ch 1, CHAN2 block is ch 0');
  assert.deepEqual([...sw[1].hi!], [10, 5], 'and each keeps its own samples');
}

// --- MEAN frames (type 2: min, max, int16 LE mean in codes × 256) and the Samples choice --------------
{
  const enc = new TextEncoder();
  const head = enc.encode('7,1\nCHAN1,0,2,2,1,4e-6,0,0,0.5,-28,128\n');
  // bucket 0: min 100, max 120, mean +2.5 codes (640); bucket 1: min 10, max 12, mean −117 codes (−29952 = 0x8B00)
  const data = Uint8Array.from([100, 120, 0x80, 0x02, 10, 12, 0x00, 0x8b]);
  const [f] = parseFrame(Uint8Array.from([...head, ...data]));
  assert.equal(f.mean, true);
  assert.deepEqual([...f.lo!], [0, -45], 'MEAN min as PEAK: (code − 128 − (−28)) × 0.5');
  assert.deepEqual([...f.hi!], [10, -44]);
  assert.deepEqual([...f.volts], [15.25, -44.5], 'volts = (mean/256 − zero) × yinc, not the midpoint');
  assert.throws(() => parseFrame(Uint8Array.from([...head, ...data.slice(0, 6)])), /cut short/, 'MEAN is 4 bytes a bucket');
  const win = { first: 0, end: 8, interval: 1e-6, start: 0, len: 8 };
  assert.equal(pointTime({ ...f, win }, 0), 1.5e-6, 'a mean sits at its bucket centre');
  assert.equal(shownAs(f, 'PEAK'), f, 'Peak draws the envelope');
  assert.equal(shownAs(f, 'MEAN').lo, undefined, 'HD mean draws the means');
  assert.equal(shownAs({ ...f, mean: undefined }, 'MEAN').lo, f.lo, 'a PEAK frame keeps its envelope under HD');
  assert.deepEqual(scopeDiff({ ...useDev.getState().scope }, { ...useDev.getState().scope, reduction: 'AUTO' }), ['DISP:CONT REDUCTION,2']);
}

// --- Auto (HD/Peak): the meter's AdaptiveChoice ----------------------------------------------
{
  const noisy = { noise: 6, band: 100, excursion: 8 }, pulse = { noise: 6, band: 100, excursion: 60 };
  const c = new AutoChoice();
  const step = (x: typeof noisy, at: number, fresh = true) => c.update(x.noise, x.band, x.excursion, fresh, at);
  assert.equal(step(noisy, 0), true, 'the first record decides at once (clear of the margin)');
  assert.equal(step(pulse, 10), false, 'a pulse takes Peak at once');
  let t = 10;
  // HD fell back to Peak 10 ms after it began: the hold doubles to 3 s
  for (let k = 0; k < 7; k++) assert.equal(step(noisy, (t += 400)), false, `clean record ${k + 1} of 8 keeps Peak`);
  assert.equal(step(noisy, (t += 100)), false, '8 clean records but 3 s not yet past');
  assert.equal(step(noisy, (t += 300)), true, 'past the doubled hold: HD again');
  assert.equal(step(pulse, t + 1, false), true, 'a repaint (not fresh) keeps the choice');
  c.reset();
  assert.equal(step(pulse, t + 2), false, 'after a reset the next record decides');
  // inputs from buckets: flat noise of ±3 codes, then one spike
  const lo = new Float32Array(100).fill(-3), hi = new Float32Array(100).fill(3), volts = new Float32Array(100);
  const fr = { ch: 0 as const, seq: 1, xinc: 1, xorig: 0, volts, lo, hi, mean: true, scale: { yinc: 1, zero: 0, yref: 128 } };
  assert.deepEqual(autoInputs(fr), { noise: 6, band: 6, excursion: 6 });
  hi[50] = 60;
  assert.equal(autoInputs(fr)!.excursion, 63, 'a spike in one bucket is its excursion');
  // 1 kHz square, ±50 codes, ±3 codes of noise, an edge inside every 50th bucket (owner bench 0.50.0: the meter's
  // Auto takes HD here): edges are trend, not excursion
  const sq = (k: number) => (Math.floor(k / 50) % 2 ? 50 : -50);
  for (let i = 0; i < 100; i++) { const a = sq(i), b = sq(i + 1); lo[i] = Math.min(a, b) - 3; hi[i] = Math.max(a, b) + 3; volts[i] = (a + b) / 2; }
  const q = autoInputs(fr)!;
  assert.ok(new AutoChoice().update(q.noise, q.band, q.excursion, true, 0), `a noisy square wave is HD: ${JSON.stringify(q)}`);
  hi[20] = 90; // a glitch on the flat top
  const g = autoInputs(fr)!;
  assert.equal(new AutoChoice().update(g.noise, g.band, g.excursion, true, 0), false, `a glitch on it is Peak: ${JSON.stringify(g)}`);
}

// --- parseMeas: WAV:MEAS? field order; NAN stays NaN ----------------------------------------
{
  const m = parseMeas('1000,3.3,1.8,0.001,0.99,0,3.3,1.5,30,10,NAN,1000.2,3.28,3.29,0.01,1,EDGE')!;
  assert.deepEqual([m.freq, m.vpp, m.rms, m.period, m.mean, m.min, m.max, m.acRms, m.duty, m.edges], [1000, 3.3, 1.8, 0.001, 0.99, 0, 3.3, 1.5, 30, 10]);
  assert.deepEqual([m.amp, m.top, m.base, m.clipped, m.src], [3.28, 3.29, 0.01, true, 'EDGE']);
  assert.ok(Number.isNaN(parseMeas('NAN,1,1,NAN,0,0,0,0,NAN,0,NAN,NAN,NAN,NAN,NAN,0,NONE')!.freq));
  assert.equal(parseMeas('NAN'), null, 'a failed query (-230) gives no readouts');
  // 0.22.0 (#171): CNT? is an approximate count, marked like SPEC; CNT is exact.
  assert.equal(parseMeas('1000,1,1,0.001,0,0,1,1,50,10,NAN,1000,1,1,0,0,CNT?\n')!.src, 'CNT?', 'CNT? survives parsing');
  assert.deepEqual(['SPEC', 'CNT?', 'CNT', 'EDGE', 'NONE', 'HOST'].map(approxFreq), [true, true, false, false, false, false]);
}

// --- DEC:RES? (18 fields, scpi/decode.cpp) and DEC:DATA? CSV (columns by name, csv_stream.cpp) --------
{
  const r = parseDecRes('done,UART,2,1,3,0,0,4096,4096,7,812,123456789,32768,0x0BADF00D,0x12345678,100000000,1,5')!;
  assert.deepEqual(r, { status: 'done', protocol: 'UART', events: 2, lost: 1, dropped: 3, hash: '0x12345678', revision: 5 });
  for (const bad of ['-230', '0', '', 'done,UART,2,1,3,0,0,4096,4096,7,812,123456789,32768,0x0BADF00D,0x12345678,100000000,1']) {
    assert.equal(parseDecRes(bad), null, `DEC:RES? "${bad}" is no result`);
  }

  const head = 'event_index,group,cont,group_last,start_sample,end_sample,start_s,end_s,time_ref,protocol,kind,status,flags,flags_hex,id_hex,id_bits,lin_pid_hex,rw,element_bits,element_count,data_hex,data_ascii,crc_model';
  const uart = [
    '# format=openosc-decode-events-csv-v2', '# protocol=uart', '# decode_status=done', '# events=3', head,
    '0,0,0,1,100,200,-0.000001000000,0.000000500000,trigger,uart,uart_data,ok,,0x0000,,,,,8,1,48,"H",',
    '1,1,0,1,300,400,0.000002000000,0.000003000000,trigger,uart,uart_data,ok,PARITY|FRAMING,0x0180,,,,,8,1,69,"i",',
    '2,2,0,1,500,600,0.000004000000,0.000005000000,trigger,uart,uart_data,ok,,0x0000,,,,,8,3,2C 22 5C,",""\\\\",',
  ].join('\r\n') + '\r\n';
  assert.deepEqual(parseDecCsv(uart).map((e) => [e.start, e.kind, e.hex, e.ascii, e.flags]), [
    [-0.000001, 'uart_data', '48', 'H', ''], [0.000002, 'uart_data', '69', 'i', 'PARITY|FRAMING'],
    [0.000004, 'uart_data', '2C 22 5C', ',"\\\\', ''],
  ], 'rows by column name; a quoted field keeps its comma and its doubled quote');
  const dmx = parseDecCsv(['# format=openosc-decode-events-csv-v3', `kind,start_s,flags,data_hex,data_ascii,dmx_first_slot,dmx_slots,break_s,mab_s`,
    'dmx_packet,0.5,,00 FF,,1,2,0.000092,0.000012', ''].join('\n'));
  assert.deepEqual(dmx.map((e) => [e.start, e.kind, e.hex, e.ascii]), [[0.5, 'dmx_packet', '00 FF', '']], 'v3 (more columns, another order) by name, LF endings');
  assert.deepEqual(parseDecCsv('# events=0\r\n' + head + '\r\n'), [], 'no events: header only');
  // id_hex (0.23: address, ROM command, LED or PHY number; firmware csv_stream.cpp): empty for UART.
  const modbus = [head, '0,0,0,1,100,900,0.0001,0.0009,trigger,modbus,modbus_frame,ok,,0x0000,11,,,,8,6,03 00 6B 00 03,,crc16_modbus'].join('\n');
  assert.deepEqual(parseDecCsv(modbus).map((e) => [e.kind, e.id, e.hex]), [['modbus_frame', '11', '03 00 6B 00 03']], 'a Modbus frame keeps its address');
  assert.deepEqual(parseDecCsv(uart).map((e) => e.id), ['', '', ''], 'UART rows have no ID');
  // extra: the protocol's own non-empty columns, not the bookkeeping ones (event_index, end_s, status …).
  assert.deepEqual(parseDecCsv(modbus)[0].extra, { crc_model: 'crc16_modbus' }, 'Modbus: its CRC model in the details');
  assert.deepEqual(dmx[0].extra, { dmx_first_slot: '1', dmx_slots: '2', break_s: '0.000092', mab_s: '0.000012' }, 'DMX512 v3 columns in the details');

  // The Decoder table's filter: text in any shown cell, case ignored; "flagged only" and text must both pass.
  const [u0, u1, u2] = parseDecCsv(uart), [mb] = parseDecCsv(modbus);
  const shown = (text: string, flagged = false) => [u0, u1, u2].map((e) => decMatch(e, text, flagged));
  assert.deepEqual(shown(''), [true, true, true], 'empty filter: every row');
  assert.equal(decMatch(mb, '6b', false), true, 'hex byte, case ignored');
  assert.equal(decMatch(mb, '11', false), true, 'the ID cell');
  assert.equal(decMatch(mb, 'CRC16', false), true, 'a details value');
  assert.equal(decMatch(mb, 'model', false), true, 'a details name (shown as name=value)');
  assert.deepEqual(shown('framing'), [false, true, false], 'a flag, case ignored');
  assert.deepEqual(shown('uart_data'), [true, true, true], 'the kind');
  assert.deepEqual(shown('"'), [false, false, true], 'ASCII cell');
  assert.deepEqual(shown('zz'), [false, false, false], 'text in no cell');
  assert.deepEqual(shown('', true), [false, true, false], 'flagged only');
  assert.deepEqual(shown('48', true), [false, false, false], 'flagged only and text must both pass');
  assert.deepEqual(shown('69', true), [false, true, false], 'flagged row with the text');
}

// --- scopeDiff interleave: ACQ:INT does not release the panel's held record (0.23.10 scope.cpp, unlike
// Engine::apply), and a held record makes the meter refuse it (-221): WAV:SNAP goes right before it.
{
  const sc = useDev.getState().scope;
  for (const mode of ['ON', 'OFF', 'AUTO'] as const) {
    const from = { ...sc, interleave: mode === 'OFF' ? 'AUTO' as const : 'OFF' as const };
    assert.deepEqual(scopeDiff(from, { ...from, interleave: mode }), ['WAV:SNAP', `ACQ:INT ${mode}`], `interleave ${mode}`);
  }
  assert.ok(!scopeDiff(sc, { ...sc, tb: 2e-3 }).includes('WAV:SNAP'), 'other settings release it themselves');
}

// --- trigDiff: the meter refuses (-222) a band end that crosses the other (measured 0.21.19). Replaying the
// commands on that rule, every move must end at the target with no refusal. EDGE:LEV never in a band type.
{
  const T0 = useDev.getState().scope.trig;
  const at = (type: TrigType, lvLow: number, lvHigh: number) => ({ ...T0, type, lvLow, lvHigh });
  const replay = (from: { lvLow: number; lvHigh: number }, cmds: string[]) => {
    const band = { low: from.lvLow, high: from.lvHigh };
    for (const c of cmds) {
      const [, end, v] = c.match(/^TRIG:LEV:(LOW|HIGH) (\S+)$/) ?? [];
      if (!end) continue;
      if (end === 'LOW' ? +v > band.high : +v < band.low) assert.fail(`-222: ${c} with band ${band.low}..${band.high} (${cmds.join(' | ')})`);
      band[end === 'LOW' ? 'low' : 'high'] = +v;
    }
    return [band.low, band.high];
  };
  for (const [what, from, to] of [
    ['up past the old high', [0.5, 1], [1.5, 2]], ['down past the old low', [1.5, 2], [0.5, 1]],
    ['widen', [1, 1.5], [0.5, 2]], ['narrow', [0.5, 2], [1, 1.5]], ['high only', [0.5, 1], [0.5, 3]], ['low only', [0.5, 1], [0.8, 1]],
  ] as const) {
    for (const type of ['RUNT', 'SLOP'] as const) {
      const cmds = trigDiff(at(type, ...from), at(type, ...to), true);
      assert.deepEqual(replay({ lvLow: from[0], lvHigh: from[1] }, cmds), [...to], `${type} band ${what}`);
      assert.ok(!cmds.some((c) => c.startsWith('TRIG:EDGE:LEV')), `${type}: no EDGE:LEV for a band`);
    }
  }
  assert.deepEqual(trigDiff(at('RUNT', 0.5, 1), at('RUNT', 0.5, 1), true), [], 'unchanged band sends nothing');
  // The deciding level (firmware docs/SCOPE_TRIGGERS.md): runt + low, runt − high, rise high, fall low.
  assert.deepEqual((['RUNT', 'SLOP'] as const).flatMap((type) => (['POS', 'NEG'] as const).map((slope) => decidesHigh({ type, slope }))), [false, true, true, false]);
  // A type change goes first; Pulse keeps the single level.
  assert.deepEqual(trigDiff(at('EDGE', 0, 0), { ...at('PULS', 0, 0), when: 'LESS', level: 2 }, true), ['TRIG:MODE PULS', 'TRIG:WHEN LESS', 'TRIG:EDGE:LEV 2']);
  // Older firmware: whatever the store says, only the Edge settings go out.
  assert.deepEqual(trigDiff(at('EDGE', 0, 0), { ...at('RUNT', 0.5, 1), when: 'ANY', tUpp: 2e-6, level: 1 }, false), ['TRIG:EDGE:LEV 1']);
}

// --- genDiff: SOUR:FUNC must never be sent while the frequency is over the new shape's limit
{
  const g = useDev.getState().gen;
  assert.deepEqual(genDiff({ ...g, shape: 'SQU', freq: 1e6 }, { ...g, shape: 'SIN', freq: 343_999 }, G('ZT703S')), ['SOUR:FREQ 343999', 'SOUR:FUNC SINusoid']);
  assert.deepEqual(genDiff({ ...g, shape: 'SIN', freq: 1e3 }, { ...g, shape: 'SQU', freq: 5e5 }, G('ZT703S')), ['SOUR:FUNC SQUare', 'SOUR:FREQ 500000']);
  // ZT706S: lower amplitude before the shape/frequency change, higher after; no DAC level commands.
  assert.deepEqual(genDiff({ ...g, amp: 5, freq: 1e3 }, { ...g, amp: 3, freq: 8e6 }, G('ZT706S')), ['SOUR:VOLT 3.0', 'SOUR:FREQ 8000000']);
  assert.deepEqual(genDiff({ ...g, amp: 3, freq: 8e6 }, { ...g, amp: 5, freq: 1e3 }, G('ZT706S')), ['SOUR:FREQ 1000', 'SOUR:VOLT 5.0']);
  assert.deepEqual(genDiff(g, { ...g, low: 100, out: true }, G('ZT706S')), ['OUTP ON']);
  assert.deepEqual(genDiff(g, { ...g, low: 100, out: true }, G('ZT703S')), ['SOUR:LEV:LOW 100', 'OUTP ON']);
}

// --- AWG tables: the meter's CSV rules, presets spanning the code range, trace resampling, the block payload
{
  const z3 = MODELS.ZT703S.arb!, z6 = MODELS.ZT706S.arb!;
  const csv = '\uFEFFcode\r\n# ramp\r\n500\r\n\r\n1000\r\n1500\r\n2000\r\n';
  assert.deepEqual(parseArbCsv(csv, z3), { codes: Uint16Array.from([500, 1000, 1500, 2000]) }, 'docs/AWG.md example, BOM, CRLF, heading, comment');
  assert.match((parseArbCsv('code\n1\n2\n3\n4\n5\n4096\n', z3) as { error: string }).error, /^Line 7: "4096"/);
  assert.match((parseArbCsv('1\n2.5\n', z3) as { error: string }).error, /^Line 2/, 'a fraction is refused');
  assert.match((parseArbCsv('-1\n2\n', z3) as { error: string }).error, /^Line 1/, 'a negative first line is no heading');
  const lines = Array.from({ length: 300 }, (_, i) => i).join('\n');
  assert.match((parseArbCsv(lines, z6) as { error: string }).error, /20 to 255/);
  assert.equal((parseArbCsv(lines, z3) as { codes: Uint16Array }).codes.length, 300);
  for (const p of PRESETS.filter((x) => x.id !== 'dc')) for (const n of [20, 1024]) {
    const c = presetTable(p.id, n, 100, 3000)!;
    assert.deepEqual([c.length, Math.min(...c), Math.max(...c)], [n, 100, 3000], `${p.id} at ${n} spans 100..3000`);
  }
  assert.deepEqual(presetTable('noise', 50, 0, 4095), presetTable('noise', 50, 0, 4095), 'noise is stable');
  assert.deepEqual([...new Set(presetTable('dc', 64, 100, 3000))], [3000], 'DC: the high code throughout');
  const pulse = presetTable('pulse', 1000, 0, 4095)!;
  assert.equal(pulse.filter((c) => c === 4095).length, 100, 'pulse: 10 % duty');
  // Harmonics played 20 periods into the scope: the panel's THD reads √(0.1² + 0.05²) = 11.2 %.
  const harm = presetTable('harm', 1024, 0, 4095)!;
  const played = Float32Array.from({ length: 20 * 1024 }, (_, i) => (harm[i % 1024] / 4095) * 200 - 100);
  near(harmonics({ ch: 0, seq: 1, xinc: 1e-6, xorig: 0, volts: played, scale: { yinc: 1, zero: 0, yref: 128 }, clipped: false }, 20.3 / (played.length * 1e-6)).pct, 100 * Math.hypot(0.1, 0.05), 0.1, 'Harmonics preset THD');
  assert.ok(PRESETS.filter((x) => x.fine).map((x) => x.id).join() === 'burst,chirp,am', 'the 200-point note: Burst, Chirp, AM');
  // Silhouettes alternate top and bottom: at the middle of the heart the top dips to 0, the bottom is its point.
  const h = presetTable('heart', 1024, 0, 4095)!;
  assert.ok(h[0] === h[1] && h[512] === h[0] && h[513] === 0 && h[300] - h[301] > 2000, 'heart: flat outside, top then bottom inside');
  const d = presetTable('duck', 1024, 0, 4095)!;
  assert.ok(d[512] - d[513] > 1500 && Math.abs(d[50] - d[51]) < 100, 'duck: body filled top to bottom, the line into the beak thin');
  const ramp = Float32Array.from({ length: 1000 }, (_, i) => i / 999 - 0.5);
  assert.deepEqual([...fromTrace(ramp, 5, 0, 4000)!], [0, 1000, 2000, 3000, 4000], 'a ramp resamples to a ramp spanning low..high');
  assert.equal(fromTrace(new Float32Array(100).fill(1.2), 10, 0, 4095), null, 'flat trace refused');
  assert.deepEqual([...arbBlock(Uint16Array.from([1, 4095]))], [1, 0, 0xff, 0x0f]);
  assert.deepEqual([...codesOf(arbBlock(Uint16Array.from([10, 59, 2560, 4095])))], [10, 59, 2560, 4095]);
  assert.equal(rateError(6_250_001, z3), null, 'above 6.25 MS/s is the clock\'s call (-222)');
  assert.match(rateError(10_000_001, z3) ?? '', /1 to 10000000/);
  assert.match(rateError(1.5, z3) ?? '', /whole/);
}

// --- AWG: read back as AWG, never sent a frequency, left through the widest shape, restored by Bode
{
  const g = { ...useDev.getState().gen, freq: 2500 };
  const levels = ['Dedicated', '0', '4095', 'FACT'];
  const r = parseGen(['ARB', 'NAN', '50', '1', 'OFF', ...levels, '48000'], g, G('ZT703S'), true);
  assert.equal(r.shape, 'ARB', 'SOUR:FUNC? ARB reads as AWG');
  assert.equal(r.freq, 2500, 'the built-in frequency is kept under AWG (FREQ? is AWG repetition or NAN)');
  assert.equal(r.arbRate, 48000);
  assert.equal(parseGen(['SIN', '1000', '50', '0', 'OFF', ...levels], g, G('ZT703S'), false).arbRate, g.arbRate, 'no AWG query, rate kept');
  // SOUR:FUNC:MODE? (ZT703S 0.24.0): after the levels, before the AWG rate; read only, never sent.
  const g24 = openoscCaps('ZT703S', '0.24.0').gen;
  assert.deepEqual(['LOG', 'BURS', 'CONT', 'NAN'].map((m) => parseGen(['SIN', '1000', '50', '1', 'OFF', ...levels, m, '48000'], g, g24, true).program), ['LOG', 'BURS', 'CONT', 'CONT']);
  assert.equal(parseGen(['SIN', '1000', '50', '1', 'OFF', ...levels, 'LOG', '48000'], g, g24, true).arbRate, 48000, 'the AWG rate still last');
  assert.equal(parseGen(['SIN', '1000', '50', '1', 'OFF', ...levels], { ...g, program: 'LIN' }, G('ZT703S'), false).program, 'LIN', 'no query: kept');
  assert.deepEqual(genDiff(g, { ...g, program: 'LOG' }, g24), [], 'the program is never sent');
  const arb = { ...g, shape: 'ARB' as const };
  assert.deepEqual(genDiff(g, arb, G('ZT703S')), ['SOUR:FUNC ARBitrary']);
  assert.deepEqual(genDiff(arb, { ...arb, freq: 9e5 }, G('ZT703S')), [], 'no SOUR:FREQ while AWG plays');
  assert.deepEqual(genDiff(arb, { ...g, shape: 'SIN', freq: 1e3 }, G('ZT703S')), ['SOUR:FUNC SQUare', 'SOUR:FREQ 1000', 'SOUR:FUNC SINusoid'], 'ZT703S leaves AWG through the square');
  assert.deepEqual(genDiff(arb, { ...g, shape: 'SIN', freq: 1e3 }, G('ZT706S')), ['SOUR:FUNC SINusoid', 'SOUR:FREQ 1000'], 'ZT706S: the sine is the widest');
  assert.deepEqual(genDiff(g, { ...arb, arbRate: 5000, out: true }, G('ZT703S')), ['SOUR:FUNC ARBitrary', 'SOUR:ARB:SRAT 5000', 'OUTP ON'], 'AWG and its rate before the output');
  assert.deepEqual(genRestore({ ...arb, out: true }, G('ZT703S')), ['OUTP ON', 'SOUR:FUNC ARBitrary'], 'Bode puts AWG back, no frequency or rate');
  assert.equal(genRestore(g, G('ZT703S'))[2], 'SOUR:FUNC SINusoid', 'a shape restores as before');
  assert.equal(genRestore({ ...g, shape: 'SQU', freq: 1e6 }, G('ZT703S'))[1], 'SOUR:FREQ 343999', 'the first SOUR:FREQ fits the sweep\'s sine');
  const arbOff = (m: 'ZT702S' | 'ZT703S' | 'ZT706S', fw: string) => openoscCaps(m, fw).why.arb?.text ?? null;
  assert.equal(arbOff('ZT702S', '0.23.20'), SQUARE_ONLY);
  assert.match(arbOff('ZT703S', '0.22.11') ?? '', /0\.22\.12/);
  assert.equal(arbOff('ZT706S', '0.23.20'), null);
  assert.ok(genHalvesScope(G('ZT703S'), { ...arb, out: true }), 'AWG plays through the DAC: scope halved');
}

// --- Bode re-range: one step up on clipping, straight down when tiny, else exactly unchanged ---
{
  const sine = (amp: number) => frame(0, 1000, 1e-5, (t) => amp * Math.sin(2 * Math.PI * 1000 * t));
  const steps = VDIV_MV.map((m) => m / 1000), i1v = steps.indexOf(1);
  assert.deepEqual(rerange([sine(4.5), sine(0.5), sine(2)].map(frameSpan), [1, 1, 1.0000001], [1, 1, 1]), [steps[i1v + 1], steps[i1v - 1], 1.0000001]);
  // A tiny channel lands in one call where one-step walking would end (≥ 1.5 div p-p, or 20 mV/div).
  for (const amp of [0.0001, 0.004, 0.017, 0.051, 0.13, 0.31, 0.7]) {
    let i = i1v;
    while (i > 0 && (2 * amp) / steps[i] < 1.5) i--;
    assert.deepEqual(rerange([sine(amp)].map(frameSpan), [1], [1]), [steps[i]], `${amp} V from 1 V/div`);
  }
  // Under one 8-bit code a signal reads flat: at 5 V/div (0.2 V codes) that is not proof of silence, so
  // the jump goes only where one code would show (0.1 V/div), not on to 20 mV where it could clip.
  const flat = { ...sine(0), scale: { yinc: 0.2, zero: 0, yref: 128 } };
  assert.deepEqual(rerange([flat].map(frameSpan), [5], [1]), [0.1]);
  // Tiny but offset (0.1 V DC): never down into a range its peak would clip, or it steps back up for ever.
  const offset = frame(0, 1000, 1e-5, (t) => 0.1 + 0.01 * Math.sin(2 * Math.PI * 1000 * t));
  assert.deepEqual([rerange([offset].map(frameSpan), [1], [1]), rerange([offset].map(frameSpan), [0.04], [1])], [[0.04], [0.04]]);
}

// --- trigger holdoff: typed values, and the trigger line that names it
{
  const typed: [string, number | null][] = [
    ['25ms', 0.025], ['100 µs', 1e-4], ['99.6us', 1e-4], ['10 s', 10], ['10', 10], ['1.2345678ms', 0.001235], ['0', 0], ['0 s', 0], ['off', 0], [' OFF ', 0],
    ['50us', null], ['99.4us', null], ['11 s', null], ['-1ms', null], ['1ns', null], ['abc', null], ['', null],
  ];
  for (const [text, want] of typed) assert.equal(parseHoldoff(text), want, `holdoff "${text}"`);
  const { trig: tg, ch } = useDev.getState().scope;
  assert.equal(trigText({ ch, trig: { ...tg, hold: 0 } }), '↑ CH1 0 V', 'off: nothing added');
  assert.equal(trigText({ ch, trig: { ...tg, hold: 0.025 } }), '↑ CH1 0 V · holdoff 25 ms');
  assert.equal(trigText({ ch, trig: { ...tg, type: 'VID', hold: 2 } }), 'Video CH1 · holdoff 2 s', 'Video too');
  const amps = [ch[0], { ...ch[1], unit: 'A' as const }] as typeof ch;
  assert.deepEqual([trigText({ ch: amps, trig: { ...tg, src: 2, level: 0.5 } }), trigText({ ch: amps, trig: { ...tg, src: 1, level: 0.5 } })], ['↑ CH2 500 mA', '↑ CH1 500 mV'], 'a level in the source channel\'s unit');
}

// --- Bode restore covers everything the sweep touches on the scope -------------------------
{
  const head = (c: string) => c.split(' ')[0];
  const touched = new Set([...clearHold({ hold: '5' } as Saved), ...sweepScope(true), ...pointCmds(1000, 1e-3), 'CHAN1:SCAL 1', 'CHAN2:SCAL 1'].map(head).filter((h) => !h.startsWith('SOUR') && h !== 'RUN'));
  assert.deepEqual(pointCmds(1000, 1e-3, 1e-3), ['SOUR:FREQ 1000'], 'an unchanged timebase is not sent again');
  const saved = {
    tb: '0.001', hoff: '0', swe: 'NORMal', stat: 'STOP', src: 'CHAN2', d1: '1', d2: '0',
    s1: '0.5', s2: '2', o1: '0.1', o2: '-0.4', p1: '10', p2: '1', c1: 'DC', c2: 'GND', roll: '1', mdep: '2.58048e+5',
    slope: 'NEG', nrej: '1', lev: '1.44375e+0', mode: 'RUNT', pos: '0', int: 'AUTO', hold: '1.23456700000e+0',
  };
  const restore = scopeRestore(saved);
  // ACQ:MDEP? is the planned length: 258 048 sent back would select 512K (measured), so snap it.
  assert.ok(restore.includes('ACQ:MDEP 262144') && restore.includes('ACQ:ROLL ON') && restore.includes('CHAN1:COUP DC') && restore.includes('CHAN2:COUP GND'), restore.join('; '));
  const at = (h: string) => restore.findIndex((c) => c.startsWith(h));
  assert.ok(at('ACQ:MDEP') > at('CHAN1:DISP') && at('ACQ:MDEP') > at('CHAN2:DISP'), 'depth restored after the channels');
  assert.ok(!scopeRestore({ ...saved, c1: '', mdep: 'NAN' }).some((c) => c.startsWith('CHAN1:COUP') || c.startsWith('ACQ:MDEP')), 'unreported coupling/depth skipped');
  assert.ok(sweepScope(true).indexOf('ACQ:MDEP 32768') > sweepScope(true).indexOf('CHAN2:DISP ON'), 'sweep: 32 768 per channel of two = the 64K budget, the smallest');
  // ACQ:MDEP is per enabled channel (firmware RecordBudget::covering): 2 channels on a 64K budget report 32 768.
  const two = (mdep: string) => scopeRestore({ ...saved, d2: '1', mdep }).find((c) => c.startsWith('ACQ:MDEP'));
  assert.deepEqual([two('3.2768e+4'), two('1.26976e+5'), two('2.58048e+5')], ['ACQ:MDEP 32768', 'ACQ:MDEP 131072', 'ACQ:MDEP 262144']);
  for (const h of touched) assert.ok(restore.some((c) => head(c) === h), `restore misses ${h}`);
  assert.ok(restore.includes('TRIG:HOLD 1.234567'), 'the holdoff to the microsecond');
  for (const hold of ['', '0', 'NAN']) assert.ok(![...clearHold({ ...saved, hold }), ...scopeRestore({ ...saved, hold })].some((c) => c.startsWith('TRIG:HOLD')), `holdoff "${hold}": left alone`);
  assert.ok(restore.includes('TRIG:SWE NORM') && restore.includes('TRIG:EDGE:SOUR CHAN2') && restore.at(-1) === 'STOP', restore.join('; '));
  assert.ok(scopeRestore({ ...saved, swe: 'SINGle', stat: 'WAIT' }).at(-1) === 'SING', 'single is restored with SING');
  assert.ok(!scopeRestore({ ...saved, s1: '' }).some((c) => c.startsWith('CHAN1:SCAL')), 'missing value is skipped');
  // The trigger type: Edge before any channel change, the user's type back only after the channels and the
  // level (in Runt/Rise-fall a V/div or offset change clamps the band's other level to the screen).
  const sweep = sweepScope(true), first = (list: string[], re: RegExp) => list.findIndex((c) => re.test(c));
  const last = (list: string[], re: RegExp) => list.findLastIndex((c) => re.test(c));
  assert.ok(first(sweep, /^TRIG:MODE EDGE$/) === 0 && first(sweep, /^CHAN\d:(SCAL|OFFS)/) > 0, `sweep: Edge first (${sweep.join('; ')})`);
  assert.ok(!sweepScope(false).some((c) => c.startsWith('TRIG:MODE')), 'older firmware: no TRIG:MODE');
  assert.ok(sweep.includes('TRIG:EDGE:LEV 0') && sweep.includes('TRIG:EDGE:SLOP POS') && sweep.includes('TRIG:EDGE:NREJ OFF'), 'an edge the AC sine always crosses');
  const lev = first(restore, /^TRIG:EDGE:LEV /), mode = first(restore, /^TRIG:MODE /);
  assert.ok(lev > last(restore, /^CHAN\d:(SCAL|OFFS|PROB)/) && mode > lev, `restore: channels, then level, then type (${restore.join('; ')})`);
  assert.ok(restore.includes('TRIG:EDGE:LEV 1.44375') && restore.includes('TRIG:MODE RUNT') && restore.includes('TRIG:EDGE:SLOP NEG') && restore.includes('TRIG:EDGE:NREJ ON'));
  assert.ok(!scopeRestore({ ...saved, mode: '' }).some((c) => c.startsWith('TRIG:MODE')), 'no type read (older firmware): none restored');
}

// --- unsavedData: the reload/close guard fires exactly when a log or a running sweep would be lost
const s0 = useDev.getInitialState();
for (const [s, want, what] of [
  [s0, false, 'fresh state'],
  [{ ...s0, logging: true }, false, 'logging armed, no rows yet'],
  [{ ...s0, dstats: { ...s0.dstats, n: 1 } }, true, 'DMM recorded readings'],
  [{ ...s0, bode: { ...s0.bode, running: true } }, true, 'Bode sweep running'],
  [{ ...s0, bode: { ...s0.bode, points: [{ f: 1, db: 0, ph: 0 }], zPoints: [{ f: 1, db: 0, ph: 0 }] } }, false, 'finished Bode results: kept (bodeSaved)'],
  [{ ...s0, bodeUnstored: true, bode: { ...s0.bode, zPoints: [{ f: 1, db: 0, ph: 0 }] } }, true, 'a finished result storage could not take'],
  [{ ...s0, bodeUnstored: true }, false, 'storing failed, no result shown'],
] as const) {
  assert.equal(unsavedData(s), want, `unsavedData: ${what}`);
}

// --- Recording: chunked columns, one NaN entry per gap, `gen` moves on clear and load ------------
{
  const r = new Recording();
  for (let i = 0; i < 1500; i++) r.push(1000 + i, i % 7);
  assert.equal(r.gap(2500), true, 'a gap after a value');
  assert.equal(r.gap(2501), false, 'never two gaps in a row');
  r.push(2400, 5); // the clock stepped back
  assert.deepEqual([r.length, r.valid, r.chunks.length], [1502, 1501, 2], 'across a chunk boundary');
  assert.ok(Number.isNaN(r.v(1500)) && r.t(1500) === 2500 && r.v(1499) === 1499 % 7, 'the gap is one entry, no repeated value');
  assert.equal(r.t(1501), 2500, 'a timestamp never goes back');
  const g = r.gen;
  const copy = new Recording();
  copy.load([r.chunk(0), r.chunk(1)]);
  assert.deepEqual([copy.length, copy.valid, copy.t(1501), copy.v(1023), copy.v(1024)], [r.length, r.valid, 2500, 1023 % 7, 1024 % 7], 'chunk export → load round trip');
  assert.ok(Number.isNaN(copy.v(1500)) && copy.gen !== 0, 'load keeps gaps and moves gen');
  assert.equal(r.chunk(1).t.length, 1502 - 1024, 'the tail is saved at its length');
  r.clear();
  assert.deepEqual([r.length, r.valid, r.chunks.length, r.gen !== g], [0, 0, 0, true], 'clear empties and moves gen');
  assert.equal(REC_MAX, 1_800_000);
}

// --- CSV parts: header once, one row per reading, no row for a break, the first four columns as before, then the
// session and the lap within it --------
{
  const r = new Recording();
  r.beginSession(0);
  r.startLap(); r.push(0, 1.5); r.push(1, 1.25); r.gap(2);
  r.startLap(); r.push(3, 2);
  const csv = r.csvParts('DC Voltage', 'V').join('');
  assert.equal(csv, 'time,function,value,unit,session,lap\n1970-01-01T00:00:00.000Z,DC Voltage,1.5,V,1,1\n1970-01-01T00:00:01.000Z,DC Voltage,1.25,V,1,1\n1970-01-01T00:00:03.000Z,DC Voltage,2,V,1,2\n');
}

// --- flushPlan: what a flush writes; a wrong plan corrupts the saved copy silently ---------------
{
  const plan = (saved: { gen: number; length: number }, gen: number, length: number, valid = length) => flushPlan(saved, { gen, length, valid });
  for (const [got, want, what] of [
    [plan({ gen: 1, length: 0 }, 1, 10), { clear: false, from: 0 }, 'first flush'],
    [plan({ gen: 1, length: 10 }, 1, 20), { clear: false, from: 0 }, 'append within the tail rewrites it'],
    [plan({ gen: 1, length: 1000 }, 1, 1030), { clear: false, from: 0 }, 'a tail sealed since the last flush is written once more'],
    [plan({ gen: 1, length: 1024 }, 1, 1030), { clear: false, from: 1 }, 'a chunk saved full is not rewritten'],
    [plan({ gen: 1, length: 3000 }, 2, 5), { clear: true, from: 0 }, 'clear then refill: old chunks must not survive'],
    [plan({ gen: 1, length: 3000 }, 2, 0, 0), { clear: true, from: null }, 'empty recording clears storage'],
    [plan({ gen: 1, length: 3000 }, 1, 3, 0), { clear: true, from: null }, 'no valid reading counts as empty'],
    [plan({ gen: 2, length: 0 }, 2, 0, 0), null, 'nothing saved, nothing recorded'],
    [plan({ gen: 1, length: 30 }, 1, 30), null, 'nothing changed'],
    [plan({ gen: 7, length: 1502 }, 7, 1502), null, 'just loaded'],
  ] as const) {
    assert.deepEqual(got, want, `flushPlan: ${what}`);
  }
}

// --- decimate: each column's real min and max at their own times; a gap breaks the line ----------
{
  const rec = (vals: number[], dt = 1) => { const r = new Recording(); vals.forEach((v, i) => (Number.isNaN(v) ? r.gap(i * dt) : r.push(i * dt, v))); return r; };
  const pairs = (d: { t: number[]; v: (number | null)[] }) => d.t.map((t, i) => [t, d.v[i]]);
  assert.deepEqual(pairs(decimate(rec([1, 2, 3, 4, 5]), 0, 10, 1200)), [[0, 1], [1, 2], [2, 3], [3, 4], [4, 5]], 'sparse columns are the readings as they are');
  assert.deepEqual(pairs(decimate(rec([1, 2, NaN, 3]), 0, 10, 1200)), [[0, 1], [1, 2], [2, 2], [2, null], [3, 3]], 'a gap: the held value to its time, then a break');
  const spike = Array.from({ length: 10000 }, (_, i) => (i === 5000 ? 9 : i === 7000 ? -4 : 1));
  const wide = decimate(rec(spike), 0, 10000, 10);
  assert.ok(wide.t.length <= 20 && wide.v.includes(9) && wide.v.includes(-4), 'a spike survives a wide column');
  assert.equal(wide.t[wide.v.indexOf(9)], 5000, 'at its own time');
  const desc = decimate(rec([5, 9, 1, 3]), 0, 4, 1);
  assert.deepEqual(pairs(desc), [[1, 9], [2, 1]], 'min and max in time order');
  const gapWide = decimate(rec([...Array(500).fill(1), NaN, ...Array(499).fill(2)]), 0, 1000, 1);
  assert.deepEqual(pairs(gapWide), [[0, 1], [500, 1], [500, null], [999, 2]], 'a gap inside a wide column breaks it');
  assert.deepEqual(decimate(rec([1, 2, 3, 4, 5, 6]), 2.5, 4.5, 1200).t, [2, 3, 4], 'the reading held into the window is included');
  assert.deepEqual(decimate(new Recording(), 0, 10).t, [], 'empty');
  assert.deepEqual(decimate(rec([1, NaN, 2, NaN, 3, NaN, 4]), 0, 6, 1200).gaps, [1, 3, 5], 'a marker per gap in sparse columns');
  assert.deepEqual(decimate(rec([...Array(300).fill(1), NaN, 1, NaN, ...Array(300).fill(1)]), 0, 600, 2).gaps, [300], 'one marker per wide column, at its first gap');

  // The block-summary path equals a plain per-column scan, gaps and ties included.
  const columnPoints = (r: Recording, idx: number[]) => {
    const vals = idx.filter((i) => !Number.isNaN(r.v(i))), gaps = idx.filter((i) => Number.isNaN(r.v(i)));
    const pts: [number, number | null][] = [];
    if (vals.length) {
      const lo = vals.reduce((a, i) => (r.v(i) < r.v(a) ? i : a)), hi = vals.reduce((a, i) => (r.v(i) >= r.v(a) ? i : a));
      pts.push([r.t(lo), r.v(lo)]);
      if (hi !== lo) pts.push([r.t(hi), r.v(hi)]);
      if (r.t(hi) < r.t(lo)) pts.reverse();
    }
    for (const g of new Set([gaps[0], gaps.at(-1)].filter((g) => g !== undefined))) {
      if (g > 0 && !Number.isNaN(r.v(g - 1))) pts.push([r.t(g), r.v(g - 1)]);
      pts.push([r.t(g), null]);
    }
    return pts.sort((p, q) => p[0] - q[0]);
  };
  const naive = (r: Recording, x0: number, x1: number, cols: number) => {
    const w = x1 > x0 ? (x1 - x0) / cols : 1, byCol = new Map<number, number[]>();
    let i0 = 0;
    while (i0 + 1 < r.length && r.t(i0 + 1) <= x0) i0++;
    for (let i = i0; i < r.length && r.t(i) <= x1; i++) {
      const c = Math.floor((r.t(i) - x0) / w);
      if (!byCol.has(c)) byCol.set(c, []);
      byCol.get(c)!.push(i);
    }
    return [...byCol.values()].flatMap((idx) => columnPoints(r, idx));
  };
  let seed = 7;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  const r = new Recording();
  for (let i = 0; i < 200_000; i++) (rnd() < 0.001 ? r.gap(i / 3) : r.push(i / 3, Math.round(rnd() * 50) / 10));
  for (const [x0, x1, cols] of [[0, r.t(r.length - 1), 1200], [100, 5000, 300], [-50, 70_000, 7], [20_000, 20_010, 1200], [1234.5, 60_000, 1200]]) {
    assert.deepEqual(pairs(decimate(r, x0, x1, cols)), naive(r, x0, x1, cols), `summary path = plain scan for [${x0}, ${x1}] / ${cols}`);
  }
}

// --- decimate cost: a week at the limit reads block summaries, not every reading. Counted, not timed: on GitHub's machine,
// busy with the other suites, the time against a plain scan's came out anywhere (4.3 % of the readings; all without the summaries).
{
  const r = new Recording();
  for (let i = 0; i < REC_MAX; i++) (i % 9000 === 0 ? r.gap(i / 3) : r.push(i / 3, Math.sin(i / 1e4)));
  const x1 = r.t(r.length - 1);
  let reads = 0;
  const counted = (a: Float64Array) => new Proxy(a, { get: (o, k) => { if (/^\d+$/.test(String(k))) reads++; return Reflect.get(o, k); } });
  r.chunks = r.chunks.map((c) => ({ ...c, t: counted(c.t), v: counted(c.v) }));
  decimate(r, 0, x1, 1200);
  const share = reads / (2 * REC_MAX); // a time and a value each
  assert.ok(share > 0 && share < 0.1, `decimate read ${(100 * share).toFixed(1)} % of the recording`);
}

// --- dmmLimits: what the meter can read, so a typed trigger or chart value it never shows is refused.
// Sources: firmware TypeK, DiodeScale, the display counts; the top range from the meter ---
for (const [args, want] of [
  [['VDC', 1000, 25000, null, false, false], [-1000, 1000]],
  [['VAC', 750, 25000, null, false, false], [0, 750]],
  [['MADC', 0.25, 25000, null, false, false], [-0.25, 0.25]],
  [['RES', 250e6, 25000, null, false, false], [0, 250e6]],
  [['RES', null, 25000, null, false, false], [0, Infinity]], // a recorded function: top range not known
  [['CONT', null, 25000, null, false, false], [0, 250]],
  [['CONT', null, 66000, null, false, false], [0, 660]],
  [['DIOD', null, 25000, null, false, false], [0, 3.3]],
  [['TEMP', null, 25000, null, false, false], [-270, 1372]],
  [['TEMP', null, 25000, null, true, false], [-454, 2501.6]],
  [['TEMP', null, 25000, 'J', false, false], [-210, 1200]],
  [['TEMP', null, 25000, 'B', false, false], [250, 1820]],
  [['VAC', 750, 25000, null, false, true], [-750, 750]], // REL: a difference either way
  [['TEMP', null, 25000, null, false, true], [-1642, 1642]],
] as const) {
  const got = dmmLimits(...(args as unknown as Parameters<typeof dmmLimits>));
  assert.ok(Math.abs(got[0] - want[0]) < 1e-9 || got[0] === want[0], `dmmLimits(${args}) lo ${got[0]}`);
  assert.ok(Math.abs(got[1] - want[1]) < 1e-9 || got[1] === want[1], `dmmLimits(${args}) hi ${got[1]}`);
}

// --- decoder setup (DEC:*, decode_settings.cpp): every protocol on every firmware with setup, the settings each
// uses, the values the meter refuses, and the commands an edit sends ---
{
  const ids = (fw: string) => decProtocols(openoscCaps('ZT703S', fw).decoder).map((p) => p.id);
  const ALL = ['UART', 'I2C', 'SPI', 'LIN', 'CAN', 'RS232', 'RS485', 'DMX512', 'ONEWIRE', 'MODBUS', 'WS2812', 'IR', 'MDIO', 'MAVLINK', 'SBUS', 'CRSF', 'DSHOT', 'DCF77', 'SDI12', 'SMBUS', 'SWD', 'CJTAG', 'I3C'];
  assert.deepEqual([ids('0.22.20'), ids('0.23.19'), ids('0.24.3')], [ALL, ALL, ALL], 'the same 23 on any firmware with setup: a missing one is refused');
  assert.deepEqual(ids('0.22.5'), [], 'none before setup (0.22.12)');
  assert.ok(!DEC_PROTOCOLS.some((p) => p.id === 'CANFD'), 'CAN is one entry (CANFD is an alias)');
  // ZT702S: every source but CH1 stays listed, disabled with the reason (the meter refuses it, -221).
  const open = (k: 'rs485Src' | 'canSrc', m: 'ZT702S' | 'ZT703S') => decOptions(DEC_FIELDS[k] as never, m === 'ZT702S' ? ONE_INPUT : undefined).filter((o) => !o.disabled).map((o) => o.id);
  assert.deepEqual([open('rs485Src', 'ZT702S'), open('canSrc', 'ZT702S'), open('canSrc', 'ZT703S').length], [['CHAN1'], ['CHAN1'], 3]);
  assert.equal(decOptions(DEC_FIELDS.canSrc as never, ONE_INPUT).find((o) => o.id === 'DIFF')?.title, ONE_INPUT);
  for (const p of DEC_PROTOCOLS) {
    const read = decReadFields(p);
    assert.equal(new Set(read).size, read.length, `${p.id}: each setting once`);
    assert.ok(read.every((k) => k in DEC_FIELDS), `${p.id}: only settings that exist`);
  }
  const v = { ...DEC_DEFAULTS };
  assert.deepEqual(decFields('UART', v), ['src', 'baud', 'bits', 'par', 'stop', 'order', 'pol', 'thr1', 'hystMode'], 'UART: its framing, its source\'s threshold');
  assert.deepEqual(decFields('RS232', v).filter((k) => k.startsWith('thr')), [], 'RS-232: its own threshold, none per channel');
  assert.deepEqual(decFields('RS485', v).slice(0, 3), ['rs485Src', 'rs485Pol', 'rs485Thr'], 'RS-485 differential: CH1 − CH2 threshold');
  assert.ok(decFields('RS485', { ...v, rs485Src: 'CHAN2' }).includes('thr2') && !decFields('RS485', { ...v, rs485Src: 'CHAN2' }).includes('rs485Thr'), 'RS-485 receiver on CH2: CH2 threshold');
  assert.deepEqual(decFields('SPI', { ...v, spiWord: 'MAN', hystMode: 'MAN' }).filter((k) => /spiP|thr|hyst/.test(k)), ['spiPoint', 'thr1', 'thr2', 'hystMode', 'hyst'], 'SPI point mode, manual hysteresis');
  assert.deepEqual(decFields('OFF', v), [], 'off: no settings');
  for (const [k, val, ok] of [
    ['baud', 49, false], ['baud', 20_000_001, false], ['baud', 50, true], ['baud', 20_000_000, true], ['baud', 9600.5, false],
    ['thr1', 1.6504, false], ['thr1', 1.65, true], ['thr1', -400, true], ['thr1', 400.001, false], ['rs232Thr', 26, false],
    ['spiPause', 10e-6, true], ['spiPause', 1.5e-9, false], ['canSamp', 87.5, true], ['canSamp', 87.55, false],
    ['fdRate', 250_000, false], ['fdRate', 500_000, true], ['canRate', 1_000_000, true], ['canRate', 2_000_000, false],
  ] as const) {
    assert.equal(decRefusal(k, val, v) === null, ok, `${k} ${val} ${ok ? 'accepted' : 'refused'}`);
  }
  assert.equal(decRefusal('canRate', 1_000_000, { ...v, fdRate: 800_000 })?.includes('FD data rate'), true, 'nominal above the data rate refused');
  assert.deepEqual([decArg('spiPause', 10e-6), decArg('thr1', 1.65), decArg('canSamp', 75), decArg('baud', 9600), decArg('par', 'ODD')], ['10000NS', '1.650', '75.0', '9600', 'ODD']);
  assert.deepEqual([decValue('src', 'CHAN2'), decValue('par', 'spac'), decValue('thr1', '-1.650'), decValue('baud', 'NAN'), decValue('par', 'X')], ['CHAN2', 'SPAC', -1.65, undefined, undefined]);
  const uart = { prot: 'UART', ...DEC_DEFAULTS }, i2c = { ...uart, prot: 'I2C', baud: 9600 };
  assert.deepEqual(decDiff(uart, i2c), ['DEC:PROT I2C'], 'UART → I2C: the protocol, no UART setting');
  assert.deepEqual(decDiff(uart, { ...uart, baud: 9600, thr1: 3.3 }), ['DEC:UART:BAUD 9600', 'DEC:THR:CHAN1 3.300'], 'settings in force');
  assert.deepEqual(decDiff(uart, { ...uart, prot: 'OFF' }), ['DEC:PROT OFF'], 'Off');
  assert.deepEqual(decDiff(uart, { ...uart }), [], 'unchanged: nothing');
  assert.ok(!decDiff({ ...uart, prot: 'OFF' }, { ...uart, prot: 'CAN' }).some((c) => c.includes('CANFD')), 'CAN is sent as CAN');
  // IR names RC-5/RC-6 from 0.23.20 (older firmware decodes NEC only and refuses nothing).
  const irLabel = (fw: string) => decProtocols(openoscCaps('ZT703S', fw).decoder).find((p) => p.id === 'IR')?.label;
  assert.deepEqual([irLabel('0.23.19'), irLabel('0.23.20')], ['IR (NEC)', 'IR (NEC, RC-5, RC-6)']);
  assert.deepEqual([decFields('MAVLINK', v), decFields('SBUS', v), decFields('CRSF', v), decFields('DSHOT', v)], [
    ['src', 'baud', 'pol', 'thr1', 'hystMode'], ['src', 'sbusPol', 'thr1', 'hystMode'], ['src', 'pol', 'thr1', 'hystMode'], ['src', 'dshotMode', 'thr1', 'hystMode'],
  ], 'shared UART settings where used, own SBUS polarity and DShot mode; no CRSF baud without FW.crsfBaud');
  assert.deepEqual([decFields('CRSF', v, true), decReadFields(decProtocol('CRSF')!).includes('crsfBaud'), decReadFields(decProtocol('CRSF', true)!).includes('crsfBaud')],
    [['src', 'crsfBaud', 'pol', 'thr1', 'hystMode'], false, true], 'CRSF baud only where the meter has it: shown, sent and read');
  const crsf = { ...uart, prot: 'CRSF' };
  assert.deepEqual([decDiff(crsf, { ...crsf, crsfBaud: 416_666 }, true), decDiff(crsf, { ...crsf, crsfBaud: 416_666 })], [['DEC:CRSF:BAUD 416666'], []], 'CRSF baud sent as typed (the meter rounds), never on older firmware');
  assert.deepEqual([decRefusal('crsfBaud', 49_999, v) !== null, decRefusal('crsfBaud', 416_666, v), decRefusal('crsfBaud', 6_000_001, v) !== null], [true, null, true], 'CRSF baud: range only');
  assert.equal(decDiff(crsf, { ...crsf, crsfBaud: 1_000_000 }, true).some((c) => c.includes('UART:BAUD')), false, "CRSF's baud leaves UART's alone");
  // 0.23.22 / 0.23.30 / 0.24.2 protocols: their own settings and the lines they use.
  assert.deepEqual([decFields('DCF77', v), decFields('SDI12', v), decFields('SMBUS', v), decFields('SWD', v), decFields('CJTAG', v), decFields('I3C', v)], [
    ['src', 'dcfPol', 'dcfMode', 'thr1', 'hystMode'], ['src', 'sdiPol', 'thr1', 'hystMode'], ['i2cSda', 'smbPec', 'thr1', 'thr2', 'hystMode'],
    ['src', 'swdTurn', 'swdData', 'thr1', 'thr2', 'hystMode'], ['src', 'thr1', 'thr2', 'hystMode'], ['i2cSda', 'thr1', 'thr2', 'hystMode'],
  ]);
  assert.deepEqual([decProtocol('SWD')!.labels?.src, decProtocol('CJTAG')!.labels?.src], ['SWCLK', 'TCKC']);
  const swd = { ...uart, prot: 'SWD' }, dcf = { ...uart, prot: 'DCF77' };
  assert.deepEqual([decDiff(swd, { ...swd, swdTurn: '2' }), decDiff(dcf, { ...dcf, dcfMode: 'AM' }), decDiff({ ...uart, prot: 'CJTAG' }, { ...uart, prot: 'CJTAG', src: 'CHAN2' }), decDiff({ ...uart, prot: 'SMBUS' }, { ...uart, prot: 'SMBUS', smbPec: 'ON' })],
    [['DEC:SWD:TURN 2'], ['DEC:DCF77:MODE AM'], ['DEC:UART:SOUR CHAN2'], ['DEC:SMB:PEC ON']]);
  assert.deepEqual([decValue('dcfMode', 'BASE'), decValue('smbPec', 'AUTO'), decValue('swdTurn', '3'), decValue('sdiPol', 'INV')], ['BASE', 'AUTO', '3', 'INV'], 'the meter\'s short keyword replies');
  assert.deepEqual([DEC_DEFAULTS.sdiPol, DEC_DEFAULTS.smbPec, DEC_DEFAULTS.swdTurn, DEC_DEFAULTS.crsfBaud], ['INV', 'AUTO', '1', 420_000], 'firmware defaults (settings.hpp)');
  const sbus = { ...uart, prot: 'SBUS' };
  assert.deepEqual(decDiff(sbus, { ...sbus, sbusPol: 'NORM' }), ['DEC:SBUS:POL NORM'], 'SBUS polarity, UART polarity untouched');
  assert.deepEqual(decDiff({ ...uart, prot: 'DSHOT' }, { ...uart, prot: 'DSHOT', dshotMode: 'BID' }), ['DEC:DSHOT:MODE BID'], 'DShot bidirectional');
  assert.equal(DEC_DEFAULTS.sbusPol, 'INV', 'SBUS idles low by default (inverted UART)');
}

// --- servo tester: width ↔ duty on a 50 Hz square, angle on a span, 20 µs steps ---
{
  assert.deepEqual([servoDuty(1500), servoDuty(1520), servoDuty(1000)], [7.5, 7.6, 5], 'width → duty, 0.1 % steps');
  assert.deepEqual([angleWidth(45, 'std'), angleWidth(90, 'wide'), angleWidth(0, 'std'), angleWidth(180, 'wide')], [1260, 1500, 1000, 2500], '45° standard → 1.26 ms (rounded), 90° wide → 1.5 ms');
  assert.deepEqual([servoWidth({ shape: 'SQU', freq: 50.2, duty: 5 }), servoWidth({ shape: 'SQU', freq: 51, duty: 5 }), servoWidth({ shape: 'SIN', freq: 50, duty: 5 })], [1000, null, null], 'width read back only for a ~50 Hz square');
  assert.deepEqual([widthAngle(1500, 'std'), widthAngle(2400, 'std'), widthAngle(2400, 'wide')], [90, null, 171], 'angle from width, none outside the span');
}

// --- workspaces (the second row): the saved one if the instrument lists it, else its first ---
{
  const list = [{ id: 'live', label: 'Live' }, { id: 'test', label: 'Test' }] as const;
  for (const [saved, want] of [['test', 'test'], ['live', 'live'], [undefined, 'live'], ['decoder', 'live']] as const) {
    assert.equal(shownWorkspace(list, saved), want, `shownWorkspace(${saved})`);
  }
  for (const m of ['dmm', 'scope', 'gen', 'bode'] as const) {
    assert.equal(shownWorkspace(WORKSPACES[m], undefined), WORKSPACES[m][0].id, `${m}: first workspace by default`);
  }
}

// --- prefs: what a reload restores. A value this build doesn't offer (an old build's, a hand edit)
// is dropped, never handed to a view that would draw or sweep with it ---
{
  const good = {
    cursors: 'TV', fftWin: 'BLACK', fftScale: 'LIN', fftSpan: 'FULL', scopeFolds: ['acq', 'ch1'], scopeInterp: 'spline', persist: 65535, trendWin: 600,
    trendY: { key: 'VDC V', lo: -1, hi: 2.5, byTrig: true }, bode: { start: 25, stop: 40_000, custom: true, ppd: 20, count: 50 },
    workspace: { dmm: 'live', scope: 'trace', bode: 'impedance' }, servo: { angle: true, span: 'wide' }, bodeR: 99.2, mathR: 47, mathIn: 1, mathPts: 64, mathAc: true, dmmDb: 'dBV',
  };
  assert.deepEqual(parsePrefs(JSON.stringify(good)), { ...good, scopeFolds: ['ch1', 'acq'] }, 'prefs round trip');
  assert.deepEqual(parsePrefs(JSON.stringify({ fftScale: 'DBU' })), { fftScale: 'DBU' }, 'dBu kept across a reload');
  for (const raw of [null, '', 'not json', '42', 'null', '[]']) {
    assert.deepEqual(parsePrefs(raw), {}, `parsePrefs(${raw})`);
  }
  const bad = {
    cursors: 'X', fftWin: 'KAISER', fftScale: 'dB', fftSpan: 'HALF', scopeFolds: ['persistence'], scopeInterp: 'cubic', persist: 2000, trendWin: 30,
    trendY: { key: 'VDC V', lo: 2, hi: 1 }, servo: { angle: true, span: 'huge' }, bodeR: 0, mathR: 0, mathIn: 2, mathPts: 48, mathAc: 'yes', dmmDb: 'dBW',
  };
  assert.deepEqual(parsePrefs(JSON.stringify(bad)), { scopeFolds: [] }, 'values this build does not offer are dropped');
  assert.deepEqual(parsePrefs('{"trendY":null}'), { trendY: null }, 'a cleared manual Y stays cleared');
  assert.deepEqual(parsePrefs('{"trendY":{"key":"VDC V","lo":0,"hi":1,"byTrig":1}}'), { trendY: { key: 'VDC V', lo: 0, hi: 1 } }, 'a malformed byTrig: a typed range');
  // Workspaces: each instrument's id is kept only if this build lists it for that instrument.
  const ws = { dmm: 'trace', scope: 'trace', gen: 5, bode: null, logic: 'live' };
  assert.deepEqual(parsePrefs(JSON.stringify({ workspace: ws })), { workspace: { scope: 'trace' } }, 'workspace ids per instrument');
  // Test references per function: a good one kept, each bad one dropped alone.
  const refs = {
    RES: { ref: '10k', tol: '1', mode: 'percent' }, CAP: { ref: 5, tol: '1', mode: 'percent' },
    DIOD: { ref: '0.6', tol: '5', mode: 'ppm' }, VDC: { ref: '5', tol: '1', mode: 'percent' },
  };
  assert.deepEqual(parsePrefs(JSON.stringify({ testRefs: refs })), { testRefs: { RES: refs.RES } }, 'test references per function');
  assert.deepEqual(parsePrefs(JSON.stringify({ testRefs: { RES: { ...refs.RES, ref: 'x'.repeat(41) } } })), { testRefs: {} }, 'a reference too long to be typed');
  // A reload restores the references; the batch rows and Sound are never written.
  const stored: Record<string, string> = { 'openosc-panel.prefs': JSON.stringify({ testRefs: { CAP: refs.CAP, RES: refs.RES } }) };
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: { getItem: (k: string) => stored[k] ?? null, setItem: (k: string, v: string) => { stored[k] = v; } } });
  loadPrefs();
  assert.deepEqual(useDev.getState().test.refs, { RES: refs.RES }, 'a reload restores the good references');
  setTestRef('DIOD', { ref: '0.6', tol: '5', mode: 'percent' });
  setSound(true);
  useDev.setState((s) => ({ test: { ...s.test, rows: [{ t: 0, func: 'RES', v: 1, ref: 1, tol: '1%', verdict: 'PASS', dev: 0 }], captured: 1 } }));
  const saved = JSON.parse(stored['openosc-panel.prefs']);
  assert.deepEqual(saved.testRefs, { RES: refs.RES, DIOD: { ref: '0.6', tol: '5', mode: 'percent' } }, 'an edit is saved');
  assert.ok(!/"rows"|"sound"|"captured"/.test(stored['openosc-panel.prefs']), 'rows and Sound are not saved');
  useDev.setState({ test: { refs: {}, rows: [], captured: 0, dropped: 0, sound: false, phase: 'none' } });
  for (const workspace of ['live', ['live'], null]) {
    assert.deepEqual(parsePrefs(JSON.stringify({ workspace })), {}, `workspace ${JSON.stringify(workspace)}`);
  }
  for (const bode of [
    { ...good.bode, start: 0.5 }, // below 1 Hz
    { ...good.bode, stop: 25 }, // Start ≥ Stop
    { ...good.bode, custom: false }, // 25 Hz is no preset Start
    { ...good.bode, ppd: 7 },
    { ...good.bode, count: 1000 },
    { ...good.bode, stop: '40000' },
  ]) {
    assert.equal(parsePrefs(JSON.stringify({ bode })).bode, undefined, `bode ${JSON.stringify(bode)}`);
  }
}

// --- the other panels' view settings (viewPrefs.ts): kept as they change, read back checked, MATH's operation off.
{
  const disk: Record<string, string> = {}, KEY = 'view', fields = { ...ANALYSIS_VIEW, ...PLOT_VIEW };
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: { getItem: (k: string) => disk[k] ?? null, setItem: (k: string, v: string) => { disk[k] = v; } } });
  const page = () => {
    const store = create(() => ({ ...analysisDefaults(), interp: 'sinc' as (typeof INTERPS)[number], persist: 0 as Persist, frameSeq: 0 }));
    return { store, view: keepView(store, KEY, fields) };
  };
  const one = page();
  one.store.setState({ frameSeq: 5 });
  assert.deepEqual(disk, {}, 'nothing written before a setting changes');
  one.store.setState({ cursors: 'TV', measPicks: ['1:vpp', '4:mean', '4:pf'], units: ['V', 'A', 'V', 'V'], math: { ...CH_MATH_OFF, op: 'AVG', a: 2, pts: 64, ac: true, scale: 5 }, mathR: 47, fftWin: 'BLACK', interp: 'linear', persist: 1000 });
  assert.equal(one.view().math.op, 'AVG', 'a connection keeps MATH as it is');
  const { store } = page(), s = store.getState();
  assert.deepEqual([s.cursors, s.units, s.measPicks, s.mathR, s.fftWin, s.interp, s.persist, s.frameSeq], ['TV', ['V', 'A', 'V', 'V'], ['1:vpp', '4:mean', '4:pf'], 47, 'BLACK', 'linear', 1000, 0], 'a reload keeps the view, not the rest');
  assert.deepEqual(s.math, { ...CH_MATH_OFF, a: 2, pts: 64, ac: true }, 'MATH keeps its setup, off');
  disk[KEY] = JSON.stringify({ cursors: 'X', measPicks: ['0:vpp', '5:vpp', '0:nope', '0:pf', 7, '0:vpp'], units: ['V', 'W', 'V', 'V'], math: { a: 9, pts: 3, ac: 1 }, mathR: 0, fftSrc: 4, persist: 2000, frameSeq: 9 });
  const bad = page().store.getState();
  assert.deepEqual([bad.cursors, bad.units, bad.measPicks, bad.mathR, bad.fftSrc, bad.persist, bad.frameSeq], ['OFF', ['V', 'V', 'V', 'V'], ['0:vpp'], analysisDefaults().mathR, 0, 0, 0], 'values this build does not offer are dropped');
  assert.deepEqual(bad.math, CH_MATH_OFF);
  for (const raw of ['not json', 'null', '[]', '7']) { disk[KEY] = raw; assert.equal(page().store.getState().cursors, 'OFF', raw); }
}
// A typed volts/div or time/div on an instrument that has only its steps: the nearest by ratio.
assert.deepEqual([0.3, 0.33, 0.7, 1, 4, 1e-9, 99].map((v) => nearest([0.1, 0.2, 0.5, 1, 2, 5], v)), [0.2, 0.5, 0.5, 1, 5, 0.1, 5]);

// --- themes: a saved choice is trusted only if it names a theme. A token a theme forgets silently
// shows the default dark colour there, and a literal colour in a component ignores every theme ---
{
  for (const [saved, id] of [
    ['dark', 'dark'], ['carbon', 'carbon'], ['datasheet', 'datasheet'], ['frontpanel', 'frontpanel'],
    ['system', 'system'], [null, 'system'], ['', 'system'], ['solarized', 'system'], ['constructor', 'system'],
  ] as const) {
    assert.equal(initialTheme(saved), id, `initialTheme(${saved})`);
  }
  // System follows the OS; an explicit pick ignores it.
  for (const [choice, osDark, id] of [
    ['system', true, 'dark'], ['system', false, 'datasheet'], ['carbon', false, 'carbon'], ['datasheet', true, 'datasheet'],
  ] as const) {
    assert.equal(resolveTheme(choice, osDark), id, `resolveTheme(${choice}, ${osDark})`);
  }
  const src = new URL('../src/', import.meta.url);
  const css = readFileSync(new URL('index.css', src), 'utf8');
  const block = (head: string) => css.split(`\n${head} {`)[1]?.split('\n}')[0] ?? '';
  const tokens = (head: string) => [...block(head).matchAll(/(--(?:color|glow|trig)-[\w-]+):/g)].map((m) => m[1]).sort();
  const base = tokens('@theme static');
  assert.ok(base.includes('--color-plot') && base.includes('--glow-text') && base.includes('--trig-alpha'), `default theme tokens: ${base}`);
  for (const { id } of THEMES.slice(1)) {
    assert.deepEqual(tokens(`[data-theme='${id}']`), base, `theme ${id} defines exactly the default's tokens`);
  }
  // WCAG contrast of text on its background, for pairs that were once unreadable or look alike.
  const lum = (hex: string) => {
    const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
      .map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  const contrast = (a: string, b: string) => {
    const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x);
    return (hi + 0.05) / (lo + 0.05);
  };
  for (const { id } of THEMES) {
    const body = block(id === 'dark' ? '@theme static' : `[data-theme='${id}']`);
    const of = (name: string) => body.match(new RegExp(`--color-${name}: (#[0-9a-f]{6});`))?.[1] ?? assert.fail(`${id}: no #rrggbb --color-${name}`);
    for (const [text, on] of [['on-border', 'border'], ['command', 'panel'], ['muted', 'plot']] as const) {
      const ratio = contrast(of(text), of(on));
      assert.ok(ratio >= 4.5, `${id}: ${text} on ${on} is ${ratio.toFixed(2)}:1`);
    }
    assert.notEqual(of('command'), of('fg'), `${id}: sent console commands stand apart from replies`);
  }
  // bg-black stays allowed: dialog backdrops and the device screenshot are the same in every theme.
  const hues = 'slate|gray|zinc|neutral|stone|red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose';
  const utils = 'text|border(?:-[trblxyse])?|ring|outline|fill|stroke|shadow|accent|caret|decoration|divide|placeholder|from|via|to';
  const literal = new RegExp([
    '#(?:[0-9a-fA-F]{8}|[0-9a-fA-F]{6}|[0-9a-fA-F]{3,4})\\b',
    '\\b(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch|color)\\(',
    `\\b(?:bg|${utils})-(?:(?:${hues})-\\d{2,3}|white)\\b`,
    `\\b(?:${utils})-black\\b`,
    '([\'"`])(?:white|black|red|green|blue|yellow|orange|purple|cyan|magenta|gray|grey|silver)\\1',
  ].join('|'), 'g');
  // Comments are dropped first: an issue number such as #123 reads as a colour.
  const literals = (code: string) => code.replace(/\/\*[\s\S]*?\*\/|(?<![:'"`])\/\/.*/g, '').match(literal) ?? [];
  // Planted violations: a pattern that stops matching would pass the scan below for ever.
  for (const bad of [
    "'#fff'", 'bg-[#07090d]', 'rgba(0,0,0,0.5)', 'hsl(0 0% 50%)', 'oklch(0.7 0.1 200)', 'className="border-white"',
    'border-t-black', 'text-red-500', 'bg-sky-400/20', 'fill="white"', "g.fillStyle = 'red'", "'https://x' + '#fff'",
  ]) {
    assert.ok(literals(bad).length, `caught as a literal colour: ${bad}`);
  }
  for (const fine of [
    '// see issue #123', '{/* #fff */}', 'bg-black/60', 'text-amber bg-amber/10', 'tone="success"', 'colors().ch',
    'color-mix(in srgb, var(--color-ch1) 33%, transparent)',
  ]) {
    assert.deepEqual(literals(fine), [], `not a literal colour: ${fine}`);
  }
  const found = readdirSync(src, { recursive: true, encoding: 'utf8' }).filter((f) => /\.tsx?$/.test(f))
    .flatMap((f) => literals(readFileSync(new URL(f, src), 'utf8')).map((m) => `${f}: ${m}`));
  assert.deepEqual(found, [], 'colours come from the theme tokens (index.css)');
}

// --- Charge: the meter's rule (firmware dmm/charge.hpp): trapezoid between valid readings ≤ 2 s apart ---
{
  const r = new Recording();
  r.push(0, 1); r.push(1, 1); r.push(2, 3);
  near(r.coulombs, 3, 1e-12, 'trapezoid: 1 A·s + 2 A·s');
  r.push(5, 3);
  near(r.coulombs, 3, 1e-12, 'a 3 s step adds nothing');
  r.push(5.5, NaN); r.push(6, 3);
  near(r.coulombs, 3, 1e-12, 'a gap breaks both intervals next to it');
  r.push(7, 3, false);
  near(r.coulombs, 3, 1e-12, 'joins = false (REL / HOLD) adds nothing');
  r.push(8, 1);
  near(r.coulombs, 3, 1e-12, 'a REL / HOLD reading ends the run: the next one starts a new one');
  r.push(9, 1);
  near(r.coulombs, 4, 1e-12, 'and joins the one after it');
  const copy = new Recording();
  copy.load([r.chunk(0)]);
  near(copy.coulombs, 9, 1e-12, 'a restored copy joins every pair, REL / HOLD included (flags are not saved)');
  // Firmware ChargeCounter::observe on the same input (independent review): REL / HOLD unlink both sides.
  const run = (pts: [number, number, boolean?][]) => { const x = new Recording(); for (const [t, v, j] of pts) x.push(t, v, j); return x.coulombs; };
  near(run([[0, 1], [1, 0.2, false], [2, 0.2, false], [3, 1], [4, 1]]), 1, 1e-12, 'REL stretch: only the run after it counts');
  near(run([[0, 2], [1, 2, false], [2, 2]]), 0, 1e-12, 'one HOLD reading breaks both intervals');
  near(run([[10, 1], [5, 1], [6, 1]]), 1, 1e-12, 'a clock step back skips that interval only');
  near(run([[0, 1], [2, 1], [4.0001, 1]]), 2, 1e-12, 'exactly 2 s joins, a hair over does not');
  near(run([[0, -1], [1, 1]]), 0, 1e-12, 'a sign change through zero integrates to the mean');
  r.clear();
  assert.equal(r.coulombs, 0, 'clear resets the charge');
  for (const [ah, text] of [
    [0.0012346, '1 mAh'], [0.0004, '0 mAh'], [-0.0004, '0 mAh'], [0.0005474, '1 mAh'], [-0.0216, '-22 mAh'], [0.5, '500 mAh'],
    [0.9994, '999 mAh'], [0.9996, '1.000 Ah'], [0.0005, '1 mAh'], [-0.0005, '-1 mAh'], [0.9995, '1.000 Ah'], [-0.9995, '-1.000 Ah'], [-1.5, '-1.500 Ah'], [0, '0 mAh'], [12.3456, '12.346 Ah'], [1234.5678, '1234.568 Ah'],
  ] as const) {
    assert.equal(fmtCharge(ah), text, `fmtCharge(${ah})`);
  }
  // dB levels as the spec gives them, 2 decimals; null where no level exists.
  for (const [v, type, ref, text] of [
    [1, 'dBm50', null, '13.01'], [1, 'dBm600', null, '2.22'], [1, 'dBu', null, '2.22'], [1, 'dBV', null, '0.00'],
    [0.1, 'dBV', null, '-20.00'], [0.7071, 'dBrel', 1, '-3.01'], [0.5, 'dBrel', 1, '-6.02'],
  ] as const) {
    assert.equal(dbLevel(v, type, ref)?.toFixed(2), text, `dbLevel(${v}, ${type}, ${ref})`);
  }
  for (const [v, type, ref] of [[0, 'dBV', null], [-0.1, 'dBV', null], [NaN, 'dBV', null], [null, 'dBV', null], [1, 'dBrel', null], [1, 'dBrel', 0]] as const) {
    assert.equal(dbLevel(v, type, ref), null, `no level: dbLevel(${v}, ${type}, ${ref})`);
  }
  // Elapsed (a session) and lap times: whole seconds, days past 24 h; laps in tenths under a minute.
  for (const [s, tenths, text] of [
    [125, false, '2:05'], [5400, false, '1:30:00'], [2 * 86400 + 3 * 3600 + 15 * 60 + 14, false, '2 d 03:15:14'], [0, false, '0:00'],
    [4.2, true, '4.2 s'], [75, true, '1:15'], [911, true, '15:11'], [59.96, true, '1:00'], [-3, false, '0:00'], [86399.6, false, '1 d 00:00:00'],
  ] as const) {
    assert.equal(fmtDuration(s, tenths), text, `fmtDuration(${s}, ${tenths})`);
  }
}

// --- hazard: 60 V DC / 30 V AC rms, or OL on the top V range; never on other functions ---------------
for (const [func, v, over, top, want] of [
  ['VDC', -75, false, false, '60 V DC'], ['VAC', 230, false, false, '30 V AC rms'], ['VDC', 60, false, false, null],
  ['VDC', 12, false, false, null], ['VAC', 24, false, false, null], ['VDC', null, true, true, '60 V DC'],
  ['VAC', null, true, true, '30 V AC rms'], ['VDC', null, true, false, null], ['MVDC', 0.2, false, false, null],
  ['ADC', 100, false, false, null], ['RES', 1e6, false, false, null], ['MVAC', null, true, true, null],
] as const) {
  const got = hazard(func, v, over, top);
  if (want === null) assert.equal(got, null, `hazard(${func}, ${v}, ${over}, ${top})`);
  else assert.ok(got?.includes(want), `hazard(${func}, ${v}, ${over}, ${top}) names ${want}: ${got}`);
}
// The meter's Voltage warning settings (0.23 level): its thresholds and on/off; shows at the threshold and clears
// below 95 % of it, as the meter; OL on the top range warns even with the meter's warning off.
{
  const meter = { on: true, dc: 24, ac: 30 };
  assert.ok(hazard('VDC', 30, false, false, meter)?.includes('24 V DC'), 'a threshold set on the meter');
  assert.ok(hazard('VDC', 24, false, false, meter)?.includes('24 V DC'), 'at the threshold, as the meter');
  assert.equal(hazard('VAC', 230, false, false, { ...meter, on: false }), null, 'warning off on the meter');
  assert.ok(hazard('VAC', null, true, true, { ...meter, on: false })?.includes('30 V AC rms'), 'OL on the top range still warns');
  const at60 = { on: true, dc: 60, ac: 30 };
  assert.equal(hazard('VDC', 58, false, false, at60), null, '58 V does not start the warning');
  assert.ok(hazard('VDC', 58, false, false, at60, true), 'a shown warning holds at 58 V');
  assert.ok(hazard('VDC', -57, false, false, at60, true), '…and at 57 V');
  assert.equal(hazard('VDC', 56.9, false, false, at60, true), null, '…and goes below 57 V');
  assert.equal(hazard('VDC', 59.9, false, false, null, true), null, 'pre-0.23: no hold, 60 V DC fixed');
}

// --- X-Y: CH1 → x over 10 divisions, CH2 → y over 8 (the meter's ui/scope/xy.cpp); 0 V at its offset ----
{
  const W = 1000, H = 800;
  const px = (a: ReturnType<typeof xyAxis>, v: number) => a.at + v * a.perV;
  near(px(xyAxis(1, 0, W, 10), 0), 500, 1e-9, 'xy: 0 V, no offset → centre');
  near(px(xyAxis(1, 0, W, 10), 2), 700, 1e-9, 'xy: CH1 +2 V at 1 V/div → two divisions right');
  near(H - px(xyAxis(1, 0, H, 8), 1), 300, 1e-9, 'xy: CH2 +1 V at 1 V/div → one division up');
  near(px(xyAxis(10, 0, W, 10), 20), 700, 1e-9, 'xy: probe ×10 (10 V/div) scales');
  near(px(xyAxis(1, 1, W, 10), 0), 600, 1e-9, 'xy: +1 div offset puts 0 V one division right');
  const ax = xyAxis(0.5, 0, W, 10), ay = xyAxis(0.5, 0, H, 8);
  const slopes = [-1.3, -0.4, 0.2, 0.9, 1.7].map((v) => (H - px(ay, v) - H / 2) / (px(ax, v) - W / 2));
  assert.ok(slopes.every((k) => Math.abs(k - slopes[0]) < 1e-9) && slopes[0] < 0, 'xy: one sine on both → a line through the centre, rising right (y down on canvas)');

  const f = (ch: 0 | 1, seq: number, n = 4): Frame => ({ ch, seq, xinc: 1, xorig: 0, volts: new Float32Array(n) });
  const a = f(0, 7), b = f(1, 7);
  assert.deepEqual(xyPair([b, a]), [a, b], 'xyPair: same acquisition → [CH1, CH2]');
  assert.equal(xyPair([a, f(1, 8)]), null, 'xyPair: two acquisitions → none');
  assert.equal(xyPair([a]), null, 'xyPair: one channel → none');
  assert.equal(xyPair([a, f(1, 7, 5)]), null, 'xyPair: different lengths → none');
  assert.equal(xyPair([{ ...a, lo: a.volts, hi: a.volts }, b]), null, 'xyPair: PEAK buckets → none');
}

// --- Reference waveforms: the app's own scope CSV back into R1/R2 frames ---------------------------------
{
  const wave = (ch: 0 | 1, n: number, xorig: number, xinc: number, v: (i: number) => number): Frame =>
    ({ ch, seq: 1, xorig, xinc, volts: Float32Array.from({ length: n }, (_, i) => v(i)) });
  const ref = (csv: string) => {
    const r = refsFromCsv(csv);
    if ('error' in r) assert.fail(`refused: ${r.error}`);
    return r.refs;
  };
  const c1 = wave(0, 100, -5e-4, 1e-5, (i) => Math.sin(i / 7)), c2 = wave(1, 100, -5e-4, 1e-5, (i) => 2 * Math.cos(i / 5));
  const [r1, r2] = ref(scopeCsv([c1, c2]));
  assert.ok(r1 && r2 && r1.ch === 0 && r2.ch === 1, 'two-channel export: R1 from CH1_V, R2 from CH2_V');
  near(r1.xorig, -5e-4, 1e-12, 'ref xorig: the first time');
  near(r1.xinc, 1e-5, 1e-11, 'ref xinc: (last − first) / (n − 1)');
  assert.ok(r1.volts.every((v, i) => Math.abs(v - c1.volts[i]) < 1e-4) && r2.volts.every((v, i) => Math.abs(v - c2.volts[i]) < 1e-4), 'ref volts: the columns');
  assert.ok(!r1.lo && !r1.hi, 'short file: samples, no buckets');
  const only2 = ref(scopeCsv([c2]));
  assert.ok(only2[0] === null && only2[1]?.ch === 1, 'CH2-only export: R1 untouched (null), R2 filled');
  // ZT702S (one input): a two-channel file fills R1 only, R2 keeps what it held.
  const caps = useDev.getState().caps;
  for (const [m, skipped] of [['ZT702S', true], ['ZT703S', false]] as const) {
    useDev.setState({ caps: openoscCaps(m, '0.23.31') });
    scopeData.refs = [null, null];
    assert.deepEqual(loadRefCsv(scopeCsv([c1, c2])), { skipped });
    assert.deepEqual(scopeData.refs.map((r) => r?.ch ?? null), skipped ? [0, null] : [0, 1], `${m}: refs loaded`);
  }
  useDev.setState({ caps });
  scopeData.refs = [null, null];

  // A current channel's column names its unit, and the reference keeps it: drawn on a channel of the same type only.
  const mixed = scopeCsv([{ ...c1, unit: 'V' }, { ...c2, unit: 'A' }]), [v1, a2] = ref(mixed), typed = (a: Unit, b: Unit) => [{ unit: a }, { unit: b }];
  assert.equal(mixed.split('\n')[0], 'time_s,CH1_V,CH2_A');
  assert.deepEqual([v1?.unit, a2?.unit], ['V', 'A'], 'round trip of both units');
  assert.deepEqual([refFits(v1!, typed('V', 'A')), refFits(a2!, typed('V', 'A')), refFits(a2!, typed('V', 'V')), refFits(c1, typed('A', 'V'))], [true, true, false, false], 'a reference in the other unit (none: V) is not drawn');

  for (const [csv, what] of [
    ['time_s,CH1_V,CH1_A\n0,1,1\n1,2,2\n', 'one channel twice'],
    ['time_s,CH1_W\n0,1\n1,2\n', 'an unknown unit'],
    ['time,CH1_V\n0,1\n1,2\n', 'foreign header'],
    ['time_s,CH3_V\n0,1\n1,2\n', 'unknown channel column'],
    ['time_s\n0\n1\n', 'no channel column'],
    ['time_s,CH1_V\n0,1\n1,x\n', 'non-numeric cell'],
    ['time_s,CH1_V\n0,1\n1\n', 'short row'],
    ['time_s,CH1_V\n0,1\n', 'one row'],
    ['', 'empty file'],
  ] as const) {
    assert.ok('error' in refsFromCsv(csv), `refused: ${what}`);
  }

  // A full 512K record: every sample kept, a one-sample spike and dip included.
  const N = 524288, spike = 300001, dip = 7;
  const big = wave(0, N, -0.01, 2e-8, (i) => (i === spike ? 5 : i === dip ? -5 : 0.1 * Math.sin(i / 50)));
  const text = scopeCsv([big]), t = performance.now();
  const [b1] = ref(text);
  const ms = performance.now() - t;
  console.log(`refsFromCsv: ${N} rows (${(text.length / 1e6).toFixed(1)} MB) in ${ms.toFixed(0)} ms`);
  assert.ok(b1 && !b1.lo && b1.volts.length === N, '512K rows → 512K samples, no buckets');
  near(b1.xinc, 2e-8, 1e-14, 'sample interval kept');
  assert.deepEqual([b1.volts[spike], b1.volts[dip]], [5, -5], 'a one-sample spike and dip at their samples');
  assert.ok(ms < 1500, `512K rows load in ${ms.toFixed(0)} ms (≤ ~1 s)`);
  // Owner bench 0.39.0: 10 MHz square, 122 880 rows at 5 ns (±307 µs): it must read back as a square, 10 high then
  // 10 low, not min/max buckets wider than half a period.
  const sq = wave(0, 122880, -3.072e-4, 5e-9, (i) => (i % 20 < 10 ? 0.3 : 0));
  const [s1] = ref(scopeCsv([sq])), mid = Math.round(-s1!.xorig / s1!.xinc);
  assert.deepEqual(Array.from(s1!.volts.subarray(mid, mid + 20), (v) => +v.toFixed(2)), Array.from(sq.volts.subarray(mid, mid + 20), (v) => +v.toFixed(2)), '10 MHz square at 5 ns: a period reads back sample for sample');
}

{ // Trace interpolation (the meter's kernels): samples kept, flat stays flat, a 5-points-a-period sine
  // (GitHub #34: 20 MHz at 100 MSa/s) within bounds per mode, narrower kernels where the taps run out.
  const P = 5, n = 60, sine = Float32Array.from({ length: n }, (_, i) => Math.sin((2 * Math.PI * i) / P + 0.3));
  const worst = (mode: (typeof INTERPS)[number]) => {
    let e = 0;
    for (let i = 10; i < n - 10; i++) for (let j = 0; j < 32; j++) e = Math.max(e, Math.abs(interpAt(sine, i, j / 32, mode) - Math.sin((2 * Math.PI * (i + j / 32)) / P + 0.3)));
    return e;
  };
  const err = { linear: worst('linear'), sinc: worst('sinc'), spline: worst('spline') };
  console.log(`interpolation: worst error on 5 points a period ${Object.entries(err).map(([k, v]) => `${k} ${(100 * v).toFixed(1)} %`).join(', ')}`);
  assert.ok(err.sinc < 0.02 && err.spline < 0.08 && err.linear > 0.15, `sine error bounds: ${JSON.stringify(err)}`);
  for (const m of INTERPS) for (let i = 0; i < n - 1; i++) near(interpAt(sine, i, 0, m), sine[i], 1e-6, `${m} keeps sample ${i}`);
  const flat = new Float32Array(20).fill(0.7);
  for (const m of INTERPS) for (let i = 0; i < 19; i++) near(interpAt(flat, i, 0.37, m), 0.7, 1e-6, `${m} flat at ${i}`);
  // Sample 2: too few taps before for Sinc (needs 3), enough for Spline; sample 0 and the last gap: Linear.
  near(interpAt(sine, 2, 0.4, 'sinc'), interpAt(sine, 2, 0.4, 'spline'), 1e-12, 'Sinc narrows to Spline near the start');
  near(interpAt(sine, n - 4, 0.4, 'sinc'), interpAt(sine, n - 4, 0.4, 'spline'), 1e-12, 'Sinc narrows to Spline near the end');
  near(interpAt(sine, 0, 0.4, 'sinc'), interpAt(sine, 0, 0.4, 'linear'), 1e-12, 'first gap: Linear');
  near(interpAt(sine, n - 2, 0.4, 'spline'), interpAt(sine, n - 2, 0.4, 'linear'), 1e-12, 'last gap: Linear');
  assert.notEqual(interpAt(sine, 20, 0.4, 'sinc'), interpAt(sine, 20, 0.4, 'spline'), 'Sinc is not Spline in the middle');
}

{ // WS2812 pixels as the meter's table shows them: LED number in decimal, GRB on the wire → #RRGGBB.
  const ev = (kind: string, id: string, hex: string) => ({ start: 0, kind, id, hex, ascii: '', flags: '', extra: {} });
  assert.deepEqual(ws2812Led(ev('ws2812_led', '000C', 'FF 10 0a')), { led: 12, rgb: '#10FF0A' }, 'G R B → #RRGGBB, LED 0x0C = 12');
  assert.equal(ws2812Led(ev('ws2812_led', '0001', 'FF 10')), null, 'a partial pixel stays raw');
  assert.equal(ws2812Led(ev('uart_data', '', 'FF 10 0A')), null, 'only WS2812 pixels');
  assert.ok(decMatch(ev('ws2812_led', '000C', 'FF 10 0A'), '#10ff0a', false) && decMatch(ev('ws2812_led', '000C', 'FF 10 0A'), 'led 12', false), 'filter by colour and LED');
  assert.equal(sbusChannels(ev('sbus_frame', '', '03E0 00AC 0713')), '992 172 1811', 'SBUS channels in decimal');
  assert.equal(sbusChannels(ev('sbus_fragment', '', '03E0')), null, 'only whole SBUS frames');
  assert.ok(decMatch(ev('sbus_frame', '', '03E0 00AC'), '992', false), 'filter by a decimal channel value');
}

{ // Persistence: the meter's levels and fade (ui/scope/persistence.cpp), clipped spans, fixed memory.
  const s = useDev.getState().scope; // CH1 1 V/div, offset 0: 0 V is row 128, 1 V 32 rows up
  const flat = (v: number, ch: 0 | 1 = 0): Frame => ({ ch, seq: 0, xinc: 1e-3, xorig: 0, volts: new Float32Array(1024).fill(v) });
  const rowOf = (grid: Float32Array, r: number) => grid.subarray(r * PERSIST_COLS, (r + 1) * PERSIST_COLS);
  const hits = (grid: Float32Array) => grid.reduce((n, v) => n + (v ? 1 : 0), 0);
  const p = newPersistence(), g = p.grids[0];
  addRecord(p, [flat(0)], s, 'linear', 0, 1000, 0.2);
  assert.equal(hits(g), PERSIST_COLS, 'a flat line fills one row');
  assert.ok(rowOf(g, 128).every((v) => v === 1), 'at 0 V: row 128, one hit a column');
  addRecord(p, [flat(2)], s, 'linear', 500, 1000, 0.2);
  near(g[128 * PERSIST_COLS + 10], 0.5, 1e-6, 'setting 1 s: halved after 0.5 s running');
  near(g[64 * PERSIST_COLS + 10], 1, 1e-6, 'the new record at full weight (2 V: row 64)');
  addRecord(p, [flat(2)], s, 'linear', 0, 1000, 0.2);
  near(g[128 * PERSIST_COLS + 10], 0.5, 1e-6, 'no running time (stopped): no fade');
  addRecord(p, [flat(2)], s, 'linear', 500, 1000, 0.2);
  assert.equal(g[128 * PERSIST_COLS + 10], 0, 'a trace seen once is gone at the setting');
  assert.equal(p.records, 4, 'four records counted');
  clearPersistence(p);
  assert.ok(hits(g) === 0 && p.records === 0 && p.max[0] === 0, 'clear empties the grid and the count');
  addRecord(p, [flat(0)], s, 'linear', 0, Infinity, 0.2);
  addRecord(p, [flat(2)], s, 'linear', 3.6e6, Infinity, 0.2);
  near(g[128 * PERSIST_COLS + 10], 1, 0, 'Infinite: an hour later, full weight');
  clearPersistence(p);
  addRecord(p, [flat(5)], s, 'linear', 0, Infinity, 0.2);
  assert.equal(hits(g), 0, 'a signal past the top adds nothing (no bar along the edge)');
  const tall: Frame = { ...flat(0), lo: new Float32Array(1024).fill(-1), hi: new Float32Array(1024).fill(9) };
  addRecord(p, [tall], s, 'linear', 0, Infinity, 0.2);
  assert.ok(rowOf(g, 0).every((v) => v === 1) && rowOf(g, 160).every((v) => v === 1) && rowOf(g, 161).every((v) => !v), 'a span past the top is cut at it: rows 0…160 (−1 V)');
  clearPersistence(p);
  const sparse: Frame = { ch: 1, seq: 0, xinc: 1e-3, xorig: 0, volts: Float32Array.of(0, 1, 0), win: { first: 0, end: 3, interval: 1e-3, start: 0, len: 3 } };
  addRecord(p, [sparse], s, 'linear', 0, Infinity, 0.2);
  const g2 = p.grids[1], col = (x: number) => { const r: number[] = []; for (let y = 0; y < PERSIST_ROWS; y++) if (g2[y * PERSIST_COLS + x]) r.push(y); return r; };
  assert.ok(Array.from({ length: 680 }, (_, x) => col(x + 1).length > 0).every(Boolean), 'a 3-sample frame fills the columns between samples');
  assert.ok(col(170).includes(112), 'half way up the joined line at column 170 (0.5 V: row 112)');
  assert.equal(hits(g), 0, 'CH2 hits stay in its own grid');
  const out = new Uint32Array(PERSIST_COLS * PERSIST_ROWS), grid = new Float32Array(PERSIST_COLS * PERSIST_ROWS);
  grid[0] = 1e6; grid[1] = 1; grid[2] = 0.3;
  colourize(grid, 1e6, 0x0000ff, out);
  const alpha = (i: number) => out[i] >>> 24;
  assert.equal(alpha(0), 255, 'the peak opaque');
  assert.ok(alpha(1) >= 48 && alpha(1) < 64, `one hit beside a million still shows (${alpha(1)})`);
  assert.equal(alpha(2), 48, 'a faded cell at the floor');
  assert.ok(out[3] === 0 && (out[0] & 0xffffff) === 0x0000ff, 'empty transparent, the colour kept');
  clearPersistence(p);
  for (let i = 0; i < 200; i++) addRecord(p, [flat((i % 2) * 2)], s, 'linear', 16, 250, 0.2);
  const steady = g[64 * PERSIST_COLS + 10];
  assert.ok(steady > 4 && steady < 8 && p.max[0] === steady, `250 ms at a record every 16 ms: a steady weight (${steady}), neither piling up nor gone`);
}

// --- plot handles: what can be dragged, where its tag sits, and the patch for a drag --------
{
  const base = useDev.getState().scope;
  type Sc = typeof base;
  const ch = (p: Partial<Sc['ch'][0]> = {}) => ({ on: true, coup: 'DC' as const, unit: 'V' as const, probe: 1, vdivMv: 1000, offsetDiv: 0, shiftDiv: 0, ...p });
  const sc = (c0 = {}, c1 = {}, trig: Partial<Sc['trig']> = {}): Sc => ({
    ...base, ch: [ch(c0), ch({ on: false, ...c1 })],
    trig: { ...base.trig, type: 'EDGE', src: 1, slope: 'POS', level: 0, pos: 50, lvLow: -1, lvHigh: 1, ...trig },
  });
  const ids = (s: Sc, zoomed = false, xy = false) => plotHandles(s, zoomed, xy).map((h) => h.id);
  const at = (s: Sc, id: string) => plotHandles(s, false, false).find((h) => h.id === id)!.at;

  // Stacking order: later is on top (level over position, CH2 over CH1).
  assert.deepEqual(ids(sc()), ['pos', 'ch0', 'level']);
  assert.deepEqual(ids(sc({}, { on: true })), ['pos', 'ch0', 'ch1', 'level']);
  assert.deepEqual(ids(sc({}, {}, { type: 'RUNT' })), ['pos', 'ch0', 'lvHigh', 'lvLow']);
  assert.deepEqual(ids(sc({}, {}, { type: 'VID' })), ['pos', 'ch0'], 'video: no level');
  assert.deepEqual(ids(sc({}, {}, { src: 2 })), ['pos', 'ch0'], 'source channel off: no level');
  assert.deepEqual(ids(sc({ on: false }, { on: true })), ['pos', 'ch1'], 'channel off: no zero tag');
  assert.deepEqual(ids(sc(), true), [], 'zoomed: none');
  assert.deepEqual(ids(sc(), false, true), [], 'X-Y: none');

  near(plotHandles(sc({}, {}, { type: 'RUNT', lvLow: -1, lvHigh: 3 }), false, false).at(-1)!.mid!, 0.375, 1e-9, 'band: the two grab areas meet halfway');
  near(at(sc(), 'pos'), 0.5, 1e-9, 'position at 50 %');
  near(at(sc({ offsetDiv: 1 }), 'ch0'), 0.375, 1e-9, 'zero tag one division up');
  near(at(sc({ offsetDiv: 1 }, {}, { level: 1 }), 'level'), 0.25, 1e-9, 'level tag two divisions up');
  near(at(sc({}, {}, { level: 100 }), 'level'), 0, 0, 'off screen: clamped with its tag');

  const level = (s: Sc, dy: number, from = s.trig.level) => dragPatch(s, 'level', from, 0, dy).trig!.level;
  near(level(sc(), -1 / 8), 1, 1e-9, 'one division up at 1 V/div');
  near(level(sc(), -2), 4, 1e-9, 'stops at the top of the screen');
  near(level(sc({ offsetDiv: 1.5, shiftDiv: 0.5 }), -2), 3, 1e-9, 'limit follows the analog offset, not the meter view shift');
  near(level(sc({ offsetDiv: 1.5, shiftDiv: 0.5 }), 2), -5, 1e-9, 'lower limit likewise');
  near(level(sc(), -0.0063), 0.04, 1e-9, 'snapped to the slider step');

  const offs = (s: Sc, dy: number) => dragPatch(s, 'ch0', s.ch[0].offsetDiv, 0, dy).ch![0].offsetDiv;
  near(offs(sc(), -1 / 8), 1, 1e-9, 'channel one division up');
  near(offs(sc(), -0.0101), 0.1, 1e-9, 'channel snapped to 0.05 div');
  near(offs(sc({ shiftDiv: 0.5 }), -2), 4.5, 1e-9, 'channel limit moves with the view shift');
  near(offs(sc({ shiftDiv: 0.5 }), 2), -3.5, 1e-9, 'lower channel limit');

  const pos = (dx: number, from = 50) => dragPatch(sc(), 'pos', from, dx, 0).trig!.pos;
  near(pos(-0.1), 40, 0, 'one division left');
  near(pos(0.0033), 50.5, 0, 'snapped to 0.5 %');
  near(pos(-2), 0, 0, 'left limit');
  near(pos(2), 100, 0, 'right limit');

  const band = sc({}, {}, { type: 'RUNT' });
  near(dragPatch(band, 'lvLow', -1, 0, -1).trig!.lvLow, 1 - 1 / 25, 1e-9, 'low stays below high');
  near(dragPatch(band, 'lvHigh', 1, 0, 1).trig!.lvHigh, -1 + 1 / 25, 1e-9, 'high stays above low');

  // Changed from the meter or the keys after the press: the patch must not undo it.
  const later = sc({}, { on: true, coup: 'AC' }, { slope: 'NEG', level: 0.5 });
  assert.equal(dragPatch(later, 'ch0', 0, 0, -1 / 8).ch![1].coup, 'AC');
  assert.equal(dragPatch(later, 'pos', 50, 0.1, 0).trig!.slope, 'NEG');
  near(dragPatch(later, 'level', 0, 0, -1 / 8).trig!.level, 1, 1e-9, 'from the press value, not the current one');
}

// --- Saved settings against the connected device: hidden or capped where shown, the saved copy keeps them -------
{
  const one = openoscCaps('ZT702S', '0.23.31'), two = openoscCaps('ZT703S', '0.23.31');
  const saved = parsePrefs(JSON.stringify({ scopeMeas: ['0:freq', '1:vpp', '2:rms'] })).scopeMeas!;
  assert.deepEqual(shownMeasPicks(one, saved), ['0:freq'], 'one input: the CH2 and MATH picks are not shown');
  const ticked = toggleMeasPick(one, saved, '0:amp');
  assert.deepEqual(ticked, ['0:freq', '0:amp', '1:vpp', '2:rms'], 'a tick on one input keeps the hidden picks saved');
  assert.deepEqual(shownMeasPicks(two, ticked), ticked, 'and a two-input device shows them again');
  assert.deepEqual(toggleMeasPick(one, saved, '0:freq'), ['1:vpp', '2:rms'], 'unticking a shown pick leaves the hidden ones');
  const full = ['0:freq', '0:amp', '0:vpp', '0:duty', '0:rms', '0:mean', '0:max'] as const;
  assert.ok(full.length < MEAS_MAX && full.every((p) => MEAS_PICKS.includes(p)), 'fixture: one short of MEAS_MAX on CH1');
  assert.deepEqual(toggleMeasPick(one, [...full.slice(1), '1:vpp', '2:rms'], '0:min'), [...full.slice(1), '0:min', '1:vpp'].sort((a, b) => MEAS_PICKS.indexOf(a) - MEAS_PICKS.indexOf(b)), 'hidden picks fill the room left under MEAS_MAX');
  assert.deepEqual(toggleMeasPick(one, [...full, '1:vpp', '2:rms'], '0:min'), [...full, '0:min'].sort((a, b) => MEAS_PICKS.indexOf(a) - MEAS_PICKS.indexOf(b)), 'and give way to new ones at MEAS_MAX');
  const xySteps = timebaseSteps(two, true); // the meter's knob read back 200 ms under X-Y: a step down is 100 ms
  assert.deepEqual([stepAt(xySteps, 0.2), xySteps[stepAt(xySteps, 0.2) - 1], stepAt(xySteps, 1e-3)], [xySteps.length, 0.1, xySteps.indexOf(1e-3)], 'off-list timebase steps from where it would sit');
  const stop = 10e6, max = bodeMaxHz(two.gen!, 1); // a saved Stop above this device's sine
  near(bodeSweepPlan({ start: 10, stop, custom: true, ppd: 10, count: 50 }, max).at(-1)!, max, 1e-6, 'saved Stop over the ceiling: the plan ends at the nearest offered value');
}

// --- PNG text rows: greedy wrap to the image width (a fake measure: one pixel per character) ---------------------
{
  const g = { measureText: (s: string) => ({ width: s.length }) as TextMetrics };
  assert.deepEqual(wrap(g, ['ab', 'cd', 'ef'], ' · ', 7), ['ab · cd', 'ef'], 'parts join while they fit, the rest starts a line');
  assert.deepEqual(wrap(g, ['a', 'toolongpart', 'b'], ' ', 5), ['a', 'toolongpart', 'b'], 'a part wider than the image gets its own line');
  assert.deepEqual(wrap(g, ['a', 'b', 'c'], ' ', 100), ['a b c'], 'everything fits: one line');
  assert.deepEqual(wrap(g, [], ' ', 100), [], 'no parts, no line');
}

// --- Bode result cells: the tiles and the PNG text read the same values ------------------------------------------
{
  const fc = 1000, lowPass = Array.from({ length: 41 }, (_, i) => {
    const f = 10 * 10 ** (i / 10);
    return { f, db: -10 * Math.log10(1 + (f / fc) ** 2), ph: -Math.atan(f / fc) * 180 / Math.PI };
  });
  const res = bodeResults(lowPass), cells = sweepCells(res, lowPass.length, 50);
  const f2 = cells.find((c) => c.label.startsWith('f2'))!;
  assert.ok(res.f2 !== null && Math.abs(res.f2 - fc) / fc < 0.02, 'fixture: the −3 dB point near 1 kHz');
  assert.equal(f2.value, '997 Hz', 'f2 tile reads the −3 dB point');
  assert.equal(cells.find((c) => c.label.startsWith('f1'))!.value, '—', 'a low-pass has no f1: a dash');
  assert.equal(cells.find((c) => c.label === 'Points')!.value, '41 / 50', 'points measured over planned');
  assert.equal(cells.length, 8, 'the eight Sweep tiles');
  assert.ok(cells.map(cellText).includes('f2 (−3 dB vs passband) 997 Hz'), 'PNG text: label then value');
  const late = sweepCells(bodeResults(lowPass.slice(20)), 21, 21).find((c) => c.label.startsWith('f2'))!;
  assert.equal(cellText(late), 'f2 (no passband: start lower) —', 'a sweep started on the slope says why there is no f2');
  const z = zCells([], null, 25);
  assert.deepEqual(z.map((c) => c.value), ['—', '—', '0 / 0', '0 / 25'], 'impedance cells with no points');
}

// --- Bode references: this app's CSVs read back, the stored copy, normalising --------------------------------------
{
  const sweep = [{ f: 10, db: 0, ph: 0 }, { f: 100, db: -3.25, ph: -40.5 }, { f: 1000, db: -6.5, ph: -81 }];
  const back = refFromCsv('points', sweepCsv(sweep));
  assert.ok('pts' in back, 'the Sweep export reads back');
  if ('pts' in back) assert.deepEqual(back.pts, sweep.map((p) => ({ f: p.f, v: p.db, ph: p.ph })), 'f, dB and phase as exported');
  const zs = [100, 1000].map((f) => impedance({ f, db: -6, ph: -30 }, 100));
  const zBack = refFromCsv('zPoints', zCsv(zs));
  assert.ok('pts' in zBack && zBack.pts.length === 2, 'the Impedance export reads back (extra columns ignored)');
  if ('pts' in zBack) near(zBack.pts[0].v, zs[0].z, zs[0].z * 1e-5, '|Z| from the file, not recomputed with an R');
  assert.ok('error' in refFromCsv('zPoints', sweepCsv(sweep)), 'a Sweep CSV refused in Impedance');
  assert.ok('error' in refFromCsv('points', zCsv(zs)), 'an Impedance CSV refused in Sweep');
  assert.ok('error' in refFromCsv('points', 'hello\n1,2,3\n'), 'another file refused');
  assert.ok('error' in refFromCsv('points', 'freq_hz,gain_db,phase_deg\nx,y,z\n'), 'a header with no valid row refused');
  const skipped = refFromCsv('points', 'freq_hz,gain_db,phase_deg\n100,-1,-10\nbad,row,here\n,,\n10,0,0\n');
  assert.ok('pts' in skipped && skipped.pts.map((p) => p.f).join() === '10,100', 'bad rows skipped, points sorted by frequency');
  const wrapped = refFromCsv('points', 'freq_hz,gain_db,phase_deg\n10,0,170\n20,0,-175\n');
  assert.ok('pts' in wrapped && wrapped.pts[1].ph === 185, 'a ref phase made continuous');

  // stored copy
  const saved: BodeSaved = {
    refs: { points: [{ pts: back.pts!, source: { time: 1 } }, null], zPoints: [null, { pts: [{ f: 10, v: 5, ph: -80 }], source: { file: 'cap.csv' } }] },
    last: { zPoints: { pts: sweep, ran: { start: 10, stop: 1000, n: 3, ppd: null }, r: 100, time: 2 } },
  };
  assert.deepEqual(parseSaved(savedJson(saved)), saved, 'the stored copy round-trips');
  const picked = (chans: unknown) => parseSaved(JSON.stringify({ schema: 1, last: { points: { pts: sweep, ran: { start: 10, stop: 1000, n: 3, ppd: 1, chans }, time: 3 } } })).last.points?.ran;
  assert.deepEqual(picked([1, 3])?.chans, [1, 3], 'the channels picked (VirtualBench) come back');
  assert.deepEqual(picked([1, 'x']), { start: 10, stop: 1000, n: 3, ppd: 1 }, 'bad ones dropped, the plan kept');
  assert.deepEqual(parseSaved('{oops'), NO_SAVED, 'unreadable: nothing kept');
  assert.deepEqual(parseSaved(JSON.stringify({ schema: 99, refs: saved.refs })), NO_SAVED, 'another schema: nothing kept');
  const broken = JSON.parse(savedJson(saved));
  broken.refs.points[0].source = null;
  broken.last.zPoints.r = -1;
  const partial = parseSaved(JSON.stringify(broken));
  assert.equal(partial.refs.points[0], null, 'a ref without a source dropped');
  assert.deepEqual(partial.refs.zPoints, saved.refs.zPoints, 'the other slots kept');
  assert.equal(partial.last.zPoints?.r, undefined, 'a bad R dropped, the sweep kept');

  // normalise: log-f interpolation, a through correction, a narrower ref, phase a whole turn apart
  const through = [{ f: 10, v: -0.5, ph: 0 }, { f: 100_000, v: -0.5, ph: 0 }];
  near(normalise([{ f: 1000, db: -3.5, ph: -45 }], through)[0].db, -3, 1e-12, 'through −0.5 dB, live −3.5 dB: −3 dB');
  const slope = [{ f: 100, v: 0, ph: 0 }, { f: 10_000, v: -40, ph: 0 }];
  near(normalise([{ f: 1000, db: 0, ph: 0 }], slope)[0].db, 20, 1e-9, 'interpolated in log f: half way at 1 kHz');
  const live = [10, 100, 1000, 10_000, 100_000].map((f) => ({ f, db: 0, ph: 0 }));
  assert.deepEqual(normalise(live, slope).map((p) => p.f), [100, 1000, 10_000], 'points outside the ref dropped');
  const ends = normalise([{ f: 99.99, db: -1, ph: 0 }, { f: 10_001, db: -41, ph: 0 }], slope);
  assert.deepEqual(ends.map((p) => p.db), [-1, -1], 'an end measured 0.01 % outside the ref: kept, with the end\'s value');
  assert.deepEqual(normalise([{ f: 99, db: 0, ph: 0 }, { f: 10_100, db: 0, ph: 0 }], slope), [], '1 % outside: dropped');
  const turned = normalise([{ f: 1000, db: 0, ph: -95 }], [{ f: 100, v: 0, ph: -450 }, { f: 10_000, v: 0, ph: -450 }]);
  near(turned[0].ph, -5, 1e-9, 'unwrapped 360° apart: −5°, not +355°');
  assert.ok(Math.abs(wrap180(-365)) === 5, 'fixture: wrap180 brings −365° to −5°');
}

// --- Bode storage: last sweep kept at the end, restore as live, refs written; last block (subscribes for good) ------
{
  const disk = new Map<string, string>();
  let full = false; // a quota error on the next writes
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: { getItem: (k: string) => disk.get(k) ?? null, setItem: (k: string, v: string) => { if (full) throw new Error('quota'); disk.set(k, v); } } });
  const st = useDev.getState, three = [{ f: 10, db: 0, ph: 0 }, { f: 100, db: -1, ph: -10 }, { f: 1000, db: -3, ph: -45 }];
  const ran = { start: 10, stop: 1000, n: 3, ppd: 1 };
  useDev.setState({ bodeSaved: NO_SAVED, bodeRestored: {}, bodeNorm: null, bodeR: 220, workspace: { bode: 'impedance' } });
  bodeKept.start();
  st().patch('bode', { running: true, zPoints: [], ran: { zPoints: ran } });
  st().patch('bode', { zPoints: three });
  st().patch('bode', { running: false });
  const kept = st().bodeSaved.last.zPoints;
  assert.deepEqual([kept?.pts, kept?.ran, kept?.r], [three, ran, 220], 'a finished sweep is kept with its plan and R');
  assert.deepEqual(parseSaved(disk.get('openosc-panel.bode') ?? null).last.zPoints?.pts, three, 'and written to storage');
  assert.equal(st().bodeSaved.last.points, undefined, 'only the workspace swept');

  st().set({ bodeR: 1000 });
  st().patch('bode', { zPoints: [], ran: {} });
  bodeKept.restore('zPoints');
  assert.deepEqual([st().bode.zPoints, st().bode.ran.zPoints, st().bodeR, st().bodeRestored.zPoints], [three, ran, 220, kept?.time], 'restore: points, plan, R and the time tag');
  st().patch('bode', { running: true });
  const { last } = st().bodeSaved;
  st().patch('bode', { running: false }); // refused on the meter's answer, before its first point
  assert.deepEqual([st().bodeRestored.zPoints, st().bodeSaved.last === last], [kept?.time, true], 'a refused sweep: the restored result keeps its tag, not saved as new');
  st().patch('bode', { running: true });
  st().patch('bode', { zPoints: [] });
  assert.equal(st().bodeRestored.zPoints, undefined, 'a new sweep clears the tag');
  st().patch('bode', { running: false });
  assert.deepEqual(st().bodeSaved.last.zPoints?.pts, three, 'a sweep ending with no point keeps the earlier one');
  st().patch('bode', { running: true });
  bodeKept.restore('zPoints');
  assert.deepEqual(st().bode.zPoints, [], 'no restore while a sweep runs');
  st().patch('bode', { running: false });

  bodeKept.keep('points', 1, [{ f: 10, v: -1, ph: 0 }]);
  st().set({ bodeNorm: 1 });
  assert.equal(parseSaved(disk.get('openosc-panel.bode') ?? null).refs.points[1]?.pts[0].v, -1, 'a kept ref is written');
  bodeKept.clear('points', 0);
  assert.equal(st().bodeNorm, 1, 'clearing the other slot leaves normalise on');
  bodeKept.clear('points', 1);
  assert.deepEqual([st().bodeSaved.refs.points[1], st().bodeNorm], [null, null], 'clearing the chosen slot turns normalise off');
  full = true;
  bodeKept.keep('points', 0, [{ f: 10, v: -2, ph: 0 }]);
  assert.deepEqual([st().bodeUnstored, !!st().error], [true, true], 'a failed write: flagged and told');
  full = false;
  bodeKept.clear('points', 0);
  assert.equal(st().bodeUnstored, false, 'the next good write clears the flag');
  const stored = disk.get('openosc-panel.bode') ?? null;
  useDev.setState({ bodeSaved: NO_SAVED });
  useDev.setState({ bodeSaved: parseSaved(stored) });
  assert.deepEqual(st().bodeSaved.last.zPoints?.pts, three, 'a reload reads the kept sweep back');
}

// --- errorToast: two parts of a panel share its toast. The older message's 8 s, ending, leave the newer one up its own 8 s;
// another panel's don't matter. (The Tektronix's "output may still be on" was taken down by an earlier Bode message.)
{
  mock.timers.enable({ apis: ['setTimeout'] });
  let shown: string | null = null, other: string | null = null;
  const show = (m: string | null) => { shown = m; };
  const link = errorToast('one panel', show), sweep = errorToast('one panel', show), else_ = errorToast('another', (m) => { other = m; });
  sweep('older');
  mock.timers.tick(7000);
  link('newer');
  else_('elsewhere');
  mock.timers.tick(7999);
  assert.deepEqual([shown, other], ['newer', 'elsewhere'], 'up for its own 8 s');
  mock.timers.tick(1);
  assert.deepEqual([shown, other], [null, null], 'and then gone');
  mock.timers.reset();
}

passed('check-logic');
