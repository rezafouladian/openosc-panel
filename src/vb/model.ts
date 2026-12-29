// NI VirtualBench (VB-8012 / VB-8034 / VB-8054) facts and conversions. Pure: no I/O, no React.
// Measured on a VB-8034, firmware 18.0.0f0.
import { bodeSettle } from '../bodeSweep';
import type { Unit } from '../device';
import type { Frame } from '../frame';
import { lanesCsv, type Logic } from '../lanes';
import { N_, t } from '../i18n';
import { clamp, fmtStable, step125 } from '../format';

export type VbModel = 'VB-8012' | 'VB-8034' | 'VB-8054' | 'ADP5250' | 'ADP5470' | 'ADP5490';
export type VbVia = 'net' | 'usb'; // the bridge to TCP 9090, or USB HID
// The supply's outputs (PS_NAMES' order): volts, and the current limit from 1 % of its range (NI's specifications).
type PsLimit = { readonly v: readonly [number, number]; readonly i: readonly [number, number] };
const supply = (a6: number, a25: number): readonly PsLimit[] => [
  { v: [0, 6], i: [a6 / 100, a6] }, { v: [0, 25], i: [a25 / 100, a25] }, { v: [-25, 0], i: [a25 / 100, a25] },
];
const PS_SMALL = supply(1, 0.5), PS_LARGE = supply(3, 1);
// LCI_Product → what the panel needs of the model. sine: the generator's highest sine frequency (Hz).
// arb: its samples a second at most; filter: its output low-pass (Hz). phosphor: the scope makes phosphor images (phosphor.ts).
type Product = { model: VbModel; channels: number; bandwidth: number; sine: number; arb: number; filter: number; ps: readonly PsLimit[]; phosphor: boolean };
const PRODUCTS: Record<number, Product> = {
  30454: { model: 'VB-8012', channels: 2, bandwidth: 100e6, sine: 20e6, arb: 125e6, filter: 36e6, ps: PS_SMALL, phosphor: false },
  30686: { model: 'VB-8034', channels: 4, bandwidth: 350e6, sine: 20e6, arb: 125e6, filter: 36e6, ps: PS_LARGE, phosphor: true },
  30900: { model: 'VB-8054', channels: 4, bandwidth: 500e6, sine: 40e6, arb: 200e6, filter: 71e6, ps: PS_LARGE, phosphor: true },
  // Digilent Analog Discovery Pro 5000: the same hardware as the three above, in that order (not tried on one).
  31417: { model: 'ADP5250', channels: 2, bandwidth: 100e6, sine: 20e6, arb: 125e6, filter: 36e6, ps: PS_SMALL, phosphor: false },
  31418: { model: 'ADP5470', channels: 4, bandwidth: 350e6, sine: 20e6, arb: 125e6, filter: 36e6, ps: PS_LARGE, phosphor: true },
  31419: { model: 'ADP5490', channels: 4, bandwidth: 500e6, sine: 40e6, arb: 200e6, filter: 71e6, ps: PS_LARGE, phosphor: true },
};
export const productOf = (id: number) => PRODUCTS[id & 0xffff] ?? PRODUCTS[30686];
// The connected model's supply limits, and the generator's highest frequency in a shape (NI's specifications; the
// device clamps what is past its own). Not connected: the VB-8034's.
const byModel = (m: VbModel | undefined) => Object.values(PRODUCTS).find((p) => p.model === m) ?? PRODUCTS[30686];
export const hasPhosphor = (m: VbModel | undefined) => !!m && byModel(m).phosphor;
export const psLimits = (m: VbModel | undefined) => byModel(m).ps;
// points: an arbitrary waveform's, played at the generator's rate at most.
export const genMaxHz = (m: VbModel | undefined, shape: VbShape, points = 1) => ({ Sine: byModel(m).sine, Square: 5e6, Triangle: 1e6, DC: 0, Arbitrary: byModel(m).arb / points })[shape];
// The generator's output stays within ±12 V, offset included (live: more is refused, −375992, whatever the shape): the
// offset gives way. A DC level has no amplitude.
export const GEN_PEAK = 12;
export const genLevels = (shape: VbShape, amp: number, offset: number) => {
  const a = clamp(amp, 0, 2 * GEN_PEAK), room = shape === 'DC' ? GEN_PEAK : GEN_PEAK - a / 2;
  return { amp: a, offset: clamp(offset, 0 - room, room) };
};
export const arbMaxRate = (m: VbModel | undefined) => byModel(m).arb;
export const genFilter = (m: VbModel | undefined) => byModel(m).filter;

export const API_VERSION = 0x12010000;
export const CHANNEL_NAMES = ['mso/1', 'mso/2', 'mso/3', 'mso/4'];
export const PS_NAMES = ['ps/+6V', 'ps/+25V', 'ps/-25V'] as const;

// ---------------------------------------------------------------- multimeter
export type VbDmmFunc = 'DCV' | 'ACV' | 'DCI' | 'ACI' | 'RES' | 'DIODE' | 'CONT';
type DmmSpec = { id: VbDmmFunc; label: string; lci: string; unit: string; ranges: number[] };
// Manual ranges in the function's unit (LCI_DMM_Range: the daemon takes them as doubles and coerces).
export const DMM_FUNCS: DmmSpec[] = [
  { id: 'DCV', label: N_('DC voltage'), lci: 'DCVolts', unit: 'V', ranges: [0.1, 1, 10, 100, 300] },
  { id: 'ACV', label: N_('AC voltage'), lci: 'ACVolts', unit: 'V', ranges: [0.1, 1, 10, 100, 265] },
  { id: 'DCI', label: N_('DC current'), lci: 'DCCurrent', unit: 'A', ranges: [0.01, 0.1, 1, 10] },
  { id: 'ACI', label: N_('AC current'), lci: 'ACCurrent', unit: 'A', ranges: [0.005, 0.05, 0.5, 5] },
  { id: 'RES', label: N_('Resistance'), lci: 'Resistance', unit: 'Ω', ranges: [100, 1e3, 1e4, 1e5, 1e6, 1e7, 1e8] },
  { id: 'DIODE', label: N_('Diode'), lci: 'Diode', unit: 'V', ranges: [] },
  { id: 'CONT', label: N_('Continuity'), lci: 'Continuity', unit: 'Ω', ranges: [] },
];
// The front panel's current inputs, each with its own fuse and shunt: the two lower ranges are on mA, the two upper
// ones on A. A manual range so names its input; auto range stays on one, which the meter is told
// (LCI_DMM_ConfigureDCCurrent / ConfigureACCurrent; the device starts on mA).
export type VbJack = 'mA' | 'A';
export const isCurrent = (f: VbDmmFunc): f is 'DCI' | 'ACI' => f === 'DCI' || f === 'ACI';
export const jackOf = (d: { func: VbDmmFunc; auto: boolean; range: number; jack: VbJack }): VbJack =>
  d.auto ? d.jack : d.range >= dmmSpec(d.func).ranges[2] ? 'A' : 'mA';
// The smallest range a reading may be in: the manual one, or auto range's first (on the current input in use).
export const leastRange = (d: { func: VbDmmFunc; auto: boolean; range: number; jack: VbJack }) =>
  d.auto ? dmmSpec(d.func).ranges[isCurrent(d.func) && d.jack === 'A' ? 2 : 0] ?? null : d.range;
export const dmmSpec = (f: VbDmmFunc) => DMM_FUNCS.find((d) => d.id === f)!;
// The meter's reading in a line, for its small panel on the scope's page (folded) and the PNG. Empty: paused, or none yet.
export function dmmText({ dmm, reading, dmmPaused }: { dmm: { func: VbDmmFunc }; reading: { v: number; over: boolean } | null; dmmPaused: boolean }) {
  if (!reading || dmmPaused) return '';
  const { label, unit } = dmmSpec(dmm.func);
  return `${t(label)} ${reading.over ? 'OL' : fmtStable(reading.v, unit, 6).text}`;
}
// What the meter reads in a function, for a typed chart value: ± the top range for DC, 0 up to it for AC and
// resistance (as the ZOYI's dmmLimits). Diode and continuity have no ranges: 0 up, no top known.
export function dmmReads(f: VbDmmFunc): [number, number] {
  const top = Math.max(...dmmSpec(f).ranges);
  return f === 'DIODE' || f === 'CONT' ? [0, Infinity] : [f.startsWith('DC') ? -top : 0, top];
}

// One display count of a reading, the distribution's bar: DMM_Read returns full doubles (live: 6.4728783e-05 V), so
// the panel bins them at their 6th digit (5½ digits), never finer than the range's (range / 10⁵). On auto range the
// smallest range's (leastRange): QueryMeasurement's Range on auto is not known to follow the range taken (live, open inputs: 0.1).
// So a reading dithering about 0 counts in steps the meter resolves.
export function dmmLsd(f: VbDmmFunc, v: number, least: number | null) {
  const floor = (least ?? dmmSpec(f).ranges[0] ?? 1) / 1e5;
  return Math.max(v ? 10 ** (Math.floor(Math.log10(Math.abs(v))) - 5) : 0, floor);
}
// LCI_DMM_Function → the panel's; the terminal-specific current functions (7–10) count as plain DC / AC current.
const BY_LCI: VbDmmFunc[] = ['DCV', 'ACV', 'DCI', 'ACI', 'RES', 'DIODE', 'CONT', 'DCI', 'DCI', 'ACI', 'ACI'];
export const dmmFuncOf = (lci: number): VbDmmFunc => BY_LCI[lci] ?? 'DCV';
// The listed range nearest a coerced one (the daemon reports the range it uses).
export const nearestRange = (ranges: number[], r: number) =>
  ranges.reduce((b, x) => (Math.abs(Math.log(x / r)) < Math.abs(Math.log(b / r)) ? x : b), ranges[0] ?? r);
// Continuity beeps below this (the common 50 Ω).
export const CONT_OHMS = 50;

// ---------------------------------------------------------------- oscilloscope
export const DIVS_X = 10, DIVS_Y = 8; // the panel's grid, as the ZOYI scope's
// 1-2-5 time/div from 10 ns to 1 s.
export const TDIVS = [-8, -7, -6, -5, -4, -3, -2, -1, 0].flatMap((e) => [1, 2, 5].map((m) => +(m * 10 ** e).toPrecision(1))).filter((x) => x <= 1);
// V/div at the input (×1 probe). The screen is ±4 div; the hardware range (±range at code ±120) is set to cover it,
// and the device coerces it to its next range (20 mV … 20 V at the input).
export const VDIVS = [0.005, 0.01, 0.02, 0.05, 0.1, 0.2, 0.5, 1, 2, 5];
export const rangeFor = (vdiv: number) => vdiv * (DIVS_Y / 2);
export const PROBES = [1, 10] as const;
// The device knows ×1 and ×10 alone. A current clamp's ratio is the panel's: the device's probe, and clampOf for what goes to it
// (÷: range, offset, trigger level).
export const hwProbe = (probe: number): 1 | 10 => (probe >= 10 ? 10 : 1);
export const clampOf = (probe: number) => probe / hwProbe(probe);
// And what comes from it: the volts of a raw answer (its channels `chans`) made the clamp's amperes, by the probe the answer itself names.
export type Scaled = { VoltageOffsets?: number[]; ProbeAttenuations?: number[] };
export function clamped<T extends Scaled>(r: T, chans: readonly number[] | undefined, ch: readonly { probe: number }[]): T {
  const k = (chans ?? []).map((i, j) => { const probe = ch[i]?.probe ?? 1; return clampOf(probe) === 1 ? 1 : probe / (r.ProbeAttenuations?.[j] ?? 1); });
  if (k.every((x) => x === 1)) return r;
  return { ...r, VoltageOffsets: k.map((x, j) => (r.VoltageOffsets?.[j] ?? 0) * x), ProbeAttenuations: k.map((x, j) => (r.ProbeAttenuations?.[j] ?? 1) * x) };
}
// The bandwidth limit (ConfigureAnalogChannelCharacteristics): 20 MHz, or the full bandwidth (350 MHz on the
// VB-8034: a value between them reads back as the full one, above it is refused).
export const BW_LIMIT = 20e6;
// LCI_MSO_VerticalRange → input-referred ± range in volts.
const RANGE_VOLTS = [0.05, 0.1, 0.2, 0.5, 1, 2, 5, 10, 20, 0.02];
const rangeVolts = (e: number) => RANGE_VOLTS[e] ?? 1;
const CODES_PER_RANGE = 120;
// Volts a code at a range (LCI_MSO_VerticalRange) and probe.
export const voltsPerCode = (range: number | undefined, probe: number | undefined) => (rangeVolts(range ?? 4) * (probe ?? 1)) / CODES_PER_RANGE;
const TICKS_PER_SECOND = 3e9; // trigger ticks
export const MAX_RATE = 1.5e9;
// ConfigureTiming's least pretrigger: one trigger tick (live: 0 and below −375902, its range from 6.67e-10 s).
export const MIN_PRETRIGGER = 1 / MAX_RATE;
const MAX_DIVISOR = 98304; // the slowest clock, ≈ 15.26 kS/s (ConfigureTiming refuses lower)
export const MAX_POINTS = 1_048_575; // per channel
// The record the panel asks for: enough points for a wide screen, few enough to read many times a second. Over a
// clean wired link (live VB-8034) a read takes ~10 ms for 2 k points and ~13 ms for 20 k. USB HID moves ≈ 0.5 MB/s.
export const TARGET_POINTS = { net: 20_000, usb: 5_000 } as const;

// The sample clock is 1.5 GHz ÷ 1, 2, 4 or a multiple of 8. The fastest rate that gives at most `points` over
// `acq` seconds (at least the slowest clock), within the memory.
export function pickRate(acq: number, points: number): number {
  const want = Math.min(MAX_RATE, points / acq);
  let d = Math.max(1, Math.ceil(MAX_RATE / want - 1e-9));
  d = d <= 1 ? 1 : d <= 2 ? 2 : d <= 4 ? 4 : Math.ceil(d / 8) * 8;
  d = Math.min(d, MAX_DIVISOR);
  while ((MAX_RATE / d) * acq > MAX_POINTS && d < MAX_DIVISOR) d = d < 8 ? d * 2 : d + 8;
  return MAX_RATE / d;
}

export type VbTrigSlope = 'Rising' | 'Falling' | 'Either';
export const SLOPES: VbTrigSlope[] = ['Rising', 'Falling', 'Either'];
export type VbSweep = 'AUTO' | 'NORM' | 'SING';

// A trace: a Frame (frame.ts: xorig = the first sample's time from the trigger) and the channel it is.
export type VbTrace = { ch: number; frame: Frame };

// The scope's part of LCI_MSO_Read_return_t.
export type ScopeRead = {
  ScopeRawSamples?: Uint8Array; ScopeChannels?: number[]; ScopeSamplePeriodInTriggerTicks?: number; VerticalRanges?: number[];
  VoltageOffsets?: number[]; ProbeAttenuations?: number[]; ScopeT0OffsetFromTrigger?: number; ScopeDataFormat?: number; TriggerReason?: number;
  TimedOut?: boolean; // no acquisition completed within the daemon's ~250 ms hold: no samples, still armed
  LARawTimestamps?: Uint8Array; LARawData?: Uint8Array; LAChannels?: number[]; LASamplePeriodInTriggerTicks?: number; LAT0OffsetFromTrigger?: number;
};

// Samples are signed 8-bit codes; V = offset + code × range / 120, range = the input range × the probe.
// ScopeDataFormat 1 (non-interleaved, as observed): channel blocks back to back; 0: sample by sample.
export function readTraces(r: ScopeRead, seq: number): VbTrace[] {
  const raw = r.ScopeRawSamples, chans = r.ScopeChannels ?? [];
  if (!raw || !chans.length) return [];
  const codes = new Int8Array(raw.buffer, raw.byteOffset, raw.byteLength);
  const n = Math.floor(codes.length / chans.length), inter = r.ScopeDataFormat === 0;
  const xinc = (r.ScopeSamplePeriodInTriggerTicks || 1) / TICKS_PER_SECOND;
  const xorig = (r.ScopeT0OffsetFromTrigger ?? 0) * 1e-12;
  return chans.map((ch, k) => {
    const scale = voltsPerCode(r.VerticalRanges?.[k], r.ProbeAttenuations?.[k]);
    const offset = r.VoltageOffsets?.[k] ?? 0;
    const volts = new Float32Array(n);
    let clipped = false;
    for (let j = 0; j < n; j++) {
      const c = inter ? codes[j * chans.length + k] : codes[k * n + j];
      if (c >= 127 || c <= -128) clipped = true;
      volts[j] = offset + c * scale;
    }
    // Frame.ch is the ZOYI's CH1/CH2; `ch` here is the VirtualBench channel. scale.yinc: one code (meas.ts edges).
    const frame: Frame = { ch: 0, seq, xinc, xorig, volts, clipped, scale: { yinc: scale, zero: 0, yref: 0 } };
    return { ch, frame };
  });
}

// ---------------------------------------------------------------- logic analyzer
// 34 lines, numbered as the daemon numbers them (LAChannels, and the bit in each data word): mso/d0…d31 are 0–31,
// mso/clk0…1 are 32–33. The panel enables them as comma lists and reads them back as one mask (bit k = line k).
export const DIG_LINES = 34;
export const digName = (k: number) => (k < 32 ? `mso/d${k}` : `mso/clk${k - 32}`);
export const digLabel = (k: number) => (k < 32 ? `D${k}` : `CLK${k - 32}`);
// With the name typed for it (bus.ts), the panel's own: the device has none.
export const lineText = (names: readonly string[], k: number) => (names[k] ? `${digLabel(k)} ${names[k]}` : digLabel(k));
export const DIG_MASK_QUERY = 'mso/d0:31,mso/clk0:1';
export const DIG_GROUPS = [[0, 8], [8, 16], [16, 24], [24, 32], [32, 34]] as const; // [first, end) as the front panel groups them
// The comparator threshold for every mso/ line (the device refuses outside); presets in lanes.ts.
export const THRESHOLD = { min: -0.8, max: 3.3 } as const;
// The lines' sample rates offered beside Automatic: whole numbers of trigger ticks, which the device takes exactly (live
// VB-8034: 15.26 kS/s–1 GS/s, others go to the next above; a record of any length, its middle 2^32 samples at most).
export const LOGIC_RATES = [1e9, 500e6, 250e6, 125e6, 62.5e6, 31.25e6, 10e6, 1e6, 100e3];
export const LOGIC_MAX = 2 ** 32; // samples of the lines in a record
export const logicRateOk = (r: unknown): r is number => typeof r === 'number' && r >= 15.26e3 && r <= 1e9;

// The trigger source: an analog channel (0–3), a digital line k as DIG_SRC + k, or the front panel's TRIG input
// (EXT_SRC). TRIG is digital (the digital edge trigger, no level: `trig`, live VB-8034; `mso/trig` −375905) but no
// line: it can't be captured (not in QueryEnabledChannelMask), and the pulse width trigger refuses it (−375905).
export const PAR_LINES = 32; // the D lines, the most a parallel bus takes
export const DIG_SRC = 4;
export const EXT_SRC = DIG_SRC + DIG_LINES;
const EXT_NAME = 'trig';
export const isDigSrc = (src: number) => src >= DIG_SRC;
export const isLineSrc = (src: number) => src >= DIG_SRC && src < EXT_SRC;
export const trigSourceName = (src: number) => (src === EXT_SRC ? EXT_NAME : isDigSrc(src) ? digName(src - DIG_SRC) : CHANNEL_NAMES[src]);
export const trigSourceLabel = (src: number) => (src === EXT_SRC ? 'TRIG' : isDigSrc(src) ? digLabel(src - DIG_SRC) : `CH${src + 1}`);
export function trigSourceOf(name: string): number | null {
  const a = CHANNEL_NAMES.indexOf(name);
  if (a >= 0) return a;
  if (name.trim() === EXT_NAME) return EXT_SRC;
  const m = /^mso\/(d|clk)(\d+)$/.exec(name);
  return m ? DIG_SRC + Number(m[2]) + (m[1] === 'clk' ? 32 : 0) : null;
}

// The lines a source names, in its order: the daemon takes and gives comma lists of lines and ranges, either way up,
// with or without spaces ('mso/d0:31, mso/clk0:1', 'mso/d7:0'). Null when a part is not a line.
export function parseLines(spec: string): number[] | null {
  const out: number[] = [];
  for (const part of spec.split(',')) {
    const m = /^mso\/(d|clk)(\d+)(?::(\d+))?$/.exec(part.trim());
    if (!m) return null;
    const base = m[1] === 'clk' ? 32 : 0, a = Number(m[2]), z = m[3] === undefined ? a : Number(m[3]), dir = z >= a ? 1 : -1;
    for (let k = a; k !== z + dir; k += dir) out.push(base + k);
  }
  return out.every((k) => k < DIG_LINES) ? out : null;
}

// Trigger types the panel sets. Pulse width: a pulse (Positive: high, Negative: low) on the source, compared with the
// limits; the trigger is at the pulse's end. Pattern: every line at its level ('1' high, '0' low, 'X' either); it
// fires as the lines start to match (live VB-8034). Glitch: a pulse on a line shorter than one logic sample, so
// never in the record itself (live VB-8034: a 103 ns pulse fired at a 108 ns period and longer, never at 104 ns).
export type VbTrigType = 'edge' | 'width' | 'pattern' | 'glitch';
// The logic sample period for a record of `acq` s: a rate set by hand (`set`), else the last capture's when it was of that length (in Normal sweep
// waiting for a trigger, the last one may be of an earlier timebase), else the scope's rate, as the lines' Automatic
// one follows it, up to 1 GS/s (live VB-8034; with a channel on the scope samples a little faster).
export function logicPeriod(lg: VbLogic | null, set: number | null, rate: number | undefined, acq: number) {
  if (set !== null) return 1 / set;
  const n = lg?.stamps.length ?? 0, auto = rate ? 1 / Math.min(rate, 1e9) : null;
  // Not a capture still from a rate set by hand.
  const own = lg && (!auto || Math.abs(Math.log2(lg.dt / auto)) < 0.6);
  return own && n && Math.abs(lg.stamps[n - 1] * lg.dt - acq) < acq * 0.01 ? lg.dt : auto;
}
export type VbPolarity = 'Positive' | 'Negative';
export const POLARITIES: VbPolarity[] = ['Positive', 'Negative'];
export type VbCmp = 'GreaterThanUpperLimit' | 'LessThanLowerLimit' | 'InsideLimits' | 'OutsideLimits';
export const CMPS: VbCmp[] = ['GreaterThanUpperLimit', 'LessThanLowerLimit', 'InsideLimits', 'OutsideLimits'];
// The daemon takes widths in seconds up to 2³² ns, rounded to its 3 GHz ticks.
export const WIDTH = { min: 1e-9, max: 4.29 } as const;
// The limits as the daemon takes them: always lower ≤ upper (−375902 otherwise), also when the mode reads one only:
// longer than reads `hi`, shorter than `lo`.
export function widthLimits(cmp: VbCmp, lo: number, hi: number) {
  if (cmp === 'GreaterThanUpperLimit') return { LowerLimit: Math.min(lo, hi), UpperLimit: hi };
  if (cmp === 'LessThanLowerLimit') return { LowerLimit: lo, UpperLimit: Math.max(lo, hi) };
  return { LowerLimit: Math.min(lo, hi), UpperLimit: Math.max(lo, hi) };
}

// A pattern over all the lines, char k for line k, sent with DIG_MASK_QUERY as its source (the first char is the
// source's first line).
export const PATTERN_ANY = 'X'.repeat(DIG_LINES);
// The device's pattern for its source, as the panel's: lines the source leaves out are X. Null when it is not lines.
export function patternOf(source: string, pattern: string): string | null {
  const lines = parseLines(source);
  if (!lines || lines.length !== pattern.length) return null;
  const out = [...PATTERN_ANY];
  lines.forEach((k, i) => { out[k] = pattern[i].toUpperCase(); });
  return out.join('');
}
// The lines a pattern sets, as `D0=1 D3=0`.
export const patternTerms = (p: string) => [...p].flatMap((c, k) => (c === 'X' ? [] : [`${digLabel(k)}=${c}`]));

// One capture's lines, transition-encoded as the daemon sends them: entry j holds from sample stamps[j] to
// stamps[j + 1], with the lines' levels in lo (lines 0–31) and hi (32–63); the last entry is an end marker whose
// stamp is the record length. t0: the first sample's time from the trigger, dt: the sample period (s).
export type VbLogic = Logic;

export function readLogic(r: ScopeRead): VbLogic | null {
  const ts = r.LARawTimestamps, data = r.LARawData, lines = r.LAChannels ?? [];
  if (!ts || !data || !lines.length || ts.byteLength < 8) return null;
  const n = Math.min(ts.byteLength >> 2, data.byteLength >> 3);
  const tv = new DataView(ts.buffer, ts.byteOffset, ts.byteLength), dv = new DataView(data.buffer, data.byteOffset, data.byteLength);
  const stamps = new Uint32Array(n), lo = new Uint32Array(n), hi = new Uint32Array(n);
  for (let j = 0; j < n; j++) {
    stamps[j] = tv.getUint32(j * 4, true);
    lo[j] = dv.getUint32(j * 8, true);
    hi[j] = dv.getUint32(j * 8 + 4, true);
  }
  return { lines, stamps, lo, hi, t0: (r.LAT0OffsetFromTrigger ?? 0) * 1e-12, dt: (r.LASamplePeriodInTriggerTicks || 1) / TICKS_PER_SECOND };
}

// The last acquisition as CSV parts (lanes.ts lanesCsv): time, each channel's volts or amperes, each line's level.
export const scopeCsv = (tr: VbTrace[], lg: VbLogic | null, units: readonly Unit[], names: readonly string[] = [], chNames: readonly string[] = []) => lanesCsv(tr, lg, (k) => lineText(names, k), units, chNames);

// ---------------------------------------------------------------- generator, supply
type VbStdShape = 'Sine' | 'Square' | 'Triangle' | 'DC';
export type VbShape = VbStdShape | 'Arbitrary'; // Arbitrary: a mode of its own on the device (arb.ts)
export const VB_SHAPES: VbStdShape[] = ['Sine', 'Square', 'Triangle', 'DC'];
export const PS_LABELS = ['+6 V', '+25 V', '−25 V'];

// ---- Zoom of a stopped capture: a window of the record, which is the 10-division screen; times from the trigger (s).
export type VbView = { t0: number; span: number };
export type VbZoomAct = { step: 1 | -1; at: number } | { pan: number };

// The screen: 10 divisions, the trigger `pos` % in from the left (as the record is acquired).
export const screenWindow = (s: { tdiv: number; pos: number }): VbView => ({ t0: -(s.pos / 100) * DIVS_X * s.tdiv, span: DIVS_X * s.tdiv });

// Deep memory's record: DEEP_SCREENS screens, no longer than DEEP_MAX_S (a capture lasts as long as its record)
// unless the screen is; the trigger in its middle, unless the screen would then not lie inside it. The memory sets the rate
// (deep.ts deepRate).
const DEEP_SCREENS = 16, DEEP_MAX_S = 0.1;
export const deepWindow = (s: { tdiv: number; pos: number }): VbView => {
  const scr = screenWindow(s), span = Math.max(scr.span, Math.min(DEEP_SCREENS * scr.span, DEEP_MAX_S));
  return { t0: clamp(-span / 2, scr.t0 + scr.span - span, scr.t0), span };
};

// Deep memory's view: the time/div sets its width, a drag its place in the record (store `zoom`; null: the
// screen, the trigger `pos` % in). At another time/div a moved view keeps the time `at` of it in place, inside the
// record; null when it covers the record.
export function deepRescale(s: { tdiv: number; pos: number }, zoom: VbView | null, at = 0.5): VbView | null {
  const rec = deepWindow(s), span = DIVS_X * s.tdiv;
  if (!zoom || span >= rec.span * (1 - 1e-9)) return null;
  const anchor = zoom.t0 + at * zoom.span;
  return { t0: clamp(anchor - at * span, rec.t0, rec.t0 + rec.span - span), span };
}

// The time/div `step` places along TDIVS from `tdiv` (the nearest), kept within it.
export function nextTdiv(tdiv: number, step: number) {
  const i = TDIVS.reduce((b, x, k) => (Math.abs(Math.log(x / tdiv)) < Math.abs(Math.log(TDIVS[b] / tdiv)) ? k : b), 0);
  return TDIVS[clamp(i + step, 0, TDIVS.length - 1)];
}

// A step snaps the time/div to 1-2-5 around the view fraction `at`, no narrower than `least` (s across); a pan moves
// by views. Kept inside the record. Without `home` the view at no zoom is the record: null once it is all on screen
// again. With it (deep memory) the view at no zoom is `home`, and a zoom may widen to the whole record.
export function nextVbZoom(record: VbView, cur: VbView | null, act: VbZoomAct, least: number, home: VbView | null = null): VbView | null {
  let { t0, span } = cur ?? home ?? record;
  if ('step' in act) {
    const anchor = t0 + act.at * span;
    span = Math.max(DIVS_X * step125(span / DIVS_X, act.step), least);
    t0 = anchor - act.at * span;
  } else t0 += act.pan * span;
  if (span >= record.span * (1 - 1e-9)) return home ? { ...record } : null;
  return { t0: clamp(t0, record.t0, record.t0 + record.span - span), span };
}

// The view that shows a message (t to end): about a quarter of it, in the middle, on a 1-2-5 time/div no narrower than
// `least` (s across); null: the whole record is no wider.
export function viewOn(record: VbView, m: { t: number; end: number }, least: number): VbView | null {
  const want = Math.max(4 * (m.end - m.t), least), span = DIVS_X * (TDIVS.find((d) => DIVS_X * d >= want * (1 - 1e-9)) ?? Infinity);
  if (span >= record.span * (1 - 1e-9)) return null;
  return { t0: clamp((m.t + m.end) / 2 - span / 2, record.t0, record.t0 + record.span - span), span };
}

// MATH among the channels 0–3: its measurements' key, and its id as an X-Y axis source.
export { MATH_KEY } from '../scopeAnalysis';

// ---- Reference waveforms R1–R4: a channel's trace kept, drawn on that channel's scale; from the panel's own scope
// CSV too (scopeCsv: time (s), CHn (V) columns, line columns skipped). Times stay trigger-relative, as captured.
export type VbRefs = readonly (Frame | null)[]; // [channel]

export { refsFromCsv } from '../lanes';

// ---------------------------------------------------------------- Bode (io/bode.ts)
// A point's record: six periods of the tone, both channels in one acquisition (bodeTone finds the tone within a bin).
export const bodeRecord = (f: number) => 6 / f;
// The samples a channel of the record (two channels share the link's budget, as on the scope).
export const bodePoints = (via: VbVia) => Math.round(TARGET_POINTS[via] / Math.SQRT2);

// A channel's V/div steps with its probe, for the sweep's ranging (bodeRange).
export const bodeSteps = (probe: number) => VDIVS.map((v) => +(v * probe).toPrecision(6));

// A sweep's time (s): per point the settle, the record, and the calls and the read around it (two channels of
// bodePoints bytes; USB HID ~0.5 MB/s and ~2.6 ms a call, Ethernet ~4 MB/s and ~4 ms). An estimate from those link
// figures, not yet timed on the live device.
export const vbBodeEta = (plan: number[], via: VbVia) => plan.reduce((s, f) => {
  const bytes = 2 * Math.min(bodePoints(via), bodeRecord(f) * MAX_RATE), [call, rate] = via === 'usb' ? [0.0026, 0.5e6] : [0.004, 4e6];
  return s + bodeSettle(f) + bodeRecord(f) + 8 * call + bytes / rate;
}, 0);
