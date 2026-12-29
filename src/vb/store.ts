// The VirtualBench session's state: what the views show and edit. src/vb/io turns edits of the `dmm`, `scope`, `gen`,
// `ps` and `dig` slices into LCI calls (diffed, as the ZOYI side does with SCPI) and writes the device's answers back.
// Separate from the ZOYI store (../store.ts): the two never run at once, and neither knows the other's model.
import { create } from 'zustand';
import { IMP_R } from '../bodeMath';
import type { BodeKept } from '../bodeRefs';
import { BODE_PAGE, CHAN_BODE, type ChanBode } from '../bodeSweep';
import type { FftSpan, FftWindow } from '../fft';
import type { Persist, Unit } from '../device';
import { CH_MATH_OFF, type ChMath, type Interp } from '../frame';
import { METER_LOG, type MeterLogState } from '../meterLog';
import type { CursorMode, FftScale, SaveState, XyStyle } from '../store';
import { dropMark } from '../scopeAnalysis';
import { busNamesOf, NO_SERIAL, type SerialBuses } from '../serialBus';
import { BUS_SLOTS, chNamesOf, lineNamesOf, type VbBus, type VbBuses } from './bus';
import { allLines, lineHiddenOf, lineOrderOf } from '../lineView';
import { savedVbSerial } from './serial';
import { ANALYSIS_VIEW, keepView, oneOf, PLOT_VIEW } from '../viewPrefs';
import { WAVE_EDIT, type WaveEdit } from '../wave';
import { BUS_FORM, DIG_INITIAL, PIN_GROUPS, type BusForm, type VbDig, type VbXfer } from './dig';
import { DEV_WINDOWS, type DevWindow } from './devFft';
import { PHOS_LEVELS, type PhosLevel } from './phosphor';
import { DIG_LINES, PATTERN_ANY, psLimits, type VbCmp, type VbDmmFunc, type VbJack, type VbPolarity, type VbVia, type VbModel, type VbShape, type VbSweep, type VbTrigSlope, type VbTrigType, type VbView } from './model';

export type VbTab = 'dmm' | 'scope' | 'gen' | 'ps' | 'dig';
// The pages: the five instruments, and the Bode sweep (the generator and the scope together: io/bode.ts).
export type VbPage = VbTab | 'bode';
type VbLinkState = 'disconnected' | 'connecting' | 'connected';
// imp: the input's impedance (Ω); bwLimit: the 20 MHz bandwidth limit (else the device's full bandwidth).
// probe: ×1 or ×10; of a current channel the clamp's (scopeAnalysis.ts CLAMPS), which the device does not know (model.ts clampOf).
export type VbChannel = { on: boolean; vdiv: number; offsetDiv: number; probe: number; coup: 'DC' | 'AC'; imp: 50 | 1e6; bwLimit: boolean };
export type VbScope = {
  ch: VbChannel[];
  tdiv: number; // s/div; the record is 10 divisions
  pos: number; // trigger position, % of the record from its start (the pretrigger part)
  trig: VbTrig;
  sweep: VbSweep;
  // The logic analyzer: model.ts DIG_LINES lines, one threshold (V), their sample rate (S/s; null: Automatic, the scope's).
  dig: { on: boolean[]; threshold: number; rate: number | null };
  buses: VbBuses; // the device's bus decoders: bus.ts BUS_SLOTS slots, null for none
  // Deep memory (deep.ts): the record fills the memory and is read through a window (the zoom, live while running)
  // and a thumbnail (the overview bar); the panel's own, kept across the device's readbacks.
  deep: boolean;
};
// The trigger: one type on at a time, each type's settings kept. src: model.ts DIG_SRC (a channel, or a digital line),
// for edge and width; level: an analog source's; pattern: model.ts PATTERN_ANY's form; lo / hi: width limits (s).
export type VbTrig = {
  type: VbTrigType; src: number; level: number; slope: VbTrigSlope;
  pol: VbPolarity; cmp: VbCmp; lo: number; hi: number; pattern: string;
};
type VbStat = 'STOP' | 'ARM' | 'TRIG' | 'AUTO'; // ARM: waiting for a trigger
type VbReading = { v: number; at: number; over: boolean };
type PsOut = { v: number; i: number };
export type PsRead = { v: number; i: number; cc: boolean };

// The Bode references and last sweep (BodeKept): vb/io/bode.ts keeps them, over reloads too.
export type VbState = BodeKept & {
  link: VbLinkState;
  via: VbVia;
  error: string | null;
  info: { name: string; model: VbModel; serial: string; fw: string; channels: number; iface: string; addrs: string[]; mac: string } | null;
  // Instruments whose session opened (another program may hold one: −375903).
  open: Record<VbTab, boolean>;
  tab: VbPage;
  dmm: { func: VbDmmFunc; auto: boolean; range: number; hiZ: boolean; jack: VbJack }; // jack: auto range's current input
  reading: VbReading | null;
  dmmCount: number; // readings since the function changed (the trend and statistics redraw on it)
  dmmPaused: boolean;
  dmmLog: MeterLogState; // logging sessions and their conditions (io/dmm.ts)
  dbRef: number | null; // dB rel's reference (V), for the session: gone on leaving AC volts
  trendY: { func: VbDmmFunc; lo: number; hi: number } | null; // the trend's manual Y range, in the function it was set in
  savedOffer: { func: VbDmmFunc; valid: number; last: number; known: boolean } | null; // a recording found in storage
  saveState: SaveState;
  restored: { valid: number; last: number } | null; // the recording carries on from a saved one (until cleared)
  scope: VbScope;
  run: boolean; // the panel keeps acquiring (Stop / Single's end clear it)
  stat: VbStat;
  timing: { rate: number; points: number } | null; // what the device coerced the timing to
  frameSeq: number; // bumped per acquisition, and as the frame history shows another (io/scope.ts holds the traces)
  scopeBack: number; // frame history: 0 the held capture, k ≥ 1 the k-th before it (io/scope.ts showHistory)
  cursors: CursorMode; // the plot's A/B cursors (views/cursors.ts), kept across tabs
  cur: { a: number; b: number; ya: number; yb: number }; // time a/b, level ya/yb: fractions of the plot
  zoom: VbView | null; // a window of the record (io/scope.ts zoomScope; stopped, or deep memory), null: the whole record
  deepOk: boolean; // deep memory can run: its event session opened (io/deep.ts)
  // The spectrum under the plot (views/VbFft.tsx), as the ZOYI's: on, the channel (0–3), and its view settings.
  // MATH of channels 0–3, view-only (frame.ts chMath), as the ZOYI's; mathR: its ÷ R (Ω).
  // X-Y: one source against another (0–3 a channel, model.ts MATH_KEY MATH), view-only, as the ZOYI's.
  xy: boolean; xyStyle: XyStyle; xyAxes: { x: number; y: number };
  // The readouts under the scope (`${source}:${readout}`: source 0–3 a channel, 4 MATH; meas.ts MEAS_KEYS), in the
  // picker's order, at most VB_MEAS_MAX; measPicking: the picker is open.
  measPicks: string[]; measPicking: boolean;
  serial: SerialBuses; // the panel's own bus decoders (serial.ts), in the slots the device's leave free
  lineNames: string[]; // the logic lines' names ('': none): the panel's own, as the device has none
  lineOrder: number[]; lineHidden: number[]; // their lanes from the top, and those not drawn though a bus reads them (lines.ts)
  chNames: string[]; // the channels' names ('': none), the panel's own too
  busNames: string[]; // the bus decoders' names, a slot each ('': by its protocol): the panel's own
  busPick: { slot: number; t: number; end: number } | null; // the decoded message marked on the lanes (io/scope.ts pickMessage)
  measMark: string | null; // the pick whose markers the trace shows (scopeAnalysis.ts)
  units: Unit[]; // what each channel reads: V, or A through a clamp (scopeAnalysis.ts)
  interp: Interp; // how traces are drawn between samples wider apart than a pixel column (view-only)
  persist: Persist; // persistence in ms, 0 Off, the ZOYI's settings (view-only: io/scope.ts persistRecord)
  // Digital phosphor (phosphor.ts): on, how strongly rare passes show; phosSeq: bumped as the image alone is read again.
  phosphor: boolean; phosLevel: PhosLevel; phosSeq: number;
  refSeq: number; // bumped as io/scope.ts changes a reference waveform (scopeData.refs)
  math: ChMath; mathR: number; mathSeq: number; // mathSeq: bumped as MATH is worked out again from held traces
  fft: boolean; fftSrc: number; fftWin: FftWindow; fftScale: FftScale; fftSpan: FftSpan; fftMarkers: boolean; fftHarm: boolean;
  // The device's own FFT in place of the panel's (devFft.ts; io/fft.ts): its window, and the whole record (deep memory)
  // rather than the view.
  fftDev: boolean; fftDevWin: DevWindow; fftRecord: boolean;
  // points: the arbitrary waveform's (arb), wave: bumped to send it; filter: the output's low-pass (model.ts genFilter).
  gen: { shape: VbShape; freq: number; amp: number; offset: number; duty: number; filter: boolean; points: number; wave: number; out: boolean };
  arb: WaveEdit; // the arbitrary waveform's editor (arb.ts)
  ps: { out: PsOut[]; on: boolean; tracking: boolean };
  dig: VbDig; // the digital I/O pins, and SPI and I2C on them (dig.ts)
  digHeld: boolean[]; // the pin groups the panel holds (dig.ts PIN_GROUPS); not one a bus or another program has
  digLevels: boolean[] | null; // each pin's level, read while its page is shown
  busForm: BusForm; busBusy: boolean; xfers: VbXfer[]; // the send fields, a transfer under way, the last ones (newest first)
  psRead: PsRead[] | null; // null while the outputs are off (the daemon reads nothing then)
  psCount: number; // rows recorded of them (io/ps.ts psTrend)
  bode: ChanBode; bodeCursors: boolean;

  patch: <K extends VbTab>(k: K, p: Partial<VbState[K]>) => void;
  set: (p: Partial<VbState>) => void;
};

const channel = (on: boolean): VbChannel => ({ on, vdiv: 1, offsetDiv: 0, probe: 10, coup: 'DC', imp: 1e6, bwLimit: false });

export const VB_INITIAL = {
  link: 'disconnected' as VbLinkState,
  via: 'net' as VbVia,
  error: null,
  info: null,
  open: { dmm: false, scope: false, gen: false, ps: false, dig: false },
  tab: 'dmm' as VbPage,
  dmm: { func: 'DCV' as VbDmmFunc, auto: true, range: 10, hiZ: false, jack: 'mA' as VbJack },
  reading: null,
  dmmCount: 0,
  dmmPaused: false,
  dmmLog: METER_LOG,
  dbRef: null,
  scope: { ch: [channel(true), channel(false), channel(false), channel(false)], tdiv: 1e-3, pos: 50, trig: { type: 'edge', src: 0, level: 0, slope: 'Rising', pol: 'Positive', cmp: 'GreaterThanUpperLimit', lo: 100e-6, hi: 1e-3, pattern: PATTERN_ANY } as VbTrig, sweep: 'AUTO' as VbSweep,
    dig: { on: Array<boolean>(DIG_LINES).fill(false), threshold: 1.4, rate: null }, buses: Array<VbBus | null>(BUS_SLOTS).fill(null), deep: true },
  run: true,
  stat: 'STOP' as VbStat,
  timing: null,
  frameSeq: 0,
  scopeBack: 0,
  cursors: 'OFF' as CursorMode,
  cur: { a: 0.3, b: 0.7, ya: 0.3, yb: 0.55 },
  zoom: null,
  deepOk: false,
  measPicks: ['0:freq', '0:vpp', '0:mean', '0:rms', '1:freq', '1:vpp', '2:freq', '2:vpp', '3:freq', '3:vpp', '4:vpp', '4:mean'],
  measPicking: false,
  busPick: null,
  units: ['V', 'V', 'V', 'V'],
  measMark: null,
  interp: 'sinc',
  persist: 0,
  phosphor: false, phosLevel: 'normal' as PhosLevel, phosSeq: 0,
  refSeq: 0,
  xy: false, xyStyle: 'dots' as XyStyle, xyAxes: { x: 0, y: 1 },
  math: CH_MATH_OFF, mathR: IMP_R.initial, mathSeq: 0,
  fft: false, fftSrc: 0, fftWin: 'HANN' as FftWindow, fftScale: 'DBV' as FftScale, fftSpan: 'AUTO' as FftSpan, fftMarkers: false, fftHarm: false,
  fftDev: false, fftDevWin: 'Hanning' as DevWindow, fftRecord: false,
  gen: { shape: 'Sine' as VbShape, freq: 1000, amp: 1, offset: 0, duty: 50, filter: false, points: 1000, wave: 0, out: false },
  arb: WAVE_EDIT,
  ps: { out: psLimits(undefined).map((l) => ({ v: 0, i: l.i[0] })), on: false, tracking: false },
  psRead: null, psCount: 0,
  dig: DIG_INITIAL,
  digHeld: PIN_GROUPS.map(() => false),
  digLevels: null,
  serial: NO_SERIAL, busNames: Array<string>(BUS_SLOTS).fill(''), lineNames: Array<string>(DIG_LINES).fill(''), lineOrder: allLines(DIG_LINES), lineHidden: [] as number[], chNames: ['', '', '', ''],
  busForm: BUS_FORM, busBusy: false, xfers: [],
  bode: CHAN_BODE,
  bodeCursors: false,
  bodeRestored: {},
} satisfies Omit<VbState, 'patch' | 'set' | PageKeys>;
// Kept for the page, across connections: the trend's Y range, the saved recording's state, the Bode references.
type PageKeys = 'trendY' | 'savedOffer' | 'saveState' | 'restored' | 'bodeSaved' | 'bodeNorm' | 'bodeUnstored';

export const useVb = create<VbState>((set) => ({
  ...VB_INITIAL,
  trendY: null,
  savedOffer: null,
  saveState: { kind: 'idle' },
  restored: null,
  ...BODE_PAGE,
  patch: (k, p) => set((s) => ({ [k]: { ...s[k], ...p } }) as Partial<VbState>),
  set: (p) => set(p),
}));

// The view settings kept across reloads and connections (viewPrefs.ts).
export const VB_VIEW = { ...ANALYSIS_VIEW, ...PLOT_VIEW, fftDevWin: oneOf(DEV_WINDOWS), phosphor: oneOf([true, false]), phosLevel: oneOf(PHOS_LEVELS), busNames: busNamesOf, lineNames: lineNamesOf, lineOrder: lineOrderOf(DIG_LINES), lineHidden: lineHiddenOf(DIG_LINES), chNames: chNamesOf, serial: savedVbSerial };
export const vbView = keepView(useVb, 'openosc-panel-vb-view', VB_VIEW);
useVb.subscribe(dropMark);
useVb.subscribe((s) => { if (s.dbRef !== null && s.dmm.func !== 'ACV') s.set({ dbRef: null }); });

export const patchVbChannel = (i: number, p: Partial<VbChannel>) => {
  const s = useVb.getState();
  s.patch('scope', { ch: s.scope.ch.map((c, k) => (k === i ? { ...c, ...p } : c)) });
};
export const patchPsOut = (i: number, p: Partial<PsOut>) => {
  const s = useVb.getState();
  s.patch('ps', { out: s.ps.out.map((o, k) => (k === i ? { ...o, ...p } : o)) });
};
