// Browser measurements for four-channel scopes and their MATH trace.
import { useCallback } from 'react';
import { useShallow } from 'zustand/react/shallow';
import { t } from '../i18n';
import type { Meas, MeasStat } from '../meas';
import { CH_COLOR } from '../ui';
import { chanMathStart, type ChanMathApi } from './ChanMath';
import { MeasureButton, PickDialog, PickedRows, type PowerReadouts } from './MeasPanel';
import type { MeasSrc } from './ScopeMeas';
import { isPower } from './screens';
import { MATH_KEY, type AnalysisState } from '../scopeAnalysis';
import { chMathUnit, chPower, type Frame } from '../frame';
import { MATH_COLOR } from './ScopeMath';

// More than the ZOYI's 8: four channels and MATH, 18 readouts each (a source that is off keeps its picks, which count).
const MAX_PICKS = 24;
// Phase and delay are CH2–CH4 against CH1: none for CH1 or MATH. A power's are MATH's.
const has = (src: MeasSrc, k: string) => (isPower(k) ? src.id === MATH_KEY : (k !== 'phase' && k !== 'delay') || (src.id > 0 && src.id < MATH_KEY));

type View = Pick<AnalysisState, 'measPicks' | 'measPicking' | 'measMark' | 'math' | 'mathSeq' | 'units'>;
type State = View & {
  scope: { ch: { on: boolean }[] }; info: { channels: number } | null; frameSeq: number;
  set: (p: Partial<View>) => void;
};
type Data = { math: Frame | null; meas: Map<number, Meas>; stats: Map<string, MeasStat> };

// chNames: the channels' names, '' without one.
export function channelReadouts<S extends State>(usePanel: <T>(select: (s: S) => T) => T, get: () => S, scopeData: Data, api: ChanMathApi, chNames: (s: S) => string[] = () => []) {
  // CH1–CH4 (as many as the model has) and MATH, each on when it has a trace.
  function useSources(): MeasSrc[] {
    const ch = usePanel((s) => s.scope.ch), n = usePanel((s) => s.info?.channels ?? 4), m = usePanel((s) => s.math), units = usePanel((s) => s.units), names = usePanel(useShallow(chNames));
    usePanel((s) => s.frameSeq + s.mathSeq);
    return [
      ...ch.slice(0, n).map((c, i) => ({ id: i, name: names[i] ? `CH${i + 1} ${names[i]}` : `CH${i + 1}`, color: CH_COLOR[i], on: c.on && scopeData.meas.has(i), unit: units[i] })),
      { id: MATH_KEY, name: 'M', color: MATH_COLOR, on: scopeData.math !== null, unit: chMathUnit(m, units) },
    ];
  }

  // A power is MATH's product of a voltage and a current: turned on with the first channel on of each.
  function usePower(): PowerReadouts {
    const ch = usePanel((s) => s.scope.ch), m = usePanel((s) => s.math), units = usePanel((s) => s.units);
    const first = (u: string) => ch.findIndex((c, i) => c.on && units[i] === u), srcs = { a: first('V'), b: first('A') };
    const why = srcs.a < 0 || srcs.b < 0 ? t('Set one channel to Current, the other to Voltage') : m.own ? t('Set MATH to Panel: the scope\'s own gives no P, S and PF') : null;
    return { on: chPower(m, units), why, start: () => api.set({ op: 'MUL', ...srcs, ...chanMathStart(api, srcs, 'MUL', m.perR) }) };
  }

  function Rows() {
    const srcs = useSources(), picks = usePanel((s) => s.measPicks), mark = usePanel((s) => s.measMark), power = usePower();
    return <PickedRows power={power} srcs={srcs} meas={scopeData.meas} picks={picks} stats={scopeData.stats} focus={{ id: mark, set: (measMark) => get().set({ measMark }) }} />;
  }

  const Button = () => <MeasureButton onClick={() => get().set({ measPicking: true })} />;

  // Over the plot while open.
  function Picker() {
    const open = usePanel((s) => s.measPicking), picks = usePanel((s) => s.measPicks), srcs = useSources(), power = usePower();
    const close = useCallback(() => get().set({ measPicking: false }), []);
    if (!open) return null;
    return <PickDialog power={power} srcs={srcs} meas={scopeData.meas} picks={picks} max={MAX_PICKS} has={has}
      onPicks={(measPicks) => get().set({ measPicks })} onClose={close} />;
  }

  return { Rows, Button, Picker };
}
