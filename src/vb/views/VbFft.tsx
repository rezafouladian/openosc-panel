// The VirtualBench scope's spectrum (views/ChanFft.tsx) on one of four channels, from the whole capture.
import { t } from '../../i18n';
import { chanSpectrum } from '../../views/ChanFft';
import * as vb from '../io';
import { useVb } from '../store';

const spectrum = chanSpectrum({
  use: useVb, get: useVb.getState, set: (p) => useVb.getState().set(p),
  channels: (s) => s.info?.channels ?? 4, on: (s, i) => !!s.scope.ch[i]?.on, vdiv: (s, i) => s.scope.ch[i]?.vdiv ?? 1,
  frame: (ch) => vb.scopeData.traces.find((tr) => tr.ch === ch)?.frame ?? null,
  about: () => t('One channel, the whole capture, a few times a second.'),
});

export const { Spectrum: VbSpectrum, Cells: VbFftCells, canvas: vbFftCanvas, model: vbFftModel } = spectrum;
