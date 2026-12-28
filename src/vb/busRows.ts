// The device's decoded entries (bus.ts) put together as messages, for the table and its CSV: an I2C transfer from its
// start to the next start or the stop, an SPI selection's words (or a burst's, framed by the clock's pauses), each
// value of a parallel bus. Times in s from the trigger; end: where the message's last word ends.
import type { BusMessage } from '../busRows';
import { busRow, countTo, logicWave, type BadRow } from '../decode';
import { busBits, busMark, STATE, type VbBus, type VbBuses, type VbDecoded, type VbSpi } from './bus';
import type { VbLogic } from './model';

type VbMessage = BusMessage & { end: number };
type Open = { t: number; end: number; id: string; data: number[]; bad: BadRow; read: boolean; late?: boolean };
const START: Open = { t: 0, end: 0, id: '', data: [], bad: '', read: false };

const entries = (d: VbDecoded) => Array.from(d.stamps, (at, j) => ({
  t: d.t0 + at * d.dt, end: j + 1 < d.stamps.length ? d.t0 + d.stamps[j + 1] * d.dt : d.end, state: d.states[j], v: d.data[j],
}));
const message = (slot: number, m: Open, bits: number): VbMessage => ({ ...busRow(m.t, m.id, m.data, m.bad, Math.ceil(bits / 4)), end: m.end, slot, late: m.late });

const READS: number[] = [STATE.AddrRead, STATE.Partial10Read, STATE.DeviceIdRead];
const STARTS: number[] = [STATE.Start, STATE.ReStart], IDLE: number[] = [STATE.Idle, STATE.EndOfDecode];
// A transfer whose start or end is outside the window is incomplete. A read's last byte is not acknowledged: as it
// should be.
function i2cMessages(d: VbDecoded): Open[] {
  const out: Open[] = [];
  let m: Open | null = null;
  for (const e of entries(d)) {
    if (IDLE.includes(e.state)) continue;
    if (STARTS.includes(e.state)) out.push(m = { ...START, t: e.t, end: e.end, data: [] });
    else if (!m) {
      if (e.state === STATE.Stop || e.state === STATE.Ack || e.state === STATE.Nack) continue; // the end of one begun before the window
      out.push(m = { ...START, t: e.t, end: e.end, data: [], bad: 'partial', late: true });
    }
    m.end = e.end;
    if (e.state === STATE.Stop) m = null;
    else i2cEntry(m, e.state, e.v);
  }
  if (m) m.bad ||= 'partial';
  return out;
}

function i2cEntry(m: Open, state: number, v: number) {
  if (state === STATE.Data) m.data.push(v);
  else if (state === STATE.Nack) m.bad ||= !m.data.length ? 'noAck' : m.read ? '' : 'nack';
  else if (state === STATE.Indeterminate) m.bad = 'partial';
  else if (!STARTS.includes(state) && state !== STATE.Ack) { m.id = busMark(state, v, 8)?.text ?? ''; m.read = READS.includes(state); }
}

// Words in one selection: as many edges of the chip select before each (from the capture's lines; not among them:
// each word on its own). Before the first edge or after the last, the selection goes past the window.
function spiMessages(d: VbDecoded, b: VbSpi, lg: VbLogic | null): Open[] {
  const cs = b.framing === 'cs' && lg ? logicWave(lg, b.cs) : null, nth = (t: number) => countTo(cs!.edges, t), out: Open[] = [];
  const joins = (m: Open, t: number) => (cs ? nth(t) === nth(m.t) : b.framing === 'idle' && t - m.end <= b.idle);
  const late = (t: number) => cs !== null && nth(t) === 0, cut = (t: number) => late(t) || (cs !== null && nth(t) === cs.edges.length);
  for (const e of entries(d).filter((x) => !IDLE.includes(x.state))) {
    let m = out.at(-1);
    if (!m || !joins(m, e.t)) out.push(m = { ...START, t: e.t, data: [], bad: cut(e.t) ? 'partial' : '', late: late(e.t) });
    m.end = e.end;
    if (e.state === STATE.Data) m.data.push(e.v); else m.bad = 'partial';
  }
  return out;
}

function messagesOf(d: VbDecoded, b: VbBus, lg: VbLogic | null): VbMessage[] {
  const bits = busBits(b);
  if (b.kind === 'par') return entries(d).map((e) => ({ t: e.t, end: e.end, id: '', data: e.v.toString(16).toUpperCase().padStart(Math.ceil(bits / 4), '0'), text: '', bad: '', slot: d.slot, late: b.clk === null && e.t === d.t0 }));
  return (b.kind === 'i2c' ? i2cMessages(d) : spiMessages(d, b, lg)).map((m) => message(d.slot, m, bits));
}

// Every bus's messages in time order.
export const vbMessages = (buses: VbBuses, dec: VbDecoded[] | null, lg: VbLogic | null): VbMessage[] =>
  (dec ?? []).flatMap((d) => { const b = buses[d.slot]; return b ? messagesOf(d, b, lg) : []; }).sort((a, b) => a.t - b.t);
