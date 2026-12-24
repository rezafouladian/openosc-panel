// The Bode page of an instrument that sweeps two of its scope's channels (VirtualBench, Tektronix): the shared view
// (BodeView.tsx) with the input and output channels picked from the scope's, and their coupling.
import type { BodeKeeper } from '../bodeKeep';
import type { BodeKept } from '../bodeRefs';
import type { ChanBode } from '../bodeSweep';
import { fmtHz, fmtVolt } from '../format';
import { t } from '../i18n';
import { Row, Seg, Select } from '../ui';
import { SweepWiring, type BodeCtl } from './BodeKit';
import type { RefsCtl } from './BodeRefs';
import { BodeView, useSweepView } from './BodeView';

const name = (i: number) => `CH${i + 1}`;
// gen: the generator as the Generator page has it, its name and its sine ceiling; notes: the instrument's own lines.
type Props = {
  b: ChanBode; set: (p: Partial<ChanBode>) => void; channels: number; kept: BodeKept; keeper: BodeKeeper; file: string;
  gen: { name: string; amp: number; offset: number; max: number }; notes: string[];
} & Pick<BodeCtl, 'eta' | 'run' | 'stop' | 'cursors' | 'setCursors'>;

export function ChanBodeView({ b, set, channels, kept, keeper, file, gen, notes, eta, run, stop, cursors, setCursors }: Props) {
  const refs: RefsCtl = { saved: kept.bodeSaved, norm: kept.bodeNorm, restored: kept.bodeRestored, keeper };
  // The channels the result was swept with: the pickers may have moved since.
  const [inp, out] = (b.points.length ? b.ran?.chans : null) ?? [b.inp, b.out];
  const view = useSweepView({ points: b.points, ran: b.points.length ? b.ran : null, refs, gain: t('Gain {out}/{inp}', { out: name(out), inp: name(inp) }), file });
  const ctl: BodeCtl = { sweep: b, set, sineMax: gen.max, eta, run, stop, cursors, setCursors };
  const limits = [
    t('Sine, up to {top}, at the Generator page\'s amplitude ({amp} Vpp) and offset ({offset}). Its output turns on for the sweep and goes back as it was after.', { top: fmtHz(gen.max, true), amp: gen.amp.toFixed(2), offset: fmtVolt(gen.offset) }),
    t('Both channels come from one acquisition: the phase needs no trigger.'),
    t('AC coupling: the two channels\' own low-frequency roll-off cancels in the ratio. DC: a gain at 0 Hz too, if the circuit\'s output stays within the range.'),
    t('Margins assume {out}/{inp} is an open-loop gain: meaningless for a filter.', { out: name(b.out), inp: name(b.inp) }),
    t('A narrow peak can fall between points: raise points / decade.'),
    ...notes,
  ];
  // Two different channels.
  const opts = (other: number) => Array.from({ length: channels }, (_, i) => ({ id: i, label: name(i), disabled: i === other }));
  return (
    <BodeView {...view} ctl={ctl} refs={refs} limits={limits} wiring={<SweepWiring gen={gen.name} inp={name(b.inp)} out={name(b.out)} />} field={<>
      <Row label={t('Input')}><Select label={t('Input channel')} value={b.inp} options={opts(b.out)} onChange={(i) => set({ inp: i })} /></Row>
      <Row label={t('Output')}><Select label={t('Output channel')} value={b.out} options={opts(b.inp)} onChange={(i) => set({ out: i })} /></Row>
      <Row label={t('Coupling')}><Seg size="xs" value={b.coup} options={[{ id: 'AC', label: 'AC' }, { id: 'DC', label: 'DC' }]} onChange={(coup) => set({ coup })} /></Row>
    </>} />
  );
}
