// The phosphor image (../phosphor.ts) on the plot: each channel in its colour, a cell's level its opacity, placed by
// its own time and volts (so it moves with the settings until the next one comes).
import { colors } from '../../theme';
import { levelAt, PHOS_ROWS, type VbPhosphor } from '../phosphor';
import type { VbView } from '../model';

const FLOOR = 56; // the faintest level's opacity, of 255
const ALPHA = Array.from({ length: 16 }, (_, l) => (l ? Math.round(FLOOR + ((255 - FLOOR) * (l - 1)) / 14) : 0));
const COARSE = 300; // fewer columns than this on screen: the trace goes over it

// Each channel's image, worked out again only for another image or colour.
type Layer = { canvas: HTMLCanvasElement; img: VbPhosphor; color: string };
const layers: (Layer | undefined)[] = [];

function layer(img: VbPhosphor, k: number, color: string): HTMLCanvasElement {
  const { ch, cells } = img.ch[k], old = layers[ch];
  if (old?.img === img && old.color === color) return old.canvas;
  const canvas = old?.canvas ?? document.createElement('canvas');
  if (canvas.width !== img.cols || canvas.height !== PHOS_ROWS) { canvas.width = img.cols; canvas.height = PHOS_ROWS; }
  const data = new ImageData(img.cols, PHOS_ROWS), px = data.data;
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(color.slice(i, i + 2), 16));
  for (let x = 0; x < img.cols; x++) {
    for (let y = 0; y < PHOS_ROWS; y++) {
      const l = levelAt(cells, x, y);
      if (!l) continue;
      const at = 4 * ((PHOS_ROWS - 1 - y) * img.cols + x);
      px[at] = r; px[at + 1] = g; px[at + 2] = b; px[at + 3] = ALPHA[l];
    }
  }
  canvas.getContext('2d')!.putImageData(data, 0, 0);
  layers[ch] = { canvas, img, color };
  return canvas;
}

// y(ch): a channel's volts → canvas y, null when it is off. Returns the channels that need no trace over the image.
export function drawPhosphor(g: CanvasRenderingContext2D, W: number, img: VbPhosphor, win: VbView, y: (ch: number) => ((v: number) => number) | null): number[] {
  const x = ((img.t0 - win.t0) / win.span) * W, w = ((img.cols * img.dt) / win.span) * W, drawn: number[] = [];
  g.imageSmoothingEnabled = true;
  img.ch.forEach(({ ch, offset, perCode }, k) => {
    const Y = y(ch);
    if (!Y) return;
    const top = Y(offset + (PHOS_ROWS / 2 - 0.5) * perCode), bottom = Y(offset - (PHOS_ROWS / 2 + 0.5) * perCode);
    g.drawImage(layer(img, k, colors().ch[ch]), x, top, w, bottom - top);
    drawn.push(ch);
  });
  return win.span / img.dt < COARSE ? [] : drawn;
}
