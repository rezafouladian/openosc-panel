// The scopes' PNG export (the ZOYI's Scope.tsx, the VirtualBench's vb/views/vbPng.ts): the plot's canvases as on
// screen, stacked on the plot's background, with lines of text under them (settings, readouts, notes).
import { download } from '../download';
import { colors } from '../theme';

// add: `parts` joined by `sep`, wrapped to the image's width, in `color`.
export type PngText = (parts: string[], sep: string, color: string) => void;

const FONT = (dpr: number) => `${11 * dpr}px "Geist Mono Variable", monospace`;

// Greedy line breaking of `parts` joined by `sep` to at most `width` canvas pixels.
function wrap(g: CanvasRenderingContext2D, parts: string[], sep: string, width: number) {
  const lines: string[] = [];
  for (const part of parts) {
    const joined = lines.length ? `${lines.at(-1)}${sep}${part}` : part;
    if (lines.length && g.measureText(joined).width <= width) lines[lines.length - 1] = joined;
    else lines.push(part);
  }
  return lines;
}

// canvases: top to bottom, each at its own size (device pixels), left-aligned; write: the text under them.
export function savePlotPng(canvases: HTMLCanvasElement[], write: (add: PngText) => void, name: string) {
  const dpr = devicePixelRatio || 1, pad = 8 * dpr, row = 16 * dpr, W = Math.max(...canvases.map((c) => c.width));
  const out = document.createElement('canvas'), g = out.getContext('2d')!, lines: { text: string; color: string }[] = [];
  g.font = FONT(dpr);
  write((parts, sep, color) => { for (const text of wrap(g, parts, sep, W - 2 * pad)) lines.push({ text, color }); });
  const top = canvases.reduce((h, c) => h + c.height, 0);
  out.width = W; // resizing resets the context
  out.height = top + lines.length * row + 2 * pad;
  g.fillStyle = colors().plot;
  g.fillRect(0, 0, out.width, out.height);
  canvases.reduce((y, c) => { g.drawImage(c, 0, y); return y + c.height; }, 0);
  g.font = FONT(dpr);
  lines.forEach(({ text, color }, i) => { g.fillStyle = color; g.fillText(text, pad, top + pad + row * (i + 0.75)); });
  out.toBlob((b) => b && download(name, b), 'image/png');
}
