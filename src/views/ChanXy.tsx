// X-Y on the four-channel scopes (VirtualBench, Tektronix, Siglent): any of CH1–CH4 or MATH on each axis, drawn by the
// ZOYI's plot (ScopeXy.tsx plotXy) from the traces held. View-only: nothing goes to the scope.
import type { Unit } from '../device';
import { chMathUnit, chPerR, type ChMath, type Frame } from '../frame';
import { t } from '../i18n';
import { MATH_KEY, xyAxisOf, xySourceName, type XyState } from '../scopeAnalysis';
import { colors } from '../theme';
import { fitCanvas, Seg, SegOrSelect } from '../ui';
import type { PlotChannel } from './channelText';
import { drawGrid, waiting } from './scopeCanvas';
import { plotXy, XyStylePick, type XyPointer } from './ScopeXy';

type Set = (p: Partial<XyState>) => void;
type Sources = { ch: readonly { on: boolean }[]; mathOn: boolean };

function AxisPicker({ axis, axes, ch, mathOn, set }: Sources & { axis: 'x' | 'y'; axes: XyState['xyAxes']; set: Set }) {
  const name = axis.toUpperCase();
  const options = [
    ...ch.map((c, i) => ({ id: i, label: `${name} CH${i + 1}`, title: c.on ? t('{src} on {axis}', { src: `CH${i + 1}`, axis: name }) : t('Turn CH{n} on to plot it', { n: i + 1 }), disabled: !c.on })),
    { id: MATH_KEY, label: `${name} M`, title: mathOn ? t('MATH on {axis}', { axis: name }) : t('Turn MATH on to plot it'), disabled: !mathOn },
  ];
  return <SegOrSelect label={t('{axis} source', { axis: name })} value={axes[axis]} options={options} onChange={(src) => set({ xyAxes: { ...axes, [axis]: src } })} />;
}

// Y-T | XY; in XY the axes and the trace style. apart: the scope's channels are read an acquisition each, so while it
// runs X-Y holds for a signal that repeats.
export function ChanXyControls({ s: { xy, xyStyle, xyAxes }, set, apart, ...sources }: Sources & { s: XyState; set: Set; apart?: boolean }) {
  const title = t('{y} (Y) against {x} (X)', { y: xySourceName(xyAxes.y), x: xySourceName(xyAxes.x) });
  return (
    <>
      <Seg size="xs" value={xy ? 'XY' : 'YT'} onChange={(m) => set({ xy: m === 'XY' })} options={[
        { id: 'YT', label: 'Y-T', title: t('Voltage over time') },
        { id: 'XY', label: 'XY', title: apart ? `${title}. ${t('While running, each channel is its own acquisition: use a stable triggered signal, or stop the scope.')}` : title },
      ]} />
      {xy && <>
        <AxisPicker axis="x" axes={xyAxes} set={set} {...sources} />
        <AxisPicker axis="y" axes={xyAxes} set={set} {...sources} />
        <XyStylePick value={xyStyle} onChange={(style) => set({ xyStyle: style })} />
      </>}
    </>
  );
}

type Data = { traces: readonly { ch: number; frame: Frame }[]; math: Frame | null };
type View = Pick<XyState, 'xyAxes' | 'xyStyle'> & { math: ChMath; mathR: number; units: readonly Unit[] };

// In the colour of the Y source; false when there is nothing to plot. win: the time whose samples it plots (without it,
// every one). V ÷ A at a point (MATH ÷ R on an axis) needs one ADC step of current.
export function drawChanXy(c: HTMLCanvasElement, ch: readonly PlotChannel[], data: Data, st: View, pointer: XyPointer, win?: { t0: number; span: number }) {
  const { g, W, H, dpr } = fitCanvas(c);
  drawGrid(g, W, H, dpr);
  const { x, y } = st.xyAxes, axis = (src: number) => xyAxisOf(src, ch, data, st.math, win), X = axis(x), Y = axis(y);
  if (!X || !Y) {
    const off = [...new Set([x, y])].filter((k) => !axis(k));
    waiting(g, W, H, dpr, t('X-Y needs {src} on', { src: off.map(xySourceName).join(' and ') }));
    return false;
  }
  const unit = (k: number) => (k === MATH_KEY ? chMathUnit(st.math, st.units) : st.units[k]);
  // The step of the channel that is the current, else (MATH over a resistor) of the coarsest, through that resistor.
  const amps = [x, y].find((k) => k !== MATH_KEY && st.units[k] === 'A'), r = amps === undefined && chPerR(st.math, st.units) ? st.mathR : 1;
  const code = Math.max(0, ...data.traces.filter((tr) => amps === undefined || tr.ch === amps).map((tr) => tr.frame.scale?.yinc ?? ch[tr.ch].scale / 25));
  plotXy(g, W, H, X, Y, { style: st.xyStyle, pointer, ux: unit(x), uy: unit(y), floor: code / r, color: y === MATH_KEY ? colors().math : colors().ch[y] }, dpr);
  return true;
}
