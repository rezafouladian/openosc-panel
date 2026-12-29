// The Tektronix panel's bus decoding (../bus.ts): the shared views (views/SerialDecode.tsx) on its channels and lines.
import { LINE_KINDS, SERIAL_KINDS } from '../../serialBus';
import { serialViews } from '../../views/SerialDecode';
import { scopeData } from '../io';
import { setBus, showLines } from '../io/buses';
import { drawnLines } from '../lines';
import { DIVS_X, lineName, viewWindow } from '../model';
import { useTek } from '../store';
import { DIG_SRC, srcName } from '../trig';

export const tekDecode = serialViews({
  use: useTek, decoded: () => scopeData.decoded, setBus, divs: DIVS_X, win: (s) => viewWindow(s.scope, scopeData.record),
  kinds: ({ info }) => (info?.lines ? LINE_KINDS : SERIAL_KINDS), lines: { drawn: drawnLines, show: showLines },
  names: ({ info, scope }) => [
    ...Array.from({ length: DIG_SRC }, (_, k) => (k < (info?.channels ?? 4) ? srcName(k) : '')), ...Array.from({ length: info?.lines ?? 0 }, (_, k) => lineName(scope.dig, k)),
  ],
});
