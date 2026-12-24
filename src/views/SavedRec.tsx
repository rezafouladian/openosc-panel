// A multimeter recording's copy in storage (../savedRec.ts), as the ZOYI's (Dmm.tsx) and the VirtualBench's
// (vb/views/VbDmm.tsx) views show it: whether it would survive a reload, and the one found when the page opened.
import { Download, Pause, Play, Trash2 } from 'lucide-react';
import { REC_MAX } from '../recording';
import { useState, type ReactNode } from 'react';
import uPlot from 'uplot';
import { N_, t } from '../i18n';
import type { SaveOff, SaveState } from '../store';
import { Btn, Panel, Row } from '../ui';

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

// The recording carries on from the one saved before the reload (restored on its own when the meter was still in
// its function, or by Restore).
function RestoredNote({ r }: { r: Restored }) {
  return r && <p className="mb-3 text-xs text-muted">{t('Carried on from the saved recording: {n} readings, up to {time}.', { n: r.valid.toLocaleString('en'), time: new Date(r.last * 1000).toLocaleString() })}</p>;
}

type Restored = { valid: number; last: number } | null;
export function MeterRecording({ paused, count, full, offered, saveState, restored, pause, clear, csv, note, children }: {
  note?: string; children: ReactNode; // the logging controls (MeterLogging.tsx)
  paused: boolean; count: number; full: boolean; offered: boolean; saveState: SaveState; restored: Restored;
  pause: () => void; clear: () => void; csv: () => void;
}) {
  return (
    <Panel title={t('Recording')}>
      <p className="mb-3 text-xs text-muted">{note ?? t('Every reading since the function changed is kept (up to 1.8 million) for the trend, statistics and CSV, and saved in the browser: a reload offers it back.')}</p>
      <div className="mb-3"><SaveStatus st={saveState} /></div>
      <RestoredNote r={restored} />
      {offered && <p className="mb-3 text-xs text-amber">{t('Restore or discard the saved recording first: until then readings show and are not recorded.')}</p>}
      {full && <p role="status" className="mb-3 text-xs text-amber">{t('The limit of {n} readings is reached: the trend, statistics and CSV stop here. Export the CSV, then press "Clear" to start again.', { n: REC_MAX.toLocaleString('en') })}</p>}
      <div className="flex flex-wrap gap-2">
        <Btn onClick={pause} active={paused}>{paused ? <><Play size={13} /> {t('Resume')}</> : <><Pause size={13} /> {t('Pause')}</>}</Btn>
        <Btn onClick={clear} disabled={offered}><Trash2 size={13} /> {t('Clear')}</Btn>
        <Btn onClick={csv} disabled={offered || !count}><Download size={13} /> CSV</Btn>
      </div>
      {children}
    </Panel>
  );
}
