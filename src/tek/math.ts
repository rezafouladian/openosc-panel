// The scope's own MATH waveform (MATH:TYPe, MATH:DEFine), beside the panel's: an expression worked out on one acquisition,
// or an FFT. There is one of it, so either is on, never both. Pure, no device access (io/math.ts reads it).
// Live on an MDO3104 (fw 1.31, 2026-12-24):
// - It is read as a channel is (DATa:SOUrce MATH), at 2 bytes a point: 6400 codes a division of its vertical scale, cut off
//   past ±5.12 divisions. A new expression, or another V/div of a source, makes the scope choose the scale and position anew,
//   ~0.1–0.5 s later, the units with them. A scale sent along with the expression spoils that: the trace keeps the position or
//   units of the one before and is cut off, while the settings answer right. So the panel sends none and draws the values at
//   a scale of its own. An FFT is the other way about: without a scale sent it keeps the volts of the MATH before it.
// - An FFT's preamble names its axis in seconds and starts it at −20 µs, but XINCR is right in Hz: half the sample rate over
//   its points, which are as many as the record's, 100 k at most (so points half a resolution apart). Its levels are dB of
//   1 V RMS. It takes ~0.1 s at 10 k points, ~1 s at 100 k and ~9 s at 1 M, where a read may fail and the channels' wait too.
import type { ChMath } from '../frame';
import type { Spectrum } from '../fft';
import type { Preamble } from './model';

const unquote = (s: string) => s.replace(/^"|"$/g, '');

export const SCOPE_WINDOWS = ['RECTANGULAR', 'HAMMING', 'HANNING', 'BLACKMANHARRIS'] as const;
export type ScopeWindow = (typeof SCOPE_WINDOWS)[number];
export const SCOPE_WINDOW_LABEL: Record<ScopeWindow, string> = { RECTANGULAR: 'Rectangular', HAMMING: 'Hamming', HANNING: 'Hanning', BLACKMANHARRIS: 'Blackman-Harris' };

// fft: the FFT of channel src (−1: of something else, named by `of`), else the expression expr. What the other kind was last
// is kept, for when it is chosen again.
export type TekMathSet = { on: boolean; fft: boolean; expr: string; src: number; of: string; win: ScopeWindow };
export const MATH_INITIAL: TekMathSet = { on: false, fft: false, expr: 'CH1+CH2', src: 0, of: 'CH1', win: 'HANNING' };
export const waveOn = (m: TekMathSet) => m.on && !m.fft;
export const fftOn = (m: TekMathSet) => m.on && m.fft;

export const MATH_QUERY = 'SELect:MATH?;:MATH:TYPe?;:MATH:DEFine?';
export const MATH_ANSWERS = 3;
// While the RF input is shown the scope answers its spectrum MATH here and SELect:MATH 0, and shows this one again after:
// it is taken as unchanged.
export function mathOf(u: readonly (string | Uint8Array)[], was: TekMathSet): TekMathSet {
  const type = String(u[1] ?? ''), def = unquote(String(u[2] ?? '')), on = String(u[0]) === '1';
  if (/^SPEC/i.test(type)) return was;
  if (!/^FFT/i.test(type)) return { ...was, on, fft: false, expr: def };
  const [, of = def, win = ''] = /^FFT\(\s*([^,)\s]+)\s*(?:,\s*([A-Z]+))?/i.exec(def) ?? [];
  const ch = /^CH([1-4])$/i.exec(of);
  return { ...was, on, fft: true, src: ch ? +ch[1] - 1 : -1, of, win: SCOPE_WINDOWS.find((x) => win && x.startsWith(win.toUpperCase().slice(0, 3))) ?? was.win };
}

// Two waveforms and one operation are the scope's "dual" MATH, which every model has; the rest its advanced one.
const DUAL = /^(CH|REF)[1-4][-+*/](CH|REF)[1-4]$/;
const FFT_SCALE = 'MATH:VERTical:SCAle 20', FFT_POS = 'MATH:VERTical:POSition 3';
const define = (m: TekMathSet) => (m.fft
  ? ['MATH:TYPe FFT', `MATH:DEFine "FFT(${m.src < 0 ? m.of : `CH${m.src + 1}`}, ${m.win}, LOGRMS)"`, FFT_SCALE, FFT_POS]
  : [`MATH:TYPe ${DUAL.test(m.expr) ? 'DUAL' : 'ADVanced'}`, `MATH:DEFine "${m.expr}"`]);
const what = (m: TekMathSet) => define(m).join();
// Defined again whenever it is turned on: the scope then chooses the scale anew.
export function mathCommands(a: TekMathSet, b: TekMathSet): string[] {
  if (!b.on) return a.on ? ['SELect:MATH OFF'] : [];
  return a.on && what(a) === what(b) ? [] : [...define(b), ...(a.on ? [] : ['SELect:MATH ON'])];
}
export const isMathCommand = (cmd: string) => /^(MATH:|SELect:MATH )/.test(cmd);

// ---- Expressions
export const EXPR_MAX = 128;
export const asExpr = (text: string) => text.replace(/[×·]/g, '*').replace(/÷/g, '/').replace(/[−–]/g, '-').replace(/[^\x20-\x7e]|[";]/g, '').replace(/\s+/g, '').toUpperCase().slice(0, EXPR_MAX);
type OpSrc = Pick<ChMath, 'op' | 'a' | 'b'>;
const PAIR = { ADD: '+', SUB: '-', MUL: '*', DIV: '/' } as const, ONE = { INT: 'INTG', DIFF: 'DIFF' } as const;
// One of the panel's operations as the scope's expression; null: it has none (the moving average).
export function exprOf({ op, a, b }: OpSrc): string | null {
  if (op in PAIR) return `CH${a + 1}${PAIR[op as keyof typeof PAIR]}CH${b + 1}`;
  return op in ONE ? `${ONE[op as keyof typeof ONE]}(CH${a + 1})` : null;
}
// And back: null for an expression that is none of them.
export function opOf(expr: string): OpSrc | null {
  const two = /^CH([1-4])([-+*/])CH([1-4])$/.exec(expr), one = /^(INTG|DIFF)\(CH([1-4])\)$/.exec(expr);
  if (two) return { op: (Object.keys(PAIR) as (keyof typeof PAIR)[]).find((k) => PAIR[k] === two[2])!, a: +two[1] - 1, b: +two[3] - 1 };
  return one && { op: one[1] === 'INTG' ? 'INT' : 'DIFF', a: +one[2] - 1, b: 1 };
}
// The channels an expression names (0–3).
export const exprChannels = (expr: string) => [...new Set([...expr.matchAll(/CH([1-4])/g)].map((m) => +m[1] - 1))];

// ---- What is read
const CODES = 6400; // a division at 2 bytes
export const mathScaleOf = (p: Preamble) => p.ymult * CODES;
export const mathPosOf = (p: Preamble) => p.yoff / CODES;
const near = (a: number, b: number) => Math.abs(a - b) <= 2e-3 * Math.abs(b);
// The scope's units as the panel writes them ('' none: a ratio, or one it does not know).
const UNIT: Record<string, string> = { VV: 'V²', Vs: 'V·s', 'V/V': '', '?': '' };
export const traceUnitOf = (p: Preamble) => UNIT[p.yunit] ?? p.yunit;

// now: the record's points and sample rate, and MATH's scale as the scope answers it.
export type MathNow = { points: number; rate: number; scale: number };
// Whether a preamble is of the MATH asked for: an expression's on the record's own samples (the one before may have been an
// FFT, or of another record), an FFT's in dB on its frequencies. settled: at the scale the scope answers, too.
const timed = (p: Preamble, now: MathNow) => p.points === now.points && near(p.xincr * now.rate, 1) && p.yunit !== 'dB';
export const FFT_POINTS = 100_000;
const spectral = (p: Preamble, now: MathNow) => p.yunit === 'dB' && p.points === Math.min(now.points, FFT_POINTS) && near(2 * p.xincr * p.points, now.rate);
export const mathFits = (p: Preamble, fft: boolean, now: MathNow) => (fft ? spectral : timed)(p, now);
export const mathSettled = (p: Preamble, now: MathNow) => near(mathScaleOf(p), now.scale);

// How far the DC the scope leaves in spreads, in resolutions: its window's main lobe. The points below are left out.
const DC_LOBE: Record<ScopeWindow, number> = { RECTANGULAR: 1, HAMMING: 2, HANNING: 2, BLACKMANHARRIS: 4 };
// The FFT's levels (dB of 1 V RMS) as the panel's Spectrum: peak volts from 0 Hz.
export function scopeSpectrum(db: Float32Array, p: Preamble, win: ScopeWindow): Spectrum {
  const resHz = 2 * p.xincr;
  return { amp: db.map((x) => Math.SQRT2 * 10 ** (x / 20)), binHz: p.xincr, resHz, topHz: p.xincr * db.length, from: 2 * DC_LOBE[win] };
}
