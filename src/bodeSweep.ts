// A Bode sweep with a scope's two channels and its own generator (VirtualBench, Tektronix): the state both stores keep,
// the V/div fitted on each record, and the run around the points. What a point is on the instrument: vb/io/bode.ts,
// tek/io/bode.ts. The ZOYI's own sweep is io/bode.ts.
import { bodeKeep } from './bodeKeep';
import { bodeTone, type BodePt } from './bodeMath';
import { NO_SAVED, type BodeKept } from './bodeRefs';
import { bodeSweepPlan, type Unit } from './device';
import type { Frame } from './frame';
import { t } from './i18n';
import { currentRefusal, type BodeRan } from './store';

// Its settings (as the ZOYI's), progress, the points measured (wrapped phase) and the plan and channels they were swept
// with (`ran`: the settings may change after), the input and output channels (0–3) and their coupling.
export type ChanBode = {
  start: number; stop: number; custom: boolean; ppd: number; count: number;
  running: boolean; stopping: boolean; progress: number; at: number | null;
  points: BodePt[]; ran: BodeRan | null; inp: number; out: number; coup: 'AC' | 'DC';
};
export const CHAN_BODE: ChanBode = { start: 10, stop: 100_000, custom: false, ppd: 10, count: 100, running: false, stopping: false, progress: 0, at: null, points: [], ran: null, inp: 0, out: 1, coup: 'AC' };
// What a store keeps for the page, across connections.
export const BODE_PAGE: Pick<BodeKept, 'bodeSaved' | 'bodeNorm' | 'bodeUnstored'> = { bodeSaved: NO_SAVED, bodeNorm: null, bodeUnstored: false };

// The wait after a frequency change before the record (s): five periods for the circuit to settle, at least 50 ms.
export const bodeSettle = (f: number) => Math.max(0.05, 5 / f);

// A channel's next V/div of `steps` (the probe included) after a record, or null to keep it: a step up when it clipped;
// kept while the peak fills 1–3.6 of the 4 divisions above the centre (room to spare, no hunting); else the smallest
// V/div that holds the peak within 3 divisions. `peak`: the record's largest |v|.
export function bodeRange(steps: number[], vdiv: number, peak: number, clipped: boolean): number | null {
  const at = steps.findIndex((v) => v >= vdiv * 0.9999);
  if (clipped) return at >= 0 && at < steps.length - 1 ? steps[at + 1] : null;
  if (peak <= 3.6 * vdiv && peak >= vdiv) return null;
  const want = steps.find((v) => peak <= 3 * v) ?? steps.at(-1)!;
  return Math.abs(want - vdiv) <= vdiv * 1e-4 ? null : want;
}
export const peakOf = (v: Float32Array) => { let p = 0; for (let j = 0; j < v.length; j++) p = Math.max(p, Math.abs(v[j])); return p; };

const TRIES = 8; // records a point may take to range both channels; still clipped after them: skipped
type Pair = [Frame, Frame]; // the input's record and the output's, of one acquisition
// A point's records on the instrument: one of both channels (null: none, or stopped), and the V/divs moved after it
// (whether any did: then record again).
export type BodeRecorder = { record: () => Promise<Pair | null>; rerange: (r: Pair) => Promise<boolean> };

// `during` has the instrument to itself and gives how to measure a frequency; `after` puts the generator back.
type Run = { during: (points: (start: (f: number) => Promise<BodeRecorder>) => Promise<void>, plan: number[], b: ChanBode) => Promise<void>; after?: () => Promise<void> };

// Over an instrument's store; storage: the localStorage key its last sweep and references are kept under (`kept`).
type SweepState = BodeKept & { bode: ChanBode };
export function chanSweeper<S extends SweepState & { link: string; units: readonly Unit[] }>(o: {
  store: { getState: () => S; setState: (p: Partial<SweepState>) => void; subscribe: (f: (s: S, prev: S) => void) => unknown };
  storage: string; fail: (why: string) => void; sineMax: () => number;
}) {
  const { store, fail } = o;
  const get = () => store.getState().bode, connected = () => store.getState().link === 'connected';
  const patch = (p: Partial<ChanBode>) => store.setState({ bode: { ...get(), ...p } });
  const kept = bodeKeep({
    store, storage: o.storage, fail,
    swept: () => 'points',
    live: (s) => ({ running: s.bode.running, pts: s.bode.points, ran: s.bode.ran }),
    show: (_key, last) => patch({ points: last.pts, ran: last.ran ?? null }),
  });
  const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));
  const sweeping = () => get().running && !get().stopping && connected();

  // One frequency: records until both channels are ranged; null when they never are (or the sweep stopped).
  async function point(f: number, { record, rerange }: BodeRecorder): Promise<BodePt | null> {
    for (let tries = 0; tries < TRIES && sweeping(); tries++) {
      const r = await record();
      if (!r) return null;
      if (await rerange(r)) continue;
      if (r[0].clipped || r[1].clipped) return null; // at the largest V/div and still clipped
      const p = bodeTone(r[0], r[1], f);
      return Number.isFinite(p.db) && Number.isFinite(p.ph) ? p : null;
    }
    return null;
  }

  async function run({ during, after }: Run) {
    const b = get();
    if (b.running) return;
    if (b.inp === b.out) return fail('Bode: the input and output must be different channels');
    const current = currentRefusal(store.getState().units.map((u, i) => (i === b.inp || i === b.out ? u : 'V')), Infinity);
    if (current) return fail(t('Bode: {problem}', { problem: current }));
    const plan = bodeSweepPlan(b, o.sineMax());
    patch({ running: true, stopping: false, progress: 0, at: null });
    let skipped = 0;
    const points = async (start: (f: number) => Promise<BodeRecorder>) => {
      if (!sweeping()) return;
      // Only now: a sweep refused or stopped before its first point leaves the last result as it was.
      patch({ points: [], ran: { start: plan[0], stop: plan[plan.length - 1], n: plan.length, ppd: b.custom ? null : b.ppd, chans: [b.inp, b.out] } });
      for (let k = 0; k < plan.length && sweeping(); k++) {
        patch({ at: plan[k] });
        const p = await point(plan[k], await start(plan[k]));
        if (p) patch({ points: [...get().points, p] });
        else if (sweeping()) skipped++;
        patch({ progress: (k + 1) / plan.length });
      }
    };
    try {
      await during(points, plan, b);
    } catch (e) {
      if (connected()) fail(`Bode sweep stopped: ${errText(e)}`);
    } finally {
      await after?.().catch((e) => { if (connected()) fail(`Bode: the generator's settings were not put back: ${errText(e)}`); });
      patch({ running: false, stopping: false, at: null });
    }
    if (skipped && connected()) fail(`Bode: ${skipped} point(s) skipped: a channel still clipped at its largest V/div, or no record of both.`);
  }

  // The settle, cut short by Stop.
  const wait = async (s: number) => {
    for (const end = performance.now() + s * 1000; sweeping();) {
      const left = end - performance.now();
      if (left <= 0) return;
      await new Promise((r) => setTimeout(r, Math.min(left, 100)));
    }
  };
  return { kept, run, wait, sweeping, stop: () => { if (get().running) patch({ stopping: true }); } };
}
