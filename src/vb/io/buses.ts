// A bus decoder's settings: the device's own (../bus.ts), or the panel's (../serial.ts), one of either in a slot. A bus
// turns what it is on on: only that decodes.
import { serialLines, serialSources, type SerialBus } from '../../serialBus';
import { busLines, type VbBus } from '../bus';
import { decodedLines, withDecoded, withLines } from '../lines';
import { DIG_SRC } from '../model';
import { get, set } from './core';

const inSlot = <T,>(list: readonly (T | null)[], slot: number, b: T | null) => list.map((x, i) => (i === slot ? b : x));

export function setDeviceBus(slot: number, b: VbBus | null) {
  const st = get(), { scope: s, patch } = st, buses = inSlot(s.buses, slot, b), serial = st.serial[slot] ? inSlot(st.serial, slot, null) : st.serial;
  const { on, lineHidden } = withDecoded(st, decodedLines(buses, serial), b ? busLines(b) : []);
  set({ serial, lineHidden });
  patch('scope', { buses, dig: { ...s.dig, on } });
}

export function setSerialBus(slot: number, b: SerialBus) {
  const st = get(), { scope: s, patch } = st, src = serialSources(b), buses = inSlot(s.buses, slot, null), serial = inSlot(st.serial, slot, b);
  const { on, lineHidden } = withDecoded(st, decodedLines(buses, serial), serialLines(b));
  set({ serial, lineHidden });
  if (on.every((x, k) => x === s.dig.on[k]) && src.every((k) => k >= DIG_SRC || s.ch[k]?.on) && !s.buses[slot]) return; // nothing of the scope's to change
  patch('scope', { buses, ch: s.ch.map((c, k) => (src.includes(k) ? { ...c, on: true } : c)), dig: { ...s.dig, on } });
}

// Lines drawn or not. One a bus reads is only hidden, which sends nothing.
export function showLines(lines: number[], show: boolean) {
  const st = get(), { on, lineHidden } = withLines(st, lines, show), dig = st.scope.dig;
  set({ lineHidden });
  if (on.some((x, k) => x !== dig.on[k])) st.patch('scope', { dig: { ...dig, on } });
}
