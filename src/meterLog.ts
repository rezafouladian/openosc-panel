// Logging for the meters that record from the moment they connect (VirtualBench, Tektronix DVM, Siglent SDM): that
// free recording, and over it the ZOYI's sessions, laps and start / stop conditions (logTrigger.ts). A condition acts
// only in a session begun with Arm or Start: one being typed must not end the free recording. A function change starts
// a new free recording without conditions. The panel's store holds the state.
import { logSession, trigFor } from './logTrigger';
import { Recording, type SavedLaps } from './recording';
import { NO_TRIG, type Trig } from './store';
import { tone } from './tone';

// free: every reading is recorded, no session; armed and logging: a session's; stopped: readings show, none is recorded.
export type LogPhase = 'free' | 'armed' | 'logging' | 'stopped';
export type MeterLogState = { phase: LogPhase; trig: Trig; sound: boolean; rev: number }; // rev moves with every change of the preview and the session
export const METER_LOG: MeterLogState = { phase: 'free', trig: NO_TRIG, sound: false, rev: 0 };
export type MeterLog = ReturnType<typeof meterLog>;

export function meterLog(o: {
  rec: Recording;
  get: () => MeterLogState;
  set: (s: MeterLogState) => void;
  key: () => string; // the readings' identity: function and unit
  full: () => boolean;
  held: () => boolean; // a saved recording is on offer: readings show and are not recorded
}) {
  const { rec } = o, preview = new Recording();
  const now = () => Date.now() / 1000;
  const put = (p: Partial<MeterLogState>) => o.set({ ...o.get(), ...p });
  const moved = () => put({ rev: o.get().rev + 1 });
  const canStart = () => !o.full() && !o.held();
  const session = logSession({
    rec, preview, canStart, recChanged: moved, previewChanged: moved,
    get: () => { const { phase, trig } = o.get(); return { armed: phase === 'armed', logging: phase === 'logging', trig }; },
    set: ({ armed, logging }) => put({ phase: logging ? 'logging' : armed ? 'armed' : 'stopped' }),
  });
  let key = ''; // what the state is of

  // Back to the free recording; the recording itself stays, its session ended.
  function reset() {
    session.stop();
    rec.endSession(now()); // one the free recording carried on in
    key = o.key();
    put({ phase: 'free', trig: NO_TRIG });
  }
  const sync = () => { if (key !== o.key()) reset(); };

  return {
    preview,
    reset,
    canStart,
    stop: session.stop,

    // The recording emptied: a session goes on from now, unless the readings are of something else.
    clear() {
      sync();
      session.clear();
      moved();
    },

    // Ends the free recording as a session of its own (its CSV rows are numbered like the rest), then arms or starts.
    start() {
      sync();
      const { phase } = o.get();
      if (!canStart() || phase === 'armed' || phase === 'logging') return;
      if (phase === 'free') {
        session.breakLine();
        rec.endSession(now());
        if (!rec.sessions.length) rec.restoreLaps();
      }
      session.start();
    },

    // The start condition is locked in a session; the stop condition and Repeat never are.
    setTrig(p: Partial<Omit<Trig, 'key'>>) {
      sync();
      const { phase, trig } = o.get();
      if ('start' in p && (phase === 'armed' || phase === 'logging')) return;
      put({ trig: { ...trigFor(trig, key), ...p, key } });
    },
    setSound: (sound: boolean) => put({ sound }),

    // One new reading (`v` null: overload or none): `record` puts it in the recording.
    take(v: number | null, joins: boolean, record: () => void) {
      sync();
      if (o.held()) return;
      if (o.get().phase === 'free') {
        // After earlier sessions (restored, or a new connection) the free recording is one more.
        if (v !== null && rec.sessions.length && !rec.inSession && !o.full()) { rec.beginSession(now()); rec.startLap(); }
        return record();
      }
      const event = session.reading(v, joins, record);
      if (o.full()) session.stop();
      if (event && o.get().sound) tone(event === 'start' ? 'high' : 'low');
    },

    // A pause breaks the lines: neither is drawn across it.
    pause() {
      if (!o.full()) session.breakLine();
      if (preview.gap(now())) moved();
    },

    // After savedRec's restore: the sessions, if the copy had any.
    restored(m: SavedLaps) {
      if (m.sessions?.length) rec.restoreLaps(m.laps, m.sessions);
      moved();
    },
  };
}
