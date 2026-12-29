// The Tektronix panel's bus decoders (../serialBus.ts): what they are given of the traces and lines shown. The scope's
// own decoder (its bus options) hands its results over only as a file on a USB drive (SAVe:EVENTtable, live MDO3104), so
// it is not used.
import { halfway } from '../decode';
import { t } from '../i18n';
import { decodeSerial, LINE_KINDS, MIN_SWING, savedSerial, type BusDecode, type BusView, type SerialBuses } from '../serialBus';
import type { TekScope } from './model';
import { DIG_LINES, DIG_SRC, isDigSrc, srcName } from './trig';

export const savedBuses = savedSerial(DIG_SRC + DIG_LINES, LINE_KINDS);

type Shown = Pick<BusView, 'traces' | 'logic'>;
// Halfway up a channel's signal; null: not shown, or too flat to tell.
export function middleOf(ch: number, traces: Shown['traces'], s: TekScope) {
  const f = traces.find((x) => x.ch === ch)?.frame;
  return f ? halfway(f, MIN_SWING * s.ch[ch].scale) : null;
}

// Channels are read one after the other, each its own acquisition while the scope runs (the lines all in one).
export const decodeBuses = (buses: SerialBuses, shown: Shown, s: TekScope): BusDecode[] => decodeSerial(buses, {
  traces: shown.traces, logic: shown.logic, name: srcName, vdiv: (ch) => s.ch[ch].scale,
  on: (k) => (isDigSrc(k) ? s.dig.on[k - DIG_SRC] : s.ch[k]?.on ?? false),
  apart: s.run === 'STOP' ? '' : t('While running, each channel comes from its own capture, so changing data can decode wrong. Press Single, or use digital lines.'),
});
