// The spectrum of one of a scope's channels (VirtualBench, Tektronix): the ZOYI's panel and readouts (ScopeFft.tsx),
// from the whole trace shown. chanSpectrum makes its views for a panel's store. The data is taken at most every
// REFRESH_MS: a spectrum and its THD fit on every one of 45 frames a second would cost the draw loop more than they
// show.
import { useSyncExternalStore } from 'react';
import type { Unit } from '../device';
import type { Frame } from '../frame';
import { useDev } from '../store';
import { Seg } from '../ui';
import { everyFrame, FftCells, fftMarks, fftModel, fftNoteTexts, FftViewControls, SpectrumBody, type ExtSpectrum, type FftModel, type FftView } from './ScopeFft';

const REFRESH_MS = 120;

// The FFT settings a panel's store holds (fftSrc: the channel chosen; units: what each reads), and what it tells of its channels.
type FftFields = FftView & { fftSrc: number; units: Unit[] };
type Spec<S extends FftFields> = {
  use: <T>(sel: (s: S) => T) => T; get: () => S; set: (p: Partial<FftFields>) => void;
  channels: (s: S) => number; on: (s: S, i: number) => boolean; vdiv: (s: S, i: number) => number;
  frame: (ch: number) => Frame | null; about: () => string; // about: called at render (the language may change)
  // A spectrum of channel `ch` made elsewhere (the VirtualBench's device FFT), the same object until it changes;
  // undefined: the panel makes it. Windows: the control in place of the panel's window choice; notes: more of them.
  ext?: (s: S, ch: number) => ExtSpectrum | undefined; Windows?: () => React.ReactNode; notes?: (m: FftModel) => string[];
};

export function chanSpectrum<S extends FftFields>(spec: Spec<S>) {
  const { use, get } = spec;
  // The chosen channel, or the first one on.
  const shownCh = (s: S) => {
    if (spec.on(s, s.fftSrc)) return s.fftSrc;
    const n = spec.channels(s);
    for (let i = 0; i < n; i++) if (spec.on(s, i)) return i;
    return 0;
  };

  // New captures arrive outside React: a new snapshot (a re-render) on a newer frame after REFRESH_MS, at once on
  // another channel, a marker move or another spectrum made elsewhere (its maker paces it).
  let snap = { ch: -1, f: null as Frame | null, marks: fftMarks(), ext: undefined as ExtSpectrum | undefined }, at = 0;
  function snapshot() {
    const s = get(), ch = shownCh(s), f = spec.frame(ch), marks = fftMarks(), ext = spec.ext?.(s, ch), now = performance.now();
    const data = f !== snap.f && (ch !== snap.ch || !snap.f || now - at >= REFRESH_MS);
    if (data) at = now;
    if (data || marks !== snap.marks || ch !== snap.ch || ext !== snap.ext) snap = { ch, f: data ? f : snap.f, marks, ext };
    return snap;
  }

  const useView = (): FftView => ({
    fftWin: use((s) => s.fftWin), fftScale: use((s) => s.fftScale), fftSpan: use((s) => s.fftSpan),
    fftMarkers: use((s) => s.fftMarkers), fftHarm: use((s) => s.fftHarm),
  });
  function useSpectrum(v: FftView) {
    const { ch, f, ext } = useSyncExternalStore(everyFrame, snapshot);
    const vd = use((s) => spec.vdiv(s, ch)), unit = use((s) => s.units[ch]);
    useDev((s) => s.theme);
    return fftModel({ ...v, ch, f, vd, unit, ext });
  }

  // The spectrum's canvas while shown (a PNG export takes it) and its model then, outside React.
  const canvas: React.RefObject<HTMLCanvasElement | null> = { current: null };
  const model = () => {
    const s = get(), ch = shownCh(s);
    return fftModel({ fftWin: s.fftWin, fftScale: s.fftScale, fftSpan: s.fftSpan, fftMarkers: s.fftMarkers, fftHarm: s.fftHarm, ch, f: spec.frame(ch), vd: spec.vdiv(s, ch), unit: s.units[ch], ext: spec.ext?.(s, ch) });
  };

  function Spectrum() {
    const v = useView(), m = useSpectrum(v);
    const n = use(spec.channels), on = use((s) => Array.from({ length: n }, (_, i) => spec.on(s, i)).join());
    const options = on.split(',').map((x, i) => ({ id: i, label: `CH${i + 1}`, disabled: x !== 'true' }));
    const source = <Seg size="xs" value={m.ch} options={options} onChange={(fftSrc) => spec.set({ fftSrc })} />;
    const windows = spec.Windows && <spec.Windows />;
    return <SpectrumBody m={m} controls={<FftViewControls source={source} v={v} set={spec.set} windows={windows} />} notes={notes(m)} about={spec.about()} canvas={canvas} />;
  }
  // The notes that apply (the PNG's too).
  const notes = (m: FftModel) => [...fftNoteTexts(m, null), ...(spec.notes?.(m) ?? [])];
  // Its row in the measurements panel.
  const Cells = () => <FftCells m={useSpectrum(useView())} />;

  return { Spectrum, Cells, canvas, model, notes, shownCh };
}
