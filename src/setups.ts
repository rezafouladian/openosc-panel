// Saved setups of a scope page (VirtualBench, Tektronix): the list in the browser, each also as a file for another computer.
// A panel says what its setup holds and checks it (parse): read from a file, each value is kept only if its check takes it.
import { download } from './download';
import { ONE_OPS, PAIR_OPS, type ChMath } from './frame';
import { chooseLane, chosenLane } from './laneHeight';
import { ANALYSIS_VIEW, isObj, oneOf, parseFields, type Fields, type Obj } from './viewPrefs';

// at: when saved (ms); lane: the logic lanes' height (laneHeight.ts checks it).
export type Setup<S, V> = { name: string; at: number; scope: S; view: Partial<V>; lane: number | null };
const NAME_MAX = 40;
export const asSetupName = (s: string) => s.replace(/\s+/g, ' ').trim().slice(0, NAME_MAX).trim();

// ---------------------------------------------------------------- checks
export const flag = oneOf([true, false]), num = (min: number, max: number) => (v: unknown) => (typeof v === 'number' && v >= min && v <= max ? v : undefined);
export const whole = (min: number, max: number) => (v: unknown) => (Number.isInteger(v) ? num(min, max)(v) : undefined);
// MATH with its operation and scale, which a reload does not keep, and whether the FFT is open.
const math = (v: unknown): ChMath | undefined => {
  const m = ANALYSIS_VIEW.math(v);
  return m && { ...m, ...parseFields<Pick<ChMath, 'op' | 'scale' | 'offsetDiv'>>(v, { op: oneOf(['OFF', ...PAIR_OPS, ...ONE_OPS] as const), scale: num(1e-15, 1e15), offsetDiv: num(-100, 100) }) };
};
export const SETUP_VIEW = { math, fft: flag };

// null: not a setup. scope: the panel's check of its settings.
export function parseSetupOf<S, V extends object>(v: unknown, view: Fields<V>, scope: (v: Obj) => S): Setup<S, V> | null {
  const name = isObj(v) && typeof v.name === 'string' ? asSetupName(v.name) : '';
  if (!isObj(v) || !name || !isObj(v.scope)) return null;
  return { name, at: num(0, 1e14)(v.at) ?? 0, scope: scope(v.scope), view: parseFields<V>(v.view, view), lane: num(0, 1000)(v.lane) ?? null };
}
export const viewNow = <V extends object>(s: V, view: Fields<V>) => Object.fromEntries((Object.keys(view) as (keyof V)[]).map((k) => [k, s[k]])) as V;

// ---------------------------------------------------------------- the list
// key: where the list is kept; lanes: the lanes' height's key; format: names its files; now: the settings now; apply: takes one.
type Panel<X> = { key: string; lanes: string; format: string; file: string; parse: (v: unknown) => X | null; now: (name: string, at: number, lane: number | null) => X; apply: (x: X) => void };
export type SetupList<X> = ReturnType<typeof setupList<X & Setup<unknown, unknown>>>;

export function setupList<X extends Setup<unknown, unknown>>({ key, lanes, format, file, parse, now, apply }: Panel<X>) {
  const saved = (): X[] => {
    try {
      const v: unknown = JSON.parse(localStorage.getItem(key) ?? '[]');
      return Array.isArray(v) ? v.map(parse).filter((x) => x !== null) : [];
    } catch { return []; }
  };
  // False: the browser did not keep it (no room, or storage turned off).
  const keep = (list: X[]) => {
    try { localStorage.setItem(key, JSON.stringify(list)); return true; } catch { return false; }
  };
  const store = (x: X) => keep([...saved().filter((s) => s.name !== x.name), x].sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true })));
  const text = (x: X) => JSON.stringify({ format, version: 1, ...x }, null, 2);
  return {
    saved, text,
    // The settings now under `name`, in place of the setup that had it.
    save: (name: string) => store(now(asSetupName(name), Date.now(), chosenLane(lanes))),
    drop: (name: string) => keep(saved().filter((s) => s.name !== name)),
    load: (x: X) => { apply(x); chooseLane(lanes, x.lane); },
    toFile: (x: X) => download(`${file}-${x.name.replace(/[^\p{L}\p{N}._-]+/gu, '-')}.json`, new Blob([text(x)], { type: 'application/json' })),
    // A file's setup joins the list; one of that name there stays, and the new one is numbered. null: not a setup file of this panel's.
    fromFile: (body: string): { setup: X; kept: boolean } | null => {
      let v: unknown;
      try { v = JSON.parse(body); } catch { return null; }
      const x = isObj(v) && v.format === format ? parse(v) : null;
      if (!x) return null;
      const names = saved().map((s) => s.name);
      let name = x.name;
      for (let i = 2; names.includes(name); i++) name = `${x.name.slice(0, 34)} (${i})`;
      const setup = { ...x, name };
      return { setup, kept: store(setup) };
    },
  };
}
