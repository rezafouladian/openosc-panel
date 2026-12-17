// Parts of the instrument generator pages (the VirtualBench's FGEN: src/vb/views/VbGen.tsx; the Tektronix AFG:
// src/tek/views/TekAfg.tsx): the large typed frequency with its steps and presets, and the preview of two periods.
import { clsx } from 'clsx';
import { clamp, fmtHz } from '../format';
import { SiField } from '../ui';
import { t } from '../i18n';

const STEP = 'rounded-md border border-border bg-canvas px-3 py-1 font-mono text-xs text-muted hover:text-fg';
const PRESETS = [50, 1000, 10_000, 100_000, 1_000_000];

// The frequency, typed (onCommit gets the text: the page says what it refuses), ÷10 … ×10 and presets up to max;
// green while the output is on. lo: the lowest a step goes.
export function FreqDial({ value, on, lo, max, onCommit, onSet }: {
  value: number; on: boolean; lo: number; max: number; onCommit: (text: string) => void; onSet: (hz: number) => void;
}) {
  return (
    <div className="flex flex-col items-center gap-4 py-6">
      <SiField label={t('Frequency')} value={value} fmt={fmtHz} onCommit={onCommit}
        className={clsx('w-full max-w-xl bg-transparent text-center font-mono text-[length:clamp(2.5rem,7vw,5.5rem)] leading-none font-bold tabular-nums outline-none', on ? 'text-success' : 'text-accent')} />
      <div className="flex flex-wrap justify-center gap-1.5">
        {([['÷10', 0.1], ['÷2', 0.5], ['×2', 2], ['×10', 10]] as const).map(([k, f]) => (
          <button key={k} onClick={() => onSet(clamp(value * f, lo, max))} className={STEP}>{k}</button>
        ))}
        <span className="mx-1 w-px bg-border" />
        {PRESETS.filter((f) => f <= max).map((f) => (
          <button key={f} onClick={() => onSet(f)} className={STEP}>{fmtHz(f, true)}</button>
        ))}
      </div>
    </div>
  );
}

// Two periods of a waveform: at(phase 0–1) in volts, scaled to peak (the dashed line is 0 V).
export function WavePreview({ at, peak, on }: { at: (phase: number) => number; peak: number; on: boolean }) {
  const W = 400, H = 120, n = 200;
  const y = (v: number) => H / 2 - (v / peak) * (H / 2 - 4);
  const pts = Array.from({ length: n + 1 }, (_, i) => `${(i / n) * W},${y(at(((2 * i) / n) % 1))}`).join(' ');
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="mt-2 h-28 w-full rounded-md border border-border bg-plot" preserveAspectRatio="none" aria-hidden>
      <line x1={0} x2={W} y1={H / 2} y2={H / 2} stroke="var(--color-border)" strokeDasharray="4 4" />
      <polyline points={pts} fill="none" stroke={on ? 'var(--color-success)' : 'var(--color-accent)'} strokeWidth={2} vectorEffect="non-scaling-stroke" />
    </svg>
  );
}
