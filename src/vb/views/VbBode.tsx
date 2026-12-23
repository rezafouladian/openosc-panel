// The VirtualBench Bode page: the shared view (views/BodeKit.tsx) over io/bode.ts's sweep, with the input and output
// channels picked from the scope's, and their coupling.
import { Download } from 'lucide-react';
import { useMemo } from 'react';
import { bodeResults } from '../../bodeMath';
import { download } from '../../download';
import { fmtHz, fmtVolt } from '../../format';
import { t } from '../../i18n';
import { Btn, Row, Seg, Select } from '../../ui';
import { BodeLayout, continuous, sweepSpec, SweepWiring, type BodeCtl } from '../../views/BodeKit';
import { sweepCells, sweepCsv } from '../../views/bodeText';
import * as vb from '../io';
import { GEN_SINE_MAX, vbBodeEta } from '../model';
import { useVb, type VbBode as Sweep } from '../store';

const setBode = (p: Partial<Sweep>) => { const s = useVb.getState(); s.set({ bode: { ...s.bode, ...p } }); };
const name = (i: number) => `CH${i + 1}`;

export function VbBode() {
  const b = useVb((s) => s.bode), via = useVb((s) => s.via), cursors = useVb((s) => s.bodeCursors);
  const gen = useVb((s) => s.gen);
  const pts = useMemo(() => continuous(b.points), [b.points]);
  const res = useMemo(() => bodeResults(pts), [pts]);
  const spec = useMemo(() => sweepSpec(pts, res, t('Gain {out}/{inp}', { out: name(b.out), inp: name(b.inp) })), [pts, res, b.inp, b.out]);
  const ctl: BodeCtl = {
    sweep: b, set: setBode, sineMax: GEN_SINE_MAX, eta: (plan) => vbBodeEta(plan, via),
    run: () => void vb.vbBodeSweep(), stop: vb.vbBodeStop, cursors, setCursors: (bodeCursors) => useVb.getState().set({ bodeCursors }),
  };
  const limits = [
    t('Sine, up to {top}, at the Generator page\'s amplitude ({amp} Vpp) and offset ({offset}). Its output turns on for the sweep and goes back as it was after.', { top: fmtHz(GEN_SINE_MAX, true), amp: gen.amp.toFixed(2), offset: fmtVolt(gen.offset) }),
    t('Both channels come from one acquisition: the phase needs no trigger.'),
    t('AC coupling: the two channels\' own low-frequency roll-off cancels in the ratio. DC: a gain at 0 Hz too, if the circuit\'s output stays within the range.'),
    t('Margins assume {out}/{inp} is an open-loop gain: meaningless for a filter.', { out: name(b.out), inp: name(b.inp) }),
    t('A narrow peak can fall between points: raise points / decade.'),
    t('Accuracy and timing not yet measured on a live VirtualBench.'),
  ];
  return (
    <BodeLayout ctl={ctl} spec={spec} cells={(planned) => sweepCells(res, pts.length, planned)} limits={limits}
      wiring={<SweepWiring gen="FGEN" inp={name(b.inp)} out={name(b.out)} />} field={<Channels b={b} />}
      actions={() => (
        <Btn className="w-full" disabled={!pts.length || b.running} onClick={() => download(`virtualbench-bode-${Date.now()}.csv`, new Blob([sweepCsv(pts)], { type: 'text/csv' }))}><Download size={13} /> {t('Export CSV')}</Btn>
      )} />
  );
}

// The input and output channels (two different ones of the device's) and their coupling.
function Channels({ b }: { b: Sweep }) {
  const n = useVb((s) => s.info?.channels ?? 4);
  const opts = (other: number) => Array.from({ length: n }, (_, i) => ({ id: i, label: name(i), disabled: i === other }));
  return (
    <>
      <Row label={t('Input')}><Select label={t('Input channel')} value={b.inp} options={opts(b.out)} onChange={(inp) => setBode({ inp })} /></Row>
      <Row label={t('Output')}><Select label={t('Output channel')} value={b.out} options={opts(b.inp)} onChange={(out) => setBode({ out })} /></Row>
      <Row label={t('Coupling')}><Seg size="xs" value={b.coup} options={[{ id: 'AC', label: 'AC' }, { id: 'DC', label: 'DC' }]} onChange={(coup) => setBode({ coup })} /></Row>
    </>
  );
}
