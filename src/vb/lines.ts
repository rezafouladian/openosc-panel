// The VirtualBench's logic lines as the lanes show them (../lineView.ts): in the order chosen, without the ones hidden while a
// bus reads them, the device's (bus.ts) or the panel's own (serial.ts).
import { lineViews } from '../lineView';
import { serialLines, type SerialBuses } from '../serialBus';
import { busLines, type VbBuses } from './bus';

export const decodedLines = (buses: VbBuses, serial: SerialBuses) => new Set(buses.flatMap((b, i) => {
  const own = serial[i];
  return b ? busLines(b) : own ? serialLines(own) : [];
}));
type Shown = { scope: { dig: { on: boolean[] }; buses: VbBuses }; serial: SerialBuses; lineOrder: number[]; lineHidden: number[] };
export const { drawnLines, withLines, withDecoded } = lineViews((s: Shown) => ({ on: s.scope.dig.on, decoded: decodedLines(s.scope.buses, s.serial), order: s.lineOrder, hidden: s.lineHidden }));
