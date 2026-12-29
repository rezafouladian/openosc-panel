// A saved setup of the Tektronix's scope page: the scope's settings, and the panel's own beside them (the lines' order, buses,
// units, MATH, readouts, cursors). Nothing of the AFG, AUX OUT, the DVM or the spectrum, so loading one turns no output on; nor
// Run / Stop and FastAcq (the scope sends no waveform while it is on). Its texts go out in commands: each is checked for what it may hold.
import { flag, num, parseSetupOf, SETUP_VIEW, viewNow, whole, type Setup } from '../setups';
import { isObj, oneOf, parseFields, type Fields } from '../viewPrefs';
import { savedBuses } from './bus';
import { BUS_QUALS, BUS_TRIG_INITIAL, BUSES_ON, idBits, mostWords, startCond, wordBits, type BusCond, type TekBusTrig, type TrigBus } from './busTrig';
import { ACQ_MODES, asLabel, DESKEW_MAX, NAVGS, NENV_MAX, RECORD_LENGTHS, type TekChannel, type TekDig, type TekScope } from './model';
import { asExpr, SCOPE_WINDOWS, type TekMathSet } from './math';
import { TEK_INITIAL, TEK_VIEW, type TekState } from './store';
import { COUPLINGS, DIG_LINES, DIG_SRC, isDigSrc, LINE_SRC, LOGIC_FNS, NO_INPUTS, srcName, TEK_TRIG_TIME, trigSrcOf, VIDEO_STDS, type TekTrig } from './trig';

const VIEW = { ...TEK_VIEW, ...SETUP_VIEW };
type View = Pick<TekState, keyof typeof VIEW>;
type TekSetup = Setup<TekScope, View>;

const START = TEK_INITIAL.scope, SOURCES = DIG_SRC + DIG_LINES;
const label = (v: unknown) => (typeof v === 'string' ? asLabel(v) : undefined);
const list = <T,>(n: number, one: (v: unknown) => T | undefined) => (v: unknown) => {
  const all = Array.isArray(v) && v.length <= n ? v.map(one) : [];
  return all.length && all.every((x) => x !== undefined) ? (all as T[]) : undefined;
};
const CHANNEL: Fields<TekChannel> = {
  on: flag, scale: num(1e-6, 1e6), pos: num(-100, 100), offset: num(-1e6, 1e6), coupling: oneOf(['DC', 'AC', 'DCREJ'] as const), bw: num(1, 1e11), term: oneOf([50, 75, 1e6]),
  probeGain: num(1e-6, 1e6), inv: flag, deskew: num(-DESKEW_MAX, DESKEW_MAX), label,
};
const DIG: Fields<TekDig> = {
  on: (v) => (Array.isArray(v) && v.length === DIG_LINES ? v.map((x) => x === true) : undefined), thr: (v) => (Array.isArray(v) && v.length === 2 ? (list(2, num(-50, 50))(v) as [number, number] | undefined) : undefined),
  labels: (v) => (Array.isArray(v) && v.length === DIG_LINES ? list(DIG_LINES, label)(v) : undefined),
};

// ---------------------------------------------------------------- the trigger
const TIME = num(0, TEK_TRIG_TIME.hi), src = whole(0, SOURCES - 1), edge = oneOf(['RIS', 'FALL'] as const), two = oneOf(['POS', 'NEG'] as const), three = oneOf(['POS', 'NEG', 'EIT'] as const);
const WHENS = ['LESS', 'MORE', 'EQ', 'UNEQ'] as const, volts = num(-1e6, 1e6);
const part = <T extends object>(was: T, fields: Fields<T>) => (v: unknown): T => ({ ...was, ...parseFields(v, fields) });
const TRIG: Fields<TekTrig> = {
  type: oneOf(['edge', 'width', 'timeout', 'runt', 'rise', 'logic', 'sethold', 'video', 'bus'] as const), src: (v) => (v === LINE_SRC ? LINE_SRC : src(v)),
  slope: oneOf(['RIS', 'FALL', 'EITH'] as const), mode: oneOf(['AUTO', 'NORM'] as const), levels: list(4, volts), uppers: list(4, volts), coup: oneOf(COUPLINGS), holdoff: TIME,
  width: part(START.trig.width, { pol: two, when: oneOf([...WHENS, 'WIT', 'OUT'] as const), t: TIME, lo: TIME, hi: TIME }),
  timeout: part(START.trig.timeout, { pol: oneOf(['STAYSH', 'STAYSL', 'EIT'] as const), t: TIME }),
  runt: part(START.trig.runt, { pol: three, when: oneOf([...WHENS, 'OCC'] as const), t: TIME }),
  rise: part(START.trig.rise, { pol: three, when: oneOf(['FAST', 'SLOW', 'EQ', 'UNEQ'] as const), t: TIME }),
  logic: part(START.trig.logic, {
    inputs: (v) => (typeof v === 'string' && v.length === NO_INPUTS.length && /^[01X]+$/.test(v) ? v : undefined), fn: oneOf(LOGIC_FNS), when: oneOf([...WHENS, 'TRU', 'FALS'] as const),
    t: TIME, clk: (v) => (v === -1 ? -1 : src(v)), edge,
  }),
  sethold: part(START.trig.sethold, { clk: src, edge, data: (v) => (typeof v === 'string' ? sourceList(v, () => true) : undefined), setup: num(-1, 1), hold: num(-1, 1) }),
  video: part(START.trig.video, { std: oneOf(VIDEO_STDS), sync: oneOf(['ODD', 'EVEN', 'ALLF', 'ALLL', 'NUM'] as const), line: whole(1, 4000), pol: two }),
};
// "CH2,D0": the sources of a list the scope has.
const sourceList = (text: string, has: (k: number) => boolean) => text.split(',').map((x) => trigSrcOf(x.trim())).filter((k) => k >= 0 && has(k)).map(srcName).join(',');

// Its patterns must be as long as the bus's fields, as the scope would fill up or cut others.
function condition(v: unknown, bus: TrigBus): BusCond {
  const start = startCond(bus), bits = (n: (len: number) => boolean) => (x: unknown) => (typeof x === 'string' && n(x.length) && /^[01X]*$/.test(x) ? x : undefined);
  const words = (len: number) => len > 0 && len % wordBits(bus) === 0 && len <= wordBits(bus) * mostWords(bus);
  const c = { ...start, ...parseFields<BusCond>(v, {
    on: oneOf(BUSES_ON), id: bits((n) => n === idBits(bus, false) || n === idBits(bus, true)), ext: flag, data: bits(words), hi: bits((n) => (bus.kind === 'lin' ? words(n) : n === 0)), qual: oneOf(BUS_QUALS),
    dir: oneOf(['READ', 'WRITE', 'NOCARE'] as const), frame: oneOf(['DATA', 'REM', 'ERR', 'OVERL'] as const), err: oneOf(['SYNC', 'PAR', 'CH'] as const), eop: oneOf(['NUL', 'LF', 'CR', 'SP', 'XFF'] as const),
  }) };
  return c.id.length === idBits(bus, c.ext) ? c : { ...c, id: start.id, ext: false };
}
function busTrig(v: unknown): TekBusTrig {
  const bus = isObj(v) ? savedBuses([v.bus])?.[0] : null;
  return isObj(v) && bus && bus.kind !== 'par' ? { n: whole(1, 2)(v.n) ?? 1, bus: { ...bus, thr: null }, cond: condition(v.cond, bus) } : BUS_TRIG_INITIAL;
}

const MATH: Fields<TekMathSet> = {
  on: flag, fft: flag, expr: (v) => (typeof v === 'string' && asExpr(v) ? asExpr(v) : undefined), src: whole(-1, 3), of: (v) => (typeof v === 'string' && /^[A-Z\d]{1,12}$/.test(v) ? v : undefined), win: oneOf(SCOPE_WINDOWS),
};
const SCOPE: Fields<TekScope> = {
  ch: (v) => (Array.isArray(v) ? START.ch.slice(0, v.length).map((c, i) => ({ ...c, ...parseFields(v[i], CHANNEL) })) : undefined),
  tdiv: num(1e-10, 1000), delayOn: flag, delay: num(-1e5, 1e5), pos: num(0, 100), recLen: oneOf(RECORD_LENGTHS), acqMode: oneOf(ACQ_MODES), navg: oneOf(NAVGS), nenv: whole(0, NENV_MAX),
  trig: part(START.trig, TRIG), busTrig, dig: part(START.dig, DIG), zoom: part(START.zoom, { on: flag, scale: num(1e-13, 1000), pos: num(0, 100) }), math: part(START.math, MATH),
  run: () => undefined, fast: () => undefined,
};
export const parseSetup = (v: unknown): TekSetup | null => parseSetupOf<TekScope, View>(v, VIEW, (scope) => ({ ...START, ...parseFields(scope, SCOPE) }));

export const setupOf = (s: TekState, name: string, at: number, lane: number | null): TekSetup => ({ name, at, scope: { ...s.scope, run: 'RUN', fast: false }, view: viewNow<View>(s, VIEW), lane });

// ---------------------------------------------------------------- loading
// On the scope connected (`now`: its settings), which may lack channels, lines, bandwidth or a bus trigger of the one it was saved on.
export function setupState({ scope, view }: Pick<TekSetup, 'scope' | 'view'>, now: TekScope, info: Pick<NonNullable<TekState['info']>, 'channels' | 'lines' | 'bandwidth' | 'busTrig'> | null): Partial<TekState> {
  const n = info?.channels ?? 4, lines = info?.lines ?? 0, has = (k: number) => k < 0 || (isDigSrc(k) ? k - DIG_SRC < lines : k < n);
  const ch = now.ch.map((c, i) => (scope.ch[i] ? { ...scope.ch[i], bw: Math.min(scope.ch[i].bw, info?.bandwidth ?? Infinity) } : c));
  const trig = trigFor(scope.trig, now.trig, has), offered = trig.type !== 'bus' || (!!scope.busTrig.bus && !!info?.busTrig.includes(scope.busTrig.bus.kind));
  return {
    ...view, back: 0,
    scope: asLoaded(now, { ...scope, ch, trig: offered ? trig : { ...trig, type: 'edge' }, busTrig: trig.type === 'bus' && offered ? scope.busTrig : now.busTrig, dig: lines ? scope.dig : now.dig }),
  };
}
function trigFor(t: TekTrig, now: TekTrig, has: (k: number) => boolean): TekTrig {
  const inputs = [...t.logic.inputs].map((x, k) => (has(k) ? x : 'X')).join(''), of = (own: number[], all: number[]) => own.map((v, k) => all[k] ?? v);
  return {
    ...t, src: has(t.src) ? t.src : 0, levels: of(now.levels, t.levels), uppers: of(now.uppers, t.uppers),
    logic: { ...t.logic, inputs, clk: has(t.logic.clk) ? t.logic.clk : -1 }, sethold: { ...t.sethold, clk: has(t.sethold.clk) ? t.sethold.clk : 0, data: sourceList(t.sethold.data, has) },
  };
}
// `want` as far as a setup sets it: whether the scope runs stays its own, and so does the zoom's window while it is off
// (it moves with the timebase).
export const asLoaded = (now: TekScope, want: TekScope): TekScope => ({ ...want, run: now.run, fast: false, zoom: want.zoom.on ? want.zoom : { ...now.zoom, on: false } });
