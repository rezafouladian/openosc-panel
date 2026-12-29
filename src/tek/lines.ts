// The Tektronix panel's digital lines as the lanes show them (../lineView.ts): in the order chosen, without the ones hidden
// while a bus of the panel's reads them (those stay on at the scope).
import { lineViews } from '../lineView';
import { serialLines, type SerialBuses } from '../serialBus';
import type { TekState } from './store';

export const decodedLines = (buses: SerialBuses) => new Set(buses.flatMap((b) => (b ? serialLines(b) : [])));
type Shown = Pick<TekState, 'scope' | 'buses' | 'lineOrder' | 'lineHidden'>;
export const { drawnLines, withLines, withDecoded } = lineViews((s: Shown) => ({ on: s.scope.dig.on, decoded: decodedLines(s.buses), order: s.lineOrder, hidden: s.lineHidden }));
