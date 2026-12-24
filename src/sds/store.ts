// The SDS1000X-E session's state: what the views show and edit. io turns edits of `scope` into SCPI commands
// (diffed, as the other panels do) and writes the scope's answers back. Separate from the other panels' stores:
// only one runs at a time.
import { create } from 'zustand';
import { analysisDefaults, dropMark, XY_OFF, type AnalysisState, type XyState } from '../scopeAnalysis';
import type { Persist } from '../device';
import type { Interp } from '../frame';
import { ANALYSIS_VIEW, keepView, PLOT_VIEW } from '../viewPrefs';
import type { SdsScope } from './model';

type SdsLinkState = 'disconnected' | 'connecting' | 'connected';
export type SdsInfo = { maker: string; model: string; serial: string; fw: string; channels: number; link: string };

export type SdsState = AnalysisState & XyState & {
  link: SdsLinkState;
  info: SdsInfo | null;
  error: string | null;
  scope: SdsScope;
  frameSeq: number; // captures read: the plot redraws on it
  sara: number; // samples a second (the scope's)
  triggered: boolean;
  sweep: 'AUTO' | 'NORMAL'; // retained while stopped or single
  interp: Interp;
  persist: Persist;
  back: number;
  historySeq: number;
  zoom: { factor: number; center: number }; // local zoom, center as fraction of the screen
  patch: (p: Partial<SdsScope>) => void;
  set: (p: Partial<SdsState>) => void;
};

const channel = (on: boolean) => ({ on, vdiv: 1, offset: 0, coupling: 'DC' as const, attn: 10, bwLimit: false });

export const SDS_INITIAL = {
  link: 'disconnected' as SdsLinkState,
  info: null as SdsInfo | null,
  error: null as string | null,
  scope: {
    ch: [channel(true), channel(false), channel(false), channel(false)],
    tdiv: 500e-6, trdl: 0,
    trig: { src: 0, level: 0, slope: 'POS' as const, coupling: 'DC' },
    trigMode: 'AUTO' as const,
    depth: -1,
  } satisfies SdsScope as SdsScope,
  frameSeq: 0,
  sara: 0,
  triggered: false,
  sweep: 'AUTO' as const,
  interp: 'sinc' as const,
  persist: 0 as Persist, back: 0, historySeq: 0,
  zoom: { factor: 1, center: 0.5 },
  ...XY_OFF,
  ...analysisDefaults(),
};

export const useSds = create<SdsState>((set) => ({
  ...SDS_INITIAL,
  patch: (p) => set((s) => ({ scope: { ...s.scope, ...p } })),
  set: (p) => set(p),
}));

// The view settings kept across reloads and connections (viewPrefs.ts).
export const sdsView = keepView(useSds, 'openosc-panel-sds-view', { ...ANALYSIS_VIEW, ...PLOT_VIEW });
useSds.subscribe(dropMark);

export const patchSdsChannel = (k: number, p: Partial<SdsScope['ch'][number]>) => {
  const s = useSds.getState();
  s.patch({ ch: s.scope.ch.map((c, i) => (i === k ? { ...c, ...p } : c)) });
};
export const patchSdsTrig = (p: Partial<SdsScope['trig']>) => {
  const s = useSds.getState();
  s.patch({ trig: { ...s.scope.trig, ...p } });
};
