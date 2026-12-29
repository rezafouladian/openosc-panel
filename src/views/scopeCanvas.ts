// The Y-T trace canvas: grid, traces, level and trigger markers, cursors (X-Y: ScopeXy's drawXy).
// Pure drawing from the frames and settings it is given; Scope's useDrawLoop decides when.
import { decidesHigh, isBand, vdiv } from '../device';
import { eachColumn, eachJoinedPoint, joins, refFits, rolls, shownAs, timeWindow, trigShift, type Frame, type Interp, type RecordWindow, type Refs } from '../frame';
import { colourize, PERSIST_COLS, PERSIST_ROWS, type Persistence } from '../persist';
import type { Channel, CursorMode, State } from '../store';
import { colors } from '../theme';
import { fitCanvas, strokeGrid } from '../ui';
import { drawXy, type XyView } from './ScopeXy';
import { clamp } from '../format';
import { t } from '../i18n';
import { hasT, hasV, type Cur } from './cursors';
import { drawMeasMarks, line, type MarkView } from './measMarks';


// The MATH trace to draw (only while shown: mathShown) on its own scale and position.
type MathTrace = { frame: Frame | null } & State['math'];
type Zoom = State['zoom']; // a stopped record's (io heldZoom), else null

// The focused readout (store scopeMark).
type ChMark = MarkView & { ch: 0 | 1 | 2 };

// xy: null draws Y-T, else X-Y (no markers, no cursors, no references, MATH only as an axis).
// persist: the persistence image to draw under the references, null when off. hist: a history frame drawn in place
// of the live one, trigger-relative like a reference (math then is its MATH); the live frame still sets the axis.
export function draw(c: HTMLCanvasElement, s: State['scope'], frames: Frame[], refs: Refs, math: MathTrace | null, cur: Cur, cursors: CursorMode, xy: XyView | null, zoom: Zoom, interp: Interp, samples: number, persist: Persistence | null, hist: Frame[] | null, rollTb: number, mark: ChMark | null, hoffMoves = false) {
  const { g, W, H, dpr } = fitCanvas(c);
  drawGrid(g, W, H, dpr);
  if (xy) {
    if (!drawXy(g, W, H, s, frames, xy, dpr)) waiting(g, W, H, dpr);
    return;
  }

  if (persist) drawPersistence(g, W, H, s.ch.map((c) => c.on), persist);
  const time = drawTraces(g, W, H, s, frames, refs, math, zoom, interp, samples, dpr, hist, rollTb);
  drawMarkers(g, W, H, s, trigX(s, frames[0], zoom, hoffMoves), dpr);
  const mathY = math && yAt(H, math.scale, math.offsetDiv);
  if (mark && frames.length) focusedMark(g, W, H, mark, mark.ch === 2 ? mathY : yOf(H, s.ch[mark.ch]), time, dpr);
  if (mathY) marker(g, 0, clampY(mathY(0), H), colors().math, 'M', 'right', dpr);
  if (!frames.length) waiting(g, W, H, dpr);
  if (cursors !== 'OFF') drawCursors(g, W, H, cur, cursors, dpr);
}

// Each channel's persistence grid, colourized into its own small canvas only when the grid or the theme moved, then
// stretched over the plot (smoothed: 256 rows ≈ the ADC's levels on screen, finer would only stripe).
type Layer = { canvas: HTMLCanvasElement; img: ImageData; px: Uint32Array; key: string };
const layers = new WeakMap<Persistence, Layer[]>(); // per image: the ZOYI's and the VirtualBench's have their own

function layer(p: Persistence, c: number) {
  const ls = layers.get(p) ?? [];
  layers.set(p, ls);
  if (ls[c]) return ls[c];
  const canvas = document.createElement('canvas');
  canvas.width = PERSIST_COLS;
  canvas.height = PERSIST_ROWS;
  const img = new ImageData(PERSIST_COLS, PERSIST_ROWS);
  return (ls[c] = { canvas, img, px: new Uint32Array(img.data.buffer), key: '' });
}

// '#rrggbb' → 0xBBGGRR, ImageData's byte order read as a little-endian word.
const rgbWord = (hex: string) => { const n = parseInt(hex.slice(1, 7), 16); return ((n & 0xff) << 16) | (n & 0xff00) | (n >> 16); };

// shown: the channels on (their grids drawn, in their colours).
export function drawPersistence(g: CanvasRenderingContext2D, W: number, H: number, shown: readonly boolean[], p: Persistence) {
  for (const [c, on] of shown.entries()) {
    if (!on || !p.max[c]) continue;
    const l = layer(p, c), color = colors().ch[c], key = `${p.version} ${color}`;
    if (l.key !== key) {
      colourize(p.grids[c], p.max[c], rgbWord(color), l.px);
      l.canvas.getContext('2d')!.putImageData(l.img, 0, 0);
      l.key = key;
    }
    g.imageSmoothingEnabled = true;
    g.drawImage(l.canvas, 0, 0, W, H);
  }
}

// Bottom up: references (each on its channel's scale whether that channel is on or not), CH1/CH2, MATH.
// References keep trigger-relative time: on an untriggered trace they are placed by its pretrigger point (`samples`:
// the record's length, 0 unknown: unshifted).
// io.fetchChannel returns the 10-div screen window (or the whole record when it's shorter), or the zoom's.
function drawTraces(g: CanvasRenderingContext2D, W: number, H: number, s: State['scope'], frames: Frame[], refs: Refs, math: MathTrace | null, zoom: Zoom, interp: Interp, samples: number, dpr: number, hist: Frame[] | null, rollTb: number) {
  const f0 = frames[0], { t0, span } = timeWindow(s, f0, zoom, rollTb);
  const refT0 = t0 - (f0 && samples && !rolls(s, f0, rollTb) ? trigShift(f0, samples, s.trig.pos) : 0);
  if (f0 && !rolls(s, f0, rollTb)) heldGaps(g, W, H, f0, zoom, dpr);
  for (const r of refs) if (r && refFits(r, s.ch)) drawTrace(g, W, H, shownAs(r, s.reduction), yOf(H, s.ch[r.ch]), colors().ch[r.ch], 'ref', refT0, span, interp, dpr);
  const [shown, style, at] = hist ? [hist, 'old' as const, refT0] : [frames, 'live' as const, t0];
  for (const f of shown) drawTrace(g, W, H, shownAs(f, s.reduction), yOf(H, s.ch[f.ch]), colors().ch[f.ch], style, at, span, interp, dpr);
  if (math?.frame) drawTrace(g, W, H, math.frame, yAt(H, math.scale, math.offsetDiv), colors().math, 'live', at, span, interp, dpr);
  return { at, span }; // the time axis the shown traces were drawn on
}

function heldGaps(g: CanvasRenderingContext2D, W: number, H: number, f0: Frame, zoom: Zoom, dpr: number) {
  const gaps = zoom && f0.win ? { ...f0.win, first: 0, end: zoom.samples, start: zoom.start, len: zoom.len } : f0.win;
  if (gaps) recordGaps(g, W, H, gaps, dpr);
}

export function waiting(g: CanvasRenderingContext2D, W: number, H: number, dpr: number, text = t('Waiting for a frame…')) {
  g.fillStyle = colors().muted;
  g.font = `${13 * dpr}px "Geist Variable", sans-serif`;
  g.textAlign = 'center';
  g.fillText(text, W / 2, H / 2 - 12 * dpr);
  g.textAlign = 'start';
}

// The trigger marker's x as a fraction of the plot: TRIG:POS, or zoomed the trigger sample in the window (untriggered:
// at TRIG:POS of the record, as screenWindow places it); null outside the window.
// hoffMoves (a COMMANDS.md device): TIM:OFFS moves the trigger on the screen, not the screen in the record.
function trigX(s: State['scope'], f0: Frame | undefined, zoom: Zoom, hoffMoves: boolean) {
  if (!zoom || !f0?.win) return s.trig.pos / 100 - (hoffMoves ? s.hoff / (10 * s.tb) : 0);
  const w = f0.win, idx = Math.round((w.first * w.interval - f0.xorig) / w.interval);
  const x = ((idx > 0 ? idx : (s.trig.pos / 100) * zoom.samples) - zoom.start) / zoom.len;
  return x >= 0 && x <= 1 ? x : null;
}

// The screen outside the record (a stopped record viewed at a slower timebase), marked as on the device
// (ui/scope/record_edges.cpp): a faint tint, a dashed edge next to the record, the part's name where it fits.
// ponytail: no hatching (the device's diagonals on wide parts).
function recordGaps(g: CanvasRenderingContext2D, W: number, H: number, w: RecordWindow, dpr: number) {
  const x = (k: number) => Math.max(0, Math.min(W, ((k - w.start) / w.len) * W)), a = x(w.first), b = x(w.end);
  if (a <= 0 && b >= W) return;
  const c = colors(), parts: [number, number, string[]][] = b <= 0 || a >= W
    ? [[0, W, [t('OUTSIDE RECORD'), t('OUTSIDE')]]]
    : [[0, a, [t('START OF RECORD'), t('START')]], [b, W, [t('END OF RECORD'), t('END')]]];
  g.font = `${11 * dpr}px "Geist Mono Variable", monospace`;
  g.strokeStyle = c.muted;
  g.lineWidth = dpr;
  g.setLineDash([4 * dpr, 4 * dpr]);
  for (const edge of [a, b]) if (edge > 0 && edge < W) line(g, edge, 0, edge, H);
  g.setLineDash([]);
  for (const [x0, x1, names] of parts) {
    if (x1 - x0 < 1) continue;
    g.globalAlpha = 0.3;
    g.fillStyle = c.grid;
    g.fillRect(x0, 0, x1 - x0, H);
    g.globalAlpha = 1;
    const name = names.find((n) => g.measureText(n).width + 8 * dpr <= x1 - x0);
    g.fillStyle = c.muted;
    if (name) g.fillText(name, (x0 + x1 - g.measureText(name).width) / 2, H / 2 - 6 * dpr);
  }
}

// The grid drawn once per plot, size and theme, then copied: stroking it took about as long as a trace, every frame.
// Also the other scopes' (channelCanvas.ts, ChanXy.tsx, src/vb/views/vbCanvas.ts); `divisions` across.
type GridImage = { canvas: HTMLCanvasElement; key: string };
const grids = new WeakMap<HTMLCanvasElement, GridImage>(); // by the plot's canvas: two on a page don't take turns at one
function newGrid(plot: HTMLCanvasElement): GridImage {
  const grid = { canvas: document.createElement('canvas'), key: '' };
  grid.canvas.addEventListener('contextrestored', () => { grid.key = ''; }); // a GPU reset blanks it
  grids.set(plot, grid);
  return grid;
}
export function drawGrid(g: CanvasRenderingContext2D, W: number, H: number, dpr: number, divisions = 10) {
  if (!W || !H) return; // a canvas without a size throws as a source
  const grid = grids.get(g.canvas) ?? newGrid(g.canvas), key = [W, H, dpr, divisions, colors().grid, colors().axis].join();
  if (grid.key !== key) {
    grid.key = key;
    grid.canvas.width = W; // resizing clears it and resets the context
    grid.canvas.height = H;
    strokeLines(grid.canvas.getContext('2d')!, W, H, dpr, divisions);
  }
  g.drawImage(grid.canvas, 0, 0);
}

function strokeLines(g: CanvasRenderingContext2D, W: number, H: number, dpr: number, divisions: number) {
  const dx = W / divisions, dy = H / 8, ticks = divisions * 5;
  g.beginPath();
  for (let i = 1; i < divisions; i++) { g.moveTo(i * dx, 0); g.lineTo(i * dx, H); }
  for (let i = 1; i < 8; i++) { g.moveTo(0, i * dy); g.lineTo(W, i * dy); }
  strokeGrid(g, dpr);
  // Centre cross and its ticks: one path, one stroke.
  g.strokeStyle = colors().axis;
  g.beginPath();
  g.moveTo(W / 2, 0); g.lineTo(W / 2, H);
  g.moveTo(0, H / 2); g.lineTo(W, H / 2);
  for (let i = 0; i <= ticks; i++) { g.moveTo((i * W) / ticks, H / 2 - 3 * dpr); g.lineTo((i * W) / ticks, H / 2 + 3 * dpr); }
  for (let i = 0; i <= 40; i++) { g.moveTo(W / 2 - 3 * dpr, (i * H) / 40); g.lineTo(W / 2 + 3 * dpr, (i * H) / 40); }
  g.stroke();
}

// Volts → canvas Y on a channel's V/div and position. Unclamped: a line off the edge keeps its slope (the canvas
// clips); markers clamp it themselves.
const yAt = (H: number, vd: number, offsetDiv: number) => {
  const offs = offsetDiv * vd, dy = H / 8;
  return (v: number) => H / 2 - ((v + offs) / vd) * dy;
};
const yOf = (H: number, ch: Channel) => yAt(H, vdiv(ch), ch.offsetDiv);

// Joined in the chosen interpolation (the meter's default Sinc; its own choice has no SCPI to read) or min/max per
// pixel column (frame.ts joins). 'ref': a reference waveform, dimmed and dashed so it reads apart from the live trace of
// the same colour.
// 'old': a history frame, the live look but joined like a reference (it keeps its points, as a ref does).
export function drawTrace(g: CanvasRenderingContext2D, W: number, H: number, f: Frame, Y: (v: number) => number, color: string, style: 'live' | 'ref' | 'old', t0: number, span: number, interp: Interp, dpr: number) {
  const ref = style === 'ref';
  g.strokeStyle = ref ? color + '73' : color; // 45 %: dimmer than the live trace (owner bench 0.38.0)
  g.lineWidth = (ref ? 1 : 1.3) * dpr;
  g.setLineDash(ref ? [4 * dpr, 3 * dpr] : []);
  g.beginPath(); // the first lineTo on an empty path is a moveTo (canvas spec)
  // An off-scale MATH ratio (OFF_SCALE) runs to the edge, interpolated or not; other traces are drawn as they were.
  const Yj = f.off ? (v: number) => clampY(Y(v), H) : Y;
  if (joins(f, span, W, style !== 'live')) eachJoinedPoint(f, W, t0, span, interp, (x, v) => g.lineTo(x, Yj(v)));
  else eachColumn(f, W, t0, span, (x, mn, mx) => { g.lineTo(x, clampY(Y(mn), H)); g.lineTo(x, clampY(Y(mx), H)); });
  g.stroke();
  g.setLineDash([]);
}

// tag: 'T' on the level the trigger decides on (the Edge look); a band's other end is dotted, tagged H
// or L. Dots carry less ink than dashes, so that line is stronger to read alike (owner, bench 0.17.0).
function levelLine(g: CanvasRenderingContext2D, W: number, y: number, color: string, tag: 'T' | 'H' | 'L', dpr: number) {
  const decides = tag === 'T';
  g.strokeStyle = color + (decides ? colors().trigAlpha : 'cc');
  g.setLineDash(decides ? [6 * dpr, 6 * dpr] : [2 * dpr, 3 * dpr]);
  g.lineWidth = decides ? 1 : dpr;
  line(g, 0, y, W, y);
  g.setLineDash([]);
  marker(g, W, y, decides ? color : color + 'cc', tag, 'left', dpr);
}

function drawMarkers(g: CanvasRenderingContext2D, W: number, H: number, s: State['scope'], trig: number | null, dpr: number) {
  s.ch.forEach((ch, i) => {
    if (!ch.on) return;
    const Y = yOf(H, ch);
    const color = colors().ch[i];
    marker(g, 0, clampY(Y(0), H), color, String(i + 1), 'right', dpr);
    if (s.trig.src !== i + 1) return;
    const tg = s.trig;
    if (tg.type === 'VID') return; // a video trigger has no level here
    if (!isBand(tg.type)) return levelLine(g, W, clampY(Y(tg.level), H), color, 'T', dpr);
    const high = decidesHigh(tg);
    levelLine(g, W, clampY(Y(tg.lvHigh), H), color, high ? 'T' : 'H', dpr);
    levelLine(g, W, clampY(Y(tg.lvLow), H), color, high ? 'L' : 'T', dpr);
  });
  if (trig === null) return;
  const xTrig = trig * W;
  g.fillStyle = colors().amber;
  g.beginPath();
  g.moveTo(xTrig - 6 * dpr, 0); g.lineTo(xTrig + 6 * dpr, 0); g.lineTo(xTrig, 8 * dpr);
  g.fill();
}

export const clampY = (y: number, H: number) => clamp(y, -2, H + 2);

// The VirtualBench's and Tektronix scope's marks: each channel's 0 V tag on the left (Y: volts → canvas y), the
// trigger level on its source (`level`, null elsewhere: a dashed line tagged T), the trigger point's triangle on top
// when trigX (canvas x) is on screen.
export function channelMarks(g: CanvasRenderingContext2D, W: number, H: number, chans: { i: number; left?: number; Y: (v: number) => number; level: number | null; upper?: number }[], trigX: number, dpr: number) {
  const c = colors();
  for (const { i, Y, level, upper, left = 0 } of chans) {
    marker(g, left * dpr, clampY(Y(0), H), c.ch[i], String(i + 1), 'right', dpr);
    if (level === null) continue;
    levelMark(g, W, clampY(Y(level), H), c.ch[i], 'T', dpr);
    if (upper !== undefined) levelMark(g, W, clampY(Y(upper), H), c.ch[i], 'H', dpr);
  }
  if (trigX < 0 || trigX > W) return;
  g.fillStyle = c.amber;
  g.beginPath();
  g.moveTo(trigX - 6 * dpr, 0); g.lineTo(trigX + 6 * dpr, 0); g.lineTo(trigX, 8 * dpr);
  g.fill();
}

// A trigger level: a dashed line, its marker at the right edge.
function levelMark(g: CanvasRenderingContext2D, W: number, y: number, color: string, text: string, dpr: number) {
  g.strokeStyle = color + colors().trigAlpha;
  g.setLineDash([6 * dpr, 6 * dpr]);
  g.lineWidth = 1;
  line(g, 0, y, W, y);
  g.setLineDash([]);
  marker(g, W, y, color, text, 'left', dpr);
}

// The ZOYI's focused readout, in its trace's colour; Y null: MATH isn't shown.
function focusedMark(g: CanvasRenderingContext2D, W: number, H: number, m: ChMark, Y: ((v: number) => number) | null, time: { at: number; span: number }, dpr: number) {
  if (Y) drawMeasMarks(g, W, H, Y, m.ch === 2 ? colors().math : colors().ch[m.ch], m, time, dpr);
}

export function marker(g: CanvasRenderingContext2D, x: number, y: number, color: string, text: string, dir: 'left' | 'right', dpr: number) {
  const w = 16 * dpr, h = 14 * dpr;
  const x0 = dir === 'right' ? x : x - w;
  g.fillStyle = color;
  g.beginPath();
  if (dir === 'right') { g.moveTo(x0, y - h / 2); g.lineTo(x0 + w - 5 * dpr, y - h / 2); g.lineTo(x0 + w, y); g.lineTo(x0 + w - 5 * dpr, y + h / 2); g.lineTo(x0, y + h / 2); }
  else { g.moveTo(x0 + w, y - h / 2); g.lineTo(x0 + 5 * dpr, y - h / 2); g.lineTo(x0, y); g.lineTo(x0 + 5 * dpr, y + h / 2); g.lineTo(x0 + w, y + h / 2); }
  g.fill();
  g.fillStyle = colors().onChannel;
  g.font = `bold ${10 * dpr}px "Geist Mono Variable", monospace`;
  g.fillText(text, x0 + (dir === 'right' ? 3 : 7) * dpr, y + 3.5 * dpr);
}

// The A/B cursors' lines (views/cursors.ts) and their letters.
// labels: false draws the lines alone (the VirtualBench's logic lanes).
export function drawCursors(g: CanvasRenderingContext2D, W: number, H: number, cur: Cur, mode: CursorMode, dpr: number, labels = true) {
  g.strokeStyle = g.fillStyle = colors().accent;
  g.lineWidth = 1.5 * dpr;
  g.font = `${11 * dpr}px "Geist Mono Variable", monospace`;
  g.setLineDash([5 * dpr, 4 * dpr]);
  if (hasT(mode)) for (const p of [cur.a, cur.b]) line(g, p * W, 0, p * W, H);
  if (hasV(mode)) for (const p of [cur.ya, cur.yb]) line(g, 0, p * H, W, p * H);
  g.setLineDash([]);
  if (!labels) return;
  if (hasT(mode)) { g.fillText('A', cur.a * W + 4 * dpr, 30 * dpr); g.fillText('B', cur.b * W + 4 * dpr, 30 * dpr); }
  if (hasV(mode)) { g.fillText('a', 22 * dpr, cur.ya * H - 4 * dpr); g.fillText('b', 22 * dpr, cur.yb * H - 4 * dpr); }
}

// An overview bar's columns (the VirtualBench's deep memory, the Tektronix zoom): each one's minimum to maximum at x(j),
// `w` wide, through Y (volts → bar y); a NaN column (no points) is left empty.
export function barSpans(g: CanvasRenderingContext2D, H: number, lo: ArrayLike<number>, hi: ArrayLike<number>, x: (j: number) => number, w: number, Y: (v: number) => number, dpr: number) {
  for (let j = 0; j < lo.length; j++) {
    if (Number.isNaN(lo[j])) continue;
    const top = Math.max(0, Y(hi[j])), bottom = Math.min(H, Y(lo[j]));
    if (bottom >= 0 && top <= H) g.fillRect(x(j), top, w, Math.max(dpr, bottom - top));
  }
}

// An overview bar's trigger (at x0) and the plot's window (a to b) lit, the rest dimmed.
export function barWindow(g: CanvasRenderingContext2D, W: number, H: number, x0: number, a: number, b: number, dpr: number) {
  const col = colors();
  g.fillStyle = col.accent;
  g.fillRect(Math.round(x0) - dpr / 2, 0, dpr, H);
  g.fillStyle = `${col.plot}b0`;
  g.fillRect(0, 0, a, H);
  g.fillRect(b, 0, W - b, H);
  g.strokeStyle = col.accent;
  g.lineWidth = dpr;
  g.strokeRect(a + dpr / 2, dpr / 2, Math.max(dpr, b - a - dpr), H - dpr);
}
