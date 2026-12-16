// The grip along the bottom of a scope's logic lanes (VirtualBench, Tektronix): dragged (or Up / Down on it) it sets
// each line's lane height; a double click puts back the automatic one. `useLaneHeight` keeps the choice across
// reloads under `key`.
import { useState } from 'react';
import { clamp } from '../format';
import { t } from '../i18n';
import { remember, remembered } from './ConnectFrame';

const LANE_PX = { min: 12, max: 96, step: 2 }; // a line's lane, CSS px
// The automatic height: roomy for a few lines, tighter when many are on.
export const laneHeight = (lines: number) => (lines > 16 ? 14 : 20);

// [height or null (automatic), set]
export function useLaneHeight(key: string): [number | null, (px: number | null) => void] {
  const [px, setPx] = useState(() => remembered<{ px: number | null }>(key, (s) => ({ px: typeof s.px === 'number' ? clamp(s.px, LANE_PX.min, LANE_PX.max) : null })).px);
  return [px, (v) => { setPx(v); remember(key, { px: v }); }];
}

// `px`: the lane height now (the automatic one when none is set); `lanes`: the lines shown (a drag of the grip moves
// the last lane's bottom: each lane grows by the drag over their count).
export function LaneGrip({ px, lanes, set }: { px: number; lanes: number; set: (px: number | null) => void }) {
  const to = (v: number) => set(clamp(Math.round(v), LANE_PX.min, LANE_PX.max));
  const down = (e: React.PointerEvent<HTMLDivElement>) => {
    const el = e.currentTarget, y0 = e.clientY, from = px;
    el.setPointerCapture(e.pointerId);
    const move = (m: PointerEvent) => to(from + (m.clientY - y0) / Math.max(1, lanes));
    const up = () => { el.removeEventListener('pointermove', move); el.removeEventListener('pointerup', up); el.removeEventListener('pointercancel', up); };
    el.addEventListener('pointermove', move);
    el.addEventListener('pointerup', up);
    el.addEventListener('pointercancel', up);
  };
  const key = (e: React.KeyboardEvent) => {
    const d = e.key === 'ArrowDown' ? 1 : e.key === 'ArrowUp' ? -1 : 0;
    if (!d) return;
    e.preventDefault();
    to(px + d * LANE_PX.step);
  };
  return (
    <div role="separator" aria-orientation="horizontal" aria-label={t('Lane height')} aria-valuenow={px} aria-valuemin={LANE_PX.min} aria-valuemax={LANE_PX.max}
      tabIndex={0} onPointerDown={down} onKeyDown={key} onDoubleClick={() => set(null)}
      title={t('Drag to make the lanes taller or shorter; double-click: automatic')}
      className="group flex h-2.5 cursor-ns-resize touch-none items-center justify-center outline-none focus-visible:bg-accent/20">
      <span className="h-0.5 w-10 rounded-full bg-border group-hover:bg-accent group-focus-visible:bg-accent" />
    </div>
  );
}
