// The ZOYI's Bode references and last sweeps (bodeKeep.ts): its two workspaces, Impedance's with its R.
import { bodeKeep } from './bodeKeep';
import { bodeKey } from './bodeRefs';
import { fail } from './io/core';
import { useDev } from './store';

export const bodeKept = bodeKeep({
  store: useDev,
  storage: 'openosc-panel.bode',
  swept: (s) => bodeKey(s.workspace.bode), // the tabs are locked while a sweep runs
  live: (s, key) => ({ running: s.bode.running, pts: s.bode[key], ran: s.bode.ran[key], ...(key === 'zPoints' ? { r: s.bodeR } : {}) }),
  show: (key, last) => {
    const st = useDev.getState();
    st.patch('bode', { [key]: last.pts, ran: { ...st.bode.ran, [key]: last.ran } });
    if (last.r) st.set({ bodeR: last.r });
  },
  fail,
});
