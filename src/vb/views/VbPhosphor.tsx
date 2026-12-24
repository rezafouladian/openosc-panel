// Digital phosphor's section of the History menu, over persistence's, and its chip on the plot.
import { N_, t } from '../../i18n';
import { Seg } from '../../ui';
import * as vb from '../io';
import { hasPhosphor } from '../model';
import { PHOS_LEVELS, type PhosLevel } from '../phosphor';
import { useVb } from '../store';

const LEVEL: Record<PhosLevel, string> = { low: N_('Low'), normal: N_('Normal'), high: N_('High') };

// Off, or on with rare passes drawn faintly to brightly. Only on a model that has it.
export function PhosphorPick() {
  const has = useVb((s) => hasPhosphor(s.info?.model)), on = useVb((s) => s.phosphor), level = useVb((s) => s.phosLevel), ok = useVb(vb.phosphorOk);
  if (!has) return null;
  const pick = (id: PhosLevel | 'off') => useVb.getState().set(id === 'off' ? { phosphor: false } : { phosphor: true, phosLevel: id });
  return (
    <div className="space-y-1.5 px-2 py-1.5">
      <span className="font-semibold">{t('Digital phosphor')}</span>
      <Seg size="xs" className="w-full" value={on && ok ? level : 'off'} onChange={pick} options={[
        { id: 'off', label: t('Off'), title: t('One waveform a frame, as a trace') },
        ...PHOS_LEVELS.map((id) => ({ id, label: t(LEVEL[id]), title: t('How brightly it shows what the signal does seldom'), disabled: !ok })),
      ]} />
      <p className="text-[11px] text-muted">{ok ? t('The VirtualBench merges every waveform between two frames into one image, brighter where the signal is more often. Low to High: how bright the rare passes are.')
        : t('Digital phosphor needs the same event session as zoom, and it did not open.')}</p>
    </div>
  );
}

const merged = (n: number) => (n === 1 ? t('1 waveform') : t('{n} waveforms', { n }));
// The PNG's line and the chip's text; null when the image is off.
export function phosphorText(): string | null {
  const { phos } = vb.scopeData;
  if (!vb.phosphorOn(useVb.getState())) return null;
  return phos ? `${t('Phosphor')} · ${merged(phos.count)}` : vb.phosphor.error && t('No phosphor image: {error}', { error: t(vb.phosphor.error) });
}

export function VbPhosphorChip() {
  const text = useVb(phosphorText); // follows the frames, and phosSeq when the image alone is read again
  return text && <span className="text-muted tabular-nums">{text}</span>;
}
