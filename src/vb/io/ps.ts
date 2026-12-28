// VirtualBench power supply: three outputs (+6 V, +25 V, −25 V) behind one enable, read back while enabled.
import { SupplyRec } from '../../supplyRec';
import { PS_NAMES } from '../model';
import { ENUMS } from '../schema';
import { VbError } from '../thrift';
import type { PsRead, VbState } from '../store';
import { configure, conns, errText, fail, get, handles, initArgs, remote, set } from './core';

type Ps = VbState['ps'];
const OUTPUTS_OFF = -375945;

// The outputs' readings, four a second on every page while they are on; from connection to connection.
export const psTrend = new SupplyRec(PS_NAMES, 5, (psCount) => set({ psCount }));

export async function openPs() {
  const r = await conns.aux!.call<{ InstrumentHandleOut: number }>('LCI_PS_Initialize', initArgs());
  handles.ps = r.InstrumentHandleOut;
  await readPs();
}

async function readPs() {
  const c = conns.aux!, h = handles.ps;
  const out = [];
  for (const ch of PS_NAMES) {
    const q = await c.call<{ VoltageLevel: number; CurrentLimit: number }>('LCI_PS_QueryVoltageOutput', { InstrumentHandle: h, Channel: ch });
    out.push({ v: q.VoltageLevel, i: q.CurrentLimit });
  }
  const on = await c.call<boolean>('LCI_PS_QueryOutputsEnabled', { InstrumentHandle: h });
  const tracking = await c.call<boolean>('LCI_PS_QueryTracking', { InstrumentHandle: h });
  remote('ps', { out, on, tracking });
  if (!on) set({ psRead: null });
}

// −25 V has a level of its own under the tracked one, and goes back to it as tracking ends (live VB-8034: a jump of a
// live output). So the level it tracks becomes its own first: taken while tracking, with no change at the output.
async function setTracking(on: boolean, tracked: number) {
  const c = conns.aux!, h = handles.ps;
  if (!on && !(await configure(c, 'LCI_PS_ConfigureVoltageOutput', { InstrumentHandle: h, Channel: PS_NAMES[2], VoltageLevel: tracked }))) return;
  await c.call('LCI_PS_EnableTracking', { InstrumentHandle: h, EnableTracking: on }).catch((e) => fail(errText(e)));
}

export async function flushPs(a: Ps, b: Ps) {
  const h = handles.ps, c = conns.aux;
  if (h < 0 || !c) return;
  if (a.tracking !== b.tracking) await setTracking(b.tracking, 0 - a.out[1].v);
  for (let i = 0; i < PS_NAMES.length; i++) {
    const x = a.out[i], y = b.out[i];
    if (x.v !== y.v || x.i !== y.i) await configure(c, 'LCI_PS_ConfigureVoltageOutput', { InstrumentHandle: h, Channel: PS_NAMES[i], VoltageLevel: y.v, CurrentLimit: y.i });
  }
  if (a.on !== b.on) await c.call('LCI_PS_EnableAllOutputs', { InstrumentHandle: h, EnableOutputs: b.on }).catch((e) => fail(errText(e)));
  await readPs().catch((e) => fail(errText(e)));
}

// The outputs' measured voltage, current and regulation (the daemon refuses while they are off: −375945).
export async function readOutputs() {
  if (handles.ps < 0) return;
  if (!get().ps.on) return psTrend.push(null);
  // Refused as off (−375945): a read queued behind the panel's own "outputs off" — nothing to read, not a fault.
  const r = await conns.aux!.call<{ ActualVoltageLevels: number[]; ActualCurrentLevels: number[]; States: number[] }>(
    'LCI_PS_ReadOutputs', { InstrumentHandle: handles.ps, Channels: PS_NAMES.join(',') }).catch((e: unknown) => {
    if (e instanceof VbError && e.code === OUTPUTS_OFF) return null;
    throw e;
  });
  if (!r) {
    psTrend.push(null);
    return set({ psRead: null });
  }
  const read: PsRead[] = PS_NAMES.map((_, i) => ({ v: r.ActualVoltageLevels[i], i: r.ActualCurrentLevels[i], cc: r.States[i] === ENUMS.LCI_PS_State.ConstantCurrent }));
  if (!get().ps.on) return; // turned off meanwhile
  set({ psRead: read });
  psTrend.push(read);
}
