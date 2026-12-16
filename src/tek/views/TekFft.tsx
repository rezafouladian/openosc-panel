// The Tektronix scope's spectrum (views/ChanFft.tsx) on one of four channels, the panel's own from the trace read (the
// whole record; zoomed into one over 200 k points, the part read: io readParts), not the scope's MATH FFT.
import { t } from '../../i18n';
import { chanSpectrum } from '../../views/ChanFft';
import { scopeData } from '../io';
import { useTek } from '../store';

export const { Spectrum: TekSpectrum, Cells: TekFftCells } = chanSpectrum({
  use: useTek, get: useTek.getState, set: (p) => useTek.getState().set(p),
  channels: (s) => s.info?.channels ?? 4, on: (s, i) => !!s.scope.ch[i]?.on, vdiv: (s, i) => s.scope.ch[i]?.scale ?? 1,
  frame: (ch) => scopeData.traces.find((tr) => tr.ch === ch)?.frame ?? null,
  about: () => t('One channel, the record read (zoomed into a long record: the part read), a few times a second.'),
});
