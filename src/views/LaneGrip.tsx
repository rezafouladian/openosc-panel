// The height of a scope's logic lanes (VirtualBench, Tektronix; ../laneHeight.ts): the grip along their bottom, dragged (or
// Up / Down on it), a double click puts back the automatic one; and the slider in the Digital fold.
import { clamp } from '../format';
import { t } from '../i18n';
import { LANE_PX, laneHeight, useLaneHeight } from '../laneHeight';
import { Slider } from '../ui';
import { DIG_COLOR } from './DigLines';

// lines: the lines shown, which set the automatic height.
export function LaneHeight({ id, lines }: { id: string; lines: number }) {
  const [px, set] = useLaneHeight(id), now = px ?? laneHeight(lines);
  return (
    <div className="space-y-1">
      <Slider label={t('Trace height')} value={now} min={LANE_PX.min} max={LANE_PX.max} step={LANE_PX.step} color={DIG_COLOR} reset={null}
        show={px === null ? t('{n} px, automatic', { n: now }) : `${now} px`} onChange={set} />
      {px !== null && <button onClick={() => set(null)} className="text-[11px] text-accent hover:underline">{t('Automatic height')}</button>}
    </div>
  );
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
      <span className="h-1 w-14 rounded-full bg-muted/60 group-hover:bg-accent group-focus-visible:bg-accent" />
    </div>
  );
}
