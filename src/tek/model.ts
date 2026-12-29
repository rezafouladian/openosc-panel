// Tektronix MDO3000 / MDO4000 / MSO-DPO4000 scopes: the SCPI response format, the waveform preamble and data, the
// panel's settings and the values the scope accepts. Pure, no device access (src/tek/io talks to the scope).
// Programmer manual: "MDO4000/B, MSO/DPO4000B and MDO3000 Series Oscilloscopes Programmer Manual" (Rev A).
import { bodeSettle } from '../bodeSweep';
import type { Frame, Interp } from '../frame';
import { logicRuns, quoted, type Logic } from '../lanes';
import type { Unit } from '../device';
import { N_ } from '../i18n';
import { changed, onOff, type Field } from './commands';
import { busTrigCommands, type TekBusTrig } from './busTrig';
import { mathCommands, type TekMathSet } from './math';
import { DIG_LINES, trigCommands, type TekTrig } from './trig';

// ---------------------------------------------------------------- SCPI responses (IEEE 488.2)
// The message framing (src/scpi.ts): an answer is text, a quoted string, or a binary block, possibly several joined
// by ';', ended by '\n'.
export { scpiCut, units } from '../scpi';

const unquote = (s: string) => (s.startsWith('"') && s.endsWith('"') ? s.slice(1, -1) : s);

// ---------------------------------------------------------------- waveforms
// WFMOutpre? answers, in order (manual, WFMOutpre?): BYT_Nr BIT_Nr ENCdg BN_Fmt BYT_Or WFId NR_Pt PT_Fmt PT_ORder
// XUNit XINcr XZEro PT_Off YUNit YMUlt YOFf YZEro DOMain WFMTYPe CENTERFREQuency SPAN REFLEVel. With VERBose on
// (the scope's power-on default; another program may turn it off) words come long: BINARY, LINEAR, TIME.
export type Preamble = {
  bytes: number; signed: boolean; msbFirst: boolean; id: string; points: number;
  xincr: number; xzero: number; ptOff: number; yunit: string; ymult: number; yoff: number; yzero: number;
};

export function preamble(u: readonly (string | Uint8Array)[]): Preamble {
  const s = (k: number) => String(u[k] ?? '');
  if (u.length < 17 || !s(2).startsWith('BIN')) throw new Error(`unexpected waveform preamble: ${u.slice(0, 6).join(';')}`);
  return {
    bytes: +s(0), signed: s(3) === 'RI', msbFirst: s(4) === 'MSB', id: unquote(s(5)), points: +s(6),
    xincr: +s(10), xzero: +s(11), ptOff: +s(12), yunit: unquote(s(13)), ymult: +s(14), yoff: +s(15), yzero: +s(16),
  };
}

// The settings a waveform was taken with, from its WFId ("Ch1, DC coupling, 1.000V/div, 400.0us/div, 1000000 points,
// Sample mode"): null for one that does not say. The scope answers a changed setting at once, but its waveform and
// preamble stay the last capture's until the next one: a preamble is only kept for the settings it names.
const PREFIX: Record<string, number> = { p: 1e-12, n: 1e-9, u: 1e-6, µ: 1e-6, m: 1e-3, '': 1, k: 1e3 };
const val = (m: RegExpExecArray) => +(+m[1] * PREFIX[m[2]]).toPrecision(6);
const S_DIV = /([\d.]+)\s*([pnuµmk]?)s\/div/;
export function takenWith(id: string) {
  const v = /([\d.]+)\s*([pnuµmk]?)[VA]\/div/.exec(id), s = S_DIV.exec(id), n = /(\d+) points/.exec(id);
  if (!v || !s || !n) return null;
  return { vdiv: val(v), tdiv: val(s), points: +n[1] };
}
const same = (a: number, b: number) => Math.abs(a - b) <= 2e-3 * Math.abs(b);
// The settings a capture's scaling depends on: its channel's V/div, position (div) and offset (V); the timebase, the
// record length and where the record lies (delay, or the trigger position %: recordStart); rate: the sample rate.
export type TakenAt = { vdiv: number; pos: number; offset: number; tdiv: number; recLen: number; delayOn: boolean; delay: number; hpos: number; rate: number };
// Whether a preamble is of a capture at these settings. The WFId names V/div, s/div and length; position, offset and
// the screen's start are in YOFF (+position × codes a division: live, 2 div → 50 at 1 byte), YZERO and XZERO. A
// preamble that only matched the WFId was kept after a position or offset change: the scope's first answer is the
// last capture's, and every capture after it was drawn moved by the change (live: +0.4 V at 0.2 V/div for 2 div).
// A record longer than the screen (the rate at its limit) is named by its own tenth, not the time/div (live: 10 k points at
// 40 ns/div: "200.0ns/div"): it fits when its samples are the rate's apart. The rate answers a change at once, the preamble
// with the next capture (live), so an earlier capture's does not pass.
const timebaseFits = (p: Preamble, w: { tdiv: number; points: number }, now: TakenAt) =>
  same(w.tdiv, now.tdiv) || (w.tdiv > now.tdiv && same(w.tdiv, (w.points * p.xincr) / DIVS_X) && same(p.xincr * now.rate, 1));
export function preambleFits(p: Preamble, now: TakenAt) {
  const w = takenWith(p.id);
  return !!w && same(w.vdiv, now.vdiv) && timebaseFits(p, w, now) && w.points === now.recLen
    && Math.abs((p.yoff * p.ymult) / now.vdiv - now.pos) < 0.01
    && Math.abs(p.yzero - now.offset) <= 1e-3 * now.vdiv
    && startFits(p, now, 1e-3);
}
// A preamble of no capture yet: right after the RF input was shown the scope answers a channel's with YMULT 1, whatever
// the V/div its WFId names (25 codes a division), until the channel's first capture (live).
export function unscaled(p: Preamble) {
  const w = takenWith(p.id), ratio = w ? (p.ymult * 25 * 256 ** (p.bytes - 1)) / w.vdiv : 1; // the name's digits are rounded: far off only
  return ratio > 2 || ratio < 0.5;
}
// The record's start (XZERO) where the settings put it, within `tol` of the screen or 1.5 samples.
const startFits = (p: Preamble, now: TakenAt, tol: number) =>
  Math.abs(p.xzero - p.ptOff * p.xincr - recordStart(now, p.points * p.xincr)) <= Math.max(tol * DIVS_X * now.tdiv, 1.5 * p.xincr);

// Where a record of `span` seconds starts, trigger-relative: centred on the delay, or with the trigger at the position
// %. The record is the screen's 10 divisions unless the sample rate is at its limit (5 GS/s on the MDO3104): then it is
// longer, the same way about the trigger (live: 1 M points at 4 µs/div are 200 µs, five screens, from −100 µs).
const recordStart = (h: { delayOn: boolean; delay: number; hpos: number }, span: number) => (h.delayOn ? h.delay - span / 2 : -(h.hpos / 100) * span);

// A channel's CURVe? block as a Frame: volts = (code − YOFF)·YMULT + YZERO, the first sample at XZERO (trigger-relative:
// the trigger is at time 0). A sample at the ADC's end code is clipped (−128 or 127; at 2 bytes
// the ADC's code is the upper one).
export function curveFrame(data: Uint8Array, p: Preamble, seq: number): Frame {
  const n = Math.floor(data.length / p.bytes);
  const volts = new Float32Array(n);
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  const lo = p.signed ? -(2 ** (8 * p.bytes - 1)) : 0, hi = (p.signed ? 127 : 255) * 256 ** (p.bytes - 1);
  let clipped = false;
  for (let i = 0; i < n; i++) {
    const c = p.bytes === 1 ? (p.signed ? view.getInt8(i) : view.getUint8(i)) : p.signed ? view.getInt16(2 * i, !p.msbFirst) : view.getUint16(2 * i, !p.msbFirst);
    if (c <= lo || c >= hi) clipped = true;
    volts[i] = (c - p.yoff) * p.ymult + p.yzero;
  }
  return { ch: 0, seq, xinc: p.xincr, xorig: p.xzero - p.ptOff * p.xincr, volts, clipped, scale: { yinc: Math.abs(p.ymult), zero: 0, yref: 0 } };
}

// ---------------------------------------------------------------- digital lines
// D0–D15 (MSO / MDO4000, MDO3000 with option MDO3MSO; CONFIGuration:DIGITAl:NUMCHANnels? says how many), read all
// together as the digital collection: DATa:SOUrce DIGital, DATa:WIDth 4, a 32-bit word a sample, bit k = Dk (16–19:
// CH1–CH4 as logic, not used here). On the MDO3104 (fw 1.30) a line alone costs as much as the collection: ~82 ms
// stopped, ~500 ms running (the scope works the lines out of each acquisition; a channel's CURVe? then takes 180–200
// ms too), whatever part is read. WFMOutpre? of it ~180 ms. Its WFId names no V/div ("Digital, unknown coupling,
// 2.000ms/div, 100000 points, Digital mode"). The MDO3000 has two thresholds, D0–D7's and D8–D15's, −15 to 25 V; a
// line's edge trigger level is its group's threshold (live: TRIGger:A:LEVel:D2 1.2 moved D0:THReshold to 1.2).
export const THRESHOLD = { min: -15, max: 25 } as const;
// thr: D0–D7's, D8–D15's; labels: the lines' names, kept on the scope as the channels' (live, 2026-12-24: 32 characters, ASCII, quotes doubled).
export type TekDig = { on: boolean[]; thr: [number, number]; labels: string[] };
export const thrGroup = (k: number) => (k < 8 ? 0 : 1);
export const digLabel = (k: number) => `D${k}`;
export const lineName = (dig: Pick<TekDig, 'labels'>, k: number) => (dig.labels[k] ? `${digLabel(k)} ${dig.labels[k]}` : digLabel(k));
export const DIG_QUERY = [...Array.from({ length: DIG_LINES }, (_, k) => `SELect:D${k}?`), 'D0:THReshold?', 'D8:THReshold?',
  ...Array.from({ length: DIG_LINES }, (_, k) => `D${k}:LABel?`)].join(';:');
export const DIG_ANSWERS = 2 * DIG_LINES + 2;
export function digOf(u: readonly (string | Uint8Array)[]): TekDig {
  const s = (k: number) => String(u[k] ?? '');
  return { on: Array.from({ length: DIG_LINES }, (_, k) => s(k) === '1'), thr: [+s(DIG_LINES), +s(DIG_LINES + 1)],
    labels: Array.from({ length: DIG_LINES }, (_, k) => unquoted(s(DIG_LINES + 2 + k))) };
}

// Whether the collection's preamble is of a capture at these settings: its s/div and the record's start (the lines'
// record is the channels' here, 100 k at 2 ms/div live; its XZERO was 16 µs off the screen's start: 0.08 %).
export function digFits(p: Preamble, now: TakenAt) {
  const s = S_DIV.exec(p.id);
  return !!s && same(val(s), now.tdiv) && startFits(p, now, 2e-3);
}

// The collection's CURVe? block as entries of the `lines` (lanes.ts); `first`: the block's first point, 0-based in
// the record (a part read keeps the whole record's XZERO in its preamble).
export function digLogic(data: Uint8Array, p: Preamble, lines: number[], first = 0): Logic {
  const n = Math.floor(data.length / 4), words = new Uint32Array(n);
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  for (let i = 0; i < n; i++) words[i] = view.getUint32(4 * i, !p.msbFirst);
  return logicRuns(words, lines, p.xzero + (first - p.ptOff) * p.xincr, p.xincr);
}

// ---------------------------------------------------------------- the panel's settings
export type TekVia = 'net' | 'usb'; // the socket server through the bridge, or USBTMC
export const DIVS_X = 10, DIVS_Y = 8; // the scope's graticule (and the panel's grid)
export { MATH_KEY } from '../scopeAnalysis';
export type TekCoupling = 'DC' | 'AC' | 'DCREJ';
export type TekChannel = {
  on: boolean;
  scale: number; // V/div at the probe tip (the probe's gain applied)
  pos: number; // divisions, the trace's 0 V (with offset) above the centre: CH<x>:POSition
  offset: number; // volts subtracted before the scale: CH<x>:OFFSet
  coupling: TekCoupling;
  bw: number; // Hz; the scope's full bandwidth when unlimited
  term: number; // Ω: 50 or 1e6
  probeGain: number; // 0.1 for a 10X probe, or a 100 mV/A clamp; most probes tell the scope theirs (then it may refuse another)
  inv: boolean; // shown upside down (asSeen)
  deskew: number; // s, how much earlier the trace is drawn: a longer cable's or probe's delay
  label: string; // the channel's name on the scope's screen
};
// ---- An inverted channel: the scope turns the trace over about the position (0 V stays), and only the picture. Its volts are
// the input's negated, so its offset counts negated too, while the settings stay the input's: the offset, the trigger's level and
// slope (live: the level's mark moves to the other side). What is drawn takes a channel through asSeen, a level through seenLevel.
export const asSeen = <T extends { inv: boolean; offset: number }>(c: T): T => (c.inv ? { ...c, offset: -c.offset } : c);
export const seenLevel = (c: { inv: boolean } | undefined, v: number) => (c?.inv ? -v : v);
// The preamble that scales a capture as shown (`inv`). The scope's own does not know of the inversion: (code − YOFF) × YMULT is
// negated in the data, YZERO is still +offset (live: 3.27 V at 0.5 V of offset came out as −2.28). `taken`: the capture was made
// inverted: a stopped scope keeps its capture as it was, so the panel turns that one over itself.
export const turned = (p: Preamble, taken: boolean, inv: boolean): Preamble =>
  ({ ...p, ymult: taken === inv ? p.ymult : -p.ymult, yzero: inv ? -p.yzero : p.yzero });
// The deskew's range (live; the manual says 100 ns), in steps of 40 ps. A label: at most 32 characters (live; 30 in the
// manual) of plain ASCII (live: "µs Ω" came back "B5s N)").
export const DESKEW_MAX = 125e-9, LABEL_MAX = 32;
export const asLabel = (text: string) => text.replace(/[µμ]/g, 'u').replace(/Ω/g, 'Ohm').replace(/[^\x20-\x7e]/g, '').trim().slice(0, LABEL_MAX);
const unquoted = (a: string) => a.replace(/^"|"$/g, '').replaceAll('""', '"');
// Where a channel's 0 V sits, divisions above the centre: its position, less its offset.
export const offsetDivOf = (c: Pick<TekChannel, 'scale' | 'pos' | 'offset'>) => c.pos - c.offset / c.scale;
export const ACQ_MODES = ['SAM', 'PEAK', 'HIR', 'AVE', 'ENV'] as const;
export type TekAcqMode = (typeof ACQ_MODES)[number];
export const NAVGS = [2, 4, 8, 16, 32, 64, 128, 256, 512], NENV_MAX = 2000;
// Bytes a point: high resolution and averages say more than the ADC's 8 bits (live: at one byte they are cut to whole
// codes, rounded down).
export const bytesFor = (mode: string) => (/^(HIR|AVE)/.test(mode) ? 2 : 1);
// Peak detect and envelopes come as pairs, the lowest and highest: joined straight (a curve through them would swing past).
export const interpFor = (mode: TekAcqMode, chosen: Interp): Interp => (mode === 'PEAK' || mode === 'ENV' ? 'linear' : chosen);
type TekRunMode = 'RUN' | 'STOP' | 'SINGLE';
export type TekScope = {
  ch: TekChannel[];
  tdiv: number; // s/div
  delayOn: boolean; // delay mode: the screen centre is `delay` seconds after the trigger; off: `pos` % before it
  delay: number;
  pos: number;
  recLen: number;
  trig: TekTrig;
  busTrig: TekBusTrig; // while its type is bus; else as last known (not read, nor sent)
  run: TekRunMode;
  dig: TekDig;
  acqMode: TekAcqMode;
  navg: number; nenv: number; // acquisitions an average or an envelope takes (nenv 0: no end)
  fast: boolean; // FastAcq (MDO models): while on the scope answers no CURVe?
  zoom: TekZoom;
  math: TekMathSet; // the scope's own MATH
};
// The scope's own zoom (ZOOm:MODe, ZOOm:ZOOM1:SCAle / POSition): its window's s/div, and its centre in % of the record
// (0: the record's first point, 100: its last; ZOOm:ZOOM1:TRIGPOS? gives that time). The scope's upper window then
// shows the whole record at a tenth of it a division, its lower one the zoom; HORizontal:SCAle stays.
type TekZoom = { on: boolean; scale: number; pos: number };
export const RECORD_LENGTHS = [1000, 10_000, 100_000, 1_000_000, 5_000_000, 10_000_000];
// Timebase: 1-2-4 a decade, as the front panel's knob steps (400 µs/div, not 500).
export const TDIVS = [-9, -8, -7, -6, -5, -4, -3, -2, -1, 0, 1, 2, 3].flatMap((e) => [1, 2, 4].map((m) => +(m * 10 ** e).toPrecision(1))).filter((x) => x <= 1000);
// V/div at the probe tip: 1-2-5 from 1 mV to 10 V at the BNC (1 MΩ), times the probe's attenuation.
export const vdivs = (probeGain: number) => [-3, -2, -1, 0, 1].flatMap((e) => [1, 2, 5].map((m) => +(m * 10 ** e).toPrecision(1))).filter((x) => x <= 10).map((x) => +(x / probeGain).toPrecision(3));
const BANDWIDTHS = [20e6, 250e6]; // limits; the channel's full bandwidth besides
// The choices for a scope of `full` Hz (CONFIGuration:ANALOg:BANDWidth?): the limits below it, then Full. Taken from
// the channel's own setting, a 20 MHz limit made 250 MHz "Full" and the scope's real full bandwidth went missing.
export const bandwidths = (full: number) => [...BANDWIDTHS.filter((b) => b < full * 0.999), full];

// The step before or after `v` in `list` (sorted): the scope rounds a typed value, the panel steps through these.
export { stepIn } from '../format';

// ---------------------------------------------------------------- settings ⇄ SCPI
// One message per group: the queries joined, the answers in the same order.
export const chQuery = (k: number) => [`CH${k + 1}:SCAle?`, `:CH${k + 1}:POSition?`, `:CH${k + 1}:OFFSet?`, `:CH${k + 1}:COUPling?`, `:CH${k + 1}:BANdwidth?`, `:CH${k + 1}:TERmination?`, `:CH${k + 1}:PRObe:GAIN?`, `:SELect:CH${k + 1}?`, `:CH${k + 1}:INVert?`, `:CH${k + 1}:DESKew?`, `:CH${k + 1}:LABel?`].join(';');
export const CH_ANSWERS = 11;
export function chOf(u: readonly (string | Uint8Array)[]): TekChannel {
  const s = (k: number) => String(u[k] ?? '');
  const coupling = s(3).startsWith('AC') ? 'AC' : s(3).startsWith('DCR') ? 'DCREJ' : 'DC';
  return { scale: +s(0), pos: +s(1), offset: +s(2), coupling, bw: +s(4), term: +s(5), probeGain: +s(6) || 1, on: s(7) === '1', inv: s(8) === '1', deskew: +s(9), label: unquoted(s(10)) };
}

export const HORIZ_QUERY = 'HORizontal:SCAle?;:HORizontal:DELay:MODe?;:HORizontal:DELay:TIMe?;:HORizontal:POSition?;:HORizontal:RECOrdlength?';
export function horizOf(u: readonly (string | Uint8Array)[]): Pick<TekScope, 'tdiv' | 'delayOn' | 'delay' | 'pos' | 'recLen'> {
  const s = (k: number) => String(u[k] ?? '');
  return { tdiv: +s(0), delayOn: s(1) === '1', delay: +s(2), pos: +s(3), recLen: +s(4) };
}

// ZOOm? answers mode; state; scale; position; factor (the state follows the mode on, not off: zoomCommands).
export const ZOOM_QUERY = 'ZOOm?';
export function zoomOf(u: readonly (string | Uint8Array)[]): TekZoom {
  const s = (k: number) => String(u[k] ?? '');
  return { on: s(0) === '1', scale: +s(2), pos: +s(3) };
}

// fast: an MDO's (the manual lists FastAcq for these only: another model might not answer).
export const acqQuery = (fast: boolean) => `ACQuire:STATE?;:ACQuire:STOPAfter?;:ACQuire:MODe?;:ACQuire:NUMAVg?;:ACQuire:NUMEnv?${fast ? ';:ACQuire:FASTAcq:STATE?' : ''}`;
export function acqOf(u: readonly (string | Uint8Array)[]): Pick<TekScope, 'run' | 'acqMode' | 'navg' | 'nenv' | 'fast'> {
  const s = (k: number) => String(u[k] ?? '');
  return { run: s(0) === '1' ? (s(1).startsWith('SEQ') ? 'SINGLE' : 'RUN') : 'STOP', acqMode: ACQ_MODES.find((m) => s(2).startsWith(m)) ?? 'SAM', navg: +s(3), nenv: +s(4) || 0, fast: s(5) === '1' };
}

const chFields = (n: string): Field<TekChannel>[] => [
  ['on', `SELect:${n}`, onOff], ['probeGain', `${n}:PRObe:GAIN`], ['scale', `${n}:SCAle`], ['pos', `${n}:POSition`], ['offset', `${n}:OFFSet`],
  ['coupling', `${n}:COUPling`], ['bw', `${n}:BANdwidth`], ['term', `${n}:TERmination`],
  ['inv', `${n}:INVert`, onOff], ['deskew', `${n}:DESKew`], ['label', `${n}:LABel`, quoted],
];
const SCOPE_FIELDS: Field<TekScope>[] = [
  ['tdiv', 'HORizontal:SCAle'], ['delayOn', 'HORizontal:DELay:MODe', onOff], ['delay', 'HORizontal:DELay:TIMe'],
  ['pos', 'HORizontal:POSition'], ['recLen', 'HORizontal:RECOrdlength'], ['fast', 'ACQuire:FASTAcq:STATE', onOff], ['acqMode', 'ACQuire:MODe'],
  ['navg', 'ACQuire:NUMAVg'], ['nenv', 'ACQuire:NUMEnv', (n: number) => (n ? String(n) : 'INFInite')],
];
// Zoom on: MODe ON (the window's STATE goes on with it); off: both off (MODe OFF alone leaves STATE on: SET? differs).
// Live, turning it on also set REF1–4:HORizontal:SCAle to the main time/div.
function zoomCommands(u: TekZoom, z: TekZoom) {
  const out = changed(u, z, [['scale', 'ZOOm:ZOOM1:SCAle'], ['pos', 'ZOOm:ZOOM1:POSition', (p: number) => String(+p.toFixed(2))]]);
  if (z.on === u.on) return out;
  return z.on ? ['ZOOm:MODe ON', ...out] : [...out, 'ZOOm:MODe OFF', 'ZOOm:ZOOM1:STATE OFF'];
}

// The lines on or off, each group's threshold (sent to its first line: the group follows), and the labels.
function digCommands(a: TekDig, b: TekDig) {
  const out = b.on.flatMap((v, k) => (v !== a.on[k] ? [`SELect:D${k} ${onOff(v)}`] : []));
  b.thr.forEach((v, i) => { if (v !== a.thr[i]) out.push(`D${8 * i}:THReshold ${v}`); });
  b.labels.forEach((v, k) => { if (v !== a.labels[k]) out.push(`D${k}:LABel ${quoted(v)}`); });
  return out;
}

// The bus trigger's bus and condition go out ahead of the type, all of them with it.
const busCommands = (a: TekScope, b: TekScope) => (b.trig.type === 'bus' ? busTrigCommands(a.trig.type === 'bus' ? a.busTrig : null, b.busTrig) : []);

export function settingCommands(a: TekScope, b: TekScope): string[] {
  const chans = b.ch.flatMap((c, k) => (a.ch[k] ? changed(a.ch[k], c, chFields(`CH${k + 1}`)) : []));
  return [...chans, ...digCommands(a.dig, b.dig), ...changed(a, b, SCOPE_FIELDS), ...busCommands(a, b), ...trigCommands(a.trig, b.trig), ...(b.run !== a.run ? runCommands(b.run) : []), ...mathCommands(a.math, b.math), ...zoomCommands(a.zoom, b.zoom)];
}

const runCommands = (r: TekRunMode) =>
  r === 'STOP' ? ['ACQuire:STATE STOP'] : r === 'SINGLE' ? ['ACQuire:STOPAfter SEQuence', 'ACQuire:STATE RUN'] : ['ACQuire:STOPAfter RUNSTop', 'ACQuire:STATE RUN'];

// Where the screen's 10 divisions sit, trigger-relative (s): from the delay, or the pretrigger percentage.
export function screenWindow(s: Pick<TekScope, 'tdiv' | 'delayOn' | 'delay' | 'pos'>) {
  const span = DIVS_X * s.tdiv;
  return { t0: s.delayOn ? s.delay - span / 2 : -(s.pos / 100) * span, span };
}

// The record's time span (trigger-relative): from its preamble once one is read (`rec`: XZERO, XINCR and the points),
// else the model's (the screen's 10 divisions, placed as recordStart: right until the rate reaches its limit).
export type TekRecord = { t0: number; span: number; xinc: number };
export function recordWindow(s: Pick<TekScope, 'tdiv' | 'delayOn' | 'delay' | 'pos' | 'recLen'>, rec?: TekRecord | null): TekRecord {
  if (rec) return rec;
  const span = DIVS_X * s.tdiv;
  return { t0: recordStart({ ...s, hpos: s.pos }, span), span, xinc: span / s.recLen };
}

// The time the plot shows: the zoom's window (10 divisions of its scale about its centre), else the screen's.
export function viewWindow(s: TekScope, rec?: TekRecord | null) {
  if (!s.zoom.on) return screenWindow(s);
  const r = recordWindow(s, rec), span = DIVS_X * s.zoom.scale;
  return { t0: r.t0 + (s.zoom.pos / 100) * r.span - span / 2, span };
}

// The zoom's s/div choices for a record: the timebase's 1-2-4 steps from 10 samples a division (or a 5000th of the
// record's tenth, the scope's largest factor) to half the record's tenth (×2). Live, 10 k at 400 µs/div: 4 µs–200 µs;
// 1 M at 4 µs/div (200 µs): 4 ns–10 µs. The scope rounds a value between them down.
export function zoomScales(r: TekRecord) {
  const lo = Math.max(10 * r.xinc, r.span / DIVS_X / 5000), hi = r.span / DIVS_X / 2;
  return TDIVS.filter((x) => x >= lo * (1 - 1e-6) && x <= hi * (1 + 1e-6));
}
export const zoomFactor = (s: TekScope, r: TekRecord) => r.span / DIVS_X / s.zoom.scale;

// The points (1-based, as DATa:STARt / STOP) to read for a zoom: its window and one more on each side (a drag shows
// data before the next read; a part costs the scope's fixed ~55 ms whatever its size), within the record.
export const zoomRange = (s: TekScope, r: TekRecord, recLen: number) => partRange(viewWindow(s, r), r, recLen);
// The points of a record `r` of `recLen` covering the window `v` and one more on each side.
export function partRange(v: { t0: number; span: number }, r: TekRecord, recLen: number) {
  const a = Math.max(1, Math.floor((v.t0 - v.span - r.t0) / r.xinc) + 1), b = Math.min(recLen, Math.ceil((v.t0 + 2 * v.span - r.t0) / r.xinc) + 1);
  return { start: Math.min(a, recLen), stop: Math.max(b, Math.min(a, recLen)) };
}

// The zoom's overview bar (views/tekThumb.ts): the scope sends no thinned record, so its columns are made here.
// A frame's minimum and maximum in each of `n` columns across `r`; each column also takes its left neighbour's last
// point, so a step between two columns shows as a line, not a gap. NaN: no point there.
export function columns(f: Frame, r: TekRecord, n: number) {
  const lo = new Float32Array(n).fill(Infinity), hi = new Float32Array(n).fill(-Infinity), last = new Float32Array(n).fill(NaN);
  const k = n / r.span;
  f.volts.forEach((x, i) => {
    const j = Math.floor((f.xorig + i * f.xinc - r.t0) * k + 1e-9);
    if (j < 0 || j >= n) return;
    lo[j] = Math.min(lo[j], x);
    hi[j] = Math.max(hi[j], x);
    last[j] = x;
  });
  // Each column joined to the last point before it (an empty column after points: that point alone).
  for (let j = 0, prev = NaN; j < n; j++) {
    if (!Number.isNaN(prev)) { lo[j] = Math.min(lo[j], prev); hi[j] = Math.max(hi[j], prev); }
    if (lo[j] === Infinity) lo[j] = hi[j] = NaN;
    if (!Number.isNaN(last[j])) prev = last[j];
  }
  return { lo, hi };
}

// ---------------------------------------------------------------- AFG and AUX OUT (option AFG, MDO3000)
// The functions (AFG:FUNCtion), as sent and as the scope answers them (VERBose off: the short form, on: the long one;
// matched on the short form as a prefix). maxHz: the manual's limit (0: no frequency, NOISe and DC); amp: the most
// Vpp into a high impedance (50 Ω: half), at least 20 mV (10 mV).
export type TekAfgFn = 'SINE' | 'SQUARE' | 'PULSE' | 'RAMP' | 'NOISE' | 'DC' | 'SINC' | 'GAUSSIAN' | 'LORENTZ' | 'ERISE' | 'EDECAY' | 'HAVERSINE' | 'CARDIAC' | 'ARBITRARY';
export const AFG_FUNCS: { id: TekAfgFn; short: string; maxHz: number; amp: number }[] = [
  { id: 'SINE', short: 'SINE', maxHz: 50e6, amp: 5 }, { id: 'SQUARE', short: 'SQU', maxHz: 25e6, amp: 5 },
  { id: 'PULSE', short: 'PULS', maxHz: 25e6, amp: 5 }, { id: 'RAMP', short: 'RAMP', maxHz: 500e3, amp: 5 },
  { id: 'NOISE', short: 'NOIS', maxHz: 0, amp: 5 }, { id: 'DC', short: 'DC', maxHz: 0, amp: 5 },
  { id: 'SINC', short: 'SINC', maxHz: 2e6, amp: 3 }, { id: 'GAUSSIAN', short: 'GAUS', maxHz: 5e6, amp: 2.5 },
  { id: 'LORENTZ', short: 'LOREN', maxHz: 5e6, amp: 2.4 }, { id: 'ERISE', short: 'ERIS', maxHz: 5e6, amp: 2.5 },
  { id: 'EDECAY', short: 'EDECA', maxHz: 5e6, amp: 2.5 }, { id: 'HAVERSINE', short: 'HAVERSIN', maxHz: 5e6, amp: 5 },
  { id: 'CARDIAC', short: 'CARD', maxHz: 500e3, amp: 5 }, { id: 'ARBITRARY', short: 'ARB', maxHz: 25e6, amp: 5 },
];
export const afgFn = (id: TekAfgFn) => AFG_FUNCS.find((f) => f.id === id)!;
export const AFG_MIN_HZ = 0.1;
// Offset: ±2.5 V into a high impedance, ±1.25 V into 50 Ω; the high level at most 5 V (2.5 V). The scope clamps a
// combination it can't make (the panel reads it back). Duty 10–90 %, symmetry 0–100 %, pulse width at least 10 ns
// and 10–90 % of the period, noise 0–100 %.
export const afgLimits = (load: TekAfgLoad) => {
  const k = load === 'FIFTY' ? 0.5 : 1;
  return { offset: 2.5 * k, high: 5 * k, minAmp: 0.02 * k };
};

type TekAfgLoad = 'HIGHZ' | 'FIFTY';
// AUX OUT (AUXout:SOUrce, live 2026-12-16): ATRIGGER, the A trigger (3.3 V while armed, low ~20 ns after the
// trigger); AFG, the AFG's sync (a 0–3.3 V square at its frequency, 50 % whatever the function, rising where each
// period starts; ~0 V while the AFG output is off). REFOut answers "Hardware missing" (241) on the MDO3104.
export type TekAux = 'ATRIGGER' | 'AFG';
export type TekAfg = {
  out: boolean; fn: TekAfgFn; freq: number; amp: number; offset: number;
  duty: number; width: number; sym: number; noise: boolean; noisePct: number; load: TekAfgLoad; aux: TekAux;
};
export const AFG_QUERY = 'AFG:FUNCtion?;:AFG:FREQuency?;:AFG:AMPLitude?;:AFG:OFFSet?;:AFG:SQUare:DUty?;:AFG:PULse:WIDth?;:AFG:RAMP:SYMmetry?;:AFG:NOISEAdd:STATE?;:AFG:NOISEAdd:PERCent?;:AFG:OUTPut:LOAd:IMPEDance?;:AFG:OUTPut:STATE?;:AUXout:SOUrce?';
export function afgOf(u: readonly (string | Uint8Array)[]): TekAfg {
  const s = (k: number) => String(u[k] ?? '').toUpperCase();
  const fn = AFG_FUNCS.find((f) => s(0).startsWith(f.short))?.id ?? 'SINE';
  return { fn, freq: +s(1), amp: +s(2), offset: +s(3), duty: +s(4), width: +s(5), sym: +s(6), noise: s(7) === '1' || s(7) === 'ON', noisePct: +s(8),
    load: s(9).startsWith('FIF') ? 'FIFTY' : 'HIGHZ', out: s(10) === '1' || s(10) === 'ON', aux: s(11).startsWith('AFG') ? 'AFG' : 'ATRIGGER' };
}

// What changed, as commands. As the manual asks, the load before any level (the levels are scaled by it), then the
// function (the limits follow it) and its values; the output turned off first, or on last.
const AFG_FIELDS: Field<TekAfg>[] = [
  ['load', 'AFG:OUTPut:LOAd:IMPEDance'], ['fn', 'AFG:FUNCtion'], ['freq', 'AFG:FREQuency'], ['amp', 'AFG:AMPLitude'], ['offset', 'AFG:OFFSet'],
  ['duty', 'AFG:SQUare:DUty'], ['width', 'AFG:PULse:WIDth'], ['sym', 'AFG:RAMP:SYMmetry'], ['noisePct', 'AFG:NOISEAdd:PERCent'],
  ['noise', 'AFG:NOISEAdd:STATE', onOff], ['aux', 'AUXout:SOUrce'],
];
export function afgCommands(a: TekAfg, b: TekAfg): string[] {
  const out = changed(a, b, AFG_FIELDS);
  if (a.out === b.out) return out;
  return b.out ? [...out, 'AFG:OUTPut:STATE ON'] : ['AFG:OUTPut:STATE OFF', ...out];
}

// ---------------------------------------------------------------- DVM (option DVM, MDO3000)
// Its modes (DVM:MODe; answered FREQ with VERBose off, FREQUENCY on). The DVM measures a channel's input whether the
// channel is on or not, and whether the scope runs or not (live), ~4 readings a second.
export type TekDvmMode = 'OFF' | 'DC' | 'ACRMS' | 'ACDCRMS' | 'FREQUENCY';
export const DVM_MODES: { id: TekDvmMode; label: string; unit: string }[] = [
  { id: 'DC', label: N_('DC'), unit: 'V' }, { id: 'ACRMS', label: N_('AC RMS'), unit: 'V' },
  { id: 'ACDCRMS', label: N_('AC+DC RMS'), unit: 'V' }, { id: 'FREQUENCY', label: N_('Frequency'), unit: 'Hz' },
];
// src: what its source channel reads.
export const dvmUnit = (m: TekDvmMode, src: Unit) => (m === 'FREQUENCY' ? 'Hz' : src);
// src: the channel 0–3; auto: the DVM's auto range, which moves that channel's V/div (one 1-2-5 step a second, live).
export type TekDvm = { mode: TekDvmMode; src: number; auto: boolean };
export const DVM_QUERY = 'DVM:MODe?;:DVM:SOUrce?;:DVM:AUTORange?';
export function dvmOf(u: readonly (string | Uint8Array)[]): TekDvm {
  const s = (k: number) => String(u[k] ?? '').trim().toUpperCase();
  const m = s(0);
  const mode: TekDvmMode = m.startsWith('FREQ') ? 'FREQUENCY' : m === 'ACDCRMS' || m === 'ACRMS' || m === 'DC' ? m : 'OFF';
  return { mode, src: Math.max(0, (+s(1).replace(/^CH/, '') || 1) - 1), auto: s(2) === '1' || s(2) === 'ON' };
}
const DVM_FIELDS: Field<TekDvm>[] = [['src', 'DVM:SOUrce', (k: number) => `CH${k + 1}`], ['mode', 'DVM:MODe'], ['auto', 'DVM:AUTORange', onOff]];
export const dvmCommands = (a: TekDvm, b: TekDvm) => changed(a, b, DVM_FIELDS);

// A reading line (~5 ms): the value, the frequency (AC modes: the readout's second line), the scope's history (its
// average, maximum and minimum over the history period), its minimum and maximum since the last mode, source change
// or RESET, the source channel's V/div (auto range moves it), then *ESR? (the DVM's qualifiers are events).
// 9.91E+37: no value (yet: ~70 ms after a change; never with the mode off).
export const dvmReadQuery = (d: TekDvm) =>
  `DVM:MEASUrement:VALue?;:DVM:MEASUrement:${hasFreq(d.mode) ? 'FREQuency' : 'VALue'}?;${['HIStory:AVErage', 'HIStory:MAXimum', 'HIStory:MINImum', 'INFMAXimum', 'INFMINimum'].map((x) => `:DVM:MEASUrement:${x}?`).join(';')};:CH${d.src + 1}:SCAle?;*ESR?`;
// The frequency beside an AC reading; asked of DC it raises 552 "Frequency too low" on each query without a signal.
const hasFreq = (m: TekDvmMode) => m === 'ACRMS' || m === 'ACDCRMS';
const NO_VALUE = 9.9e37;
const num = (x: string | Uint8Array | undefined) => { const v = +String(x ?? ''); return Number.isFinite(v) && Math.abs(v) < NO_VALUE ? v : null; };
// lsd: one count of the readout (its mantissa's last digit: 7.113E-01 is 1e-4); parsed, exact: 10 ** −4 differs by an
// ulp between V8 versions (Node 22 vs 26).
export type TekDvmReading = { v: number | null; lsd: number; freq: number | null; avg: number | null; max: number | null; min: number | null; infMax: number | null; infMin: number | null; vdiv: number; esr: number };
export function dvmReadingOf(u: readonly (string | Uint8Array)[], d: TekDvm): TekDvmReading {
  const text = String(u[0] ?? '').trim(), m = /^[-+]?\d*\.(\d+)E([-+]?\d+)$/i.exec(text);
  const v = num(u[0]);
  // The history before its first period (~0.8 s after a change) answers 0 for all three.
  const none = !+String(u[2]) && !+String(u[3]) && !+String(u[4]) && v !== 0;
  return {
    v, lsd: m ? Number(`1e${+m[2] - m[1].length}`) : 0, freq: hasFreq(d.mode) ? num(u[1]) : null,
    avg: none ? null : num(u[2]), max: none ? null : num(u[3]), min: none ? null : num(u[4]), infMax: num(u[5]), infMin: num(u[6]),
    vdiv: +String(u[7]), esr: +String(u[8]) || 0,
  };
}

// The scope's measurement qualifiers as events (540–559 "Measurement warning, …", 2200–2239 "Measurement error, …"):
// each DVM query without a value raises 2224 "WAIT calculating", a FREQuency? without a signal 552, so they can fill
// the queue (350 "Queue overflow"). The panel shows them on the DVM's readout, not as errors.
export const eventCode = (e: string) => parseInt(e, 10);
export const isMeasEvent = (e: string) => { const k = eventCode(e); return (k >= 540 && k < 560) || (k >= 2200 && k < 2240 && k !== MATH_REFUSED) || k === 350; };
export const MATH_REFUSED = 2235; // "invalid math description"

// ---------------------------------------------------------------- Bode (io/bode.ts)
// A point's timebase: at least four periods on the screen's 10 divisions (4 to 10 with the 1-2-4 steps).
export const bodeTdiv = (f: number) => TDIVS.find((x) => DIVS_X * x >= 3.999 / f) ?? TDIVS[TDIVS.length - 1];
// A sweep's time (s), from the MDO3104's: the settle, the acquisition, two waveforms.
export const tekBodeEta = (plan: number[]) => plan.reduce((s, f) => s + bodeSettle(f) + 0.37 + 1.2 * DIVS_X * bodeTdiv(f), 0);
