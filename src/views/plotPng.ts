// The non-ZOYI scopes' PNG export (vb/views/vbPng.ts, sds/views/SdsScope.tsx): png.ts on the theme's plot background,
// the lines of text under the canvases (settings, readouts, notes) written through `add`.
import { fmtStable } from '../format';
import { t } from '../i18n';
import type { Meas } from '../meas';
import { colors } from '../theme';
import { savePng, type PngRow } from './png';

// add: `parts` joined by `sep`, wrapped to the image's width, in `color`.
export type PngText = (parts: string[], sep: string, color: string) => void;

// canvases: top to bottom, each at its own size (device pixels), left-aligned; write: the text under them.
export function savePlotPng(canvases: HTMLCanvasElement[], write: (add: PngText) => void, name: string) {
  const rows: PngRow[] = [];
  write((parts, sep, color) => { rows.push({ parts, sep, color }); });
  savePng(canvases, rows, colors().plot, name);
}

// Channel i's line, its settings (`label`) with its frequency and Vpp; returns its notes (clipped).
export function pngChannel(add: PngText, i: number, label: string, m: Meas | undefined): string[] {
  add([label, ...(m ? [t('Freq {value}', { value: fmtStable(m.freq, 'Hz', 5).text }), t('Vpp {value}', { value: fmtStable(m.vpp, 'V', 4).text })] : [])], '   ', colors().ch[i]);
  return m?.clipped ? [t('CH{n} clipped: Vpp reads low. Raise volts/div or move the trace.', { n: i + 1 })] : [];
}
