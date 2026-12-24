// The Tektronix spectrum's plot: the graticule with its levels and frequencies, the traces, the peaks, the markers.
import { clamp } from '../../format';
import { t } from '../../i18n';
import { colors } from '../../theme';
import { fitCanvas, strokeGrid } from '../../ui';
import { waiting } from '../../views/scopeCanvas';
import { rfData } from '../io';
import { fmtRfHz, levelOf, pointNear, RF_DIVS, RF_TRACES, RF_UNITS, rfPeaks, topLevel, type RfTrace, type RfTraceId, type TekRf } from '../rf';

// The traces' colours: the channels', which are off meanwhile, and the spectrum's own for Normal.
export const TRACE_VAR: Record<RfTraceId, string> = { NORM: 'var(--color-fft)', AVE: 'var(--color-ch1)', MAXH: 'var(--color-ch4)', MINH: 'var(--color-ch2)' };
export const traceColor = (id: RfTraceId) => { const c = colors(); return { NORM: c.fft, AVE: c.ch[0], MAXH: c.ch[3], MINH: c.ch[1] }[id]; };

// The trace the peaks and markers read: the first shown (Normal, Average, Max hold, Min hold).
export const readTrace = (): RfTrace | null => RF_TRACES.map((x) => rfData.traces[x.id]).find((x) => x) ?? null;
// A marker's level: its trace's at that frequency; null outside it.
export function levelAt(hz: number, r: TekRf) {
  const tr = readTrace(), p = tr && pointNear(tr, hz, 0);
  return p && levelOf(p.watts, r.units);
}

export type RfMarks = { on: boolean; a: number; b: number };
type View = { g: CanvasRenderingContext2D; W: number; H: number; dpr: number; x: (hz: number) => number; y: (level: number) => number };

export function drawRf(c: HTMLCanvasElement, r: TekRf, marks: RfMarks, stopped: boolean) {
  const { g, W, H, dpr } = fitCanvas(c), top = topLevel(r), f0 = r.center - r.span / 2;
  const v: View = { g, W, H, dpr, x: (hz) => ((hz - f0) / r.span) * W, y: (l) => ((top - l) / (RF_DIVS * r.scale)) * H };
  graticule(v);
  for (const { id } of RF_TRACES.toReversed()) { const tr = rfData.traces[id]; if (tr) trace(v, tr, r, traceColor(id)); }
  labels(v, r);
  const tr = readTrace();
  if (!tr) return waiting(g, W, H, dpr, stopped ? t('Stopped: press Run or Single for a spectrum') : t('Waiting for a spectrum…'));
  for (const p of rfPeaks(tr, r.rbw)) peak(v, p.hz, levelOf(p.watts, r.units));
  if (marks.on) for (const k of ['a', 'b'] as const) marker(v, marks[k], k.toUpperCase(), levelAt(marks[k], r));
}

const FONT = '"Geist Mono Variable", monospace';
// 10 × 10 divisions.
function graticule({ g, W, H, dpr }: View) {
  g.beginPath();
  for (let i = 1; i < RF_DIVS; i++) {
    const x = Math.round((i * W) / RF_DIVS) + 0.5, at = Math.round((i * H) / RF_DIVS) + 0.5;
    g.moveTo(x, 0); g.lineTo(x, H); g.moveTo(0, at); g.lineTo(W, at);
  }
  strokeGrid(g, dpr);
}
// The level at every other line on the left, the frequencies at the ends and the centre; over the traces, each on a
// patch of the plot's colour.
function labels({ g, W, H, dpr, y }: View, r: TekRf) {
  g.font = `${10 * dpr}px ${FONT}`;
  const put = (text: string, x: number, base: number) => {
    g.fillStyle = `${colors().plot}cc`;
    g.fillRect(x - 2 * dpr, base - 9 * dpr, g.measureText(text).width + 4 * dpr, 12 * dpr);
    g.fillStyle = colors().muted;
    g.fillText(text, x, base);
  };
  const top = topLevel(r), unit = RF_UNITS[r.units].label;
  for (let i = 2; i < RF_DIVS; i += 2) { const l = top - i * r.scale; put(`${+l.toFixed(1)}${i === 2 ? ` ${unit}` : ''}`, 6 * dpr, y(l) - 4 * dpr); }
  for (const at of [0, 0.5, 1]) {
    const text = fmtRfHz(r.center + (at - 0.5) * r.span);
    put(text, 6 * dpr + at * (W - 12 * dpr - g.measureText(text).width), H - 6 * dpr);
  }
}

function trace({ g, dpr, H, x, y }: View, tr: RfTrace, r: TekRf, color: string) {
  g.strokeStyle = color;
  g.lineWidth = 1.25 * dpr;
  g.lineJoin = 'round';
  g.beginPath();
  tr.watts.forEach((w, i) => g.lineTo(x(tr.f0 + i * tr.df), clamp(y(levelOf(w, r.units)), -H, 2 * H)));
  g.stroke();
}

function peak({ g, W, dpr, x, y }: View, hz: number, level: number) {
  const at = x(hz), s = 4 * dpr, tip = Math.max(2 * s, y(level) - s);
  if (at < 0 || at > W) return;
  g.fillStyle = colors().fg;
  g.beginPath();
  g.moveTo(at, tip); g.lineTo(at - s, tip - 1.6 * s); g.lineTo(at + s, tip - 1.6 * s);
  g.fill();
}

function marker({ g, W, H, dpr, x, y }: View, hz: number, name: string, level: number | null) {
  const at = x(hz), c = colors().accent;
  if (!(at >= 0 && at <= W)) return;
  g.strokeStyle = g.fillStyle = c;
  g.lineWidth = dpr;
  g.setLineDash([6 * dpr, 4 * dpr]);
  g.beginPath(); g.moveTo(at, 0); g.lineTo(at, H); g.stroke();
  g.setLineDash([]);
  if (level !== null) { g.beginPath(); g.arc(at, clamp(y(level), 0, H), 3 * dpr, 0, 7); g.fill(); }
  g.font = `bold ${11 * dpr}px ${FONT}`;
  g.fillText(name, Math.min(at + 4 * dpr, W - 12 * dpr), 34 * dpr);
}
