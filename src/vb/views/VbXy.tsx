// The VirtualBench scope's X-Y (views/ChanXy.tsx): both axes from one acquisition, over the samples held.
import { useShallow } from 'zustand/react/shallow';
import { ChanXyControls, drawChanXy } from '../../views/ChanXy';
import type { XyPointer } from '../../views/ScopeXy';
import * as vb from '../io';
import { useVb, type VbState } from '../store';

export function VbXyControls() {
  const s = useVb(useShallow(({ xy, xyStyle, xyAxes }) => ({ xy, xyStyle, xyAxes }))), n = useVb((x) => x.info?.channels ?? 4);
  return <ChanXyControls s={s} set={useVb.getState().set} ch={useVb((x) => x.scope.ch).slice(0, n)} mathOn={useVb((x) => x.math.op !== 'OFF')} />;
}

export const drawVbXy = (c: HTMLCanvasElement, s: VbState, pointer: XyPointer) =>
  drawChanXy(c, s.scope.ch.map((ch) => ({ on: ch.on, scale: ch.vdiv, pos: ch.offsetDiv, offset: 0 })), vb.scopeData, s, pointer);
