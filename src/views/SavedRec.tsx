// A multimeter recording's copy in storage (../savedRec.ts), as the ZOYI's (Dmm.tsx) and the VirtualBench's
// (vb/views/VbDmm.tsx) views show it: whether it would survive a reload, and the one found when the page opened.
import { useState } from 'react';
import uPlot from 'uplot';
import { N_, t } from '../i18n';
import type { SaveOff, SaveState } from '../store';
import { Btn, Row } from '../ui';

const CLOCK = uPlot.fmtDate('{HH}:{mm}:{ss}');
const NOT_SAVED: Record<SaveOff, string> = { unavailable: N_('storage unavailable'), full: N_('storage full'), 'other-tab': N_('another tab holds the saved recording'), failed: N_('storage error') };

export function SaveStatus({ st }: { st: SaveState }) {
  if (st.kind !== 'off') return <Row label={t('Saved')}><span className="font-mono">{st.kind === 'saved' ? CLOCK(new Date(st.at)) : '—'}</span></Row>;
  return <p className="text-[11px] text-amber">{t('Not saved: {reason}. A reload loses this recording.', { reason: t(NOT_SAVED[st.why]) })}</p>;
}

// Nothing comes back without a choice. `name`: the recording's function as the message names it; `hint`: what Restore
// does besides.
export function SavedOffer({ offer, name, hint, restore, discard }: {
  offer: { valid: number; last: number; known: boolean }; name: string; hint?: string; restore: () => Promise<void>; discard: () => Promise<void>;
}) {
  const [busy, setBusy] = useState(false);
  const run = (action: () => Promise<void>) => () => { setBusy(true); void action().finally(() => setBusy(false)); };
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-2 rounded-md border border-accent/50 bg-panel px-4 py-3 text-sm">
      <p className="min-w-0 flex-1">
        {offer.known
          ? t('Saved recording: {name}, {n} readings, last at {time}.', { name, n: offer.valid.toLocaleString('en'), time: new Date(offer.last * 1000).toLocaleString() })
          : t('A recording saved by another version of the app cannot be restored.')}
        {offer.known && hint && <span className="block text-xs text-muted">{hint}</span>}
      </p>
      <div className="flex gap-2">
        {offer.known && <Btn tone="success" disabled={busy} onClick={run(restore)}>{busy ? t('Restoring…') : t('Restore')}</Btn>}
        <Btn tone="danger" disabled={busy} onClick={run(discard)}>{t('Discard')}</Btn>
      </div>
    </div>
  );
}
