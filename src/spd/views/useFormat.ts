// How the supply's values are written: with the decimals it keeps.
import { decimals } from '../model';
import { useSpd } from '../store';

export function useFormat() {
  const dp = decimals(useSpd((s) => s.info?.model));
  return { dp, volt: (v: number) => `${v.toFixed(dp)} V`, amp: (a: number) => `${a.toFixed(dp)} A` };
}
