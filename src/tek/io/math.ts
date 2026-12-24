// Reads the scope's own MATH (src/tek/math.ts), after the channels of each pass, and keeps the panel's view in step with it:
// the MATH trace is the scope's while its expression is on, the FFT's channel is its FFT's.
import { clamp } from '../../format';
import { mathScaleNear, type Frame } from '../../frame';
import type { Spectrum } from '../../fft';
import { curveFrame, preamble, type Preamble } from '../model';
import { exprChannels, fftOn, FFT_POINTS, mathFits, mathPosOf, mathScaleOf, mathSettled, mathUnitOf, opOf, scopeSpectrum, waveOn, type MathNow, type ScopeWindow, type TekMathSet } from '../math';
import { useTek, type TekState } from '../store';
import { QUERY_MS, type TekConn } from './conn';

const get = useTek.getState;

// The scope's FFT of channel src: how many samples it is of, and what the read took.
export type OwnSpectrum = { sp: Spectrum; samples: number; src: number; win: ScopeWindow; ms: number };
// A pass's: the expression's trace, or the FFT; both null while the scope works out a new one.
export type OwnMath = { expr: string | null; frame: Frame | null; spectrum: OwnSpectrum | null };

// What the loop tells of the pass. key: the settings the captures scale by; stopped: no capture comes by itself; clipped: the
// channels (0–3) whose trace is; part: the points read of a longer record (1-based), null: all of `points`.
type MathPass = MathNow & { key: string; stopped: boolean; clipped: number[]; part: { start: number; stop: number } | null; seq: number };

// The preamble in use and what it was read under; when that last changed: until SETTLE_MS after, a trace not yet at the scale the
// scope answers is left out (live: the new scale's data came with the old one's preamble, five times too high); for AGAIN_MS one
// not yet there is asked for again, also of a stopped scope.
// A new expression or FFT (`asked`): the waveform is the one before, right in itself, until the scope has scaled the new one
// (0.1–0.5 s live): nothing is shown until its scale moves, or HOLD_MS. Its scale is the trace's when it moves within ADOPT_MS.
const SETTLE_MS = 1500, AGAIN_MS = 6000, HOLD_MS = 600, ADOPT_MS = 3000;
let asked = { def: '', at: 0, scale: 0 };
let under = '', since = 0, held: Preamble | null = null;
let last: { of: string; at: number; s: OwnSpectrum } | null = null; // the last FFT, and when it had been read
let scaledFor = ''; // the scale of the scope's the trace was given

const defOf = (m: TekMathSet) => (m.fft ? `FFT ${m.src} ${m.of} ${m.win}` : m.expr);

// What is asked for and under which settings, with the time of a change.
function note(def: string, of: string, scale: number) {
  if (of !== under) { under = of; since = performance.now(); held = null; }
  if (asked.def !== def) asked = { def, at: performance.now(), scale };
}

// An FFT costs the passes its time over again at most: until then the last one (stopped: it must be the capture's own).
const recent = (of: string, stopped: boolean) => (last?.of === of && !stopped && performance.now() - last.at < last.s.ms ? last.s : null);

// again: worth another read soon.
export async function readMath(c: TekConn, m: TekMathSet, now: MathPass, ask: (range: string) => string): Promise<{ own: OwnMath; again: boolean }> {
  const def = defOf(m), of = `${def}|${now.scale}|${now.key}`, own: OwnMath = { expr: m.fft ? null : def, frame: null, spectrum: null };
  note(def, of, now.scale);
  if (m.fft) {
    if (now.points > FFT_POINTS) return { own, again: false }; // seconds each, and it may fail
    own.spectrum = recent(of, now.stopped);
    if (own.spectrum) return { own, again: false };
  }
  const age = performance.now() - asked.at;
  if (age < HOLD_MS && now.scale === asked.scale) return { own, again: true };
  const got = await fetchMath(c, m.fft, now, ask);
  if (!got) return { own, again: performance.now() - since < AGAIN_MS };
  if (m.fft) {
    last = { of, at: performance.now(), s: { sp: scopeSpectrum(got.f.volts, got.p, m.win), samples: now.points, src: m.src, win: m.win, ms: got.ms } };
    own.spectrum = last.s;
  } else {
    own.frame = { ...got.f, clipped: got.f.clipped || exprChannels(m.expr).some((k) => now.clipped.includes(k)) };
    if (!scaledFor || age < ADOPT_MS) adopt(m.expr, got.p);
  }
  return { own, again: false };
}

// The waveform with its preamble and what it cost; null when they are not of the settings (yet).
async function fetchMath(c: TekConn, fft: boolean, now: MathPass, ask: (range: string) => string) {
  const t0 = performance.now(), { part } = now, n = part ? part.stop - part.start + 1 : now.points;
  const a = await c.query(`${ask(part ? `DATa:STARt ${part.start};:DATa:STOP ${part.stop};:` : '')}DATa:SOUrce MATH;:DATa:WIDth 2;:${held ? '' : 'WFMOutpre?;:'}CURVe?`, QUERY_MS + n / 20);
  const p = held ?? preamble(a.slice(0, -1)), block = a.at(-1), end = performance.now(), settled = mathSettled(p, now);
  held = null;
  // A part's preamble names its own points.
  if (!(block instanceof Uint8Array) || block.length !== 2 * n || !mathFits(p, fft, { ...now, points: n })) return null;
  if (settled) held = p; else if (end - since < SETTLE_MS) return null;
  const f = curveFrame(block, p, now.seq);
  return { p, ms: end - t0, f: { ...f, xorig: f.xorig + ((part?.start ?? 1) - 1) * f.xinc } };
}

// A new expression's trace starts at the scale and position the scope chose for it; from then on they are the panel's.
function adopt(expr: string, p: Preamble) {
  const { math, set } = get(), unit = mathUnitOf(p), of = `${mathScaleOf(p)} ${unit}`;
  if (math.own?.expr !== expr || scaledFor === of) return;
  scaledFor = of;
  set({ math: { ...math, own: { expr, unit }, scale: mathScaleNear(mathScaleOf(p)), offsetDiv: clamp(Math.round(mathPosOf(p) * 20) / 20, -4, 4) } });
}

export function dropMath() { under = scaledFor = asked.def = ''; held = last = null; }

// ---- The view in step. Turned on, off or changed, here or on the scope's front panel.
function follow(s: TekState, was: TekMathSet) {
  const m = s.scope.math, p: Partial<TekState> = {};
  if (m.on !== was.on) asked.def = '';
  if (waveOn(m)) {
    if (s.math.own?.expr !== m.expr) {
      scaledFor = '';
      p.math = { ...s.math, ...(opOf(m.expr) ?? (s.math.op === 'OFF' && { op: 'ADD' as const })), own: { expr: m.expr, unit: s.math.own?.unit ?? 'V' } };
    }
  } else if (s.math.own) p.math = { ...s.math, op: 'OFF', own: undefined };
  if (fftOn(m)) {
    if (!fftOn(was)) p.fft = true;
    if (m.src >= 0 && m.src !== s.fftSrc) p.fftSrc = m.src;
  }
  if (Object.keys(p).length) s.set(p);
}
const setMath = (p: Partial<TekMathSet>) => get().patch('scope', { math: { ...get().scope.math, ...p } });
useTek.subscribe((s, prev) => {
  const m = s.scope.math;
  if (m !== prev.scope.math) return follow(s, prev.scope.math);
  if (!fftOn(m)) return;
  if (!s.fft && prev.fft) setMath({ on: false }); // its panel closed: the scope need not work it out any more
  else if (s.fftSrc !== prev.fftSrc && s.fftSrc !== m.src) setMath({ src: s.fftSrc });
});
