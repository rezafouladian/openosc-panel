// The scope page's saved setups (../setup.ts), sent and then checked against the scope's answers (./index applySetup).
import { setupList } from '../../setups';
import { parseSetup, setupOf, setupState } from '../setup';
import { useTek } from '../store';
import { applySetup } from './index';

const get = useTek.getState;
export const tekSetups = setupList({
  key: 'openosc-panel-tek-setups', lanes: 'openosc-panel-tek-lanes', format: 'openosc-panel-tek-setup', file: 'tektronix-setup',
  parse: parseSetup, now: (name, at, lane) => setupOf(get(), name, at, lane), apply: (x) => applySetup(setupState(x, get().scope, get().info)),
});
