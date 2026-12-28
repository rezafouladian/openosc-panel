import { useLayoutEffect } from 'react';
import { errText, fail } from '../io/core';
import { t } from '../i18n';
import { set, useDev } from '../store';
import { colors } from '../theme';
import { wrap, type PngRow } from './png';
import { linkBusy } from './screens';

const WIDTH = 960, HEIGHT = 720, PAD = 20, HEAD = 64, ROW = 36, FULL_SIZE_ROWS = 6;
const REPAINT_MS = 100, STALE_MS = 3000, STALE_ALPHA = 0.4;

type Pen = CanvasRenderingContext2D;
type Area = { y: number; h: number };
export type Tag = { text: string; tone: 'muted' | 'accent' | 'amber' | 'danger' | 'success' };
type Picture = {
  title: string; tags: Tag[]; data: unknown; frozen: boolean;
  plots?: HTMLCanvasElement[]; reading?: { text: string; unit: string; tone: Tag['tone'] }; alerts?: Tag[];
  rows: PngRow[];
};

let shown: (() => Picture) | null = null;
let seen: { data: unknown; at: number } = { data: undefined, at: 0 };

export function showPicture(picture: () => Picture) {
  shown = picture;
  return () => { if (shown === picture) shown = null; };
}
export const usePicture = (picture: () => Picture) => useLayoutEffect(() => showPicture(picture));

const font = (size: number, weight = 500) => `${weight} ${size}px "Geist Mono Variable", ui-monospace, monospace`;

function write(g: Pen, text: string, x: number, y: number, color: string, align: CanvasTextAlign = 'left', width?: number) {
  g.fillStyle = color;
  g.textAlign = align;
  g.fillText(text, x, y, width);
}

function fitBold(g: Pen, text: string, size: number, width: number) {
  g.font = font(size, 700);
  g.font = font(Math.min(size, (size * width) / g.measureText(text).width), 700);
}

function drawHead(g: Pen, title: string, tags: Tag[]) {
  let right = WIDTH - PAD;
  g.font = font(26, 600);
  for (const { text, tone } of tags.toReversed()) {
    const color = colors()[tone], w = g.measureText(text).width + 24;
    g.strokeStyle = color;
    g.lineWidth = 2;
    g.strokeRect(right - w, 12, w, 40);
    write(g, text, right - w / 2, 41, color, 'center');
    right -= w + 12;
  }
  write(g, title, PAD, 41, colors().fg, 'left', right - PAD);
}

function drawRows(g: Pen, rows: PngRow[]): number {
  g.font = font(26);
  const lines = rows.flatMap(({ parts, sep, color }) => wrap(g, parts, sep, WIDTH - 2 * PAD).map((text) => ({ text, color })));
  const scale = Math.min(1, FULL_SIZE_ROWS / lines.length), top = HEIGHT - PAD / 2 - lines.length * ROW * scale;
  g.font = font(26 * scale);
  lines.forEach(({ text, color }, i) => write(g, text, PAD, top + ROW * scale * (i + 0.75), color, 'left', WIDTH - 2 * PAD));
  return top;
}

function drawPlots(g: Pen, plots: HTMLCanvasElement[], { y, h }: Area) {
  const width = Math.max(...plots.map((c) => c.width)), height = plots.reduce((sum, c) => sum + c.height, 0);
  const scale = Math.min(WIDTH / width, h / height);
  let top = y + (h - height * scale) / 2;
  g.imageSmoothingQuality = 'high';
  for (const c of plots) {
    g.drawImage(c, (WIDTH - c.width * scale) / 2, top, c.width * scale, c.height * scale);
    top += c.height * scale;
  }
}

function drawReading(g: Pen, { text, unit }: { text: string; unit: string }, color: string, { y, h }: Area) {
  const middle = y + h / 2 + 70;
  g.font = font(72, 600);
  const unitWidth = unit ? g.measureText(unit).width + 28 : 0;
  fitBold(g, text, 220, WIDTH - 2 * PAD - unitWidth);
  const left = (WIDTH - g.measureText(text).width - unitWidth) / 2, end = left + g.measureText(text).width;
  write(g, text, left, middle, color);
  g.font = font(72, 600);
  write(g, unit, end + 28, middle, colors().muted);
}

function drawAlerts(g: Pen, alerts: Tag[], bottom: number): number {
  return alerts.reduceRight((below, { text, tone }) => {
    const color = colors()[tone], top = below - 72;
    g.fillStyle = color;
    g.fillRect(PAD, top, WIDTH - 2 * PAD, 60);
    fitBold(g, text, 32, WIDTH - 4 * PAD);
    write(g, text, WIDTH / 2, top + 41, colors().onChannel, 'center');
    return top;
  }, bottom);
}

function drawMessage(g: Pen, text: string) {
  const { amber } = colors();
  g.strokeStyle = amber;
  g.lineWidth = 6;
  g.strokeRect(PAD, PAD, WIDTH - 2 * PAD, HEIGHT - 2 * PAD);
  fitBold(g, text, 44, WIDTH - 6 * PAD);
  write(g, text, WIDTH / 2, HEIGHT / 2 + 14, amber, 'center');
}

function dimmed<T>(g: Pen, dim: boolean, draw: () => T): T {
  g.globalAlpha = dim ? STALE_ALPHA : 1;
  const result = draw();
  g.globalAlpha = 1;
  return result;
}

function staleTag(p: Picture): Tag | null {
  if (p.frozen || p.data !== seen.data) seen = { data: p.data, at: performance.now() };
  const age = performance.now() - seen.at;
  return !p.frozen && age > STALE_MS ? { text: t('No new data for {n} s', { n: Math.floor(age / 1000) }), tone: 'amber' } : null;
}

export function paint(g: Pen) {
  const s = useDev.getState();
  g.fillStyle = colors().plot;
  g.fillRect(0, 0, WIDTH, HEIGHT);
  if (s.link !== 'connected') return drawMessage(g, linkBusy(s) ?? t('Not connected'));
  if (!shown) return drawMessage(g, t('No picture-in-picture for this view yet'));
  const p = shown(), stale = staleTag(p);
  drawHead(g, p.title, stale ? [...p.tags.filter(({ tone }) => tone !== 'success'), stale] : p.tags);
  const top = dimmed(g, stale !== null, () => drawRows(g, p.rows));
  const bottom = drawAlerts(g, p.alerts ?? [], top), area = { y: HEAD, h: bottom - HEAD - PAD / 2 };
  const plots = p.plots?.filter((c) => c.width > 0 && c.height > 0) ?? [];
  if (plots.length) dimmed(g, stale !== null, () => drawPlots(g, plots, area));
  if (p.reading) drawReading(g, p.reading, colors()[stale ? 'muted' : p.reading.tone], area);
}

export const pipOffered = () => typeof document !== 'undefined' && document.pictureInPictureEnabled === true && /Chrom(e|ium)\//.test(navigator.userAgent);

async function open() {
  const canvas = document.createElement('canvas'), video = document.createElement('video');
  canvas.width = WIDTH;
  canvas.height = HEIGHT;
  const g = canvas.getContext('2d')!, stream = canvas.captureStream();
  const repaint = setInterval(() => paint(g), REPAINT_MS);
  const close = () => {
    clearInterval(repaint);
    stream.getTracks().forEach((track) => track.stop());
    set({ pip: false });
  };
  try {
    seen = { data: undefined, at: 0 };
    paint(g);
    video.muted = true;
    video.srcObject = stream;
    await video.play();
    video.addEventListener('pause', () => void video.play().catch(() => {}));
    video.addEventListener('leavepictureinpicture', close);
    await video.requestPictureInPicture();
    set({ pip: true });
  } catch (e) {
    close();
    fail(errText(e));
  }
}

export const togglePip = () => (document.pictureInPictureElement ? document.exitPictureInPicture() : open());
