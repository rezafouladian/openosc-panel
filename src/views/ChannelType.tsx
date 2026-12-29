// What a channel of the four-channel scopes reads (VirtualBench, Tektronix, Siglent): volts, or amperes through a current clamp
// (scopeAnalysis.ts units), as the ZOYI's Type (Scope.tsx).
import type { Unit } from '../device';
import { t } from '../i18n';
import { Row, Seg } from '../ui';

export function ChannelType({ unit, onChange }: { unit: Unit; onChange: (unit: Unit) => void }) {
  return (
    <div className="space-y-1">
      <Row label={t('Type')}><Seg size="xs" value={unit} options={[{ id: 'V', label: t('Voltage') }, { id: 'A', label: t('Current') }]} onChange={(u) => u !== unit && onChange(u)} /></Row>
      {unit === 'A' && <p className="text-[11px] text-muted">{t('Only a clamp isolates, and only this channel.')}</p>}
    </div>
  );
}
export const perDivLabel = (unit: Unit) => (unit === 'A' ? t('Amps/div') : t('Volts/div'));
