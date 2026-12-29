// Decoded buses as lanes under the scopes' logic lanes (VirtualBench, Tektronix, SDS), on the same time axis: each word a
// box, labelled when the label fits. Pure drawing.
import type { BusMark, BusWord } from '../lanes';
import { colors } from '../theme';

export const BUS_LANE = 24; // CSS px
export type BusLane = { label: string; words: BusWord[] };

// From `top` (device px), a lane each; X: a time (s from the trigger) to x.
export function drawBusLanes(g: CanvasRenderingContext2D, W: number, top: number, lanes: BusLane[], X: (t: number) => number, dpr: number) {
  const col = colors(), lane = BUS_LANE * dpr;
  g.font = `${10 * dpr}px ui-monospace, monospace`;
  g.textBaseline = 'middle';
  lanes.forEach(({ label, words }, i) => {
    const y = top + i * lane, w = g.measureText(label).width + 6 * dpr;
    drawWords(g, words, X, W, y + 3 * dpr, lane - 6 * dpr, dpr);
    g.fillStyle = col.plot;
    g.fillRect(0, y + 1, w, lane - 2);
    g.fillStyle = col.dig;
    g.fillText(label, 3 * dpr, y + lane / 2);
  });
}

// An I2C condition (S, A, P …) lasts a fraction of a bit: its text goes after its box when the next word leaves room.
function drawWords(g: CanvasRenderingContext2D, words: BusWord[], X: (t: number) => number, W: number, y: number, h: number, dpr: number) {
  const col = colors(), fill: Record<BusMark['kind'], string> = { data: col.dig, addr: col.accent, mark: col.muted, bad: col.danger };
  let upto = 0; // a word that ends inside a pixel already drawn adds nothing
  for (const [j, m] of words.entries()) {
    const x1 = X(m.t), x2 = X(m.end);
    if (x2 < upto) continue;
    if (x1 > W) break;
    upto = x1 + dpr;
    box(g, Math.max(x1, -8 * dpr), Math.min(x2, W + 8 * dpr), j + 1 < words.length ? X(words[j + 1].t) : Infinity, y, h, fill[m.kind], m.text, dpr);
  }
}

// A word as logic analyzers draw one: a box with pointed ends, its text centred when it fits, else after it when it
// is short and `room` (the next box's start) allows.
function box(g: CanvasRenderingContext2D, a: number, b: number, room: number, y: number, h: number, color: string, text: string, dpr: number) {
  const w = Math.max(b - a, dpr), e = Math.min(4 * dpr, w / 2);
  g.beginPath();
  g.moveTo(a, y + h / 2); g.lineTo(a + e, y); g.lineTo(a + w - e, y); g.lineTo(a + w, y + h / 2); g.lineTo(a + w - e, y + h); g.lineTo(a + e, y + h);
  g.closePath();
  g.fillStyle = `${color}40`;
  g.fill();
  g.strokeStyle = color;
  g.lineWidth = dpr;
  g.stroke();
  const tw = g.measureText(text).width;
  g.fillStyle = colors().fg;
  if (tw + 2 * e + 2 * dpr <= w) g.fillText(text, a + (w - tw) / 2, y + h / 2);
  else if (text.length <= 2 && a + w + 3 * dpr + tw + 2 * dpr <= room) g.fillText(text, a + w + 3 * dpr, y + h / 2);
}
