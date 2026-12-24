// A tapped readout's markers on the plot, every scope's: where the browser measured it (meas.ts Marks).
import { clamp } from '../format';
import { N_, t } from '../i18n';
import { LEVEL_LINES, type Marks, type Meas, type MeasKey } from '../meas';

// The focused readout (store scopeMark; the other scopes' measMark) with its readouts and where the browser measured them.
export type MarkView = { key: MeasKey; meas: Meas; marks: Marks | null };

export function line(g: CanvasRenderingContext2D, x1: number, y1: number, x2: number, y2: number) {
  g.beginPath(); g.moveTo(x1, y1); g.lineTo(x2, y2); g.stroke();
}

const LEVEL_NAMES = { max: 'Max', min: 'Min', top: N_('Top'), base: N_('Base'), mean: N_('Mean'), rms: 'RMS' } as const;

// The focused readout's markers: a level readout at its own value (the meter's when it measured it), rise and
// widths at the crossings the browser found, dashed verticals with their levels (both off the plot's sides: the levels'
// labels point there). Nothing for a readout not measured. Y: its trace's volts → canvas y; time: the plot's.
export function drawMeasMarks(g: CanvasRenderingContext2D, W: number, H: number, Y: (v: number) => number, color: string, m: MarkView, time: { at: number; span: number }, dpr: number) {
  const at = crossings(m), xs = at ? [at.t0, at.t1].map((tt) => ((tt - time.at) / time.span) * W) : [];
  const side = !at ? '' : xs[1] < 0 ? '← ' : xs[0] > W ? '→ ' : '';
  g.strokeStyle = g.fillStyle = `${color}cc`;
  g.lineWidth = dpr;
  g.font = `${11 * dpr}px "Geist Mono Variable", monospace`;
  g.setLineDash([3 * dpr, 3 * dpr]);
  for (const x of xs) line(g, x, 0, x, H);
  for (const [v, name] of markLevels(m, at)) if (Number.isFinite(v)) markLevel(g, W, H, Y(v), side + name, dpr);
  g.setLineDash([]);
}

const crossings = (m: MarkView) => (m.key === 'rise' || m.key === 'pwid' || m.key === 'nwid' ? m.marks?.[m.key] ?? null : null);

// A level readout's own values, or the levels its crossings are at.
function markLevels(m: MarkView, at: Marks['rise']): [number, string][] {
  if (at) return m.key === 'rise' ? [[at.v0, '10 %'], [at.v1, '90 %']] : [[at.v0, '50 %']];
  return (LEVEL_LINES[m.key] ?? []).map((k) => [m.meas[k], t(LEVEL_NAMES[k])]);
}

// Off the plot: on its edge, the label pointing where it is.
function markLevel(g: CanvasRenderingContext2D, W: number, H: number, y: number, name: string, dpr: number) {
  const yc = clamp(y, dpr, H - dpr), text = y < 0 ? `↑ ${name}` : y > H ? `↓ ${name}` : name;
  line(g, 0, yc, W, yc);
  g.fillText(text, W - 22 * dpr - g.measureText(text).width, yc < 14 * dpr ? yc + 12 * dpr : yc - 3 * dpr);
}
