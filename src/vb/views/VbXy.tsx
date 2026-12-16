// The VirtualBench scope's X-Y mode: any of CH1–CH4 or MATH on each axis, from one acquisition, drawn by the
// ZOYI's plot (views/ScopeXy.tsx plotXy via vbCanvas.ts drawVbXy). View-only: nothing goes to the device.
import { t } from '../../i18n';
import { Seg, SegOrSelect } from '../../ui';
import { XyStylePick } from '../../views/ScopeXy';
import { MATH_KEY } from '../model';
import { useVb, type VbState } from '../store';
import { xySourceName } from './vbCanvas';

const get = useVb.getState;

// "X", "Y" or "XY" for a source on the axes, else "".
export const xyTag = (src: number, a: VbState['xyAxes']) => (a.x === src ? 'X' : '') + (a.y === src ? 'Y' : '');

function AxisPicker({ axis }: { axis: 'x' | 'y' }) {
  const axes = useVb((s) => s.xyAxes), ch = useVb((s) => s.scope.ch), n = useVb((s) => s.info?.channels ?? 4);
  const mathOff = useVb((s) => s.math.op === 'OFF'), name = axis.toUpperCase();
  const options = [
    ...ch.slice(0, n).map((c, i) => ({ id: i, label: `${name} CH${i + 1}`, title: c.on ? t('{src} on {axis}', { src: `CH${i + 1}`, axis: name }) : t('Turn CH{n} on to plot it', { n: i + 1 }), disabled: !c.on })),
    { id: MATH_KEY, label: `${name} M`, title: mathOff ? t('Turn MATH on to plot it') : t('MATH on {axis}', { axis: name }), disabled: mathOff },
  ];
  return <SegOrSelect label={t('{axis} source', { axis: name })} value={axes[axis]} options={options} onChange={(src) => get().set({ xyAxes: { ...axes, [axis]: src } })} />;
}

// Y-T | XY; in XY the axes and the trace style.
export function VbXyControls() {
  const xy = useVb((s) => s.xy), style = useVb((s) => s.xyStyle), axes = useVb((s) => s.xyAxes);
  return (
    <>
      <Seg size="xs" value={xy ? 'XY' : 'YT'} onChange={(m) => get().set({ xy: m === 'XY' })} options={[
        { id: 'YT', label: 'Y-T', title: t('Voltage over time') },
        { id: 'XY', label: 'XY', title: t('{y} (Y) against {x} (X)', { y: xySourceName(axes.y), x: xySourceName(axes.x) }) },
      ]} />
      {xy && <>
        <AxisPicker axis="x" />
        <AxisPicker axis="y" />
        <XyStylePick value={style} onChange={(xyStyle) => get().set({ xyStyle })} />
      </>}
    </>
  );
}
