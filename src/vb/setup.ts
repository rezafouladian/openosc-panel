// A saved setup of the VirtualBench's scope page: its settings, and the panel's own beside them (names, the lines' order and
// lanes, buses, units, MATH, readouts, cursors). Nothing of the generator, the supply, the digital I/O or the meter, so
// loading one turns no output on. Read from the browser or a file: each value is kept only if its check takes it.
import { flag, num, parseSetupOf, SETUP_VIEW, viewNow, whole, type Setup } from '../setups';
import { isObj, oneOf, parseFields, type Fields } from '../viewPrefs';
import { CLAMPS } from '../scopeAnalysis';
import { BUS_DEFAULTS, SPI_BITS, type VbBus } from './bus';
import { clampOf, CMPS, DIG_LINES, EXT_SRC, hwProbe, isDigSrc, isLineSrc, logicRateOk, PAR_LINES, POLARITIES, PROBES, SLOPES, TDIVS, THRESHOLD, WIDTH } from './model';
import { VB_INITIAL, VB_VIEW, type VbChannel, type VbScope, type VbState, type VbTrig } from './store';

const VIEW = { ...VB_VIEW, ...SETUP_VIEW };
type View = Pick<VbState, keyof typeof VIEW>;
type VbSetup = Setup<VbScope, View>;

const START = VB_INITIAL.scope;
const CHANNEL: Fields<VbChannel> = {
  on: flag, vdiv: num(1e-6, 1e6), offsetDiv: num(-100, 100), probe: oneOf([...PROBES, ...CLAMPS]), coup: oneOf(['DC', 'AC'] as const), imp: oneOf([50, 1e6] as const), bwLimit: flag,
};
const TRIG: Fields<VbTrig> = {
  type: oneOf(['edge', 'width', 'pattern', 'glitch'] as const), src: whole(0, EXT_SRC), level: num(-1e6, 1e6), slope: oneOf(SLOPES), pol: oneOf(POLARITIES), cmp: oneOf(CMPS),
  lo: num(WIDTH.min, WIDTH.max), hi: num(WIDTH.min, WIDTH.max), pattern: (v) => (typeof v === 'string' && v.length === DIG_LINES && /^[01X]+$/.test(v) ? v : undefined),
};
// A type on a source it doesn't take (io/logic.ts): an edge there.
function trigger(v: unknown): VbTrig {
  const trig = { ...START.trig, ...parseFields(v, TRIG) };
  return (trig.type === 'glitch' && !isLineSrc(trig.src)) || (trig.type === 'width' && trig.src === EXT_SRC) ? { ...trig, type: 'edge' } : trig;
}
const DIG: Fields<VbScope['dig']> = {
  on: (v) => (Array.isArray(v) && v.length === DIG_LINES ? v.map((x) => x === true) : undefined), threshold: num(THRESHOLD.min, THRESHOLD.max), rate: (v) => (v === null || logicRateOk(v) ? v : undefined),
};

const line = whole(0, DIG_LINES - 1), edge = oneOf(['Rising', 'Falling'] as const), order = oneOf(['MSBFirst', 'LSBFirst'] as const);
// Each once, D lines or CLK lines alone.
function busOwn(v: unknown): number[] | undefined {
  if (!Array.isArray(v) || !v.length || new Set(v).size !== v.length || v.some((k) => line(k) === undefined)) return undefined;
  return new Set(v.map((k) => k < PAR_LINES)).size === 1 ? v : undefined;
}
const BUS: Record<VbBus['kind'], Fields<object>> = {
  spi: { clk: line, data: line, cs: line, framing: oneOf(['cs', 'idle']), csIdle: oneOf(['IdleHigh', 'IdleLow']), edge, bits: whole(SPI_BITS.min, SPI_BITS.max), order, idle: num(1e-9, 1) } as Fields<object>,
  i2c: { sda: line, scl: line } as Fields<object>,
  par: { lines: busOwn, order, clk: (v: unknown) => (v === null ? null : line(v)), clkEdge: oneOf([...SLOPES]) } as Fields<object>,
};
const KINDS = Object.keys(BUS) as VbBus['kind'][];
function bus(v: unknown): VbBus | null {
  const kind = isObj(v) ? oneOf(KINDS)(v.kind) : undefined;
  return kind ? ({ ...BUS_DEFAULTS[kind], ...parseFields<object>(v, BUS[kind]) } as VbBus) : null;
}

const SCOPE: Fields<VbScope> = {
  ch: (v) => (Array.isArray(v) ? START.ch.map((c, i) => ({ ...c, ...parseFields(v[i], CHANNEL) })) : undefined),
  tdiv: oneOf(TDIVS), pos: num(0, 100), sweep: oneOf(['AUTO', 'NORM'] as const), deep: flag,
  dig: (v) => ({ ...START.dig, ...parseFields(v, DIG) }), trig: trigger, buses: (v) => (Array.isArray(v) ? START.buses.map((_, i) => bus(v[i])) : undefined),
};

export function parseSetup(v: unknown): VbSetup | null {
  const x = parseSetupOf<VbScope, View>(v, VIEW, (scope) => ({ ...START, ...parseFields(scope, SCOPE) })), units = x?.view.units ?? VB_INITIAL.units;
  // A clamp's ratio is a current channel's alone.
  return x && { ...x, scope: { ...x.scope, ch: x.scope.ch.map((c, i) => (units[i] === 'V' && clampOf(c.probe) !== 1 ? { ...c, probe: hwProbe(c.probe) } : c)) } };
}

export const setupOf = (s: VbState, name: string, at: number, lane: number | null): VbSetup =>
  ({ name, at, scope: { ...s.scope, sweep: s.scope.sweep === 'SING' ? 'AUTO' : s.scope.sweep }, view: viewNow<View>(s, VIEW), lane });

// On a model with `n` channels: the others off, a trigger on one of them on CH1.
export function setupState({ scope, view }: Pick<VbSetup, 'scope' | 'view'>, n: number): Partial<VbState> {
  const { trig } = scope, gone = !isDigSrc(trig.src) && trig.src >= n;
  return { ...view, scope: { ...scope, ch: scope.ch.map((c, i) => (i < n ? c : { ...c, on: false })), trig: gone ? { ...trig, src: 0 } : trig }, zoom: null, busPick: null };
}
