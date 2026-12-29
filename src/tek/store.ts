// The Tektronix scope session's state: what the views show and edit. src/tek/io turns edits of `scope` into SCPI
// commands (diffed, as the VirtualBench side does) and writes the scope's answers back. Separate from the other
// panels' stores: only one runs at a time.
import { create } from 'zustand';
import type { BodeKept } from '../bodeRefs';
import { BODE_PAGE, CHAN_BODE, type ChanBode } from '../bodeSweep';
import { METER_LOG, type MeterLogState } from '../meterLog';
import type { Persist } from '../device';
import type { Interp } from '../frame';
import type { MeterSaved } from '../store';
import { analysisDefaults, dropMark, XY_OFF, type AnalysisState, type XyState } from '../scopeAnalysis';
import { ANALYSIS_VIEW, keepView, PLOT_VIEW } from '../viewPrefs';
import { ARB_INITIAL, type TekArb } from './arb';
import { allLines, lineHiddenOf, lineOrderOf } from '../lineView';
import { busNamesOf, NO_NAMES, NO_SERIAL, type SerialBuses } from '../serialBus';
import { savedBuses } from './bus';
import { BUS_TRIG_INITIAL, type TrigBus } from './busTrig';
import { type TekAfg, type TekChannel, type TekDig, type TekDvm, type TekDvmReading, type TekScope, type TekVia } from './model';
import { DIG_LINES, TRIG_INITIAL, type TekTrig } from './trig';
import { MATH_INITIAL } from './math';
import { RF_INITIAL, type TekRf } from './rf';

type TekLink = 'disconnected' | 'connecting' | 'connected';
// bandwidth: Hz, the scope's full; link: VXI-11, socket server or USBTMC
// lines: digital lines (0 without the MSO option); afg: the AFG option (*OPT?), with AUX OUT's choice of it; dvm: the
// DVM option; rf: an MDO's spectrum analyzer, its highest frequency (Hz, 0 without one); busTrig: the buses it triggers on
type TekInfo = { maker: string; model: string; serial: string; fw: string; channels: number; lines: number; bandwidth: number; via: TekVia; link: string; afg: boolean; dvm: boolean; rf: number; busTrig: TrigBus['kind'][] };
// The pages: the scope, the spectrum analyzer (MDO), the DVM, the AFG with AUX OUT and the Bode
// sweep of the two together (each only with its option).
export type TekPage = 'scope' | 'spectrum' | 'dvm' | 'afg' | 'bode';

// MeterSaved: the DVM recording's copy in storage (io/dvm.ts).
export type TekState = AnalysisState & XyState & BodeKept & MeterSaved<TekDvm> & {
  link: TekLink;
  info: TekInfo | null;
  error: string | null;
  scope: TekScope;
  // The AFG and AUX OUT, synced as `scope` is (edits diffed into commands, read back; io/index.ts).
  afg: TekAfg;
  arb: TekArb; // its arbitrary waveform (io/arb.ts); one not uploaded yet outlives the link
  // The DVM's settings (synced as `afg`), its last reading (io/dvm.ts; null: none since a change), the readings
  // taken (the views redraw on it), its qualifiers as the scope gave them (events: "Low signal amplitude", …), and
  // ranging: auto range moved the channel's V/div in the last moments (readings then are clipped, not recorded).
  dvm: TekDvm;
  dvmReading: TekDvmReading | null; dvmCount: number; dvmNote: string | null; dvmRanging: boolean;
  dvmPaused: boolean; // the panel reads and records nothing (the DVM goes on)
  dvmLog: MeterLogState; // logging sessions and their conditions (io/dvm.ts)
  dbRef: number | null; // dB rel's reference (V), for the session: gone on leaving AC RMS
  // The spectrum analyzer's settings (synced as `afg`), rfSeq: bumped as its traces change (io/rf.ts), and the panel's
  // two markers (Hz).
  rf: TekRf; rfSeq: number; rfMarks: { on: boolean; a: number; b: number };
  bode: ChanBode; bodeCursors: boolean; // the Bode sweep (io/bode.ts)
  tab: TekPage;
  frameSeq: number; // captures read: the plot redraws on it
  // The plot, view-only: interpolation, persistence (ms, 0 off), the capture shown (0 the scope's own, k ≥ 1 the k-th
  // before it: io/captures.ts), and refSeq, bumped as a reference or the persistence image changes.
  interp: Interp; persist: Persist; back: number; refSeq: number;
  buses: SerialBuses; // the panel's bus decoders (../serialBus.ts), nothing the scope knows of
  busNames: string[]; // their names, a slot each ('': by its protocol)
  lineOrder: number[]; lineHidden: number[]; // the logic lanes' (lines.ts)
  trigState: string; // TRIGger:STATE?: ARMED, AUTO, READY, SAVE or TRIGGER
  patch: <K extends 'scope' | 'afg' | 'dvm' | 'rf'>(k: K, p: Partial<TekState[K]>) => void;
  set: (p: Partial<TekState>) => void;
};

const channel = (on: boolean): TekChannel => ({ on, scale: 1, pos: 0, offset: 0, coupling: 'DC', bw: 1e9, term: 1e6, probeGain: 1, inv: false, deskew: 0, label: '' });

export const TEK_INITIAL = {
  link: 'disconnected' as TekLink,
  info: null,
  error: null,
  scope: {
    ch: [channel(true), channel(false), channel(false), channel(false)],
    tdiv: 1e-3, delayOn: true, delay: 0, pos: 50, recLen: 10_000,
    trig: TRIG_INITIAL, busTrig: BUS_TRIG_INITIAL,
    run: 'RUN',
    acqMode: 'SAM', navg: 16, nenv: 0, fast: false,
    zoom: { on: false, scale: 1e-4, pos: 50 }, math: MATH_INITIAL,
    dig: { on: Array<boolean>(DIG_LINES).fill(false), thr: [1.4, 1.4], labels: Array<string>(DIG_LINES).fill('') },
  } satisfies TekScope as TekScope,
  afg: { out: false, fn: 'SINE', freq: 100e3, amp: 0.5, offset: 0, duty: 50, width: 1e-6, sym: 50, noise: false, noisePct: 0, load: 'HIGHZ', aux: 'ATRIGGER' } satisfies TekAfg as TekAfg,
  arb: ARB_INITIAL,
  dvm: { mode: 'OFF', src: 0, auto: false } satisfies TekDvm as TekDvm,
  dvmReading: null as TekDvmReading | null, dvmCount: 0, dvmNote: null as string | null, dvmRanging: false, dvmPaused: false, dvmLog: METER_LOG, dbRef: null as number | null,
  savedOffer: null as TekState['savedOffer'], saveState: { kind: 'idle' } as TekState['saveState'], restored: null as TekState['restored'],
  rf: RF_INITIAL, rfSeq: 0, rfMarks: { on: false, a: NaN, b: NaN },
  bode: CHAN_BODE, bodeCursors: false, bodeRestored: {},
  tab: 'scope' as TekPage,
  frameSeq: 0,
  interp: 'sinc' as Interp, persist: 0 as Persist, back: 0, refSeq: 0, buses: NO_SERIAL, busNames: NO_NAMES, lineOrder: allLines(DIG_LINES), lineHidden: [] as number[],
  trigState: '',
  ...XY_OFF,
  ...analysisDefaults(),
} satisfies Omit<TekState, 'patch' | 'set' | keyof typeof BODE_PAGE>;

export const useTek = create<TekState>((set) => ({
  ...TEK_INITIAL,
  ...BODE_PAGE,
  patch: (k, p) => set((s) => ({ [k]: { ...s[k], ...p } }) as Partial<TekState>),
  set: (p) => set(p),
}));

// The view settings kept across reloads and connections (viewPrefs.ts).
export const TEK_VIEW = { ...ANALYSIS_VIEW, ...PLOT_VIEW, buses: savedBuses, busNames: busNamesOf, lineOrder: lineOrderOf(DIG_LINES), lineHidden: lineHiddenOf(DIG_LINES) };
export const tekView = keepView(useTek, 'openosc-panel-tek-view', TEK_VIEW);
useTek.subscribe(dropMark);
useTek.subscribe((s) => { if (s.dbRef !== null && s.dvm.mode !== 'ACRMS') s.set({ dbRef: null }); });

export const patchTekChannel = (i: number, p: Partial<TekChannel>) => {
  const s = useTek.getState();
  s.patch('scope', { ch: s.scope.ch.map((c, k) => (k === i ? { ...c, ...p } : c)) });
};
export const patchTekDig = (p: Partial<TekDig>) => {
  const s = useTek.getState();
  s.patch('scope', { dig: { ...s.scope.dig, ...p } });
};
// A channel's trigger level, or its upper one.
export const patchTekLevel = (key: 'levels' | 'uppers', ch: number, v: number) =>
  patchTekTrig({ [key]: useTek.getState().scope.trig[key].map((x, k) => (k === ch ? v : x)) });
export const patchTekTrig = (p: Partial<TekTrig>) => {
  const s = useTek.getState();
  s.patch('scope', { trig: { ...s.scope.trig, ...p } });
};
