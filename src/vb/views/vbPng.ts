// The VirtualBench scope as a PNG, as the ZOYI's (views/Scope.tsx savePng, views/plotPng.ts): the plot, the logic
// lanes and the spectrum as on screen, then the settings, each channel's frequency and Vpp, MATH, the lines, the
// references, history, persistence and cursors, the spectrum's readouts, and the notes for readings known to be off.
import { fmtVolt } from '../../format';
import { t } from '../../i18n';
import { shownRefs, xyTag } from '../../scopeAnalysis';
import { colors } from '../../theme';
import { plotShot, pngChannel, savePlotPng, type PngText } from '../../views/plotPng';
import { fftPngParts } from '../../views/ScopeFft';
import { persistLine } from '../../views/ScopePersist';
import * as vb from '../io';
import { DIG_LINES, dmmText, lineText } from '../model';
import { useVb, type VbState } from '../store';
import { vbFftCanvas, vbFftModel, vbFftNotes } from './VbFft';
import { chText } from './vbText';
import { vbMathLabel } from './VbMath';
import { phosphorText } from './VbPhosphor';
import { vbCursorCells, fmtSps, tdivText, trigText } from './vbText';

// The canvases the views mark (data-vb-png), in this order.
const MARKS = ['plot', 'lanes'] as const;

// words: with the spectrum's readouts; the picture-in-picture window has room for the plot's only.
export function vbShot(words: boolean) {
  const s = useVb.getState(), fft = s.fft && !s.xy ? vbFftCanvas.current : null;
  const canvases = MARKS.flatMap((k) => [...document.querySelectorAll<HTMLCanvasElement>(`canvas[data-vb-png="${k}"]`)]);
  if (fft) canvases.push(fft);
  return plotShot(canvases, (add) => pngLines(add, s, words && fft !== null));
}
export const saveVbPng = () => savePlotPng(vbShot(true), `virtualbench-scope-${Date.now()}.png`);

function pngLines(add: PngText, s: VbState, withFft: boolean) {
  const c = colors(), notes: string[] = [], { meas, math, refs, persist, history } = vb.scopeData;
  const tag = (src: number) => { const k = s.xy ? xyTag(src, s.xyAxes) : ''; return k && `${k} `; };
  add([tdivText(s.scope.tdiv, s.zoom), ...(s.timing ? [fmtSps(s.timing.rate), t('{n} pts', { n: s.timing.points.toLocaleString('en') })] : []),
    t('trigger {trig}', { trig: trigText(s.scope.trig, s.units) })], ' · ', c.muted);
  s.scope.ch.forEach((ch, i) => { if (ch.on) notes.push(...pngChannel(add, i, `${tag(i)}${chText(i, ch, s.units[i])}`, meas.get(i), s.units[i])); });
  if (math) add([`${tag(vb.MATH_KEY)}${vbMathLabel(s)}`], ' ', c.math);
  const lines = Array.from({ length: DIG_LINES }, (_, k) => k).filter((k) => s.scope.dig.on[k]);
  if (lines.length) add([...lines.map((k) => lineText(s.lineNames, k)), t('threshold {v}', { v: fmtVolt(s.scope.dig.threshold) })], ' ', c.dig);
  const dmm = dmmText(s);
  if (dmm) add(['DMM', dmm], ' ', c.accent);
  if (!s.xy) shownRefs(refs, s.units).forEach((r, i) => r && add([t("R{n} (dashed): reference on CH{n}'s scale", { n: i + 1 })], ' ', c.ch[i]));
  if (s.scopeBack) add([t('history −{back} / {n}: an earlier capture, readouts from it', { back: s.scopeBack, n: history.length })], ' ', c.accent);
  const ph = phosphorText();
  if (ph) add([ph], ' ', c.muted);
  const p = s.xy || s.zoom ? null : persistLine(s.persist, persist.records);
  if (p) add([p], ' ', c.muted);
  const cells = s.xy ? [] : vbCursorCells(s.cursors, s.cur, s.scope, s.zoom, s.units);
  if (cells.length) add(['CUR', ...cells.map((x) => `${x.l} ${x.v}`)], '   ', c.accent);
  if (withFft) {
    const m = vbFftModel(), fft = fftPngParts(m, vbFftNotes(m));
    add(fft.caption, ' · ', c.fft);
    add(fft.cells, '   ', c.fft);
    notes.push(...fft.notes);
  }
  for (const note of notes) add(note.split(' '), ' ', c.amber);
}
