// The Tektronix A trigger's settings both ways: edge, pulse width, timeout, runt, rise / fall time, logic pattern, setup
// and hold, video. Pure. As measured on an MDO3104 (fw 1.31, 2026-12-23): every type shares one source and each
// channel's own levels (the level is the lower threshold; an upper one below it is moved to it, and the other way
// round), while polarity, condition and time are each type's own. A line's level is its group's threshold (TekDig).
// Words are held in SCPI's short form, which the long answers (VERBose on) start with.
import { changed, type Field } from './commands';

export const DIG_LINES = 16;
export const DIG_SRC = 4; // a line k as DIG_SRC + k (0–3: the channels)
export const LINE_SRC = -2; // the AC line; −1: a source the panel does not offer (AUX, an MDO4000's RF)
export const isDigSrc = (src: number) => src >= DIG_SRC;
export const trigSrcOf = (s: string) => (/^CH[1-4]$/.test(s) ? +s[2] - 1 : /^D\d+$/.test(s) && +s.slice(1) < DIG_LINES ? DIG_SRC + +s.slice(1) : s.startsWith('LINE') ? LINE_SRC : -1);
export const srcName = (src: number) => (src === LINE_SRC ? 'LINE' : src < 0 ? 'NONE' : isDigSrc(src) ? `D${src - DIG_SRC}` : `CH${src + 1}`);

export type TekTrigType = 'edge' | 'width' | 'timeout' | 'runt' | 'rise' | 'logic' | 'sethold' | 'video' | 'bus';
type TekSlope = 'RIS' | 'FALL' | 'EITH';
type TrigPol = 'POS' | 'NEG' | 'EIT';
type TrigWhen = 'LESS' | 'MORE' | 'EQ' | 'UNEQ';
export const COUPLINGS = ['DC', 'AC', 'HFR', 'LFR', 'NOISE'] as const;
export const LOGIC_FNS = ['AND', 'OR', 'NAN', 'NOR'] as const;
export const VIDEO_STDS = ['NTS', 'PAL', 'SECAM', 'HD480P60', 'HD576P50', 'HD720P30', 'HD720P50', 'HD720P60', 'HD875I60', 'HD1080P24', 'HD1080SF24', 'HD1080I50', 'HD1080I60',
  'HD1080P25', 'HD1080P30', 'HD1080P50', 'HD1080P60', 'BIL', 'TRIL'] as const;
export type TekTrig = {
  type: TekTrigType;
  src: number; slope: TekSlope; mode: 'AUTO' | 'NORM';
  levels: number[]; uppers: number[]; // V, by channel; uppers: the runt's and rise / fall time's second threshold
  coup: (typeof COUPLINGS)[number]; // the edge's; refused while another type is on
  holdoff: number; // s
  width: { pol: 'POS' | 'NEG'; when: TrigWhen | 'WIT' | 'OUT'; t: number; lo: number; hi: number }; // lo, hi: WIThin and OUTside
  timeout: { pol: 'STAYSH' | 'STAYSL' | 'EIT'; t: number };
  runt: { pol: TrigPol; when: TrigWhen | 'OCC'; t: number };
  rise: { pol: TrigPol; when: 'FAST' | 'SLOW' | 'EQ' | 'UNEQ'; t: number };
  // inputs: a level per source (CH1–CH4, then D0–D15); clk: the source clocking it, −1 none (a pattern, with when and t).
  logic: { inputs: string; fn: (typeof LOGIC_FNS)[number]; when: TrigWhen | 'TRU' | 'FALS'; t: number; clk: number; edge: 'RIS' | 'FALL' };
  sethold: { clk: number; edge: 'RIS' | 'FALL'; data: string; setup: number; hold: number }; // data: sources, "CH2,D0"
  video: { std: (typeof VIDEO_STDS)[number]; sync: 'ODD' | 'EVEN' | 'ALLF' | 'ALLL' | 'NUM'; line: number; pol: 'POS' | 'NEG' };
};
const INPUTS = DIG_SRC + DIG_LINES;
export const NO_INPUTS = 'X'.repeat(INPUTS);
// The scope's limits, s (it keeps a time to them, on steps of 0.8 ns; setup and hold on their own).
export const TEK_TRIG_TIME = { lo: 4e-9, hi: 8 }, HOLDOFF = { lo: 20e-9, hi: 8 }, SETUP = { lo: -0.5e-9, hi: 1.024e-3 }, HOLD = { lo: 1e-9, hi: 1.024e-3 };
export const TRIG_INITIAL: TekTrig = {
  type: 'edge', src: 0, slope: 'RIS', mode: 'AUTO', levels: [0, 0, 0, 0], uppers: [0, 0, 0, 0], coup: 'DC', holdoff: 20e-9,
  width: { pol: 'POS', when: 'LESS', t: 8e-9, lo: 8e-9, hi: 12e-9 }, timeout: { pol: 'STAYSH', t: 8e-9 }, runt: { pol: 'POS', when: 'OCC', t: 8e-9 }, rise: { pol: 'POS', when: 'SLOW', t: 8e-9 },
  logic: { inputs: NO_INPUTS, fn: 'AND', when: 'TRU', t: 8e-9, clk: -1, edge: 'RIS' }, sethold: { clk: 0, edge: 'RIS', data: '', setup: 8e-9, hold: 8e-9 },
  video: { std: 'NTS', sync: 'ALLL', line: 1, pol: 'POS' },
};
// The types whose level (and second one) lies on the source's trace: those a marker on the plot sets.
export const hasLevel = (type: TekTrigType) => ['edge', 'width', 'timeout', 'runt', 'rise'].includes(type);
// Odd and even fields: an interlaced standard's (refused for the others, event 221; a change to one makes it all fields).
export const hasFields = (std: TekTrig['video']['std']) => !/^(HD\d+P|BIL|TRIL)/.test(std);
export const hasUpper = (type: TekTrigType) => type === 'runt' || type === 'rise';

const A = 'TRIGger:A:';
const each = <T>(n: number, f: (k: number) => T) => Array.from({ length: n }, (_, k) => f(k));
const inputsOf = (n: number, lines: number) => [...each(n, (k) => k), ...each(lines, (k) => DIG_SRC + k)];
// Every setting of a scope of `n` channels and `lines` lines (~31 ms for the 66 answers).
export const trigQuery = (n: number, lines: number) => [
  'TYPe', 'PULse:CLAss', 'LOGIc:CLAss', 'EDGE:SOUrce', 'EDGE:SLOpe', 'EDGE:COUPling', 'MODe', 'HOLDoff:TIMe',
  ...each(n, (k) => `LEVel:CH${k + 1}`), ...each(n, (k) => `UPPerthreshold:CH${k + 1}`),
  'PULSEWidth:POLarity', 'PULSEWidth:WHEn', 'PULSEWidth:WIDth', 'PULSEWidth:LOWLimit', 'PULSEWidth:HIGHLimit', 'TIMEOut:POLarity', 'TIMEOut:TIMe',
  'RUNT:POLarity', 'RUNT:WHEn', 'RUNT:WIDth', 'TRANsition:POLarity', 'TRANsition:WHEn', 'TRANsition:DELTatime',
  'LOGIc:FUNCtion', 'LOGIc:PATtern:WHEn', 'LOGIc:PATtern:DELTatime', 'LOGIc:INPut:CLOCk:SOUrce', 'LOGIc:INPut:CLOCk:EDGE', ...inputsOf(n, lines).map((i) => `LOGIc:INPut:${srcName(i)}`),
  'SETHold:CLOCk:SOUrce', 'SETHold:CLOCk:EDGE', 'SETHold:DATa:SOUrce', 'SETHold:SETTime', 'SETHold:HOLDTime',
  'VIDeo:STANdard', 'VIDeo:SYNC', 'VIDeo:LINE', 'VIDeo:POLarity',
].map((x) => `${A}${x}?`).join(';:');
export const trigAnswers = (n: number, lines: number) => 35 + 3 * n + lines;

// The word of `list` an answer starts with, else the first.
const pick = <T extends string>(list: readonly T[], s: string) => list.find((w) => s.startsWith(w)) ?? list[0];
const WHENS = ['LESS', 'MORE', 'EQ', 'UNEQ'] as const, POLS = ['POS', 'NEG', 'EIT'] as const, TWO = ['POS', 'NEG'] as const, EDGES = ['RIS', 'FALL'] as const;
// Under TYPe, a pulse's and the logic's CLAss say which.
const PULSES: Record<string, TekTrigType> = { RUN: 'runt', TRA: 'rise', TIM: 'timeout' };
const typeOf = (type: string, pulse: string, logic: string): TekTrigType =>
  ({ PUL: PULSES[pulse.slice(0, 3)] ?? 'width', LOG: logic.startsWith('SETH') ? 'sethold' : 'logic', VID: 'video', BUS: 'bus' } as Record<string, TekTrigType>)[type.slice(0, 3)] ?? 'edge';
export function trigOf(u: readonly (string | Uint8Array)[], n: number, lines: number): TekTrig {
  let at = 0;
  const s = () => String(u[at++] ?? ''), v = () => +s(), many = <T>(k: number, f: () => T) => Array.from({ length: k }, f);
  // The fields below are read in the order of trigQuery.
  const type = typeOf(s(), s(), s()), src = trigSrcOf(s()), slope = pick(['RIS', 'FALL', 'EITH'], s()), coup = pick(COUPLINGS, s());
  const mode = pick(['AUTO', 'NORM'], s()), holdoff = v(), levels = many(n, v), uppers = many(n, v);
  const width = { pol: pick(TWO, s()), when: pick([...WHENS, 'WIT', 'OUT'], s()), t: v(), lo: v(), hi: v() };
  const timeout = { pol: pick(['STAYSH', 'STAYSL', 'EIT'], s()), t: v() };
  const runt = { pol: pick(POLS, s()), when: pick(['OCC', ...WHENS], s()), t: v() };
  const rise = { pol: pick(POLS, s()), when: pick(['SLOW', 'FAST', 'EQ', 'UNEQ'], s()), t: v() };
  const [fn, when, t, clk, edge] = [pick(LOGIC_FNS, s()), pick(['TRU', 'FALS', ...WHENS], s()), v(), trigSrcOf(s()), pick(EDGES, s())] as const;
  const inputs = [...NO_INPUTS];
  for (const i of inputsOf(n, lines)) { const w = s(); inputs[i] = w.startsWith('H') ? '1' : w.startsWith('L') ? '0' : 'X'; }
  const sClk = trigSrcOf(s()), sEdge = pick(EDGES, s()), data = s();
  const sethold = { clk: sClk, edge: sEdge, data: data.startsWith('NON') ? '' : data, setup: v(), hold: v() };
  const video = { std: pick(VIDEO_STDS, s()), sync: pick(['ODD', 'EVEN', 'ALLF', 'ALLL', 'NUM'], s()), line: v(), pol: pick(TWO, s()) };
  return { type, src, slope, mode, levels, uppers, coup, holdoff, width, timeout, runt, rise, logic: { inputs: inputs.join(''), fn, when, t, clk, edge }, sethold, video };
}

const TYPE: Record<TekTrigType, string[]> = {
  edge: ['TYPe EDGE'], width: ['TYPe PULSe', 'PULse:CLAss WIDth'], timeout: ['TYPe PULSe', 'PULse:CLAss TIMEOut'], runt: ['TYPe PULSe', 'PULse:CLAss RUNt'], rise: ['TYPe PULSe', 'PULse:CLAss TRANsition'],
  logic: ['TYPe LOGIc', 'LOGIc:CLAss LOGIC'], sethold: ['TYPe LOGIc', 'LOGIc:CLAss SETHold'], video: ['TYPe VIDeo'],
  bus: ['TYPe BUS'], // its bus and condition: busTrig.ts
};
const BASE: Field<TekTrig>[] = [['slope', 'EDGE:SLOpe'], ['mode', 'MODe'], ['holdoff', 'HOLDoff:TIMe']];
const WIDTH: Field<TekTrig['width']>[] = [['pol', 'PULSEWidth:POLarity'], ['when', 'PULSEWidth:WHEn'], ['t', 'PULSEWidth:WIDth'], ['lo', 'PULSEWidth:LOWLimit'], ['hi', 'PULSEWidth:HIGHLimit']];
const TIMEOUT: Field<TekTrig['timeout']>[] = [['pol', 'TIMEOut:POLarity'], ['t', 'TIMEOut:TIMe']];
const RUNT: Field<TekTrig['runt']>[] = [['pol', 'RUNT:POLarity'], ['when', 'RUNT:WHEn', (w: string) => (w === 'OCC' ? 'OCCURS' : w)], ['t', 'RUNT:WIDth']];
const RISE: Field<TekTrig['rise']>[] = [['pol', 'TRANsition:POLarity'], ['when', 'TRANsition:WHEn'], ['t', 'TRANsition:DELTatime']];
const LOGIC: Field<TekTrig['logic']>[] = [['fn', 'LOGIc:FUNCtion'], ['when', 'LOGIc:PATtern:WHEn'], ['t', 'LOGIc:PATtern:DELTatime'], ['clk', 'LOGIc:INPut:CLOCk:SOUrce', srcName], ['edge', 'LOGIc:INPut:CLOCk:EDGE']];
const SETHOLD: Field<TekTrig['sethold']>[] = [['clk', 'SETHold:CLOCk:SOUrce', srcName], ['edge', 'SETHold:CLOCk:EDGE'], ['data', 'SETHold:DATa:SOUrce', (d: string) => d || 'NONE'], ['setup', 'SETHold:SETTime'], ['hold', 'SETHold:HOLDTime']];
const VIDEO: Field<TekTrig['video']>[] = [['std', 'VIDeo:STANdard'], ['sync', 'VIDeo:SYNC', (w: string) => (w === 'NUM' ? 'NUMERic' : w)], ['line', 'VIDeo:LINE'], ['pol', 'VIDeo:POLarity']];
const WORD: Record<string, string> = { '1': 'HIGH', '0': 'LOW', X: 'X' };
const byChannel = (a: number[], b: number[], head: string) => b.flatMap((v, k) => (v !== a[k] ? [`${head}:CH${k + 1} ${v}`] : []));

// The type first: the edge's coupling is refused while another is on (live, event 221), so it goes out only with it on.
// The source next (one for every type); one the panel does not offer is left alone.
export function trigCommands(u: TekTrig, t: TekTrig) {
  return [
    ...(t.type !== u.type ? TYPE[t.type] : []),
    ...(t.src !== u.src && t.src !== -1 ? [`EDGE:SOUrce ${srcName(t.src)}`] : []),
    ...changed(u, t, t.type === 'edge' ? [...BASE, ['coup', 'EDGE:COUPling']] : BASE),
    ...byChannel(u.levels, t.levels, 'LEVel'), ...byChannel(u.uppers, t.uppers, 'UPPerthreshold'),
    ...changed(u.width, t.width, WIDTH), ...changed(u.timeout, t.timeout, TIMEOUT), ...changed(u.runt, t.runt, RUNT), ...changed(u.rise, t.rise, RISE),
    ...changed(u.logic, t.logic, LOGIC), ...[...t.logic.inputs].flatMap((v, i) => (v !== u.logic.inputs[i] ? [`LOGIc:INPut:${srcName(i)} ${WORD[v]}`] : [])),
    ...changed(u.sethold, t.sethold, SETHOLD), ...changed(u.video, t.video, VIDEO),
  ].map((c) => A + c);
}
