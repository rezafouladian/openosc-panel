// The Siglent SDS1000X-E oscilloscope: its SCPI answers' framing, settings and waveform format (SDS Series
// Programming Guide), and the panel's settings model. Pure, no device access (io talks to the scope).
//
// The waveform comes back as `C1:WF DAT2,#9<9 digits: length><one signed byte a sample>` (WFSU sparsing), and the
// manual's formulas give the values: voltage = code × (V/div ÷ 25) − offset; the first point at
// trigger delay − (time/div × 14 ÷ 2), 14 divisions across. The answer's ending flag (0A 0A, one 0A for DESC) is not
// part of the block: the link drops it as blank messages.
import { scpiCut } from '../scpi';
import { triggerCommands, triggerOf, type SdsTrig } from './trig';

// ---------------------------------------------------------------- message framing
// An answer is text, a quoted string, or a block after a text head ("C1:WF DAT2,#9…"), possibly several joined by
// ';', ended by '\n' (src/scpi.ts).
export { blockOf, realMessage, textOf } from '../scpi';

// The SDS's cut: a block may follow text in the same message (the Tektronix's SCPI has blocks only at a unit's start).
export const sdsCut = (b: Uint8Array) => scpiCut(b, true);

// The number in "TDIV 5.00E-04S" (the unit suffix ignored), NaN when there is none.
export function settingValue(reply: string): number {
  const m = /([-+]?[\d.]+(?:E[-+]?\d+)?)/i.exec(reply.trim().replace(/^[A-Z][\w:]*\s+/i, ''));
  return m ? +m[1] : NaN;
}

// ---------------------------------------------------------------- waveforms
// One sample a byte, signed: a byte above 127 is negative (manual, "How to use the data recovery waveform").
export const codeOf = (b: number) => (b > 127 ? b - 255 : b);
// A sample at or past this code is clipped (the screen is ±100). On the live SDS1204X-E the ADC's ends: a trace pushed
// off the screen by its offset levels off at codes 123–124 (−123–−124 below), the probe square clipped at 0.2 V/div at
// 122–123 (mostly 122); unclipped, that square filled the screen at 101.
export const CLIP_CODE = 122;
// Voltage of a code: code × (V/div ÷ 25) − offset (25 codes a division).
export const voltOf = (code: number, vdiv: number, offset: number) => code * (vdiv / 25) - offset;
// The time axis of a read: the first point at trigger delay − 7 divisions, one sample interval (× sparsing) apart.
export const timeOf = (k: number, trdl: number, tdiv: number, dt: number) => trdl - 7 * tdiv + k * dt;

// ---------------------------------------------------------------- settings
export const DIVS_X = 14, DIVS_Y = 8;
export type SdsChannel = { on: boolean; vdiv: number; offset: number; coupling: 'DC' | 'AC' | 'GND'; attn: number; bwLimit: boolean };
type SdsTrigMode = 'AUTO' | 'NORMAL' | 'SINGLE' | 'STOPPED';
export type SdsScope = {
  ch: SdsChannel[];
  tdiv: number;
  trdl: number; // trigger delay: the trigger's time at the screen centre (s)
  trig: SdsTrig;
  trigMode: SdsTrigMode;
  acq: SdsAcqMode | null; // null when the scope's answer is not known
  navg: number; // captures averaged
  depth: number; // memory depth: a step of DEPTHS (0–3), -1 when the scope's answer is not known
};

// How the scope makes each point (`ACQW`, from the programming guide; the counts from the user manual: 4 to 1024).
export const ACQ_MODES = ['SAMPLING', 'PEAK_DETECT', 'AVERAGE', 'HIGH_RES'] as const;
export type SdsAcqMode = typeof ACQ_MODES[number];
export const NAVGS = [4, 16, 32, 64, 128, 256, 512, 1024];
function acqOf(a: string) {
  const [mode = '', n = ''] = (a.split(/\s+/)[1] ?? '').toUpperCase().split(',');
  return { acq: ACQ_MODES.find((m) => m === mode) ?? null, navg: +n || null };
}

// Memory depth (`MSIZ`), the record's longest, in four steps (live SDS1204X-E, 2026-12-19): 14K–14M with one channel
// of each pair (CH1/CH2, CH3/CH4) on, half that (7K–7M) once both of a pair are on; the other family's values are
// ignored, and the scope keeps the step when a channel turns on or off (1.4M became 700K with CH2 on; 70K came back
// as 140K with it off). A shorter time/div records less. A waveform read costs the scope ~12 ms at 14K and 140K,
// ~24 ms at 1.4M, ~126 ms at 14M.
const DEPTHS = [['14K', '140K', '1.4M', '14M'], ['7K', '70K', '700K', '7M']];
const paired = (ch: readonly { on: boolean }[]) => (ch[0]?.on && ch[1]?.on) || (ch[2]?.on && ch[3]?.on) ? 1 : 0;
export const depthNames = (ch: readonly { on: boolean }[]) => DEPTHS[paired(ch)];
const depthOf = (a: string) => {
  const v = a.split(/\s+/).at(-1)?.toUpperCase() ?? '';
  return Math.max(DEPTHS[0].indexOf(v), DEPTHS[1].indexOf(v));
};

// The scope's V/div steps at the probe's tip (its VDIV setting, the ADC scale: the manual's waveform formula uses it as
// code ÷ 25). VDIV follows the probe ratio: on the live SDS1204X-E 500 µV–10 V at ×1, 5 mV–100 V at ×10 (a value
// past either end is taken as the end), and a change of the ratio rescales it (1 V at ×10 became 100 mV at ×1).
const VDIVS = [-4, -3, -2, -1, 0, 1].flatMap((e) => [1, 2, 5].map((m) => +(m * 10 ** e).toPrecision(1))).filter((x) => x >= 5e-4 && x <= 10);
export const vdivs = (attn: number) => VDIVS.map((v) => +(v * attn).toPrecision(6));
export const ATTENS = [0.1, 0.2, 0.5, 1, 2, 5, 10, 20, 50, 100, 200, 500, 1000, 2000, 5000, 10000];
export const COUPLINGS = [{ id: 'DC' as const, label: 'DC' }, { id: 'AC' as const, label: 'AC' }, { id: 'GND' as const, label: 'GND' }];
// The scope's coupling codes: D1M (DC, 1 MΩ), A1M (AC), D50, A50, GND.
const couplingCode = (c: 'DC' | 'AC' | 'GND') => (c === 'DC' ? 'D1M' : c === 'AC' ? 'A1M' : 'GND');
const couplingOf = (code: string): 'DC' | 'AC' | 'GND' => (code.startsWith('A') ? 'AC' : code.startsWith('G') ? 'GND' : 'DC');
// Time/div: 1-2-5 a decade from 1 ns to 50 s.
export const TDIVS = [-9, -8, -7, -6, -5, -4, -3, -2, -1, 0, 1].flatMap((e) => [1, 2, 5].map((m) => +(m * 10 ** e).toPrecision(1)));
// The step before or after `v` in `list` (sorted): the scope rounds a typed value to its own steps.
export { stepIn } from '../format';

// ---------------------------------------------------------------- settings ⇄ SCPI
// Every query but the first absolute with a leading ':' (the scope swallows a command without one after some
// queries, seen live after C1:TRCP?).
export const STATUS_QUERY = [
  'TDIV?', 'TRDL?', 'SARA?', 'TRMD?', 'TRSE?',
  ...Array.from({ length: 4 }, (_, k) => `C${k + 1}:TRA?;:C${k + 1}:VDIV?;:C${k + 1}:OFST?;:C${k + 1}:CPL?;:C${k + 1}:ATTN?;:C${k + 1}:BWL?;:C${k + 1}:TRLV?;:C${k + 1}:TRSL?;:C${k + 1}:TRCP?`),
  'SAST?', 'MSIZ?', 'ACQW?',
].join(';:');

type SdsStatus = {
  tdiv: number; trdl: number; sara: number; trigMode: SdsTrigMode; triggered: boolean; trig: ReturnType<typeof triggerOf>; depth: number;
  acq: SdsAcqMode | null; navg: number | null;
  ch: SdsChannel[]; levels: number[]; slopes: SdsTrig['slope'][]; couplings: string[]; // per channel, as levels / slopes
};

export function statusOf(a: readonly string[]): SdsStatus {
  const s = (k: number) => a[k] ?? '';
  const ch = Array.from({ length: 4 }, (_, k) => {
    const at = 5 + 9 * k;
    return {
      on: /\bON$/.test(s(at)), vdiv: settingValue(s(at + 1)), offset: settingValue(s(at + 2)),
      coupling: couplingOf(s(at + 3).split(/\s+/).at(-1) ?? ''), attn: settingValue(s(at + 4)) || 10, bwLimit: /\bON$/.test(s(at + 5)),
    };
  });
  const tdiv = settingValue(s(0)), trdl = settingValue(s(1)), sara = settingValue(s(2));
  if (a.length < 41 || !(tdiv > 0 && sara > 0) || !Number.isFinite(trdl) ||
      ch.some((c) => !(c.vdiv > 0 && Number.isFinite(c.offset)))) throw new Error('Incomplete SDS settings');
  return {
    tdiv, trdl, sara,
    // A finished single shot can retain its trigger mode. SAST reports the actual acquisition state.
    trigMode: /STOP/i.test(s(41) + s(3)) ? 'STOPPED' : /SING/.test(s(3)) ? 'SINGLE' : /NORM/.test(s(3)) ? 'NORMAL' : 'AUTO',
    triggered: /\b(trig|arm)/i.test(s(41)), // Normal sweep while triggering: Trig'd, now and then Arm (rearmed); never Arm untriggered
    trig: triggerOf(s(4)),
    depth: depthOf(s(42)), ...acqOf(s(43)),
    ch,
    levels: Array.from({ length: 4 }, (_, k) => settingValue(s(5 + 9 * k + 6))),
    slopes: Array.from({ length: 4 }, (_, k) => slopeOf(s(5 + 9 * k + 7))),
    couplings: Array.from({ length: 4 }, (_, k) => s(5 + 9 * k + 8).split(/\s+/).at(-1) ?? 'DC'),
  };
}

const slopeOf = (a: string): SdsTrig['slope'] => (/WINDOW$/.test(a) ? 'WINDOW' : a.endsWith('NEG') ? 'NEG' : 'POS');

// The commands an edit makes, from the settings last sent.
export function settingCommands(prev: SdsScope, cur: SdsScope): string[] {
  // The depth after the channels: its name follows the channels on.
  const depth = cur.depth !== prev.depth && cur.depth >= 0 ? [`MSIZ ${depthNames(cur.ch)[cur.depth]}`] : [];
  const attn = cur.ch[cur.trig.src]?.attn || 1;
  return [
    ...cur.ch.flatMap((c, k) => channelCommands(prev.ch[k], c, k)), ...depth, ...acqCommands(prev, cur), ...timeCommands(prev, cur),
    ...triggerCommands(prev.trig, cur.trig, attn), ...(cur.trigMode !== prev.trigMode ? [`TRMD ${TRIG_MODES[cur.trigMode]}`] : []),
  ];
}

function channelCommands(p: SdsScope['ch'][number], c: SdsScope['ch'][number], k: number): string[] {
  const n = k + 1, out: string[] = [];
  if (c.on !== p.on) out.push(`C${n}:TRA ${c.on ? 'ON' : 'OFF'}`);
  if (c.vdiv !== p.vdiv) out.push(`C${n}:VDIV ${c.vdiv}`);
  if (c.offset !== p.offset) out.push(`C${n}:OFST ${c.offset}`);
  if (c.coupling !== p.coupling) out.push(`C${n}:CPL ${couplingCode(c.coupling)}`);
  if (c.attn !== p.attn) out.push(`C${n}:ATTN ${c.attn}`);
  if (c.bwLimit !== p.bwLimit) out.push(`C${n}:BWL ${c.bwLimit ? 'ON' : 'OFF'}`);
  return out;
}

function timeCommands(prev: SdsScope, cur: SdsScope): string[] {
  return [...(cur.tdiv !== prev.tdiv ? [`TDIV ${cur.tdiv}`] : []), ...(cur.trdl !== prev.trdl ? [`TRDL ${cur.trdl}`] : [])];
}

function acqCommands(prev: SdsScope, cur: SdsScope): string[] {
  if (!cur.acq || (cur.acq === prev.acq && (cur.acq !== 'AVERAGE' || cur.navg === prev.navg))) return [];
  return [`ACQW ${cur.acq}${cur.acq === 'AVERAGE' ? `,${cur.navg}` : ''}`];
}
const TRIG_MODES: Record<SdsTrigMode, string> = { AUTO: 'AUTO', NORMAL: 'NORM', SINGLE: 'SINGLE', STOPPED: 'STOP' };

// Digital zoom is local to the downloaded screen. The overview and the cursor readouts use the same window.
export function viewWindow(s: SdsScope, { center, factor }: { center: number; factor: number }) {
  const full = DIVS_X * s.tdiv, span = full / factor;
  return { t0: s.trdl + (center - 0.5) * full - span / 2, span };
}
