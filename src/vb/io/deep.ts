// Deep memory's I/O (../deep.ts). The zoom read needs the capture's ConfigID, which only DataReady events carry, and
// only to an SFP session (live VB-8034: a UserAPI session gets none). So a second session on its own connection
// watches as a monitor (the panel's own stays the controller: a UserAPI client would take an SFP controller's place)
// and its GetNextEvent waits for them (up to ~1 s each; on the panel's connection it would hold every call up).
// The ID moves by one with each ConfigureTiming, ConfigureAnalogChannel, trigger configure and DeconfigureBus, and
// stays valid until the next capture, so a read tries the last one, then the next few (a refusal costs ~1.5 ms),
// then waits for the event.
import type { ZoomScopeRead } from '../deep';
import { dataReady } from '../deep';
import { ENUMS } from '../schema';
import { VbError } from '../thrift';
import type { VbConn } from './conn';
import { clamped, type Scaled } from '../model';
import { conns, get, handles, initArgs, sleep } from './core';

const WRONG_ID = -375973;
const STATUS = ENUMS.LCI_MSO_AcquisitionStatus;
const AHEAD = 8; // IDs tried past the last one
const EVENT_WAIT_MS = 1500;

// The last DataReady's IDs (−1: none yet); `seen` counts them.
const ids = { config: -1, data: -1, seen: 0 };
let monitor: { conn: VbConn; h: number } | null = null;

// False when the panel's own session isn't there to watch (the monitor would become the controller: closed again).
export async function openMonitor(conn: VbConn, alive: () => boolean) {
  const r = await conn.call<{ InstrumentHandleOut: number; IsMonitor: boolean }>('LCI_MSO_Initialize', { ...initArgs(), ClientType: 'SFP', SendDataReadyEvent: true });
  if (!r.IsMonitor) {
    await conn.call('LCI_MSO_Close', { InstrumentHandleIn: r.InstrumentHandleOut }).catch(() => {});
    return false;
  }
  const m = { conn, h: r.InstrumentHandleOut };
  monitor = m;
  Object.assign(ids, { config: -1, data: -1, seen: 0 });
  void listen(m, alive);
  return true;
}

async function listen(m: { conn: VbConn; h: number }, alive: () => boolean) {
  while (alive() && monitor === m && !m.conn.closed) {
    try {
      const e = await m.conn.call<{ Event: number; EventData?: Uint8Array }>('LCI_GetNextEvent', { InstrumentHandleIn: m.h }, 5000);
      const d = e.Event === ENUMS.LCI_LCIEvent.DataReady && e.EventData ? dataReady(e.EventData) : null;
      if (d) Object.assign(ids, { ...d, seen: ids.seen + 1 });
    } catch {
      await sleep(500);
    }
  }
}

export async function closeMonitor() {
  const m = monitor;
  monitor = null;
  if (m && !m.conn.closed) await m.conn.call('LCI_MSO_Close', { InstrumentHandleIn: m.h }, 1500).catch(() => {});
}

// Waits for the armed acquisition by status polls (Read would move the whole record); false once it is stopped or
// `wanted()` goes false. `slow()` once it has waited 300 ms (the panel shows ARM).
export async function completed(wanted: () => boolean, slow: () => void): Promise<boolean> {
  const c = conns.scope!, h = handles.scope, t = performance.now();
  let told = false;
  for (;;) {
    const st = await c.call<number>('LCI_MSO_QueryAcquisitionStatus', { InstrumentHandle: h });
    if (st === STATUS.AcquisitionComplete) return true;
    if (st === STATUS.Stopped || !wanted()) return false;
    const waited = performance.now() - t;
    if (waited > 300 && !told) { told = true; slow(); }
    await sleep(Math.min(20, waited / 4));
  }
}

type Args = Record<string, string | number | boolean>;
export const zoomReadScope = async (args: Args) => inUnits(await zoomCall<ZoomScopeRead>('LCI_MSO_ZoomReadScope', args));
// Through a channel's clamp (model.ts clamped).
export const inUnits = <T extends Scaled & { Channels?: number[] }>(z: T) => clamped(z, z.Channels, get().scope.ch);

// A zoom read of the record the device holds (also after a Stop) with its ConfigID.
export async function zoomCall<T>(method: 'LCI_MSO_ZoomReadScope' | 'LCI_MSO_ZoomReadPhosphor', args: Args): Promise<T> {
  const read = (id: number) => conns.scope!.call<T>(method, { InstrumentHandle: handles.scope, ConfigID: id, ...args });
  const { seen, config } = ids; // an event may tell the new ID while one is tried: that one then stands
  for (let k = 0; config >= 0 && k <= AHEAD; k++) {
    try {
      const z = await read(config + k);
      if (ids.seen === seen) ids.config = config + k;
      return z;
    } catch (e) {
      if (!(e instanceof VbError && e.code === WRONG_ID)) throw e;
    }
  }
  const t = performance.now();
  while (ids.seen === seen && performance.now() - t < EVENT_WAIT_MS) await sleep(10);
  return read(ids.config);
}
