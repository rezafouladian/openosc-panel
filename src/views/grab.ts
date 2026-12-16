// Where a plot's grab areas (DragHandles.tsx) sit, and what they carry. Pure, so the handle rules that place them
// (plotHandles.ts, vb/views/vbHandles.ts) run in the checks.
import type { CSSProperties } from 'react';
import { clamp } from '../format';

export const GRAB = 44; // px: a finger target
export const centred = (at: number) => `calc(${at * 100}% - ${GRAB / 2}px)`;
// `at` (a fraction of the box) as a grab's offset, kept inside the box.
export const along = (at: number) => `clamp(0px, ${centred(at)}, calc(100% - ${GRAB}px))`;

// value: what the tag sets now; axis: the way it is dragged; style: where its area sits (top / left / right).
export type Grab<Id extends string> = { id: Id; value: number; axis: 'x' | 'y'; style: CSSProperties };
// `from`: the value at the press; (dx, dy): the pointer's way since, in box widths and heights.
export type OnDrag<Id extends string> = (id: Id, from: number, dx: number, dy: number) => void;

// MATH's 0 marker at the left (`offsetDiv` divisions above the centre of a plot `divs` high), and a trace's new
// offset when its marker is dragged: steps of OFFSET_STEP, the marker on the plot.
const OFFSET_STEP = 0.05; // div
export const mathGrab = (offsetDiv: number, divs: number): Grab<'math'> =>
  ({ id: 'math', value: offsetDiv, axis: 'y', style: { top: along(clamp(0.5 - offsetDiv / divs, 0, 1)), left: 0 } });
export const offsetDrag = (from: number, dy: number, divs: number) =>
  clamp(+(Math.round((from - dy * divs) / OFFSET_STEP) * OFFSET_STEP).toPrecision(6), -divs / 2, divs / 2);
