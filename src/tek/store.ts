// The Tektronix scope session's state: what the views show and edit. src/tek/io turns edits of `scope` into SCPI
// commands (diffed, as the VirtualBench side does) and writes the scope's answers back. Separate from the other
// panels' stores: only one runs at a time.
import { create } from 'zustand';
import { IMP_R } from '../bodeMath';
import type { FftSpan, FftWindow } from '../fft';
import type { ChMath } from '../frame';
import type { CursorMode, FftScale } from '../store';
import { DIG_LINES, type TekAfg, type TekChannel, type TekDig, type TekDvm, type TekDvmReading, type TekScope, type TekVia } from './model';

type TekLink = 'disconnected' | 'connecting' | 'connected';
// bandwidth: Hz, the scope's full; link: VXI-11, socket server or USBTMC
// lines: digital lines (0 without the MSO option); afg: the AFG option (*OPT?), with AUX OUT's choice of it; dvm: the
// DVM option
type TekInfo = { maker: string; model: string; serial: string; fw: string; channels: number; lines: number; bandwidth: number; via: TekVia; link: string; afg: boolean; dvm: boolean };
// The pages: the scope, the DVM and the AFG with AUX OUT (each only with its option).
export type TekPage = 'scope' | 'dvm' | 'afg';

export type TekState = {
  link: TekLink;
  info: TekInfo | null;
  error: string | null;
  scope: TekScope;
  // The AFG and AUX OUT, synced as `scope` is (edits diffed into commands, read back; io/index.ts).
  afg: TekAfg;
  // The DVM's settings (synced as `afg`), its last reading (io/dvm.ts; null: none since a change), the readings
  // taken (the views redraw on it), its qualifiers as the scope gave them (events: "Low signal amplitude", …), and
  // ranging: auto range moved the channel's V/div in the last moments (readings then are clipped, not recorded).
  dvm: TekDvm;
  dvmReading: TekDvmReading | null; dvmCount: number; dvmNote: string | null; dvmRanging: boolean;
  tab: TekPage;
  frameSeq: number; // captures read: the plot redraws on it
  trigState: string; // TRIGger:STATE?: ARMED, AUTO, READY, SAVE or TRIGGER
  cursors: CursorMode; // the plot's A/B cursors (views/cursors.ts), the panel's own (not the scope's)
  cur: { a: number; b: number; ya: number; yb: number }; // time a/b, level ya/yb: fractions of the plot
  // The readouts under the plot (`${channel 0–3}:${readout}`, meas.ts MEAS_KEYS; views/MeasPanel.tsx), computed in
  // the browser; measPicking: the picker is open.
  measPicks: string[]; measPicking: boolean;
  // MATH: two of CH1–CH4 (frame.ts chMath), the panel's own (not the scope's MATH), view-only; mathR: its ÷ R (Ω);
  // mathSeq: bumped as MATH is worked out again from the traces held. The spectrum of a channel (views/ChanFft.tsx).
  math: ChMath; mathR: number; mathSeq: number;
  fft: boolean; fftSrc: number; fftWin: FftWindow; fftScale: FftScale; fftSpan: FftSpan; fftMarkers: boolean; fftHarm: boolean;
  patch: <K extends 'scope' | 'afg' | 'dvm'>(k: K, p: Partial<TekState[K]>) => void;
  set: (p: Partial<TekState>) => void;
};

const channel = (on: boolean): TekChannel => ({ on, scale: 1, pos: 0, offset: 0, coupling: 'DC', bw: 1e9, term: 1e6, probeGain: 1 });

export const TEK_INITIAL = {
  link: 'disconnected' as TekLink,
  info: null,
  error: null,
  scope: {
    ch: [channel(true), channel(false), channel(false), channel(false)],
    tdiv: 1e-3, delayOn: true, delay: 0, pos: 50, recLen: 10_000,
    trig: { src: 0, slope: 'RIS', level: 0, mode: 'AUTO' },
    run: 'RUN',
    acqMode: 'SAM',
    zoom: { on: false, scale: 1e-4, pos: 50 },
    dig: { on: Array<boolean>(DIG_LINES).fill(false), thr: [1.4, 1.4] },
  } satisfies TekScope as TekScope,
  afg: { out: false, fn: 'SINE', freq: 100e3, amp: 0.5, offset: 0, duty: 50, width: 1e-6, sym: 50, noise: false, noisePct: 0, load: 'HIGHZ', aux: 'ATRIGGER' } satisfies TekAfg as TekAfg,
  dvm: { mode: 'OFF', src: 0, auto: false } satisfies TekDvm as TekDvm,
  dvmReading: null as TekDvmReading | null, dvmCount: 0, dvmNote: null as string | null, dvmRanging: false,
  tab: 'scope' as TekPage,
  frameSeq: 0,
  trigState: '',
  cursors: 'OFF' as CursorMode,
  cur: { a: 0.3, b: 0.7, ya: 0.3, yb: 0.55 },
  measPicks: ['0:freq', '0:vpp', '0:mean', '0:rms', '1:freq', '1:vpp', '2:freq', '2:vpp', '3:freq', '3:vpp'],
  measPicking: false,
  math: { op: 'OFF', a: 0, b: 1, scale: 1, offsetDiv: 0, perR: false } as ChMath, mathR: IMP_R.initial, mathSeq: 0,
  fft: false, fftSrc: 0, fftWin: 'HANN' as FftWindow, fftScale: 'DBV' as FftScale, fftSpan: 'AUTO' as FftSpan, fftMarkers: false, fftHarm: false,
} satisfies Omit<TekState, 'patch' | 'set'>;

export const useTek = create<TekState>((set) => ({
  ...TEK_INITIAL,
  patch: (k, p) => set((s) => ({ [k]: { ...s[k], ...p } }) as Partial<TekState>),
  set: (p) => set(p),
}));

export const patchTekChannel = (i: number, p: Partial<TekChannel>) => {
  const s = useTek.getState();
  s.patch('scope', { ch: s.scope.ch.map((c, k) => (k === i ? { ...c, ...p } : c)) });
};
export const patchTekDig = (p: Partial<TekDig>) => {
  const s = useTek.getState();
  s.patch('scope', { dig: { ...s.scope.dig, ...p } });
};
export const patchTekTrig = (p: Partial<TekScope['trig']>) => {
  const s = useTek.getState();
  s.patch('scope', { trig: { ...s.scope.trig, ...p } });
};
