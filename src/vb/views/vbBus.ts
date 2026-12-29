// The VirtualBench's bus lanes, under its logic lanes on the same time axis (views/busLanes.ts): the words of each
// decoder, the device's (../bus.ts) or the panel's own (../serial.ts), in slot order.
import type { BusLane } from '../../views/busLanes';
import { busTag, type BusDecode, type SerialBuses } from '../../serialBus';
import { busBits, wordsOf, type VbBuses, type VbDecoded } from '../bus';
import { kindAt } from '../serial';

export const busCount = (buses: VbBuses, serial: SerialBuses) => buses.filter((b, i) => b ?? serial[i]).length;

type Buses = { buses: VbBuses; serial: SerialBuses; names: readonly string[] };
export const vbLanes = ({ buses, serial, names }: Buses, dec: VbDecoded[] | null, own: BusDecode[]): BusLane[] => buses.flatMap((b, slot) => {
  const kind = kindAt(buses, serial, slot), d = b && dec?.find((x) => x.slot === slot);
  if (!kind) return [];
  return [{ label: busTag(kind, slot, names), words: b ? (d ? wordsOf(d, busBits(b)) : []) : own.find((x) => x.slot === slot)?.words ?? [] }];
});
