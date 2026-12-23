// The plot's A/B cursors, shared by the ZOYI scope (Scope.tsx), the VirtualBench's (vb/views/VbScope.tsx) and the
// Tektronix's (tek/views/TekScope.tsx): the mode choice, the canvas's pointer classes, a drag of the nearest line. Pure
// (no theme: the checks import it); their drawing is drawCursors in scopeCanvas.ts.
import { useRef } from 'react';
import { clamp } from '../format';
import { N_ } from '../i18n';
import type { CursorMode } from '../store';

// Cursor lines: time a/b and level ya/yb, normalized to the plot (0 = left / top).
type CurLine = 'a' | 'b' | 'ya' | 'yb';
export type Cur = Record<CurLine, number> & { drag: CurLine | null };
export const hasT = (m: CursorMode) => m === 'T' || m === 'TV';
export const hasV = (m: CursorMode) => m === 'V' || m === 'TV';

export const CURSOR_OPTS: { id: CursorMode; label: string }[] = [{ id: 'OFF', label: N_('Off') }, { id: 'T', label: N_('Time') }, { id: 'V', label: N_('Level') }, { id: 'TV', label: N_('Both') }];
// touch-*: a finger drag the plot uses must not scroll the page. Horizontal-only ones leave vertical swipes to it.
export const SIDEWAYS = 'touch-pan-y touch-pinch-zoom';
export const CURSOR_CLASS: Record<CursorMode, string | false> = { OFF: false, T: `cursor-ew-resize ${SIDEWAYS}`, V: 'cursor-ns-resize touch-none', TV: 'cursor-crosshair touch-none' };

function nearestLine(c: Cur, mode: CursorMode, x: number, y: number, w: number, h: number): CurLine {
  const lines: [CurLine, number][] = [];
  if (hasT(mode)) lines.push(['a', Math.abs(x - c.a) * w], ['b', Math.abs(x - c.b) * w]);
  if (hasV(mode)) lines.push(['ya', Math.abs(y - c.ya) * h], ['yb', Math.abs(y - c.yb) * h]);
  return lines.reduce((m, l) => (l[1] < m[1] ? l : m))[0];
}

// A pointer event on the plot's canvas with cursors on: a press takes the nearest line, a move drags it.
// True when a line moved.
export function cursorDrag(e: React.PointerEvent<HTMLElement>, c: Cur, mode: CursorMode): boolean {
  const r = e.currentTarget.getBoundingClientRect();
  const x = (e.clientX - r.left) / r.width, y = (e.clientY - r.top) / r.height;
  if (e.type === 'pointerdown') {
    c.drag = nearestLine(c, mode, x, y, r.width, r.height);
    e.currentTarget.setPointerCapture(e.pointerId);
  }
  if (e.type === 'pointerup') c.drag = null;
  if (!c.drag) return false;
  c[c.drag] = clamp(c.drag.startsWith('y') ? y : x, 0, 1);
  return true;
}

// A drag on the plot moves the nearest cursor line (the markers' grab areas over it keep theirs), as on the other scopes.
export function useCursorPointer(mode: CursorMode, get: () => { cur: Omit<Cur, 'drag'>; set: (p: { cur: Omit<Cur, 'drag'> }) => void }) {
  const drag = useRef<CurLine | null>(null);
  const on = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (mode === 'OFF') return;
    const c = { ...get().cur, drag: drag.current };
    const moved = cursorDrag(e, c, mode);
    drag.current = c.drag;
    if (moved) get().set({ cur: { a: c.a, b: c.b, ya: c.ya, yb: c.yb } });
  };
  // The browser took the gesture for a scroll: no pointerup follows.
  return { onPointerDown: on, onPointerMove: on, onPointerUp: on, onPointerCancel: () => { drag.current = null; } };
}
