// Thermocouple types: the meter converts them (SYST:DMM:TEMP:TYPE); below the 0.22 level it knows type K only.

export const TC_TYPES = ['K', 'B', 'E', 'J', 'N', 'R', 'S', 'T'] as const;
export type TcType = Exclude<(typeof TC_TYPES)[number], 'K'>;

// The cold junction a type converts with on the meter (0.22.12, SCPI_DESKTOP.md: K any, B 0–100 °C, others
// −40–100 °C); outside it the meter gives no temperature. null: any.
export const junctionWindow = (t: 'K' | TcType): [number, number] | null => (t === 'K' ? null : t === 'B' ? [0, 100] : [-40, 100]);
// A SYST:DMM:TEMP:TYPE? reply as the store keeps it: null for K, undefined for anything unknown.
export function tcOf(reply: string | undefined): TcType | null | undefined {
  const t = reply?.trim().toUpperCase();
  if (t === 'K') return null;
  return TC_TYPES.find((x): x is TcType => x === t && x !== 'K');
}

// The span a type converts over, °C (NIST ITS-90; type B is flat near 0 °C, so from 250).
const RANGE: Record<TcType, [number, number]> = {
  B: [250, 1820], E: [-270, 1000], J: [-210, 1200], N: [-270, 1300], R: [-50, 1768.1], S: [-50, 1768.1], T: [-270, 400],
};
export const tcRange = (type: TcType) => RANGE[type];
