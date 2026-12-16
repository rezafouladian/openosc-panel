// The tags on the VirtualBench plot that can be dragged (DragHandles): the trigger position (top), each channel's 0 V
// marker (left) and the trigger level (right), where vbCanvas draws them, and the `scope` patch a drag makes. Also the
// limits the sidebar's sliders share. Pure.
import { clamp } from '../../format';
import { along, offsetDrag, mathGrab, type Grab } from '../../views/grab';
import { DIVS_Y } from '../model';
import type { VbScope } from '../store';

export type VbHandleId = 'pos' | 'ch0' | 'ch1' | 'ch2' | 'ch3' | 'level' | 'math';

const POS_STEP = 0.5; // %
const snap = (v: number, step: number) => +(Math.round(v / step) * step).toPrecision(6);

// A channel's position: its 0 V at ±4 div from the centre.
export const OFFSET_RANGE = { min: -DIVS_Y / 2, max: DIVS_Y / 2 };

// The trigger level across its source's screen, in steps of a 25th of a division.
export function levelRange(s: VbScope) {
  const src = s.ch[s.trig.src];
  return { min: (-DIVS_Y / 2 - src.offsetDiv) * src.vdiv, max: (DIVS_Y / 2 - src.offsetDiv) * src.vdiv, step: src.vdiv / 25 };
}

// A volt level's height on a channel, a fraction of the plot from the top; one off screen sits at the edge.
const yAt = (s: VbScope, ch: number, v: number) => clamp(0.5 - (v / s.ch[ch].vdiv + s.ch[ch].offsetDiv) / DIVS_Y, 0, 1);

// In stacking order, later on top: position, the channels shown, MATH, the level (its source shown).
export function vbHandles(s: VbScope, channels: number, math: { offsetDiv: number } | null = null): Grab<VbHandleId>[] {
  const chans = s.ch.slice(0, channels).flatMap((c, i): Grab<VbHandleId>[] =>
    (c.on ? [{ id: `ch${i}` as VbHandleId, value: c.offsetDiv, axis: 'y', style: { top: along(yAt(s, i, 0)), left: 0 } }] : []));
  const level: Grab<VbHandleId>[] = s.trig.type !== 'pattern' && s.ch[s.trig.src]?.on
    ? [{ id: 'level', value: s.trig.level, axis: 'y', style: { top: along(yAt(s, s.trig.src, s.trig.level)), right: 0 } }] : [];
  const m: Grab<VbHandleId>[] = math ? [mathGrab(math.offsetDiv, DIVS_Y)] : []; // MATH's (math: when its trace is shown)
  return [{ id: 'pos', value: s.pos, axis: 'x', style: { left: along(s.pos / 100), top: 0 } }, ...chans, ...m, ...level];
}

// A channel's or MATH's 0 marker dragged: its new position (div).
export const dragOffset = (from: number, dy: number) => offsetDrag(from, dy, DIVS_Y);

// `s` is the slice now, so a change made elsewhere during the drag stays.
export function vbDragPatch(s: VbScope, id: VbHandleId, from: number, dx: number, dy: number): Partial<VbScope> {
  if (id === 'pos') return { pos: clamp(snap(from + dx * 100, POS_STEP), 0, 100) };
  if (id === 'level') {
    const { min, max, step } = levelRange(s);
    return { trig: { ...s.trig, level: clamp(snap(from - dy * DIVS_Y * s.ch[s.trig.src].vdiv, step), min, max) } };
  }
  const i = Number(id.slice(2)), offsetDiv = dragOffset(from, dy);
  return { ch: s.ch.map((c, k) => (k === i ? { ...c, offsetDiv } : c)) };
}

// Where a channel's trace leaves the screen: its max above the top, its min below the bottom (by its V/div and
// position; a 50th of a division of slack for a trace that sits on the edge).
export function offScreen(c: { vdiv: number; offsetDiv: number }, m: { max: number; min: number }) {
  const slack = 0.02, top = (DIVS_Y / 2 - c.offsetDiv + slack) * c.vdiv, bottom = (-DIVS_Y / 2 - c.offsetDiv - slack) * c.vdiv;
  return { above: m.max > top, below: m.min < bottom };
}
