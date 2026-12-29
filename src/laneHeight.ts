// The height of a scope's logic lanes (VirtualBench, Tektronix), a line's lane in CSS px: the one chosen, kept in the
// browser under a key of the panel's, or null for the automatic one.
import { createStore, useStore, type StoreApi } from 'zustand';
import { clamp } from './format';
import { remember, remembered } from './viewPrefs';

export const LANE_PX = { min: 12, max: 160, step: 2 };
// The automatic height: roomy for a few lines, tighter when many are on.
export const laneHeight = (lines: number) => (lines > 16 ? 14 : 20);

type Lane = { px: number | null };
const parse = ({ px }: Partial<Lane>): Lane => ({ px: typeof px === 'number' ? clamp(px, LANE_PX.min, LANE_PX.max) : null });
const stores = new Map<string, StoreApi<Lane>>();
function laneStore(key: string) {
  const s = stores.get(key) ?? createStore<Lane>(() => remembered<Lane>(key, parse));
  stores.set(key, s);
  return s;
}
export const chosenLane = (key: string) => laneStore(key).getState().px;
export function chooseLane(key: string, px: number | null) {
  laneStore(key).setState(parse({ px: px ?? undefined }));
  remember(key, { px: chosenLane(key) });
}
// [the height chosen, set]: the same for the grip and the slider.
export const useLaneHeight = (key: string) => [useStore(laneStore(key), (s) => s.px), (px: number | null) => chooseLane(key, px)] as const;
