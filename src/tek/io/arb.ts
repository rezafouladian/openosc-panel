// The AFG's arbitrary waveform on the scope (arb.ts): the edit memory read and written, and its storage ARB1–4. The scope
// keeps both over a power cycle, so nothing is written but by the page's buttons.
import { ARB_MAX, pointsLine, pointsOf, POINTS_QUERY, SLOT_QUERY, slotsOf, type TekArb } from '../arb';
import type { TekAfg } from '../model';
import { sentLevels } from '../../wave';
import { useTek } from '../store';
import { QUERY_MS, type TekConn } from './conn';

const get = useTek.getState;
export const setArb = (p: Partial<TekArb>) => get().set({ arb: { ...get().arb, ...p } });

// Plays the edit memory. While it is the function already, new points play at once (live; the manual says not until it is
// set again).
const PLAY = 'AFG:FUNCtion ARBitrary';
const SLOW_MS = QUERY_MS + ARB_MAX / 5; // the scope takes ~25 µs a point (131072: 3.2 s) before it answers

export async function readArb(c: TekConn) {
  const block = (await c.query(POINTS_QUERY, SLOW_MS)).find((x) => x instanceof Uint8Array);
  setArb({ loaded: block ? pointsOf(block) : null, slots: slotsOf(await c.query(SLOT_QUERY)) });
}

// The pending waveform into the edit memory, with its levels, and played. Returns the settings it left to the store: the
// levels as they were sent, or the store would send them again.
export async function sendArb(c: TekConn): Promise<Partial<TekAfg>> {
  const { pending } = get().arb, lv = sentLevels(get().arb);
  for (const k of ['amp', 'offset', 'freq'] as const) if (lv[k] !== undefined) lv[k] = +lv[k].toPrecision(8);
  if (!pending) return {};
  const levels = [['AMPLitude', lv.amp], ['OFFSet', lv.offset], ['FREQuency', lv.freq]].filter(([, v]) => v !== undefined).map(([k, v]) => `AFG:${k} ${v}`);
  const [n] = await c.query([pointsLine(pending), ...levels, PLAY, 'AFG:ARBitrary:EMEM:NUMPoints?'].join(';:'), SLOW_MS);
  if (+String(n) !== pending.length) throw new Error(`the scope kept its waveform (${String(n)} points)`);
  if (get().arb.pending === pending) setArb({ pending: null, match: null }); // else edited meanwhile: still to be sent
  return { fn: 'ARBITRARY', ...lv };
}

export async function recallArb(c: TekConn, slot: number): Promise<Partial<TekAfg>> {
  await c.query(`RECAll:WAVEform ARB${slot},EMEM;:${PLAY};*OPC?`, SLOW_MS);
  return { fn: 'ARBITRARY' };
}

// The edit memory (not a pending waveform) into a slot, over what it held.
export async function storeArb(c: TekConn, slot: number, label: string): Promise<Partial<TekAfg>> {
  await c.query(`SAVe:WAVEform EMEM,ARB${slot};:AFG:ARBitrary:ARB${slot}:LABel "${label.replace(/["\r\n]/g, '')}";*OPC?`, SLOW_MS);
  return {};
}
