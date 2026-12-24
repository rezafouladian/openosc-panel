// The tags on the Tektronix plot that can be dragged (views/DragHandles.tsx): each channel's 0 V marker (left: its
// position), the trigger level (right) and the trigger point (top: the delay, or the trigger position % without it),
// where drawTek draws them, and the `scope` patch a drag makes; and what a wheel notch over the plot steps. Pure. The scope rounds what it is sent to its own
// steps; the readback after each flush shows what it took.
import { clamp } from '../../format';
import { along, mathGrab, type Grab } from '../../views/grab';
import { asSeen, DIVS_Y, recordWindow, screenWindow, seenLevel, stepIn, TDIVS, vdivs, zoomScales, type TekRecord, type TekScope } from '../model';
import { hasLevel, hasUpper, isDigSrc, type TekTrig } from '../trig';

export type TekHandleId = 'trig' | 'ch0' | 'ch1' | 'ch2' | 'ch3' | 'level' | 'upper' | 'math';

export const POS_RANGE = { min: -5, max: 5 }; // CH<x>:POSition, divisions
const POS_STEP = 0.02; // div, the sidebar slider's
const HPOS_STEP = 0.5; // %
const snap = (v: number, step: number) => +(Math.round(v / step) * step).toPrecision(6);

type Vertical = Pick<TekScope['ch'][number], 'scale' | 'pos' | 'offset' | 'inv'>;
// A level's height on a channel, a fraction of the plot from the top (drawTek's yOf); one off screen sits at the edge.
const yAt = (c: Vertical, v: number) => clamp(0.5 - ((seenLevel(c, v) - asSeen(c).offset) / c.scale + c.pos) / DIVS_Y, 0, 1);

// The trigger level across its source's screen, in steps of a 25th of a division.
export function levelRange(s: TekScope, ch = s.trig.src) {
  const c = s.ch[ch], pos = seenLevel(c, c.pos); // inverted, the screen's top is the lowest input
  return { min: c.offset + (-DIVS_Y / 2 - pos) * c.scale, max: c.offset + (DIVS_Y / 2 - pos) * c.scale, step: c.scale / 25 };
}

// The levels drawn on the source's trace: one, or a runt's and a rise time's two; none for a type without (a pattern's
// are several channels') or a source without a trace.
export function plotLevels(tr: TekTrig): { level?: number; upper?: number } {
  if (!hasLevel(tr.type) || tr.src < 0 || isDigSrc(tr.src)) return {};
  return { level: tr.levels[tr.src], ...(hasUpper(tr.type) ? { upper: tr.uppers[tr.src] } : {}) };
}

// Where the trigger point sits across the plot (a fraction of its width; outside 0–1 when the delay moved it off).
export function trigAt(s: TekScope) {
  const { t0, span } = screenWindow(s);
  return -t0 / span;
}

// In stacking order, later on top: the trigger point, the channels on, MATH (`math`: its offset, when its trace is
// shown; a drag of it is the panel's own: offsetDrag), the level (its source on). A trigger point off
// screen keeps its grab at that edge (drawTek draws an arrow there), on top: in a corner it would sit under a channel's
// or the level's marker pinned there, and it is the only way to drag the delay back (live: the level at the top).
export function tekHandles(s: TekScope, math: { offsetDiv: number } | null = null): Grab<TekHandleId>[] {
  const all = handles(s, math);
  return s.zoom.on ? all.filter((g) => g.id !== 'trig') : all; // zoomed: the trigger point is the record's, not the plot's
}
function handles(s: TekScope, math: { offsetDiv: number } | null): Grab<TekHandleId>[] {
  const trig: Grab<TekHandleId> = { id: 'trig', value: s.delayOn ? s.delay : s.pos, axis: 'x', style: { left: along(clamp(trigAt(s), 0, 1)), top: 0 } };
  const chans = s.ch.flatMap((c, i): Grab<TekHandleId>[] =>
    (c.on ? [{ id: `ch${i}` as TekHandleId, value: c.pos, axis: 'y', style: { top: along(yAt(c, 0)), left: 0 } }] : []));
  const { level: at0, upper } = plotLevels(s.trig), src = s.ch[s.trig.src];
  const grab = (id: TekHandleId, v: number): Grab<TekHandleId> => ({ id, value: v, axis: 'y', style: { top: along(yAt(src, v)), right: 0 } });
  const level = src?.on && at0 !== undefined ? [...(upper === undefined ? [] : [grab('upper', upper)]), grab('level', at0)] : [];
  const m = math ? [mathGrab(math.offsetDiv, DIVS_Y)] : [], at = trigAt(s);
  return at < 0 || at > 1 ? [...chans, ...m, ...level, trig] : [trig, ...chans, ...m, ...level];
}

// `s` is the slice now, so a change made elsewhere during the drag stays. (dx, dy): plot widths and heights.
export function tekDragPatch(s: TekScope, id: TekHandleId, from: number, dx: number, dy: number): Partial<TekScope> {
  if (id === 'trig') {
    if (!s.delayOn) return { pos: clamp(snap(from + dx * 100, HPOS_STEP), 0, 100) };
    // The trigger moved right: the screen's middle, `delay` after it, is that much earlier.
    return { delay: snap(from - dx * 10 * s.tdiv, s.tdiv / 25) };
  }
  if (id === 'level' || id === 'upper') {
    const { min, max, step } = levelRange(s), v = clamp(snap(from - seenLevel(s.ch[s.trig.src], dy) * DIVS_Y * s.ch[s.trig.src].scale, step), min, max), key = id === 'level' ? 'levels' : 'uppers';
    return { trig: { ...s.trig, [key]: s.trig[key].map((x, k) => (k === s.trig.src ? v : x)) } };
  }
  const i = Number(id.slice(2)), pos = clamp(snap(from - dy * DIVS_Y, POS_STEP), POS_RANGE.min, POS_RANGE.max);
  return { ch: s.ch.map((c, k) => (k === i ? { ...c, pos } : c)) };
}

// A wheel notch (`dir` 1: down, larger) over the plot: the V/div of the channel whose marker it is over (`over`: the
// grab's id), else the time/div (zoomed: the zoom's, in its range for the record `rec`), a step of the sidebar's
// lists; null at the list's end.
export function tekWheel(s: TekScope, over: string | null, dir: 1 | -1, rec?: TekRecord | null): Partial<TekScope> | null {
  const i = over?.startsWith('ch') ? Number(over.slice(2)) : -1, c = s.ch[i];
  if (c?.on) {
    const scale = stepIn(vdivs(c.probeGain), c.scale, dir);
    return scale === c.scale ? null : { ch: s.ch.map((x, k) => (k === i ? { ...x, scale } : x)) };
  }
  if (s.zoom.on) {
    const scales = zoomScales(recordWindow(s, rec)), scale = scales.length ? stepIn(scales, s.zoom.scale, dir) : s.zoom.scale;
    return scale === s.zoom.scale ? null : { zoom: { ...s.zoom, scale } };
  }
  const tdiv = stepIn(TDIVS, s.tdiv, dir);
  return tdiv === s.tdiv ? null : { tdiv };
}
