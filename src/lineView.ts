// Which digital lines a scope's lanes show, and in what order (VirtualBench, Tektronix): the panel's own, kept in the
// browser (viewPrefs.ts). A line a bus decodes can be hidden: it stays on at the instrument, as an off line decodes nothing.
export const allLines = (n: number): number[] => Array.from({ length: n }, (_, k) => k);
// The checks of an order of `n` lines and of the hidden ones.
export const lineOrderOf = (n: number) => (v: unknown) => (Array.isArray(v) && v.length === n && allLines(n).every((k) => v.includes(k)) ? (v as number[]) : undefined);
export const lineHiddenOf = (n: number) => (v: unknown) => (Array.isArray(v) ? allLines(n).filter((k) => v.includes(k)) : undefined);

// on: at the instrument; decoded: read by a bus.
type LineView = { on: boolean[]; decoded: ReadonlySet<number>; order: number[]; hidden: number[] };
type Change = { on: boolean[]; lineHidden: number[] };

// The lines drawn, from the top. A hidden one that no bus reads any more (another program's change) shows again.
const drawnOf = ({ on, decoded, order, hidden }: LineView) => order.filter((k) => on[k] && !(decoded.has(k) && hidden.includes(k)));

// Lines turned on, or off: one a bus reads is only hidden.
function linesShown({ on, decoded, hidden }: LineView, lines: number[], show: boolean): Change {
  const hide = show ? [] : lines.filter((k) => on[k] && decoded.has(k));
  return { on: on.map((x, k) => (lines.includes(k) ? show || hide.includes(k) : x)), lineHidden: [...hidden.filter((k) => !lines.includes(k)), ...hide] };
}

// Other buses, which read `decoded`: the lines of the one changed (`want`) turn on, shown; a hidden line none reads turns off.
function linesDecoded(v: LineView, decoded: ReadonlySet<number>, want: number[]): Change {
  const drawn = drawnOf(v), on = v.on.map((x, k) => want.includes(k) || (x && (drawn.includes(k) || decoded.has(k))));
  return { on, lineHidden: v.hidden.filter((k) => v.on[k] && on[k] && !drawn.includes(k)) };
}

// The three of a panel, whose state `viewOf` reads.
export const lineViews = <S,>(viewOf: (s: S) => LineView) => ({
  drawnLines: (s: S) => drawnOf(viewOf(s)), withLines: (s: S, lines: number[], show: boolean) => linesShown(viewOf(s), lines, show),
  withDecoded: (s: S, decoded: ReadonlySet<number>, want: number[]) => linesDecoded(viewOf(s), decoded, want),
});

// `line` moved to place `to` of the lines drawn; the others keep their places among them.
export function movedLine(order: number[], drawn: number[], line: number, to: number): number[] {
  const next = moved(drawn, line, to);
  let i = 0;
  return order.map((k) => (drawn.includes(k) ? next[i++] : k));
}
export function moved(list: number[], item: number, to: number): number[] {
  const rest = list.filter((k) => k !== item);
  return [...rest.slice(0, to), item, ...rest.slice(to)];
}
