import { Activity } from 'lucide-react';
import { useEffect, useRef, type PointerEvent, type RefObject } from 'react';
import { vdiv, perDivText, probeText } from '../device';
import { timebaseSteps, useDevice, xyOff, curveOff } from './screens';
import { ADC_PER_DIV, meanNear, xyAxis, xyPair, xyRatio, xySource, type Frame, type MathSet, type XyAxisData, type XySrc } from '../frame';
import { fmtStable } from '../format';
import { mathBlocker, mathShown, useDev, type CursorMode, type State, type XyStyle, mathPerR } from '../store';
import { colors } from '../theme';
import * as io from '../io';
import { Btn, Seg, SegOrSelect } from '../ui';
import { mathLabel } from './ScopeMath';
import { N_, t } from '../i18n';

const STYLES: { id: XyStyle; label: string; title: string }[] = [
  { id: 'dots', label: N_('Dots'), title: N_('Each sample alone: no line across the jumps between strokes') },
  { id: 'lines', label: N_('Lines'), title: N_('Consecutive samples joined') },
];

// The trace style: dots or lines (the VirtualBench's X-Y too).
export function XyStylePick({ value, onChange }: { value: XyStyle; onChange: (s: XyStyle) => void }) {
  return <Seg size="xs" value={value} options={STYLES.map((o) => ({ ...o, label: t(o.label), title: t(o.title) }))} onChange={onChange} />;
}

// Y-T | XY, and in XY the trace style. Entering XY does what the meter's own X-Y does (trace_move.cpp
// XyMode::enter): Auto sweep, timebase at most 100 ms/div.
export function XyControls() {
  const s = useDev((st) => st.scope);
  const xy = useDev((st) => st.xy);
  const style = useDev((st) => st.xyStyle);
  const dev = useDevice(), why = xyOff(dev, s.ch), noTrace = curveOff(dev, s.ch);
  const choose = (on: boolean) => {
    const { set, patch } = useDev.getState();
    if (on) patch('scope', { sweep: 'AUTO', tb: Math.min(s.tb, timebaseSteps(dev, true).at(-1)!) });
    set({ xy: on });
  };
  return (
    <>
      <Seg size="xs" value={xy ? 'XY' : 'YT'} onChange={(m) => choose(m === 'XY')} options={[
        { id: 'YT', label: 'Y-T', title: t('Voltage over time') },
        { id: 'XY', label: 'XY', title: why ?? t('CH2 (Y) against CH1 (X)'), disabled: !!why && !xy },
      ]} />
      {xy && <>
        <AxisPicker axis="x" />
        <AxisPicker axis="y" />
        <XyStylePick value={style} onChange={(xyStyle) => useDev.getState().set({ xyStyle })} />
        {dev.gen && <Btn onClick={() => void io.curveTrace()} disabled={!!noTrace} title={noTrace ?? t(TRACE_HINT)}><Activity size={13} /> <span className="@max-6xl/bar:sr-only">{t('Curve trace')}</span></Btn>}
      </>}
    </>
  );
}

const TRACE_HINT = N_('Curve trace: X = CH2, Y = (CH1 − CH2) ÷ R, generator triangle at 20 Hz. The output stays on or off as it was.');

export type XyPointer = { x: number; y: number } | null;

// The readout pointer (fractions of the canvas): a mouse hovers; a touch or pen sets it on a tap (down and up within
// 10 px) and keeps it until the next tap, so a swipe still scrolls the page. handle: false outside X-Y.
export function useXyPointer(xy: boolean) {
  const at = useRef<XyPointer>(null), line = useRef<HTMLParagraphElement>(null), tap = useRef<{ x: number; y: number } | null>(null);
  const handle = (e: PointerEvent<HTMLCanvasElement>) => {
    if (!xy) return false;
    const r = e.currentTarget.getBoundingClientRect(), p = { x: (e.clientX - r.left) / r.width, y: (e.clientY - r.top) / r.height };
    if (e.pointerType === 'mouse') { if (e.type === 'pointermove') at.current = p; return true; }
    if (e.type === 'pointerdown') tap.current = { x: e.clientX, y: e.clientY };
    if (e.type === 'pointerup' && tap.current && Math.hypot(e.clientX - tap.current.x, e.clientY - tap.current.y) < 10) at.current = p;
    return true;
  };
  const leave = (e: PointerEvent<HTMLCanvasElement>) => { if (e.pointerType === 'mouse') at.current = null; };
  return { at, line, handle, leave };
}

// Under the X-Y plot: the readout line (text written by the draw loop) and the curve tracer note.
export function XyBelow({ line }: { line: RefObject<HTMLParagraphElement | null> }) {
  const xy = useDev((st) => st.xy);
  if (!xy) return null;
  return (
    <>
      <p ref={line} className="min-h-4 font-mono text-[11px] text-muted" aria-live="off" />
      <CurveTraceNote />
    </>
  );
}

// While an axis is MATH ÷ R: the curve tracer's wiring and what limits it.
function CurveTraceNote() {
  const on = useDev((st) => mathPerR(st) && mathShown(st) && (st.xyAxes.x === 'MATH' || st.xyAxes.y === 'MATH'));
  const gen = useDevice().gen;
  const out = useDev((st) => st.gen.out); // as last read (Curve trace reads it); the meter's keys can change it unseen
  if (!on || !gen) return null; // the curve tracer's wiring and generator notes
  return (
    <div className="space-y-0.5 text-[11px] text-muted">
      {!out && (
        <p className="flex flex-wrap items-center gap-2 text-amber">
          {t('Generator output is off: its terminal carries a 1 kHz square, not the sweep.')}
          <Btn tone="amber" onClick={() => useDev.getState().patch('gen', { out: true })}>{t('Output on')}</Btn>
        </p>
      )}
      <p>{t("Wiring: generator → CH1 → R → CH2 → part → ground. X = CH2 (the part's voltage), Y = (CH1 − CH2) ÷ R (its current).")}</p>
      <p>{t("The generator alone sweeps {range}: blue and white LEDs or bipolar sweeps need an amplifier before R. Pick R near the part's resistance.", { range: gen.dacTopV ? t('about 0–{v} V', { v: gen.dacTopV }) : t('0 to its amplitude') })}</p>
      <p>{t("One ground for CH1, CH2 and the generator; mind the input rating with an amplifier. Current without a part: run Scope Zero and DC Gain on the meter.")}</p>
    </div>
  );
}

// X or Y: CH1, CH2 or MATH. MATH only while it is on and available (the MATH control's reason otherwise).
function AxisPicker({ axis }: { axis: 'x' | 'y' }) {
  const axes = useDev((st) => st.xyAxes);
  const why = useDev((st) => (st.math.op === 'OFF' ? t('Turn MATH on to plot it') : mathBlocker(st)));
  const name = axis.toUpperCase();
  return (
    <SegOrSelect label={t('{axis} source', { axis: name })} value={axes[axis]} onChange={(src) => useDev.getState().set({ xyAxes: { ...axes, [axis]: src } })} options={[
      { id: 'CH1', label: `${name} CH1`, title: t('CH1 on {axis}', { axis: name }) },
      { id: 'CH2', label: `${name} CH2`, title: t('CH2 on {axis}', { axis: name }) },
      { id: 'MATH', label: `${name} M`, title: why ?? t('MATH on {axis}', { axis: name }), disabled: !!why },
    ]} />
  );
}

// What the scope view shows. X-Y has no time axis: cursors and FFT keep their Y-T settings but are
// neither shown nor read (io/scope.ts skips the FFT reads under `xy` too).
export function useShown() {
  const xy = useDev((st) => st.xy);
  const cursors = useDev((st): CursorMode => (st.xy ? 'OFF' : st.cursors));
  const fft = useDev((st) => st.fft && !st.xy);
  return { xy, cursors, fft };
}

// Back to Y-T when a channel goes off (panel click or the meter's keys), as the meter does. An axis on MATH goes
// back to its channel (X CH1, Y CH2) when MATH turns off or stops being available.
export function useXyGuard() {
  const xy = useDev((st) => st.xy);
  const both = useDev((st) => st.scope.ch[0].on && st.scope.ch[1].on);
  const math = useDev(mathShown), axes = useDev((st) => st.xyAxes);
  useEffect(() => { if (xy && !both) useDev.getState().set({ xy: false }); }, [xy, both]);
  useEffect(() => {
    if (!math && (axes.x === 'MATH' || axes.y === 'MATH')) useDev.getState().set({ xyAxes: { x: axes.x === 'MATH' ? 'CH1' : axes.x, y: axes.y === 'MATH' ? 'CH2' : axes.y } });
  }, [math, axes]);
}

// "X " / "Y " for a source on that axis (both: "XY "), else "".
const tagOf = (src: XySrc, a: State['xyAxes']) => (a.x === src ? 'X' : '') + (a.y === src ? 'Y' : '');
// The scale labels in X-Y: each channel with its axis tag, and MATH while it is on an axis.
export function xyLabels(st: Pick<State, 'scope' | 'xyAxes' | 'math' | 'mathR' | 'mathIn' | 'mathPts' | 'mathAc'>, math: boolean): { text: string; ch: 0 | 1 | 'math' }[] {
  const out: { text: string; ch: 0 | 1 | 'math' }[] = st.scope.ch.flatMap((c, i) => c.on
    ? [{ text: `${tagOf(i ? 'CH2' : 'CH1', st.xyAxes)} CH${i + 1} ${perDivText(c)} ${c.coup} ${probeText(c.probe, c.unit)}`.trim(), ch: i as 0 | 1 }] : []);
  const t = tagOf('MATH', st.xyAxes);
  return math && t ? [...out, { text: `${t} ${mathLabel(st, 'MATH')}`, ch: 'math' }] : out;
}

// The last pair drawn: a frame that fails xyPair keeps the previous picture; a new loop (no frames) drops it.
let held: [Frame, Frame] | null = null;

// What drawXy needs beyond the scope settings; math: null while MATH isn't shown. pointer: the hover or the last tap,
// as fractions of the canvas, null when none.
type XyMath = MathSet & { scale: number; offsetDiv: number; unit: string };
export type XyView = { style: XyStyle; axes: State['xyAxes']; math: XyMath | null; pointer: { x: number; y: number } | null };

const HIT_PX = 12; // how near (CSS px) the pointer must be to a point for the readout
// The readout under the plot: the point nearest the pointer, written by the draw (no React state per frame).
let readout = '';
export const xyReadout = () => readout;
const HINT = 'Hover or tap the curve for its value there (a sample and its neighbours, averaged).';

const unitOf = (src: XySrc, m: XyMath | null, ch: State['scope']['ch']) => (src === 'MATH' && m ? m.unit : ch[src === 'CH2' ? 1 : 0].unit);
const valText = (v: number, unit: string) => (unit.endsWith('²') ? `${+v.toPrecision(4)} ${unit}` : fmtStable(v, unit, 4).text);

function pointText(vx: number, vy: number, n: number, ux: string, uy: string, floor: number) {
  const ratio = ux === 'V' && uy === 'A' ? xyRatio(vx, vy, floor) : ux === 'A' && uy === 'V' ? xyRatio(vy, vx, floor) : null;
  return [`X ${valText(vx, ux)}`, `Y ${valText(vy, uy)}`, ...(ratio === null ? [] : [fmtStable(ratio, 'Ω', 4).text]), `mean of ${n}`].join(' · ');
}

type Ax = { at: number; perV: number };

// How to plot two axes: style, the readout's pointer, the axes' units (V, A, V², W), the current under which V ÷ A
// isn't shown (one ADC step), the colour.
type XyLook = { style: XyStyle; pointer: XyPointer; ux: string; uy: string; floor: number; color: string };

// The curve's value at the pointer (meanNear): ringed, and into the readout.
function drawHit(g: CanvasRenderingContext2D, W: number, H: number, pts: { vx: Float32Array; vy: Float32Array; ax: Ax; ay: Ax }, look: XyLook, dpr: number) {
  const { vx, vy, ax, ay } = pts, p = look.pointer, m = p && meanNear(vx, vy, ax, ay, H, p.x * W, p.y * H, HIT_PX * dpr);
  if (!m) return;
  readout = pointText(m.x, m.y, m.n, look.ux, look.uy, look.floor);
  g.beginPath();
  g.arc(ax.at + m.x * ax.perV, H - (ay.at + m.y * ay.perV), 5 * dpr, 0, 2 * Math.PI);
  g.strokeStyle = colors().accent; g.lineWidth = 1.5 * dpr; g.stroke();
}

// One ADC step of the current on axis `src`: a current channel's own, else that of the channels MATH took it from (÷ R).
function ampStep(src: XySrc, scales: number[], r: number) {
  if (src === 'MATH') return Math.max(...scales) / ADC_PER_DIV / r;
  return scales[src === 'CH2' ? 1 : 0] / ADC_PER_DIV;
}

export function drawXy(g: CanvasRenderingContext2D, W: number, H: number, s: State['scope'], frames: Frame[], view: XyView, dpr: number) {
  if (!frames.length) held = null;
  held = xyPair(frames) ?? held;
  readout = HINT;
  if (!held) return false;
  const ch = s.ch.map((c) => ({ scale: vdiv(c), offsetDiv: c.offsetDiv })), r = view.math?.r ?? 1;
  const X = xySource(held, view.axes.x, ch, view.math), Y = xySource(held, view.axes.y, ch, view.math);
  if (!X || !Y) return false;
  const ux = unitOf(view.axes.x, view.math, s.ch), uy = unitOf(view.axes.y, view.math, s.ch);
  const floor = ampStep(ux === 'A' ? view.axes.x : view.axes.y, ch.map((x) => x.scale), r);
  plotXy(g, W, H, X, Y, { style: view.style, pointer: view.pointer, ux, uy, floor, color: colors().ch[0] }, dpr);
  return true;
}

// Y against X, sample by sample (the axes from one acquisition), the point at the pointer and the XY tag.
export function plotXy(g: CanvasRenderingContext2D, W: number, H: number, X: XyAxisData, Y: XyAxisData, look: XyLook, dpr: number) {
  readout = HINT;
  const vx = X.v, vy = Y.v, style = look.style;
  const ax = xyAxis(X.scale, X.offsetDiv, W, 10), ay = xyAxis(Y.scale, Y.offsetDiv, H, 8);
  const dot = 1.6 * dpr;
  g.beginPath();
  for (let i = 0; i < Math.min(vx.length, vy.length); i++) {
    const x = ax.at + vx[i] * ax.perV, y = H - (ay.at + vy[i] * ay.perV);
    if (style === 'dots') g.rect(x - dot / 2, y - dot / 2, dot, dot);
    else if (i) g.lineTo(x, y);
    else g.moveTo(x, y);
  }
  const c = colors();
  if (style === 'dots') { g.fillStyle = look.color; g.fill(); }
  else { g.strokeStyle = look.color; g.lineWidth = 1.3 * dpr; g.stroke(); }
  drawHit(g, W, H, { vx, vy, ax, ay }, look, dpr);
  g.fillStyle = c.muted;
  g.font = `bold ${11 * dpr}px "Geist Mono Variable", monospace`;
  g.textAlign = 'right';
  g.fillText('XY', W - 8 * dpr, H - 8 * dpr);
  g.textAlign = 'start';
}
