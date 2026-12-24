// The Siglent SDM3055 session's state: what the views show and edit. io turns edits of `setup` into SCPI commands
// (diffed, as the other panels do) and writes the meter's answers back. Separate from the other panels' stores:
// only one runs at a time.
import { create } from 'zustand';
import { METER_LOG, type MeterLogState } from '../meterLog';
import type { SaveState } from '../store';
import { CONT_OHMS, type SdmFunc, type SdmReading } from './model';

type SdmLink = 'disconnected' | 'connecting' | 'connected';
type SdmInfo = { maker: string; model: string; serial: string; fw: string; link: string };
// The meter's measurement setup: function, ranging, integration time (NPLC), relative (NULL) offset, DC volts' input
// resistance, the temperature unit and the continuity threshold (Ω).
export type SdmSetup = { func: SdmFunc; auto: boolean; range: number; nplc: number; null: boolean; hiZ: boolean; temp: 'C' | 'F' | 'K'; cont: number };

export type SdmState = {
  link: SdmLink;
  info: SdmInfo | null;
  error: string | null;
  setup: SdmSetup;
  reading: SdmReading | null; // the last one
  count: number; // readings taken since the function changed
  paused: boolean;
  log: MeterLogState; // logging sessions and their conditions (io/index.ts)
  dbRef: number | null; // dB rel's reference (V), for the session: gone on leaving AC volts
  saveState: SaveState;
  savedOffer: { setup: SdmSetup; valid: number; last: number; known: boolean } | null;
  restored: { valid: number; last: number } | null;
  trendY: { func: SdmFunc; lo: number; hi: number } | null; // the trend's manual Y range, kept per function
  patch: (p: Partial<SdmSetup>) => void;
  set: (p: Partial<SdmState>) => void;
};

export const SDM_INITIAL = {
  link: 'disconnected' as SdmLink,
  info: null as SdmInfo | null,
  error: null as string | null,
  setup: { func: 'VDC', auto: true, range: 0.2, nplc: 10, null: false, hiZ: false, temp: 'C', cont: CONT_OHMS.default } satisfies SdmSetup as SdmSetup,
  reading: null as SdmReading | null,
  count: 0,
  paused: false,
  log: METER_LOG,
  dbRef: null as number | null,
  saveState: { kind: 'idle' } as SaveState,
  savedOffer: null,
  restored: null,
  trendY: null as SdmState['trendY'],
};

export const useSdm = create<SdmState>((set) => ({
  ...SDM_INITIAL,
  patch: (p) => set((s) => ({ setup: { ...s.setup, ...p } })),
  set: (p) => set(p),
}));

useSdm.subscribe((s) => { if (s.dbRef !== null && s.setup.func !== 'VAC') s.set({ dbRef: null }); });
