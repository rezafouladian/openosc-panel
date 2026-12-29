// The non-ZOYI scopes' PNG export (vb/views/vbPng.ts, sds/views/SdsScope.tsx): png.ts on the theme's plot background,
// the lines of text under the canvases (settings, readouts, notes) written through `add`.
import type { Unit } from '../device';
import { fmtStable } from '../format';
import { t } from '../i18n';
import type { Meas } from '../meas';
import { colors } from '../theme';
import { savePng, type PngRow } from './png';

// add: `parts` joined by `sep`, wrapped to the image's width, in `color`.
export type PngText = (parts: string[], sep: string, color: string) => void;

// What a page shows as a picture: plots, top to bottom, each at its own size (device pixels), left-aligned; rows: the text under them.
export type PlotShot = { plots: HTMLCanvasElement[]; rows: PngRow[] };
export function plotShot(plots: HTMLCanvasElement[], write: (add: PngText) => void): PlotShot {
  const rows: PngRow[] = [];
  write((parts, sep, color) => { rows.push({ parts, sep, color }); });
  return { plots, rows };
}
export const savePlotPng = ({ plots, rows }: PlotShot, name: string) => { if (plots.length) savePng(plots, rows, colors().plot, name); };

// Channel i's line, its settings (`label`) with its frequency and Vpp; returns its notes (clipped).
export function pngChannel(add: PngText, i: number, label: string, m: Meas | undefined, unit: Unit): string[] {
  const swing = unit === 'A' ? t('Ipp') : t('Vpp');
  add([label, ...(m ? [t('Freq {value}', { value: fmtStable(m.freq, 'Hz', 5).text }), `${swing} ${fmtStable(m.vpp, unit, 4).text}`] : [])], '   ', colors().ch[i]);
  return m?.clipped ? [t('CH{n} clipped: {name} reads low. Raise its scale or move the trace.', { n: i + 1, name: swing })] : [];
}
