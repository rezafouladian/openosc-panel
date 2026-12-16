// The mouse wheel over a plot as steps: a notch (~100 px of delta) is one, a trackpad's small deltas add up to one,
// a pinch (ctrl+wheel) counts four times. Not passive (React's wheel listener is), so the page doesn't scroll under the
// plot. `accept` declines an event (the page scrolls then); `step` gets 1 (down: larger, out) or −1. For the
// VirtualBench's plot and overview bar and the Tektronix plot.
import { useEffect } from 'react';

const WHEEL_STEP = 50; // px of wheel delta a step (a mouse notch is ~100)

export function useWheelSteps(ref: React.RefObject<HTMLElement | null>, step: (dir: 1 | -1, e: WheelEvent, el: HTMLElement) => void, accept: (e: WheelEvent) => boolean = () => true) {
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    let acc = 0;
    const onWheel = (e: WheelEvent) => {
      if (!accept(e)) return;
      e.preventDefault();
      acc += (e.deltaMode ? 40 * e.deltaY : e.deltaY) * (e.ctrlKey ? 4 : 1); // lines → px; a pinch sends small deltas
      if (Math.abs(acc) < WHEEL_STEP) return;
      const dir = acc > 0 ? 1 : -1;
      acc = 0;
      step(dir, e, el);
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [ref]); // `step` and `accept` as first given: they read the stores when called
}
