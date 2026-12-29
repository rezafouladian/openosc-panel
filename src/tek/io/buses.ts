// The Tektronix panel's bus actions: a decoder's settings, and the trigger put on a decoder's bus (../busTrig.ts).
import { serialLines, serialSources, type SerialBus } from '../../serialBus';
import { middleOf } from '../bus';
import { busLevels, canTrigger, sameBus, withBus, type TrigBus } from '../busTrig';
import { decodedLines, withDecoded, withLines } from '../lines';
import { patchTekDig, patchTekTrig, useTek } from '../store';
import { isDigSrc } from '../trig';
import { scopeData } from './index';

const get = useTek.getState;

// A slot's bus (null: none), with its channels and lines turned on: only what the panel reads decodes.
// The trigger on this bus goes with it.
export function setBus(slot: number, b: SerialBus | null) {
  const s = get(), src = b ? serialSources(b) : [], { ch, dig, trig, busTrig } = s.scope;
  if (trig.type === 'bus' && canTrigger(b, s.info?.busTrig ?? []) && sameBus(s.buses[slot], busTrig.bus)) {
    s.patch('scope', { busTrig: withBus(busTrig, b), trig: { ...trig, levels: busLevels(b, trig.levels, () => null) } });
  }
  const buses = s.buses.map((x, i) => (i === slot ? b : x)), { on, lineHidden } = withDecoded(s, decodedLines(buses), b ? serialLines(b) : []);
  s.set({ buses, lineHidden });
  if (on.every((x, k) => x === dig.on[k]) && src.every((k) => isDigSrc(k) || ch[k]?.on)) return;
  s.patch('scope', { ch: ch.map((c, k) => (src.includes(k) ? { ...c, on: true } : c)), dig: { ...dig, on } });
}

// Lines drawn or not. One a bus reads is only hidden, which sends nothing.
export function showLines(lines: number[], show: boolean) {
  const s = get(), { on, lineHidden } = withLines(s, lines, show);
  s.set({ lineHidden });
  if (on.some((x, k) => x !== s.scope.dig.on[k])) patchTekDig({ on });
}

// Levels halfway up what a bus's channels show; one with nothing to go by keeps its own.
export const levelsOf = (b: TrigBus) => { const { scope } = get(); return busLevels(b, scope.trig.levels, (ch) => middleOf(ch, scopeData.traces, scope)); };
// The trigger on decoder `b`.
export function trigOn(b: TrigBus) {
  const { scope, patch } = get();
  patch('scope', { busTrig: withBus(scope.busTrig, b), trig: { ...scope.trig, type: 'bus', levels: levelsOf(b) } });
}
// The type picked: the decoder the scope's bus is set up as, else the first; none: the scope's own bus as it is.
export function startBusTrigger() {
  const { buses, scope, info } = get(), all = buses.filter((b) => canTrigger(b, info?.busTrig ?? [])), b = all.find((x) => sameBus(x, scope.busTrig.bus)) ?? all[0];
  if (b) trigOn(b); else patchTekTrig({ type: 'bus' });
}
