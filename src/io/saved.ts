// The ZOYI DMM recording's copy in IndexedDB (../savedRec.ts): the only module that touches it. Storage mirrors
// `dmmRec`, so no other code calls in here except Restore and Discard.
import { dmmRec, recChanged } from '../dmmlog';
import type { Session } from '../recording';
import { savedRecording } from '../savedRec';
import type { DmmStats } from '../stats';
import { useDev, type State } from '../store';
import { t } from '../i18n';
import { errText, fail, get, set } from './core';

const SCHEMA = 1;
// `laps`/`sessions` are optional: copies saved before 0.51.0 lack them (one session of one lap), and SCHEMA stays.
type Meta = { recorded: NonNullable<State['recorded']>; dstats: DmmStats; laps?: Uint32Array; sessions?: Session[] };

const saved = savedRecording<Meta>({
  db: 'openosc-panel', lock: 'openosc-panel:dmm-recording', schema: SCHEMA, rec: dmmRec,
  // `recorded` is set by every recorded value, and a recording with readings has some.
  meta: () => ({ recorded: get().recorded!, dstats: get().dstats, laps: dmmRec.laps.slice(0, dmmRec.lapN), sessions: dmmRec.sessions }),
  held: () => get().savedOffer !== null,
  status: (saveState) => set({ saveState }),
  found: (m, known) => set({ savedOffer: { func: m.recorded.func, fahrenheit: m.recorded.fahrenheit, tc: m.recorded.tc, valid: m.valid, last: m.last, known } }),
});

const unsubscribe = useDev.subscribe((s, prev) => { if (s.recRev !== prev.recRev) saved.changed(); });

export async function restoreSaved() {
  if (!get().savedOffer?.known) return;
  try {
    const m = await saved.restore();
    if (m === 'incomplete') return fail(t('The saved recording is incomplete and cannot be restored. Discard it to start a new one.'));
    if (!m) return;
    dmmRec.restoreLaps(m.laps, m.sessions); // after the load: it clears them
    set({ ...recChanged(), recorded: m.recorded, dstats: m.dstats, logging: false, savedOffer: null });
  } catch (e) {
    fail(t('Restore failed: {error}', { error: errText(e) }));
  }
}

export async function discardSaved() {
  try {
    await saved.discard();
    set({ savedOffer: null });
  } catch (e) {
    fail(t('Discard failed: {error}', { error: errText(e) }));
  }
}

void saved.start();

import.meta.hot?.dispose(() => { unsubscribe(); saved.stop(); });
