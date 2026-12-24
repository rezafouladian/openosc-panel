// The spectrum's traces, read while its page is shown (index.ts), ~55 ms a trace, ~15 passes/s with one.
// After a frequency change the scope answers the new settings at once, its trace stays the last capture's for ~0.6 s
// (stopped: until the next capture, whatever its preamble says), and the first trace that differs is the new
// settings' (live, 33 of 33). So the traces of the pass that first names other frequencies are only what to wait
// a change from, and the plot keeps the last ones at their own frequencies.
import { captureSeconds, RF_TRACES, rfTrace, sameTrace, type RfTrace, type RfTraceId, type TekRf } from '../rf';
import { useTek } from '../store';
import type { TekConn } from './conn';

type Traces = Partial<Record<RfTraceId, RfTrace>>;
// clipping: the input is past the reference level's range; averaged: captures in the Average trace so far.
export const rfData = { traces: {} as Traces, clipping: false, averaged: 0 };

// key: the frequencies of the last pass ('' none yet); waiting: traces not yet of them; entered: the panel turned RF
// on, so the first pass is only something to wait from as well (a stopped scope answers with no capture's data).
let key = '', waiting: Traces = {}, entered = false;
let last = { what: '', at: 0, acq: '' }; // the last read: of which traces and frequencies, when, and the capture count since (due)
export function startRf(byPanel: boolean) {
  key = '';
  waiting = {};
  last = { what: '', at: 0, acq: '' };
  entered = byPanel;
  Object.assign(rfData, { traces: {}, clipping: false, averaged: 0 });
}

// A trace read: kept, unless it is still the one from before the change. True when it is a new one.
function take(id: RfTraceId, tr: RfTrace, moved: boolean) {
  const old = waiting[id];
  if (moved || (old && sameTrace(old, tr))) { waiting[id] = tr; return false; }
  delete waiting[id];
  const had = rfData.traces[id];
  if (had && sameTrace(had, tr) && had.f0 === tr.f0 && had.df === tr.df) return false;
  rfData.traces = { ...rfData.traces, [id]: tr };
  return true;
}

const STATUS = `${RF_TRACES.map((x) => `SELect:${x.src}?`).join(';:')};:RF:FREQuency?;:RF:SPAN?;:RF:CLIPPing?;:RF:RF_AVErage:COUNt?;:ACQuire:NUMACq?`;
// CURVe? starts the capture under way over (live: at 100 Hz of RBW, 3 s a capture, a read every 1.5 s let none end), so a
// slow one is left to end: no read for most of its time, then one as the count of captures moves (the read itself
// moves it too, right after). Read at once: other traces or frequencies, a stopped scope.
const SLOW_S = 0.15;
function due(what: string, acq: string) {
  const s = captureSeconds(useTek.getState().rf.rbw), now = performance.now();
  if (what !== last.what || s < SLOW_S || useTek.getState().scope.run === 'STOP') return true;
  if (now - last.at < 600 * s) return false;
  last.acq ||= acq;
  return acq !== last.acq;
}
// Four traces take ~240 ms. A channel's button pressed at the scope between the two queries leaves the second unanswered:
// a short stop then, on a link that can clear the scope.
const CURVES_MS = 1500;
// One pass over the traces on, first asking which are: a channel turned on at the scope turns them off, and CURVe? of a
// trace that is off is never answered. sent: the settings as last sent (one turned off in the panel since).
// Paced to the captures when nothing is new.
export async function readRf(c: TekConn, sent: () => TekRf | null) {
  const a = (await c.query(STATUS)).map(String), [center, span] = [+a[4], +a[5]];
  const on = RF_TRACES.filter((x, i) => a[i] === '1' && sent()?.on[x.id]);
  let fresh = false;
  const what = `${center} ${span} ${on.map((x) => x.id).join()}`;
  if (on.length && due(what, a[8])) {
    const moved = key ? key !== `${center} ${span}` : entered, whole = key ? '' : ':DATa:STARt 1;:DATa:STOP 20000000;';
    key = `${center} ${span}`;
    const blocks = await c.query(`${whole}${on.map((x) => `:DATa:SOUrce ${x.src};:CURVe?`).join(';')}`, c.clears ? CURVES_MS : undefined);
    last = { what, at: performance.now(), acq: '' };
    on.forEach((x, i) => { const b = blocks[i]; if (b instanceof Uint8Array && take(x.id, rfTrace(b, center, span), moved)) fresh = true; });
  }
  const traces = Object.fromEntries(Object.entries(rfData.traces).filter(([id]) => on.some((x) => x.id === id))) as Traces;
  const clipping = a[6] === '1', averaged = +a[7] || 0;
  if (Object.keys(traces).length !== Object.keys(rfData.traces).length || clipping !== rfData.clipping || averaged !== rfData.averaged) fresh = true;
  Object.assign(rfData, { traces, clipping, averaged });
  if (fresh) useTek.setState((s) => ({ rfSeq: s.rfSeq + 1 }));
  else await new Promise((r) => setTimeout(r, Math.min(250, Math.max(20, 250 * captureSeconds(useTek.getState().rf.rbw)))));
}
