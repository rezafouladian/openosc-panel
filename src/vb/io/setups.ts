// The scope page's saved setups (../setup.ts). The scope's part goes to the device as an edit does (./index flush).
import { setupList } from '../../setups';
import { parseSetup, setupOf, setupState } from '../setup';
import { get, set } from './core';

export const vbSetups = setupList({
  key: 'openosc-panel-vb-setups', lanes: 'openosc-panel-vb-lanes', format: 'openosc-panel-vb-setup', file: 'virtualbench-setup',
  parse: parseSetup, now: (name, at, lane) => setupOf(get(), name, at, lane), apply: (x) => set(setupState(x, get().info?.channels ?? 4)),
});
