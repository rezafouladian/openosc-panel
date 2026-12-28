// The Tektronix panel's bus actions: a decoder's settings, and the trigger put on a decoder's bus (../busTrig.ts).
import { serialSources, type SerialBus } from '../../serialBus';
import { middleOf } from '../bus';
import { busLevels, noTrigger, sameBus, withBus } from '../busTrig';
import { patchTekTrig, useTek } from '../store';
import { DIG_SRC, isDigSrc } from '../trig';
import { scopeData } from './index';

const get = useTek.getState;

// A slot's bus (null: none), with its channels and lines turned on: only what the panel reads decodes.
// The trigger on this bus goes with it.
export function setBus(slot: number, b: SerialBus | null) {
  const s = get(), src = b ? serialSources(b) : [], { ch, dig, trig, busTrig } = s.scope;
  if (b && trig.type === 'bus' && !noTrigger(b, s.info?.busTrig ?? []) && sameBus(s.buses[slot], busTrig.bus)) {
    s.patch('scope', { busTrig: withBus(busTrig, b), trig: { ...trig, levels: busLevels(b, trig.levels, () => null) } });
  }
  s.set({ buses: s.buses.map((x, i) => (i === slot ? b : x)) });
  if (src.every((k) => (isDigSrc(k) ? dig.on[k - DIG_SRC] : ch[k]?.on))) return;
  s.patch('scope', { ch: ch.map((c, k) => (src.includes(k) ? { ...c, on: true } : c)), dig: { ...dig, on: dig.on.map((on, k) => on || src.includes(DIG_SRC + k)) } });
}

// Levels halfway up what a bus's channels show; one with nothing to go by keeps its own.
export const levelsOf = (b: SerialBus) => { const { scope } = get(); return busLevels(b, scope.trig.levels, (ch) => middleOf(ch, scopeData.traces, scope)); };
// The trigger on decoder `b`.
export function trigOn(b: SerialBus) {
  const { scope, patch } = get();
  patch('scope', { busTrig: withBus(scope.busTrig, b), trig: { ...scope.trig, type: 'bus', levels: levelsOf(b) } });
}
// The type picked: the decoder the scope's bus is set up as, else the first; none: the scope's own bus as it is.
export function startBusTrigger() {
  const { buses, scope, info } = get(), all = buses.filter((b) => !!b && !noTrigger(b, info?.busTrig ?? [])), b = all.find((x) => sameBus(x, scope.busTrig.bus)) ?? all[0];
  if (b) trigOn(b); else patchTekTrig({ type: 'bus' });
}
