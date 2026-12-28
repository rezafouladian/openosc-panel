// The tags on the SDS plot that can be dragged (views/DragHandles.tsx): each channel's 0 V marker (left), the trigger
// level (right) and the trigger point (top: the trigger delay), and what a wheel notch over the plot steps. Pure, so
// the rules run in the checks. Positions are fractions of the plot: its Y is the scope's screen, 8 divisions of
// (volts + offset) / V/div, its X the record, 14 divisions around the trigger delay.
import { clamp } from '../../format';
import { along, GRAB, mathGrab, type Grab } from '../../views/grab';
import { DIVS_X, DIVS_Y, stepIn, TDIVS, vdivs, type SdsChannel, type SdsScope } from '../model';
import { hasLevel, hasLower, type SdsTrig } from '../trig';

type SdsLevelId = 'level' | 'lower';
export type SdsHandleId = 'trig' | 'ch0' | 'ch1' | 'ch2' | 'ch3' | SdsLevelId;

const snap = (v: number, step: number) => +(Math.round(v / step) * step).toPrecision(6);
// A voltage's height on a channel, a fraction of the plot from the top (the screen: 25 codes a division).
export const yAt = (c: SdsChannel, v: number) => clamp(0.5 - (v + c.offset) / (c.vdiv * DIVS_Y), 0, 1);
// Where the trigger (t = 0) sits across the plot (outside 0–1 when the delay moved it off screen).
export const trigAt = (s: SdsScope) => 0.5 - s.trdl / (DIVS_X * s.tdiv);

// The trigger level's range on its source channel, in steps of a 25th of a division (±4.5 divisions, the scope's).
export function levelRange(s: SdsScope) {
  const c = s.ch[s.trig.src];
  return { min: -c.offset - 4.5 * c.vdiv, max: -c.offset + 4.5 * c.vdiv, step: c.vdiv / 25 };
}

// A level set to `v`, kept on the source's screen and the lower one of two under the upper.
export function levelPatch(s: SdsScope, id: SdsLevelId, v: number): Partial<SdsTrig> {
  const { min, max } = levelRange(s), { type, level, lower } = s.trig, two = hasLower(type);
  return { [id]: id === 'lower' ? clamp(v, min, Math.min(max, level)) : clamp(v, two ? Math.max(min, lower) : min, max) };
}
// The levels drawn on the source's trace, as the shared canvas takes them (the lower tagged T, an upper H); none for a
// type or source without.
export function plotLevels(tr: SdsTrig): { src: number; level: number; upper?: number } {
  if (!hasLevel(tr)) return { src: -1, level: 0 };
  return hasLower(tr.type) ? { src: tr.src, level: tr.lower, upper: tr.level } : { src: tr.src, level: tr.level };
}

// Keep coincident channel and MATH tags independently draggable. Reserve a finger width for each
// neighbour, using the smallest canvas height (320 CSS px) to include grabs pinned to the edges.
export function markerLeft(s: SdsScope, math?: number) {
  const positions = s.ch.map((c) => c.on ? yAt(c, 0) : NaN);
  if (math !== undefined) positions.push(0.5 - math / DIVS_Y);
  const tops = positions.map((v) => clamp(v * 320 - GRAB / 2, 0, 320 - GRAB));
  const left: number[] = [];
  for (const top of tops) {
    let x = 0;
    while (left.some((at, i) => x === at && Math.abs(top - tops[i]) < GRAB)) x += GRAB;
    left.push(x);
  }
  return left;
}

// In stacking order, later on top: the trigger point (its grab kept at the edge when off screen, on top), the
// channels on, the level (its source on).
export function sdsHandles(s: SdsScope, math?: number): Grab<SdsHandleId | 'math'>[] {
  const left = markerLeft(s, math);
  const chans = s.ch.flatMap((c, i): Grab<SdsHandleId>[] =>
    (c.on ? [{ id: `ch${i}` as SdsHandleId, value: c.offset, axis: 'y', style: { top: along(yAt(c, 0)), left: left[i] } }] : []));
  const src = s.ch[s.trig.src], ids: SdsLevelId[] = !src?.on || !hasLevel(s.trig) ? [] : hasLower(s.trig.type) ? ['level', 'lower'] : ['level'];
  const level = ids.map((id): Grab<SdsHandleId> => ({ id, value: s.trig[id], axis: 'y', style: { top: along(yAt(src, s.trig[id])), right: 0 } }));
  const at = trigAt(s), trig: Grab<SdsHandleId> = { id: 'trig', value: s.trdl, axis: 'x', style: { left: along(clamp(at, 0, 1)), top: 0 } };
  const tags: Grab<SdsHandleId | 'math'>[] = [...chans, ...level];
  if (math !== undefined) {
    const m = mathGrab(math, DIVS_Y);
    m.style.left = left[s.ch.length];
    tags.push(m);
  }
  return at < 0 || at > 1 ? [...tags, trig] : [trig, ...tags];
}

// `s` is the slice now, so a change made elsewhere during the drag stays. (dx, dy): plot widths and heights.
export function sdsDragPatch(s: SdsScope, id: SdsHandleId, from: number, dx: number, dy: number): Partial<SdsScope> {
  if (id === 'trig') return { trdl: snap(from - dx * DIVS_X * s.tdiv, s.tdiv / 25) };
  if (id === 'level' || id === 'lower') {
    const v = from - dy * DIVS_Y * s.ch[s.trig.src].vdiv;
    return { trig: { ...s.trig, ...levelPatch(s, id, snap(v, levelRange(s).step)) } };
  }
  const i = Number(id.slice(2)), c = s.ch[i];
  const offset = clamp(snap(from - dy * DIVS_Y * c.vdiv, c.vdiv / 25), -4.5 * c.vdiv, 4.5 * c.vdiv);
  return { ch: s.ch.map((x, k) => (k === i ? { ...x, offset } : x)) };
}

// A wheel notch (`dir` 1: down, larger) over the plot: the V/div of the channel whose marker it is over (`over`: the
// grab's id), else the time/div, a step of the panel's lists; null at the list's end.
export function sdsWheel(s: SdsScope, over: string | null, dir: 1 | -1): Partial<SdsScope> | null {
  const i = over?.startsWith('ch') ? Number(over.slice(2)) : -1, c = s.ch[i];
  if (c?.on) {
    const vdiv = stepIn(vdivs(c.attn), c.vdiv, dir);
    return vdiv === c.vdiv ? null : { ch: s.ch.map((x, k) => (k === i ? { ...x, vdiv } : x)) };
  }
  const tdiv = stepIn(TDIVS, s.tdiv, dir);
  return tdiv === s.tdiv ? null : { tdiv };
}
