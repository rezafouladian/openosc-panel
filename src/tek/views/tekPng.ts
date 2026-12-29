// The Tektronix scope as a PNG, as the VirtualBench's (vb/views/vbPng.ts): the plot, the logic and bus lanes and the
// spectrum as on screen, then the settings, each channel's frequency and Vpp, MATH, the lines, the references, history,
// persistence and cursors, the spectrum's readouts, and the notes for readings known to be off.
import { fmtVolt } from '../../format';
import { t } from '../../i18n';
import { MATH_KEY, shownRefs, xyTag } from '../../scopeAnalysis';
import { colors } from '../../theme';
import { plotShot, pngChannel, savePlotPng, type PngText } from '../../views/plotPng';
import { fftPngParts } from '../../views/ScopeFft';
import { persistLine } from '../../views/ScopePersist';
import { scopeData } from '../io';
import { drawnLines } from '../lines';
import { lineName, viewWindow } from '../model';
import { useTek, type TekState } from '../store';
import { tekDecode } from './TekDecode';
import { dvmText } from './TekDvm';
import { tekFft } from './TekFft';
import { tekMathLabel } from './TekMath';
import { chLabel, cursorCells, timeText, trigText } from './tekText';

// The canvases the views mark (data-tek-png), in this order.
const MARKS = ['plot', 'lanes'] as const;

// words: with the spectrum's readouts; the picture-in-picture window has room for the plot's only.
export function tekShot(words: boolean) {
  const s = useTek.getState(), fft = s.fft && !s.xy ? tekFft.canvas.current : null;
  const canvases = MARKS.flatMap((k) => [...document.querySelectorAll<HTMLCanvasElement>(`canvas[data-tek-png="${k}"]`)]);
  if (tekDecode.canvas.current) canvases.push(tekDecode.canvas.current);
  if (fft) canvases.push(fft);
  return plotShot(canvases, (add) => {
    const notes = [...sources(add, s), ...view(add, s), ...(words && fft ? spectrum(add) : [])];
    for (const note of notes) add(note.split(' '), ' ', colors().amber);
  });
}
export const saveTekPng = () => savePlotPng(tekShot(true), `tektronix-scope-${Date.now()}.png`);

// Each part writes its lines and returns its notes.
function sources(add: PngText, s: TekState) {
  const c = colors(), { meas, math, traces, record } = scopeData;
  const tag = (src: number) => { const k = s.xy ? xyTag(src, s.xyAxes) : ''; return k && `${k} `; };
  add([s.info?.model ?? '', timeText(s.scope, traces[0]?.frame.xinc, record), t('trigger {trig}', { trig: trigText(s.scope.trig, s.scope.dig, s.scope.busTrig, s.units) })].filter(Boolean), ' · ', c.muted);
  const notes = s.scope.ch.flatMap((ch, i) => (ch.on ? pngChannel(add, i, `${tag(i)}${chLabel(i, ch, s.info?.bandwidth ?? 1e9, s.units[i])}`, meas.get(i), s.units[i]) : []));
  if (math) add([`${tag(MATH_KEY)}${tekMathLabel(s)}`], ' ', c.math);
  const dig = s.scope.dig, lines = drawnLines(s);
  if (lines.length) add([...lines.map((k) => lineName(dig, k)), t('threshold {v}', { v: [...new Set(dig.thr.map((v) => fmtVolt(v)))].join(' / ') })], ' ', c.dig);
  const dvm = dvmText(s);
  if (dvm) add(['DVM', dvm], ' ', c.ch[s.dvm.src]);
  return notes;
}

function view(add: PngText, s: TekState): string[] {
  const c = colors(), { refs, history, persist, record } = scopeData;
  if (s.back) add([t('history −{back} / {n}: an earlier capture, readouts from it', { back: s.back, n: history.length })], ' ', c.accent);
  if (s.xy) return [];
  shownRefs(refs, s.units).forEach((r, i) => r && add([t("R{n} (dashed): reference on CH{n}'s scale", { n: i + 1 })], ' ', c.ch[i]));
  const p = persistLine(s.persist, persist.records);
  if (p) add([p], ' ', c.muted);
  const cells = cursorCells(s.cursors, s.cur, s.scope, viewWindow(s.scope, record), s.units);
  if (cells.length) add(['CUR', ...cells.map((x) => `${x.l} ${x.v}`)], '   ', c.accent);
  return [];
}

function spectrum(add: PngText) {
  const c = colors(), m = tekFft.model(), fft = fftPngParts(m, tekFft.notes(m));
  add(fft.caption, ' · ', c.fft);
  add(fft.cells, '   ', c.fft);
  return fft.notes;
}
