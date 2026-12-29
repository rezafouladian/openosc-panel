import type { CSSProperties } from 'react';
import type { MeasKey, PowerKey } from '../meas';

// One 24×24 stroke sketch per readout (lucide's line style): a waveform with the measured part as a bar or bracket.
const ICONS: Record<MeasKey | PowerKey | 'fc', string> = {
  vpp: 'M2 12q2.5-10 5 0t5 0t5 0M20.5 7v10M19 7h3M19 17h3',
  max: 'M2 15q2.5-10 5 0t5 0t5 0t5 0M2 5h20',
  min: 'M2 9q2.5 10 5 0t5 0t5 0t5 0M2 19h20',
  amp: 'M2 17h4V7h6v10h6V7h4M15 10v4',
  top: 'M2 17h4V8h6v9h6V8h4M9 2v3M7.5 3.5 9 5l1.5-1.5',
  base: 'M2 16h4V7h6v9h6V7h4M15 22v-3M13.5 20.5 15 19l1.5 1.5',
  mean: 'M2 12q2.5-10 5 0t5 0t5 0t5 0M2 12h20',
  rms: 'M2 12q2.5-10 5 0t5 0t5 0t5 0M2 9.5h20',
  acRms: 'M2 14q2.5-10 5 0t5 0t5 0t5 0M2 11.5h20M2 21h2M7 21h2M12 21h2M17 21h2',
  freq: 'M2 12q1.5-9 3 0t3 0t3 0t3 0t3 0t3 0t3 0',
  period: 'M3 9q3-8 6 0t6 0M3 20v-2h12v2',
  fc: 'M2 16h2V9h3v7h3V9h3v7h3V9h3v7h3',
  duty: 'M2 17h3V8h7v9h10M5 5h7M5 4v2M12 4v2',
  edges: 'M2 18h4V8h6v10h6V8h4M4.5 13.5 6 12l1.5 1.5M16.5 13.5 18 12l1.5 1.5',
  rise: 'M2 18h6l8-12h6M9 21h6M9 20v2M15 20v2',
  pwid: 'M2 18h6V9h8v9h6M8 5h8M8 4v2M16 4v2',
  nwid: 'M2 6h6v9h8V6h6M8 19h8M8 18v2M16 18v2',
  phase: 'M2 12q3-10 6 0t6 0t6 0M6 12q3-10 6 0t6 0',
  delay: 'M2 9h5V3h15M2 21h13v-6h7M7 12h8M13 10l2 2-2 2',
  p: 'M13 2 5 14h6l-1 8 8-12h-6z',
  s: 'M3 20 20 6v14zM16 20v-4h4',
  pf: 'M3 20h18M3 20 18 6M10 20a8 8 0 0 0-2-5',
};

export function MeasIcon({ k, style }: { k: MeasKey | PowerKey | 'fc'; style?: CSSProperties }) {
  return (
    <svg viewBox="0 0 24 24" width={16} height={16} fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden style={style}>
      <path d={ICONS[k]} />
    </svg>
  );
}
