// The VirtualBench Bode page: the shared view (views/ChanBode.tsx) over io/bode.ts's sweep.
import { useShallow } from 'zustand/react/shallow';
import type { ChanBode } from '../../bodeSweep';
import { t } from '../../i18n';
import { ChanBodeView } from '../../views/ChanBode';
import * as vb from '../io';
import { genMaxHz, vbBodeEta } from '../model';
import { useVb } from '../store';

const setBode = (p: Partial<ChanBode>) => { const s = useVb.getState(); s.set({ bode: { ...s.bode, ...p } }); };
const setCursors = (bodeCursors: boolean) => useVb.getState().set({ bodeCursors });

export function VbBode() {
  const { b, via, cursors, gen, channels, max } = useVb(useShallow((s) => ({ b: s.bode, via: s.via, cursors: s.bodeCursors, gen: s.gen, channels: s.info?.channels ?? 4, max: genMaxHz(s.info?.model, 'Sine') })));
  const kept = useVb(useShallow((s) => ({ bodeSaved: s.bodeSaved, bodeNorm: s.bodeNorm, bodeRestored: s.bodeRestored, bodeUnstored: s.bodeUnstored })));
  return (
    <ChanBodeView b={b} set={setBode} channels={channels} kept={kept} keeper={vb.bodeKept} file="virtualbench-bode"
      gen={{ name: 'FGEN', amp: gen.amp, offset: gen.offset, max }} notes={[t('Accuracy and timing not yet measured on a live VirtualBench.')]}
      eta={(plan) => vbBodeEta(plan, via)} run={() => void vb.vbBodeSweep()} stop={vb.vbBodeStop} cursors={cursors} setCursors={setCursors} />
  );
}
