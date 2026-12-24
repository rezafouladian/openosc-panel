// The VirtualBench's bus lanes, under its logic lanes on the same time axis (views/busLanes.ts): each decoder's entries
// (../bus.ts), in slot order.
import type { BusLane } from '../../views/busLanes';
import { busBits, wordsOf, type VbBuses, type VbBusKind, type VbDecoded } from '../bus';

export const busCount = (buses: VbBuses) => buses.filter(Boolean).length;
const TAG: Record<VbBusKind, string> = { spi: 'SPI', i2c: 'I2C', par: 'PAR' };
export const busTag = (kind: VbBusKind, slot: number) => `${TAG[kind]} ${slot + 1}`;

export const vbLanes = (buses: VbBuses, dec: VbDecoded[] | null): BusLane[] => buses.flatMap((b, slot) => {
  const d = b && dec?.find((x) => x.slot === slot);
  return b ? [{ label: busTag(b.kind, slot), words: d ? wordsOf(d, busBits(b)) : [] }] : [];
});
