// The VirtualBench's bus lanes, under its logic lanes on the same time axis: each decoder's entries (../bus.ts) as
// boxes, labelled when the label fits. Pure drawing from the decode and settings it is given.
import { colors } from '../../theme';
import { busBits, busMark, type BusMark, type VbBuses, type VbBusKind, type VbDecoded } from '../bus';

export const BUS_LANE = 24; // CSS px
export const busCount = (buses: VbBuses) => buses.filter(Boolean).length;
const TAG: Record<VbBusKind, string> = { spi: 'SPI', i2c: 'I2C', par: 'PAR' };
export const busTag = (kind: VbBusKind, slot: number) => `${TAG[kind]} ${slot + 1}`;

// From `top` (device px), one lane a bus that is on, in slot order; X: a time (s from the trigger) to x.
export function drawBusLanes(g: CanvasRenderingContext2D, W: number, top: number, buses: VbBuses, dec: VbDecoded[] | null, X: (t: number) => number, dpr: number) {
  const col = colors(), lane = BUS_LANE * dpr;
  const fill: Record<BusMark['kind'], string> = { data: col.dig, addr: col.accent, mark: col.muted, bad: col.danger };
  let y = top;
  buses.forEach((b, slot) => {
    if (!b) return;
    const d = dec?.find((x) => x.slot === slot);
    if (d) words(g, d, busBits(b), X, W, y + 3 * dpr, lane - 6 * dpr, fill, dpr);
    const label = busTag(b.kind, slot), w = g.measureText(label).width + 6 * dpr;
    g.fillStyle = col.plot;
    g.fillRect(0, y + 1, w, lane - 2);
    g.fillStyle = col.dig;
    g.fillText(label, 3 * dpr, y + lane / 2);
    y += lane;
  });
}

// Entry j holds from its stamp to the next entry's (the last to the window's end). An I2C condition (S, A, P …)
// lasts a fraction of a bit, followed by idle: its text goes after its box when the next entry shown leaves room.
function words(g: CanvasRenderingContext2D, d: VbDecoded, bits: number, X: (t: number) => number, W: number, y: number, h: number, fill: Record<BusMark['kind'], string>, dpr: number) {
  const n = d.stamps.length, at = (j: number) => X(j < n ? d.t0 + d.stamps[j] * d.dt : d.end);
  const marks = Array.from({ length: n }, (_, j) => busMark(d.states[j], d.data[j], bits));
  for (let j = 0; j < n; j++) {
    const m = marks[j], x1 = at(j), x2 = at(j + 1);
    if (!m || x2 < 0) continue;
    if (x1 > W) break;
    let k = j + 1;
    while (k < n && !marks[k]) k++;
    box(g, Math.max(x1, -8 * dpr), Math.min(x2, W + 8 * dpr), at(k), y, h, fill[m.kind], m.text, dpr);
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
