// The zoom's overview bar over the plot (tekOverview.ts): the whole record with the zoom's window lit. A drag moves the
// window, a click elsewhere puts its centre there, the wheel steps the zoom's time/div: the scope's own zoom settings
// (its upper window shows the same).
import { useRef } from 'react';
import { t } from '../../i18n';
import { useDev } from '../../store';
import { useChangedDraw } from '../../ui';
import { useWheelSteps } from '../../views/wheelSteps';
import { scopeData } from '../io';
import { columns, recordWindow, viewWindow, type TekRecord } from '../model';
import { useTek } from '../store';
import { barTime, drawOverview, OVERVIEW_H } from './tekThumb';
import { tekWheel } from './tekHandles';

const get = useTek.getState;
const record = () => recordWindow(get().scope, scopeData.record);
const setZoom = (p: Partial<ReturnType<typeof get>['scope']['zoom']>) => get().patch('scope', { zoom: { ...get().scope.zoom, ...p } });
const posAt = (r: TekRecord, t: number) => Math.min(100, Math.max(0, ((t - r.t0) / r.span) * 100));

export function TekZoomBar() {
  return useTek((s) => s.scope.zoom.on) ? <Bar /> : null;
}

// Columns of the last whole read, made again only for a new one or another width.
let cache: { seq: number; w: number; cols: { ch: number; lo: Float32Array; hi: Float32Array }[] } | null = null;
function colsFor(w: number) {
  if (cache?.seq !== scopeData.overviewSeq || cache.w !== w) {
    const r = record();
    cache = { seq: scopeData.overviewSeq, w, cols: scopeData.overview.map(({ ch, frame }) => ({ ch, ...columns(frame, r, w) })) };
  }
  return cache.cols;
}

function Bar() {
  const canvas = useRef<HTMLCanvasElement>(null);
  const from = useRef<{ x: number; pos: number } | null>(null); // a drag's press: pointer x, zoom position
  useChangedDraw(() => {
    const s = get(), c = canvas.current;
    return c && { key: [s.frameSeq, s.mathSeq, s.scope, c.clientWidth, useDev.getState().theme], draw: () => {
      drawOverview(c, s.scope, record(), colsFor(Math.max(50, Math.round(c.clientWidth * devicePixelRatio))));
    } };
  }, []);
  const onPointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const box = e.currentTarget.getBoundingClientRect(), r = record(), tm = barTime(r, (e.clientX - box.left) / box.width), view = viewWindow(get().scope, r);
    e.currentTarget.setPointerCapture(e.pointerId);
    if (tm < view.t0 || tm > view.t0 + view.span) setZoom({ pos: +posAt(r, tm).toFixed(2) });
    from.current = { x: e.clientX, pos: get().scope.zoom.pos };
  };
  const onPointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!from.current) return;
    const box = e.currentTarget.getBoundingClientRect();
    setZoom({ pos: +Math.min(100, Math.max(0, from.current.pos + ((e.clientX - from.current.x) / box.width) * 100)).toFixed(2) });
  };
  useWheelSteps(canvas, (dir) => {
    const p = tekWheel(get().scope, null, dir, scopeData.record);
    if (p) get().patch('scope', p);
  });
  const end = () => { from.current = null; };
  return (
    <div className="overflow-hidden rounded-lg border border-border bg-plot">
      <canvas ref={canvas} title={t('The whole record: drag the lit window, click to move it, wheel to zoom')}
        onPointerDown={onPointerDown} onPointerMove={onPointerMove} onPointerUp={end} onPointerCancel={end}
        className="block w-full cursor-pointer" style={{ height: OVERVIEW_H }} />
    </div>
  );
}
