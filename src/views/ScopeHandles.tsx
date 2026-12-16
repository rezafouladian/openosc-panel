// The ZOYI scope's drag handles: grab areas (DragHandles) over the tags the canvas draws (scopeCanvas drawMarkers).
import * as io from '../io';
import { useDev } from '../store';
import { DragHandles } from './DragHandles';
import { along, centred, GRAB, type Grab } from './grab';
import { dragPatch, plotHandles, type Handle } from './plotHandles';

// A band's two areas never overlap, however close its levels: High ends at their midpoint at the latest, Low starts
// there at the earliest.
function levelTop({ id, at, mid = at }: Handle) {
  if (id === 'lvHigh') return `clamp(0px, min(${centred(at)}, calc(${mid * 100}% - ${GRAB}px)), calc(100% - ${2 * GRAB}px))`;
  if (id === 'lvLow') return `clamp(${GRAB}px, max(${centred(at)}, ${mid * 100}%), calc(100% - ${GRAB}px))`;
  return along(at);
}

function grab(h: Handle): Grab<Handle['id']> {
  if (h.id === 'pos') return { id: h.id, value: h.value, axis: 'x', style: { left: along(h.at), top: 0 } };
  if (h.id === 'ch0' || h.id === 'ch1') return { id: h.id, value: h.value, axis: 'y', style: { top: along(h.at), left: 0 } };
  return { id: h.id, value: h.value, axis: 'y', style: { top: levelTop(h), right: 0 } };
}

export function ScopeHandles({ xy }: { xy: boolean }) {
  const s = useDev((st) => st.scope);
  const zoomed = useDev((st) => io.heldZoom(st) !== null);
  // The slice as it is at each move, so what the meter or the keys changed during the drag stays.
  const onDrag = (id: Handle['id'], from: number, dx: number, dy: number) => {
    const st = useDev.getState();
    st.patch('scope', dragPatch(st.scope, id, from, dx, dy));
  };
  return <DragHandles grabs={plotHandles(s, zoomed, xy).map(grab)} onDrag={onDrag} />;
}
