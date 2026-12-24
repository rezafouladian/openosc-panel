// An AC voltage's dB level, computed here (no meter sends one), and its settings: every multimeter's view. The type is
// one setting for all of them; dB rel's reference is each panel's own, for the session.
import { siLabel } from '../device';
import { DB_TYPES, dbLevel } from '../format';
import { t } from '../i18n';
import { set, useDev } from '../store';
import { Btn, Row, Select } from '../ui';
import { MeterMeta } from './meterTrend';

// v: the reading in volts, null for none (also under the meter's relative mode: a difference has no level).
export function useDbText(v: number | null, dbRef: number | null) {
  const type = useDev((s) => s.dmmDb), level = dbLevel(v, type, dbRef);
  return { label: DB_TYPES.find((d) => d.id === type)!.label, value: level === null ? '—' : (Math.round(level * 100) / 100 || 0).toFixed(2) };
}

// The dB type, and dB rel's reference: the panel's own, apart from the meter's REL.
export function DbSettings({ v, dbRef, setRef }: { v: number | null; dbRef: number | null; setRef: (v: number | null) => void }) {
  const type = useDev((s) => s.dmmDb);
  return (
    <div className="mt-3 space-y-2">
      <Row label={t('dB level')}>
        <Select label={t('dB level')} value={type} options={DB_TYPES.map(({ id, label }) => ({ id, label }))} onChange={(dmmDb) => set({ dmmDb })} />
      </Row>
      {type === 'dBrel' && (
        <Row label={t('Reference')}>
          <span className="flex items-center gap-2">
            <span className="font-mono">{dbRef === null ? '—' : siLabel(dbRef, 'V')}</span>
            <Btn className="px-2 py-0.5" disabled={dbLevel(v, 'dBV', null) === null} title={dbRef === null ? t('Set the live reading as 0 dB') : undefined} onClick={() => setRef(v)}>
              {t('Set ref')}
            </Btn>
          </span>
        </Row>
      )}
    </div>
  );
}

// The two for a panel's own store: Level (a readout's details line) and Settings, both nothing outside AC volts.
// useAc: the meter reads AC volts; useV, useDbRef: the reading and dB rel's reference.
export function dbViews(useAc: () => boolean, useV: () => number | null, useDbRef: () => number | null, setRef: (v: number | null) => void) {
  function LevelOn() { return <MeterMeta {...useDbText(useV(), useDbRef())} />; }
  function SettingsOn() { return <DbSettings v={useV()} dbRef={useDbRef()} setRef={setRef} />; }
  return { Level: () => useAc() && <LevelOn />, Settings: () => useAc() && <SettingsOn /> };
}
