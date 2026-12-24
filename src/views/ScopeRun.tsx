// The VirtualBench's and Tektronix's scope toolbars share these: Run / Stop, Single, Force and Auto, the run state's
// badge, their keys (Space, S), Zoom, FFT, Auto / Normal sweep, the Export menu, the side's folds (which are open), and the
// status bar's frames/s.
import { clsx } from 'clsx';
import { ChevronDown, Download, Play, Sparkles, Square, StepForward, Waves, Zap, ZoomIn } from 'lucide-react';
import { useEffect, useState, type ReactNode } from 'react';
import { t } from '../i18n';
import { Btn, Menu, Seg, typingIn } from '../ui';

export function RunButtons({ running, single, runStop, onSingle, force, canForce, auto, autoTitle }: {
  running: boolean; single: boolean; runStop: () => void; onSingle: () => void; force: () => void; canForce: boolean; auto: () => Promise<unknown>; autoTitle: string;
}) {
  const [busy, setBusy] = useState(false);
  const onAuto = async () => { setBusy(true); await auto(); setBusy(false); };
  return (
    <>
      <Btn tone={running ? 'success' : 'danger'} active className="w-24" title={t('Run / Stop (Space)')} onClick={runStop}>
        {running ? <Play size={12} /> : <Square size={12} />} {running ? t('Running') : t('Stopped')}
      </Btn>
      <Btn onClick={onSingle} active={single} title={t('Single (S)')}><StepForward size={13} /> {t('Single')}</Btn>
      <Btn onClick={force} disabled={!canForce} title={t('Force a trigger')}><Zap size={13} /> {t('Force')}</Btn>
      <Btn onClick={() => void onAuto()} disabled={busy} title={autoTitle}><Sparkles size={13} /> {t('Autoset')}</Btn>
    </>
  );
}

// The run state, the same four words on both scopes: TRIG triggered, ARM waiting for a trigger, AUTO running
// untriggered (Auto sweep), STOP stopped.
const STATE_CLASS = { STOP: 'border-danger/50 text-danger', ARM: 'border-amber/50 text-amber', TRIG: 'border-success/50 text-success', AUTO: 'border-accent/50 text-accent' } as const;
export type RunState = keyof typeof STATE_CLASS;
const STATE_TITLE: Record<RunState, string> = { STOP: 'Stopped', ARM: 'Waiting for a trigger', TRIG: 'Triggered', AUTO: 'Running without a trigger (Auto sweep)' };

export function StateBadge({ state }: { state: RunState }) {
  return <span className={clsx('rounded border px-2 py-0.5 font-mono text-xs font-semibold', STATE_CLASS[state])} title={t(STATE_TITLE[state])}>{state}</span>;
}

// Space: Run / Stop, S: Single; `other` gets the keys left (not while typing, nor with a modifier).
export function useRunKeys(runStop: () => void, single: () => void, other?: (e: KeyboardEvent) => void) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || typingIn(e) || e.ctrlKey || e.metaKey || e.altKey) return;
      if (e.key === ' ') { e.preventDefault(); runStop(); } else if (e.key === 's' || e.key === 'S') single();
      else other?.(e);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [runStop, single, other]);
}

// The side's folds: which are open (`initial` at first), and each one's open / onToggle.
export function useFolds(initial: string[]) {
  const [open, setOpen] = useState(initial);
  return (id: string) => ({ open: open.includes(id), onToggle: () => setOpen((o) => (o.includes(id) ? o.filter((x) => x !== id) : [...o, id])) });
}

// Auto sweep draws without a trigger too, Normal on a trigger only.
export function SweepPick({ value, onChange }: { value: 'AUTO' | 'NORM'; onChange: (v: 'AUTO' | 'NORM') => void }) {
  return <Seg size="xs" value={value} onChange={onChange}
    options={[{ id: 'AUTO', label: t('Auto'), title: t('Draws without a trigger too') }, { id: 'NORM', label: t('Normal'), title: t('Draws on a trigger only') }]} />;
}

export function ScopeExportMenu({ id, children }: { id: string; children: ReactNode }) {
  return <Menu id={id} title={t('Export')} className="w-64 text-xs" trigger={<><Download size={13} /> {t('Export')} <ChevronDown size={12} /></>}>{children}</Menu>;
}

// The zoom on or off, one button (the VirtualBench's deep memory, the Tektronix's own zoom).
export function ZoomToggle({ on, onChange, title, disabled }: { on: boolean; onChange: (on: boolean) => void; title: string; disabled?: boolean }) {
  return <Btn active={on} disabled={disabled} onClick={() => onChange(!on)} title={title}><ZoomIn size={13} /> {t('Zoom')}</Btn>;
}

// Frames a second over the last second, from a count of frames (`count`: stable, read once a second): 0 once they
// stop, and a count that starts over (a new connection) reads as none.
export function FrameRate({ count }: { count: () => number }) {
  const [fps, setFps] = useState(0);
  useEffect(() => {
    let n = count(), since = performance.now();
    const id = setInterval(() => {
      const m = count(), now = performance.now();
      setFps(Math.max(0, ((m - n) * 1000) / (now - since)));
      n = m;
      since = now;
    }, 1000);
    return () => clearInterval(id);
  }, [count]);
  return <>{fps.toFixed(1)} {t('frames/s')}</>;
}

// The spectrum under the plot, on or off.
export function FftToggle({ on, onChange }: { on: boolean; onChange: (on: boolean) => void }) {
  return <Btn active={on} onClick={() => onChange(!on)} title={t('Spectrum of a channel')}><Waves size={13} /> FFT</Btn>;
}
