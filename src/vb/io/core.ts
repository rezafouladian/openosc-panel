// Shared VirtualBench I/O plumbing: the connections, instrument handles, errors to the toast, device → store without
// echo, and range clamping. The instruments (./dmm ./scope ./gen ./ps ./dig) build on it; ./index wires them up.
export { download } from '../../download';
import { API_VERSION } from '../model';
import type { Method } from '../schema';
import { rangeOf, VbError, type Value } from '../thrift';
import { useVb, type VbState } from '../store';
import type { VbConn } from './conn';

export const get = useVb.getState;
export const set = (p: Partial<VbState>) => useVb.getState().set(p);
export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
export const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));

// Three connections, each with its own instrument sessions, so a slow scope read never holds up the meter: the
// scope; the DMM; the generator, supply and digital I/O. Over USB with fewer HID interfaces granted they share. A fourth (over USB
// the fourth HID interface) carries deep memory's event session (./deep).
export const conns: { scope: VbConn | null; dmm: VbConn | null; aux: VbConn | null; events: VbConn | null } = { scope: null, dmm: null, aux: null, events: null };
export const handles = { scope: -1, dmm: -1, gen: -1, ps: -1 };

let errTimer: ReturnType<typeof setTimeout> | undefined;
export function fail(msg: string) {
  console.warn('[virtualbench]', msg);
  set({ error: msg });
  clearTimeout(errTimer);
  errTimer = setTimeout(() => set({ error: null }), 8000);
}

// ---- store sync: edits go out diffed against what was last sent (./index flush); device answers come in without echo
export type Key = 'dmm' | 'scope' | 'gen' | 'ps' | 'dig';
export const KEYS: readonly Key[] = ['dmm', 'scope', 'gen', 'ps', 'dig'];
export const lastSent: Partial<Pick<VbState, Key>> = {};
export let applying = false;

// A readback (the device's values after a Configure: clamped, coerced). Dropped when the slice was edited since the
// flush took it, so an edit made meanwhile is not overwritten: that edit's own flush reads back after it. Settings
// are only read after a flush or on a request (open, Auto), never polled, so nothing else can move them under the panel.
export function remote<K extends Key>(k: K, p: Partial<VbState[K]>) {
  const sent = lastSent[k];
  if (sent !== undefined && get()[k] !== sent) return;
  applying = true;
  try {
    const cur = get()[k] as Record<string, unknown>;
    if (Object.entries(p).some(([key, v]) => JSON.stringify(v) !== JSON.stringify(cur[key]))) get().patch(k, p);
    lastSent[k] = get()[k] as never;
  } finally {
    applying = false;
  }
}

// A Configure call; a value the device rejects as out of range (its error names the limits) is clamped to them and
// sent again. Returns the arguments that went through, or null after reporting.
export async function configure(conn: VbConn | null, method: Method, args: Record<string, Value>): Promise<Record<string, Value> | null> {
  if (!conn) return null;
  try {
    await conn.call(method, args);
    return args;
  } catch (e) {
    const r = e instanceof VbError ? rangeOf(e) : null;
    if (!r) { fail(errText(e)); return null; }
    const fixed = Object.fromEntries(Object.entries(args).map(([k, v]) =>
      [k, typeof v === 'number' && Math.abs(v - r.given) <= Math.abs(r.given) * 1e-6 + 1e-12 ? Math.min(r.max, Math.max(r.min, v)) : v]));
    try {
      await conn.call(method, fixed);
      return fixed;
    } catch (e2) {
      fail(errText(e2));
      return null;
    }
  }
}

// Session arguments: keep the instrument's settings, no events (the panel polls), the exclusive API client.
export const initArgs = () => ({ APIVersionIn: API_VERSION, Reset: false, ClientType: 'UserAPI', SendMonitorEvent: false, SendAttrChangeEvent: false });
