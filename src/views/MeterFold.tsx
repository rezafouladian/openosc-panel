// A scope page's small multimeter panel (the VirtualBench's meter, the Tektronix's DVM), over the scope's settings: the
// reading, its extremes and the main settings; folded, the reading in a line. The rest is on the Multimeter page.
import { Gauge } from 'lucide-react';
import type { ReactNode } from 'react';
import { t } from '../i18n';
import { Btn } from '../ui';
import { Fold } from './ScopeCapture';
import { useFolds } from './ScopeRun';

// `keep`: where the browser keeps whether it is open. `offered`: a saved recording waits on the Multimeter page; until it is
// restored or discarded, readings show and are not recorded.
export function MeterFold({ keep, summary, onPage, offered, children }: { keep: string; summary: string; onPage: () => void; offered: boolean; children: ReactNode }) {
  const fold = useFolds(keep, ['dvm'])('dvm');
  return (
    <Fold title={t('Multimeter')} summary={summary} {...fold}
      tail={<Btn onClick={onPage} title={t('The Multimeter page: trend, statistics and recording')}><Gauge size={13} /></Btn>}>
      <div className="space-y-3">
        {children}
        {offered && <p className="text-xs text-muted">{t('Not recorded: a saved recording waits on the Multimeter page, to restore or discard.')}</p>}
      </div>
    </Fold>
  );
}

// Over the reading: its badges, and Resume while paused.
export function SmallMeterHead({ badges, paused, resume }: { badges: ReactNode; paused: boolean; resume: () => void }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-1.5">
      {badges}
      {paused && <Btn onClick={resume}>{t('Resume')}</Btn>}
    </div>
  );
}

// Under it: the lowest and highest reading (`titles`: since when).
export function SmallExtremes({ min, max, titles }: { min: string; max: string; titles: [string, string] }) {
  return (
    <p className="mb-1 flex justify-between font-mono text-[11px] text-muted">
      <span title={titles[0]}>min {min}</span>
      <span title={titles[1]}>max {max}</span>
    </p>
  );
}
