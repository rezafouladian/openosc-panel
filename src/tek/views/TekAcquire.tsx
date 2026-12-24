// The Tektronix scope's Acquisition fold (how it makes each point of the record), and the note while FastAcq is on.
import { t } from '../../i18n';
import { Btn, Row, Select, SiField } from '../../ui';
import { Fold } from '../../views/ScopeCapture';
import { FIELD } from '../../views/ScopeFields';
import { NAVGS, NENV_MAX, type TekAcqMode, type TekScope } from '../model';
import { useTek } from '../store';
import { ACQ_LABEL, acqText } from './tekText';

const HINT: Record<TekAcqMode, string> = {
  SAM: 'One sample a point.',
  PEAK: 'The lowest and highest sample of each pair of points: narrow spikes show at slow timebases.',
  HIR: 'Each point the average of the samples in its time: less noise and finer steps, less bandwidth.',
  AVE: 'The average of several captures: less noise on a repeating, triggered signal. Single takes that many captures.',
  ENV: 'The lowest and highest of several captures: how far a repeating signal strays.',
};
const setScope = (p: Partial<TekScope>) => useTek.getState().patch('scope', p);

export function AcquireFold({ open, onToggle }: { open: boolean; onToggle: () => void }) {
  const s = useTek((x) => x.scope);
  const count = (text: string) => { const n = Math.round(+text); if (text.trim() && Number.isFinite(n)) setScope({ nenv: n < 1 || n > NENV_MAX ? 0 : n }); };
  return (
    <Fold title={t('Acquisition')} summary={acqText(s)} {...{ open, onToggle }}>
      <div className="space-y-3">
        <Row label={t('Mode')}><Select label={t('Acquisition mode')} value={s.acqMode} options={(Object.keys(HINT) as TekAcqMode[]).map((id) => ({ id, label: t(ACQ_LABEL[id]) }))} onChange={(acqMode) => setScope({ acqMode })} /></Row>
        <p className="text-xs text-muted">{t(HINT[s.acqMode])}</p>
        {s.acqMode === 'AVE' && <Row label={t('Captures')}><Select label={t('Captures averaged')} value={s.navg} options={NAVGS.map((n) => ({ id: n, label: String(n) }))} onChange={(navg) => setScope({ navg })} /></Row>}
        {s.acqMode === 'ENV' && <Row label={t('Captures (0: no end)')}><SiField className={FIELD} label={t('Captures in the envelope')} value={s.nenv} fmt={(n) => (n ? String(n) : '∞')} onCommit={count} /></Row>}
      </div>
    </Fold>
  );
}

// FastAcq, turned on at the scope: it sends no waveforms then, so the plot stands still.
export function FastNote() {
  const on = useTek((s) => s.scope.fast);
  return on && (
    <p role="status" className="flex flex-wrap items-center gap-3 rounded-lg border border-border bg-surface px-3 py-2 text-sm text-amber">
      {t('FastAcq is on: the scope sends no waveforms while it is, so the plot stands still.')}
      <Btn onClick={() => setScope({ fast: false })}>{t('Turn FastAcq off')}</Btn>
    </p>
  );
}
