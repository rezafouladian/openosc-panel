// The VirtualBench panel's own bus decoders (../serialBus.ts): UART, LIN and CAN, which the device has none for, on a
// channel or a logic line. They share the four slots of the device's (bus.ts), whose bus comes first where both have
// one. Nothing of them is the device's: a change sends nothing and does not stop the scope.
import { decodeSerial, savedSerial, type BusDecode, type BusView, type SerialBuses, type SerialKind } from '../serialBus';
import type { VbBuses } from './bus';
import { DIG_LINES, DIG_SRC, isDigSrc, trigSourceLabel } from './model';
import type { VbScope } from './store';

export const VB_SERIAL = ['uart', 'lin', 'can'] as const satisfies readonly SerialKind[];
export const savedVbSerial = savedSerial(DIG_SRC + DIG_LINES, VB_SERIAL);

export const kindAt = (buses: VbBuses, serial: SerialBuses, slot: number) => buses[slot]?.kind ?? serial[slot]?.kind;

// Channels and lines come in one capture.
export const decodeVbSerial = (serial: SerialBuses, shown: Pick<BusView, 'traces' | 'logic'>, s: VbScope): BusDecode[] => decodeSerial(serial.map((b, i) => (s.buses[i] ? null : b)), {
  traces: shown.traces, logic: shown.logic, name: trigSourceLabel, vdiv: (ch) => s.ch[ch].vdiv, on: (k) => (isDigSrc(k) ? s.dig.on[k - DIG_SRC] : s.ch[k]?.on ?? false), apart: '',
});
