// A panel's own view settings, kept across reloads in localStorage (never the instrument's: it reports them on
// connect). The parts every panel uses, and the settings the four-channel scopes share; the ZOYI's own are prefs.ts.
import { IMP_R } from './bodeMath';
import { PERSISTENCES } from './device';
import { FFT_WINDOWS } from './fft';
import { CH_MATH_OFF, INTERPS, MATH_PTS, type ChMath } from './frame';
import { MEAS_KEYS, POWER_KEYS } from './meas';
import type { AnalysisState } from './scopeAnalysis';
import { CURSOR_MODES, FFT_SCALES } from './store';

// Fields kept under `key`: `parse` makes good values of whatever was stored, or of {}.
export function remembered<T>(key: string, parse: (s: Partial<T>) => T): T {
  try { return parse(JSON.parse(localStorage.getItem(key) ?? '{}') as Partial<T>); } catch { return parse({}); }
}
export const remember = (key: string, v: unknown) => { try { localStorage.setItem(key, JSON.stringify(v)); } catch { /* not remembered */ } };

export type Obj = Record<string, unknown>;
export const isObj = (v: unknown): v is Obj => !!v && typeof v === 'object' && !Array.isArray(v);
// A field's check: the value, or undefined when this build does not offer it.
export type Fields<T> = { [K in keyof T]: (v: unknown) => T[K] | undefined };
export const oneOf = <T,>(list: readonly T[]) => (v: unknown) => (list.includes(v as T) ? (v as T) : undefined);
const flag = oneOf([true, false]);
export const ohms = (v: unknown) => (typeof v === 'number' && v >= IMP_R.min && v <= IMP_R.max ? v : undefined);

// Saved by an older or newer build, or edited by hand: each value is kept only if its check takes it.
export function parseFields<T extends object>(saved: unknown, fields: Fields<T>): Partial<T> {
  const out: Partial<T> = {};
  if (!isObj(saved)) return out;
  for (const k of Object.keys(fields) as (keyof T & string)[]) {
    const v = k in saved ? fields[k](saved[k]) : undefined;
    if (v !== undefined) out[k] = v;
  }
  return out;
}

const CHANNELS = [0, 1, 2, 3];
// MATH's setup; its operation starts off, as the ZOYI's.
function math(v: unknown): ChMath | undefined {
  if (!isObj(v)) return undefined;
  return { ...CH_MATH_OFF, ...parseFields<Pick<ChMath, 'a' | 'b' | 'perR' | 'pts' | 'ac'>>(v, { a: oneOf(CHANNELS), b: oneOf(CHANNELS), perR: flag, pts: oneOf(MATH_PTS), ac: flag }) };
}
// `${source 0–3 a channel, 4 MATH}:${readout}`; a power's are MATH's.
const isPick = (p: unknown): p is string => typeof p === 'string' && /^[0-4]:/.test(p)
  && ((MEAS_KEYS as readonly string[]).includes(p.slice(2)) || (p[0] === '4' && (POWER_KEYS as readonly string[]).includes(p.slice(2))));
const isUnit = (u: unknown) => u === 'V' || u === 'A';

type AnalysisView = Pick<AnalysisState, 'cursors' | 'measPicks' | 'units' | 'math' | 'mathR' | 'fftSrc' | 'fftWin' | 'fftScale' | 'fftSpan' | 'fftMarkers' | 'fftHarm'>;
export const ANALYSIS_VIEW: Fields<AnalysisView> = {
  cursors: oneOf(CURSOR_MODES),
  measPicks: (v) => (Array.isArray(v) ? [...new Set(v.filter(isPick))] : undefined),
  units: (v) => (Array.isArray(v) && v.length === CHANNELS.length && v.every(isUnit) ? v : undefined),
  math,
  mathR: ohms,
  fftSrc: oneOf(CHANNELS),
  fftWin: oneOf(FFT_WINDOWS),
  fftScale: oneOf(FFT_SCALES),
  fftSpan: oneOf(['AUTO', 'FULL'] as const),
  fftMarkers: flag,
  fftHarm: flag,
};
// How the plot draws (the scopes with these choices).
export const PLOT_VIEW = { interp: oneOf(INTERPS), persist: oneOf(PERSISTENCES) };

// Puts a panel's saved view settings (`fields`) in its store and saves them as they change. Returns them as they are
// now, for a connection's reset to keep.
export function keepView<S extends object, T extends object>(
  store: { getState: () => S; setState: (p: Partial<S>) => void; subscribe: (f: (s: S) => void) => unknown }, key: string, fields: Fields<T>,
) {
  const names = Object.keys(fields) as (keyof T)[];
  const pick = () => { const s = store.getState() as unknown as T; return Object.fromEntries(names.map((k) => [k, s[k]])) as T; };
  store.setState(remembered<T>(key, (s) => parseFields(s, fields) as T) as unknown as Partial<S>);
  let last = pick();
  store.subscribe(() => {
    const now = pick();
    if (names.every((k) => now[k] === last[k])) return;
    last = now;
    remember(key, now);
  });
  return pick;
}
