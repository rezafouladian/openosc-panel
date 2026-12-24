// The VirtualBench's bus lanes, under its logic lanes on the same time axis (views/busLanes.ts): each decoder's entries
// (../bus.ts), in slot order.
import type { BusLane } from '../../views/busLanes';
import { busBits, busTag, wordsOf, type VbBuses, type VbDecoded } from '../bus';

export const busCount = (buses: VbBuses) => buses.filter(Boolean).length;

export const vbLanes = (buses: VbBuses, dec: VbDecoded[] | null, names: readonly string[]): BusLane[] => buses.flatMap((b, slot) => {
  const d = b && dec?.find((x) => x.slot === slot);
  return b ? [{ label: busTag(b.kind, slot, names), words: d ? wordsOf(d, busBits(b)) : [] }] : [];
});
