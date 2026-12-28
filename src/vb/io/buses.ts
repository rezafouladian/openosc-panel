// A bus decoder's settings: the device's own (../bus.ts), or the panel's (../serial.ts), one of either in a slot. A bus
// turns what it is on on: only that decodes.
import { serialSources, type SerialBus } from '../../serialBus';
import { busLines, type VbBus } from '../bus';
import { DIG_SRC } from '../model';
import { get, set } from './core';

const inSlot = <T,>(list: readonly (T | null)[], slot: number, b: T | null) => list.map((x, i) => (i === slot ? b : x));

export function setDeviceBus(slot: number, b: VbBus | null) {
  const { scope: s, serial, patch } = get(), lines = b ? busLines(b) : [];
  if (serial[slot]) set({ serial: inSlot(serial, slot, null) });
  patch('scope', { buses: inSlot(s.buses, slot, b), dig: { ...s.dig, on: s.dig.on.map((on, k) => on || lines.includes(k)) } });
}

export function setSerialBus(slot: number, b: SerialBus) {
  const { scope: s, serial, patch } = get(), src = serialSources(b);
  set({ serial: inSlot(serial, slot, b) });
  const on = src.every((k) => (k < DIG_SRC ? s.ch[k]?.on : s.dig.on[k - DIG_SRC]));
  if (on && !s.buses[slot]) return; // nothing of the scope's to change
  patch('scope', {
    buses: inSlot(s.buses, slot, null), ch: s.ch.map((c, k) => (src.includes(k) ? { ...c, on: true } : c)),
    dig: { ...s.dig, on: s.dig.on.map((x, k) => x || src.includes(DIG_SRC + k)) },
  });
}
