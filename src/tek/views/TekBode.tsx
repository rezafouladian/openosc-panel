// The Tektronix Bode page (with the AFG option): the shared view (views/ChanBode.tsx) over io/bode.ts's sweep.
import { useShallow } from 'zustand/react/shallow';
import type { ChanBode } from '../../bodeSweep';
import { t } from '../../i18n';
import { ChanBodeView } from '../../views/ChanBode';
import * as tek from '../io';
import { afgFn, tekBodeEta } from '../model';
import { useTek } from '../store';

const setBode = (p: Partial<ChanBode>) => { const s = useTek.getState(); s.set({ bode: { ...s.bode, ...p } }); };
const setCursors = (bodeCursors: boolean) => useTek.getState().set({ bodeCursors });

export function TekBodeView() {
  const { b, cursors, afg, channels } = useTek(useShallow((s) => ({ b: s.bode, cursors: s.bodeCursors, afg: s.afg, channels: s.info?.channels ?? 4 })));
  const kept = useTek(useShallow((s) => ({ bodeSaved: s.bodeSaved, bodeNorm: s.bodeNorm, bodeRestored: s.bodeRestored, bodeUnstored: s.bodeUnstored })));
  return (
    <ChanBodeView b={b} set={setBode} channels={channels} kept={kept} keeper={tek.bodeKept} file="tektronix-bode"
      gen={{ name: 'AFG', amp: afg.amp, offset: afg.offset, max: afgFn('SINE').maxHz }} eta={tekBodeEta} run={() => void tek.tekBodeSweep()} stop={tek.tekBodeStop} cursors={cursors} setCursors={setCursors}
      notes={[
        t('The scope records in High resolution on the AC power line\'s trigger, about 0.4 s a point. Its settings go back after the sweep.'),
        t('The Generator page\'s amplitude is into the load set there. A circuit that loads the 50 Ω output lowers it: the ratio stays right, as the input is measured too.'),
      ]} />
  );
}
