// Deep memory's overview bar over the plot (vbThumb.ts): a drag in the lit window moves it, a click elsewhere puts
// its centre there, the wheel zooms it; the plot shows the window, live while running.
import { useRef } from 'react';
import { t } from '../../i18n';
import { useDev } from '../../store';
import { useChangedDraw } from '../../ui';
import * as vb from '../io';
import { deepWindow, screenWindow } from '../model';
import { useVb } from '../store';
import { barTime, drawOverview, OVERVIEW_H } from './vbThumb';
import { useWheelSteps } from '../../views/wheelSteps';

const get = useVb.getState;

export function VbOverview() {
  const on = useVb((s) => vb.deepOf(s) && !s.xy);
  return on ? <Bar /> : null;
}

function Bar() {
  const canvas = useRef<HTMLCanvasElement>(null);
  const from = useRef<number | null>(null); // a drag's last pointer x
  useChangedDraw(() => {
    const s = get();
    return { key: [s.frameSeq, s.scope, s.zoom, useDev.getState().theme], draw: () => {
      if (!canvas.current) return;
      drawOverview(canvas.current, s.scope, vb.scopeData.thumb, s.zoom);
      vb.deepBar.buckets = Math.min(4000, Math.max(200, canvas.current.width)); // the next capture's: a bucket a pixel
    } };
  }, []);
  const at = (e: React.PointerEvent) => barAt(e.currentTarget as Element, e.clientX);
  const onPointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const view = viewOf(), tm = at(e);
    e.currentTarget.setPointerCapture(e.pointerId);
    from.current = e.clientX;
    if (tm < view.t0 || tm > view.t0 + view.span) vb.zoomScope({ pan: (tm - view.t0 - view.span / 2) / view.span });
  };
  const onPointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (from.current === null) return;
    const span = deepWindow(get().scope).span, box = e.currentTarget.getBoundingClientRect();
    vb.zoomScope({ pan: (((e.clientX - from.current) / box.width) * span) / viewOf().span });
    from.current = e.clientX;
  };
  useBarWheel(canvas);
  return (
    <div className="overflow-hidden rounded-lg border border-border bg-plot">
      <canvas ref={canvas} title={t('The whole record: drag the lit window, click to move it, wheel to zoom')}
        onPointerDown={onPointerDown} onPointerMove={onPointerMove} onPointerUp={() => { from.current = null; }} onPointerCancel={() => { from.current = null; }}
        className="block w-full cursor-pointer" style={{ height: OVERVIEW_H }} />
    </div>
  );
}

const viewOf = () => get().zoom ?? screenWindow(get().scope);
const barAt = (el: Element, x: number) => { const box = el.getBoundingClientRect(); return barTime(get().scope, (x - box.left) / box.width); };

// The wheel zooms around the record time under the pointer, a 1-2-5 step a notch.
function useBarWheel(ref: React.RefObject<HTMLCanvasElement | null>) {
  useWheelSteps(ref, (step, e, el) => {
    const view = viewOf();
    vb.zoomScope({ step, at: Math.min(1, Math.max(0, (barAt(el, e.clientX) - view.t0) / view.span)) });
  });
}
