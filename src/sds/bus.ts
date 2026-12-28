// The SDS panel's bus decoders (../serialBus.ts) on its channels' traces. The scope's own decoder is not used: the panel
// reads only waveforms.
import { t } from '../i18n';
import { decodeSerial, savedSerial, type BusDecode, type BusView, type SerialBuses } from '../serialBus';
import type { SdsScope } from './model';

const CHANNELS = 4;
export const savedBuses = savedSerial(CHANNELS);
export const channelNames = Array.from({ length: CHANNELS }, (_, k) => `CH${k + 1}`);

// The channels are read one after the other: of one record only while the scope is stopped.
export const decodeBuses = (buses: SerialBuses, traces: BusView['traces'], s: SdsScope): BusDecode[] => decodeSerial(buses, {
  traces, logic: null, name: (k) => channelNames[k], vdiv: (k) => s.ch[k].vdiv, on: (k) => s.ch[k]?.on ?? false,
  apart: s.trigMode === 'STOPPED' ? '' : t('While running, each channel can come from its own capture, so changing data can decode wrong. Press Single.'),
});
