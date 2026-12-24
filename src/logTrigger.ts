// The logging session every multimeter's recording runs on: Start or Arm to Stop or Disarm, its laps, and the start and
// stop conditions. The ZOYI's rules (dmmlog.ts) and the other meters' (meterLog.ts) sit on it; the owner keeps the state.
import type { Recording } from './recording';
import { NO_TRIG, type Cond, type Trig } from './store';

type Logging = { armed: boolean; logging: boolean; trig: Trig }; // armed: waiting for `trig.start`; never while logging
// What the trigger did with a reading: started a lap on the start condition, or stopped one on the stop condition.
export type TrigEvent = 'start' | 'stop' | null;

// The conditions if they were entered for these readings (`key`: their function and unit), else none.
export const trigFor = (t: Trig, key: string) => ((!t.start && !t.stop) || t.key === key ? t : NO_TRIG);

const meets = (c: Cond | null, v: number | null) => c !== null && v !== null && (c.above ? v > c.v : v < c.v);

export function logSession(o: {
  rec: Recording;
  // While armed: the readings the trigger watches, charted but never recorded.
  // ponytail: grows while armed (~29 MB after 7 days at 3/s, like the recording); trim to the chart window if waits get that long.
  preview: Recording;
  get: () => Logging;
  set: (p: Partial<Pick<Logging, 'armed' | 'logging'>>) => void;
  recChanged: () => void; // `rec` changed: redraw it
  previewChanged: () => void;
  canStart: () => boolean;
}) {
  const { rec, preview } = o;
  const now = () => Date.now() / 1000;
  // False after a Repeat re-arm: the value may still be past the start value, and must leave it first.
  let outside = true;

  function clearPreview() {
    if (!preview.length) return;
    preview.clear();
    o.previewChanged();
  }

  // One gap per run of OL, blank or paused (the chart draws the held step to it).
  function breakLine() {
    if (rec.gap(now())) o.recChanged();
  }

  function arm(fresh: boolean) {
    outside = fresh;
    clearPreview();
    o.set({ armed: true });
  }

  // A new lap; false when refused.
  function beginLog() {
    if (!o.canStart()) return false;
    rec.startLap();
    clearPreview();
    o.set({ logging: true, armed: false });
    return true;
  }

  function endLap() {
    breakLine();
    o.set({ logging: false });
  }

  // With a start condition this arms; otherwise it starts logging. False when refused.
  function start() {
    if (!o.canStart()) return false;
    rec.beginSession(now());
    if (o.get().trig.start) arm(true);
    else beginLog();
    return true;
  }

  // Also the disarm: every path that ends a session (button, function change, limit, lost link) comes here.
  function stop() {
    const { armed, logging } = o.get();
    if (!armed && !logging) return;
    rec.endSession(now());
    clearPreview();
    if (armed) { o.set({ armed: false }); o.recChanged(); } // the session's end shows
    if (logging) endLap();
  }

  // While logging or armed the session goes on, started again from now.
  function clear() {
    rec.clear();
    const { armed, logging } = o.get();
    if (!logging && !armed) return;
    rec.beginSession(now());
    if (logging) rec.startLap();
  }

  // OL and blank (`v` null) meet nothing and leave `outside` as it is. True when logging began.
  function watchStart(c: Cond | null, v: number | null) {
    if (v === null || !c) return false;
    if (!meets(c, v)) outside = true;
    else if (outside) return beginLog();
    return false;
  }

  function watched(v: number | null, joins: boolean) {
    if (v !== null) preview.push(now(), v, joins);
    else if (!preview.gap(now())) return;
    o.previewChanged();
  }

  // With Repeat the stop ends only the lap: the session goes on, armed.
  function autoStop() {
    const { trig } = o.get();
    if (!(trig.repeat && trig.start)) return stop();
    endLap();
    arm(false);
  }

  // One new reading (`v` null = OL or blank): the trigger, and `record` while logging. joins: Recording.push.
  function reading(v: number | null, joins: boolean, record: () => void): TrigEvent {
    const { armed, trig } = o.get();
    const started = armed && watchStart(trig.start, v);
    if (o.get().armed) watched(v, joins);
    if (!o.get().logging) return null;
    record();
    if (o.get().logging && meets(trig.stop, v)) { autoStop(); return 'stop'; }
    return started ? 'start' : null;
  }

  return { start, stop, clear, reading, breakLine };
}
