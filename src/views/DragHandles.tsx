// Grab areas over the tags a plot's canvas draws, for the ZOYI scope (ScopeHandles.tsx) and the VirtualBench's
// (vb/views/VbScope.tsx). Elements, not hit-testing on the canvas: only they stop a finger from scrolling the page, so a
// swipe over the level line itself moves nothing. Place them in the plot's box: a drag is measured in its size.
import { clsx } from 'clsx';
import { useRef } from 'react';
import { GRAB, type Grab, type OnDrag } from './grab';

const SLOP = 6; // px along the grab's axis; less is a tap

type Drag = { pointer: number; x: number; y: number; from: number; moved: boolean };

export function DragHandles<Id extends string>({ grabs, onDrag }: { grabs: Grab<Id>[]; onDrag: OnDrag<Id> }) {
  const drag = useRef<Drag | null>(null);

  const press = (g: Grab<Id>, e: React.PointerEvent) => {
    if (!e.isPrimary || e.button) return;
    e.preventDefault(); // a mouse drag would select the page's text
    e.currentTarget.setPointerCapture(e.pointerId);
    drag.current = { pointer: e.pointerId, x: e.clientX, y: e.clientY, from: g.value, moved: false };
  };

  // Dragging is holding the capture: pointerup and pointercancel release it.
  const move = (g: Grab<Id>, e: React.PointerEvent<HTMLElement>) => {
    const d = drag.current;
    if (d?.pointer !== e.pointerId || !e.currentTarget.hasPointerCapture(e.pointerId)) return;
    const dx = e.clientX - d.x, dy = e.clientY - d.y;
    d.moved ||= Math.abs(g.axis === 'x' ? dx : dy) >= SLOP;
    if (!d.moved) return;
    const box = e.currentTarget.parentElement!;
    onDrag(g.id, d.from, dx / box.clientWidth, dy / box.clientHeight);
  };

  return grabs.map((g) => (
    <div key={g.id} data-handle={g.id} aria-hidden style={{ ...g.style, width: GRAB, height: GRAB }}
      onPointerDown={(e) => press(g, e)} onPointerMove={(e) => move(g, e)}
      className={clsx('pointer-events-auto absolute z-10 touch-none select-none', g.axis === 'x' ? 'cursor-ew-resize' : 'cursor-ns-resize')} />
  ));
}
