// The Siglent SPD3303X session's state: what the view shows and edits. io turns edits of `setup` into SCPI commands (diffed,
// as the other panels do) and writes the supply's answers back. Separate from the other panels' stores: only one runs at a time.
import { create } from 'zustand';
import { STEPS, type SpdRead, type SpdSetup } from './model';

type SpdLink = 'disconnected' | 'connecting' | 'connected';
type SpdInfo = { maker: string; model: string; serial: string; fw: string; link: string };

export type SpdState = {
  link: SpdLink;
  info: SpdInfo | null;
  error: string | null;
  setup: SpdSetup;
  read: (SpdRead | null)[]; // CH1, CH2 measured; null: off
  ch3: boolean | null; // as last set here: the supply does not tell
  count: number; // rows recorded (io/index.ts trend)
  patch: (p: Partial<SpdSetup>) => void;
  set: (p: Partial<SpdState>) => void;
};

const out = { v: 0, i: 0, on: false };
const timer = { on: false, steps: Array.from({ length: STEPS }, () => ({ v: 0, i: 0, t: 0 })) };
export const SPD_INITIAL = {
  link: 'disconnected' as SpdLink,
  info: null as SpdInfo | null,
  error: null as string | null,
  setup: { mode: 'ind', out: [out, out], timer: [timer, timer] } satisfies SpdSetup as SpdSetup,
  read: [null, null] as SpdState['read'],
  ch3: null as boolean | null,
  count: 0,
};

export const useSpd = create<SpdState>((set) => ({
  ...SPD_INITIAL,
  patch: (p) => set((s) => ({ setup: { ...s.setup, ...p } })),
  set: (p) => set(p),
}));

const at = <T,>(list: T[], k: number, p: Partial<T>) => list.map((x, j) => (j === k ? { ...x, ...p } : x));
export const patchOut = (k: number, p: Partial<SpdSetup['out'][number]>) => { const s = useSpd.getState(); s.patch({ out: at(s.setup.out, k, p) }); };
export const patchTimer = (k: number, p: Partial<SpdSetup['timer'][number]>) => { const s = useSpd.getState(); s.patch({ timer: at(s.setup.timer, k, p) }); };
export const patchStep = (k: number, n: number, p: Partial<SpdSetup['timer'][number]['steps'][number]>) => patchTimer(k, { steps: at(useSpd.getState().setup.timer[k].steps, n, p) });
