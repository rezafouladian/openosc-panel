// A meter panel's saved recording (savedRec.ts), a database per instrument: found at connection, it carries on without
// asking when the meter is still in its function, else it is offered (views/SavedRec.tsx) and readings are not recorded
// until Restore or Discard. S: the meter's settings a recording is kept with. The Siglent SDM's and the Tektronix DVM's.
import { errText } from './io/errors';
import { t } from './i18n';
import type { Recording, SavedLaps } from './recording';
import { savedRecording } from './savedRec';
import type { DmmStats } from './stats';
import type { MeterSaved } from './store';

type Kept<S> = { setup: S; stats: DmmStats } & SavedLaps;

export function meterSaving<S>(o: {
  panel: string; rec: Recording; // panel: in the database's name
  meta: () => { setup: S; stats: DmmStats }; // the recording's, not always the meter's now
  get: () => Pick<MeterSaved<S>, 'savedOffer'>; set: (p: Partial<MeterSaved<S>>) => void;
  same: (of: S) => boolean; // the meter is in that recording's function
  restored: (m: Kept<S> & { valid: number }, settings: boolean) => void; // settings: put the meter back in its function
  fail: (text: string) => void;
}) {
  let saved: ReturnType<typeof savedRecording<Kept<S>>> | null = null;
  const restore = async (settings = true) => {
    const log = saved;
    if (!log || !o.get().savedOffer?.known) return;
    try {
      const m = await log.restore();
      if (saved !== log) return;
      if (m === 'incomplete') return o.fail(t('The saved recording is incomplete and cannot be restored. Discard it to start a new one.'));
      if (!m) return;
      o.restored(m, settings);
      o.set({ savedOffer: null, restored: { valid: m.valid, last: m.last } });
    } catch (e) { o.fail(t('Restore failed: {error}', { error: errText(e) })); }
  };
  return {
    restore,
    async start(id: string) {
      const log = saved = savedRecording<Kept<S>>({
        db: `openosc-panel-${o.panel}-${id}`, lock: `openosc-panel:${o.panel}:${id}`, schema: 1, rec: o.rec,
        meta: () => ({ ...o.meta(), ...o.rec.savedLaps() }),
        held: (): boolean => saved !== log || o.get().savedOffer !== null,
        status: (saveState) => { if (saved === log) o.set({ saveState }); },
        found: (m, known) => { if (saved === log) o.set({ savedOffer: { setup: m.setup, valid: m.valid, last: m.last, known } }); },
      });
      await log.start();
      if (saved !== log) { log.stop(); return; }
      const offer = o.get().savedOffer;
      if (offer?.known && o.same(offer.setup)) await restore(false);
    },
    async discard() {
      try {
        await saved?.discard();
        o.set({ savedOffer: null });
      } catch (e) { o.fail(t('Discard failed: {error}', { error: errText(e) })); }
    },
    changed() { if (!o.get().savedOffer) saved?.changed(); }, // a reading was recorded
    stop() { saved?.stop(); saved = null; },
  };
}
