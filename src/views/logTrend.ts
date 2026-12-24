// What logging adds to a multimeter's trend: the trigger levels, the armed preview after the recorded line, and the
// notes on an empty chart. Used by the ZOYI's (DmmTrend.tsx) and the other meters' (meterTrend.tsx).
import uPlot from 'uplot';
import { t } from '../i18n';
import type { Cond, Trig } from '../store';
import { colors } from '../theme';

type Level = { v: number; label: string; start: boolean };
// below: CSS px kept clear at the top (the zoom buttons)
export type Levels = { levels: Level[]; below: number };

export function levelsOf({ start, stop }: Pick<Trig, 'start' | 'stop'>, fmt: (v: number) => string, zoomable: boolean): Levels {
  const levels: Level[] = [];
  if (start) {
    const value = fmt(start.v);
    levels.push({ v: start.v, start: true, label: start.above ? t('Start > {value}', { value }) : t('Start < {value}', { value }) });
  }
  if (stop) {
    const value = fmt(stop.v);
    levels.push({ v: stop.v, start: false, label: stop.above ? t('Stop > {value}', { value }) : t('Stop < {value}', { value }) });
  }
  return { levels, below: zoomable ? 30 : 0 };
}

// Each level: a dashed line labelled at its left end, or, outside the Y range, a tag at the top or bottom edge.
export function drawLevels(u: uPlot, { levels, below }: Levels) {
  if (!levels.length) return;
  const { ctx, bbox } = u, px = uPlot.pxRatio, c = colors(), { min = 0, max = 0 } = u.scales.y;
  const left = bbox.left + 4 * px, top = bbox.top + below * px, bottom = bbox.top + bbox.height, row = 16 * px;
  const edge = { top: top + 13 * px, bottom: bottom - 5 * px };
  ctx.save();
  ctx.font = `${11 * px}px "Geist Mono Variable", monospace`;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';
  ctx.lineWidth = Math.max(1, px);
  for (const l of levels) {
    const color = l.start ? c.success : c.danger;
    const inside = l.v >= min && l.v <= max;
    let y: number, text = l.label;
    if (inside) {
      const at = Math.round(u.valToPos(l.v, 'y', true));
      ctx.strokeStyle = color;
      ctx.setLineDash([6 * px, 4 * px]);
      ctx.beginPath();
      ctx.moveTo(bbox.left, at);
      ctx.lineTo(bbox.left + bbox.width, at);
      ctx.stroke();
      y = at - 4 * px < top + 11 * px ? at + 14 * px : at - 4 * px; // under the line when it runs along the top
    } else if (l.v > max) {
      y = edge.top; edge.top += row; text = `▲ ${text}`;
    } else {
      y = edge.bottom; edge.bottom -= row; text = `▼ ${text}`;
    }
    const w = ctx.measureText(text).width;
    ctx.fillStyle = `${c.plot}d9`;
    ctx.fillRect(left - 2 * px, y - 11 * px, w + 4 * px, 14 * px);
    ctx.fillStyle = color;
    ctx.fillText(text, left, y);
  }
  ctx.restore();
}

// [time, recorded, armed preview]: the preview only exists while not logging, so it comes after every recorded
// reading (a lap ends on a gap) and the two concatenate in time order.
type Line = [number[], (number | null)[]];
export const withPreview = ([rt, rv]: Line, [pt, pv]: Line): uPlot.AlignedData =>
  [[...rt, ...pt], [...rv, ...pt.map(() => null)], [...rt.map(() => null), ...pv]];

export const waitingFor = ({ above, v }: Cond, fmt: (v: number) => string) => (above
  ? t('Waiting for the start condition: above {value}', { value: fmt(v) })
  : t('Waiting for the start condition: below {value}', { value: fmt(v) }));

// An empty chart while idle names the start control as it reads now.
export const pressStart = (arms: boolean) => (arms
  ? t('Press "Arm" to chart readings and collect statistics')
  : t('Press "Start logging" to chart readings and collect statistics'));

// The start control: what it reads while idle.
export const startLabel = (arms: boolean, data: boolean) => (arms ? t('Arm') : data ? t('Continue logging') : t('Start logging'));
