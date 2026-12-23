// The non-ZOYI scopes' PNG export (vb/views/vbPng.ts, sds/views/SdsScope.tsx): png.ts on the theme's plot background,
// the lines of text under the canvases (settings, readouts, notes) written through `add`.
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
