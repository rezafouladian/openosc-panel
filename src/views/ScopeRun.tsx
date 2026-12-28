// The VirtualBench's, Tektronix's and SDS's scope toolbars share these: the row itself, Run / Stop, Single, Force and
// Auto, the run state's badge, their keys (Space, S, the arrows, 1–4), Zoom, FFT, Auto / Normal sweep, the Export menu, the side's folds (which are open), and the
// status bar's frames/s.
import { clsx } from 'clsx';
import { ChevronDown, Download, Keyboard, Play, Sparkles, Square, StepForward, Waves, Zap, ZoomIn } from 'lucide-react';
import { useEffect, useEffectEvent, useRef, useState, type ReactNode } from 'react';
import { N_, t } from '../i18n';
import { Btn, Menu, Seg, typingIn, useToast } from '../ui';
import { remember, remembered } from '../viewPrefs';
import { TAG_CLASS } from './MeterLogging';
import type { Picture } from './pip';
import type { PlotShot } from './plotPng';

// The toolbar: `run` on the left, the view's tools on the right. Where it is narrow (a phone, a small tablet) its
// buttons keep only their icons (ToolLabel). keys: what the keyboard does, on an icon's title.
export function ScopeToolbar({ run, keys, children }: { run: ReactNode; keys: string; children: ReactNode }) {
  return (
    <div className="@container/tools">
      <div className="flex flex-wrap items-center gap-2 @max-[52rem]/tools:gap-1">
        {run}
        <div className="ml-auto flex flex-wrap items-center justify-end gap-2 @max-[52rem]/tools:gap-1">
          {children}
          <span role="img" aria-label={keys} title={keys} className="text-muted @max-[52rem]/tools:hidden pointer-coarse:hidden"><Keyboard size={15} /></span>
        </div>
      </div>
    </div>
  );
}
// A toolbar button's text: only read out where the toolbar is narrow.
const ToolLabel = ({ children }: { children: ReactNode }) => <span className="@max-[52rem]/tools:sr-only">{children}</span>;
const MenuArrow = () => <ChevronDown size={12} className="@max-[52rem]/tools:hidden" />;
export const menuTrigger = (icon: ReactNode, label: string) => <>{icon} <ToolLabel>{label}</ToolLabel> <MenuArrow /></>;

// force, auto: only where given (a spectrum has neither).
export function RunButtons({ running, single, runStop, onSingle, force, canForce, auto, autoTitle }: {
  running: boolean; single: boolean; runStop: () => void; onSingle: () => void; force?: () => void; canForce?: boolean; auto?: () => Promise<unknown>; autoTitle?: string;
}) {
  const [busy, setBusy] = useState(false);
  const onAuto = async () => { setBusy(true); await auto?.(); setBusy(false); };
  return (
    <>
      <Btn tone={running ? 'success' : 'danger'} active className="w-24 @max-[52rem]/tools:w-auto" title={t('Run / Stop (Space)')} onClick={runStop}>
        {running ? <Play size={12} /> : <Square size={12} />} <ToolLabel>{running ? t('Running') : t('Stopped')}</ToolLabel>
      </Btn>
      <Btn onClick={onSingle} active={single} title={t('Single (S)')}><StepForward size={13} /> <ToolLabel>{t('Single')}</ToolLabel></Btn>
      {force && <Btn onClick={force} disabled={!canForce} title={t('Force a trigger')}><Zap size={13} /> <ToolLabel>{t('Force')}</ToolLabel></Btn>}
      {auto && <Btn onClick={() => void onAuto()} disabled={busy} title={autoTitle}><Sparkles size={13} /> <ToolLabel>{t('Autoset')}</ToolLabel></Btn>}
    </>
  );
}

// The run state, the same four words on both scopes: TRIG triggered, ARM waiting for a trigger, AUTO running
// untriggered (Auto sweep), STOP stopped.
const STATE_TONE = { STOP: 'danger', ARM: 'amber', TRIG: 'success', AUTO: 'accent' } as const;
export type RunState = keyof typeof STATE_TONE;
const STATE_TITLE: Record<RunState, string> = { STOP: 'Stopped', ARM: 'Waiting for a trigger', TRIG: 'Triggered', AUTO: 'Running without a trigger (Auto sweep)' };

export function StateBadge({ state }: { state: RunState }) {
  return <span className={clsx('rounded border px-2 py-0.5 font-mono text-xs font-semibold', TAG_CLASS[STATE_TONE[state]])} title={t(STATE_TITLE[state])}>{state}</span>;
}

// The scope in the picture-in-picture window: the plots and lines of its PNG. seq: moves with each capture; every: a screen's seconds.
export const scopePicture = (state: RunState | null, seq: number, every: number, shot: PlotShot): Picture =>
  ({ title: t('Oscilloscope'), tags: state ? [{ text: state, tone: STATE_TONE[state] }] : [], data: seq, frozen: state === 'STOP', every, ...shot });

// What the arrow keys step: ← / → the time/div, ↑ / ↓ a channel's volts/div (dir 1: larger), as the sidebar's ‹ ›.
export type StepKeys = { channels: () => readonly { on: boolean }[]; tdiv: (dir: 1 | -1) => void; vdiv: (ch: number, dir: 1 | -1) => void };
const TIME_KEYS: Record<string, 1 | -1> = { ArrowLeft: -1, ArrowRight: 1 }, VOLT_KEYS: Record<string, 1 | -1> = { ArrowDown: -1, ArrowUp: 1 };

// Space: Run / Stop, S: Single, the arrows and 1–4 (the channel for ↑ / ↓); `other` gets the keys left. steps null: the arrows too. Not while typing,
// with a modifier, or with a dialog open. Returns the note a key leaves on the plot (KeyNote).
export function useRunKeys(runStop: () => void, single: () => void, steps: StepKeys | null, other?: (e: KeyboardEvent) => void) {
  const { toast, say } = useToast(), sel = useRef(0);
  const step = (e: KeyboardEvent) => {
    if (!steps) return false;
    const time = TIME_KEYS[e.key], volt = VOLT_KEYS[e.key], ch = steps.channels(), n = Number(e.key);
    if (e.shiftKey || ((time || volt) && (e.target as Element).matches('input[type="range"]'))) return false; // a slider's own arrows
    if (time) steps.tdiv(time);
    else if (volt && !ch[sel.current]?.on) say(t('CH{n} is off', { n: sel.current + 1 }));
    else if (volt) steps.vdiv(sel.current, volt);
    else if (/^[1-9]$/.test(e.key) && n <= ch.length) { sel.current = n - 1; say(t('CH{n}: ↑/↓ step its Volts/div', { n })); }
    else return false;
    e.preventDefault(); // no page scroll
    return true;
  };
  const onKey = useEffectEvent((e: KeyboardEvent) => {
    if (e.defaultPrevented || typingIn(e) || e.ctrlKey || e.metaKey || e.altKey || document.querySelector('dialog[open], [role="dialog"]')) return;
    if (e.key === ' ') { e.preventDefault(); runStop(); } else if (e.key === 's' || e.key === 'S') single();
    else if (!step(e)) other?.(e);
  });
  useEffect(() => {
    const listen = (e: KeyboardEvent) => onKey(e);
    window.addEventListener('keydown', listen);
    return () => window.removeEventListener('keydown', listen);
  }, []);
  return toast;
}

export const KeyNote = ({ text }: { text: string | null }) => text && (
  <span role="status" className="pointer-events-none absolute top-7 left-1/2 z-10 w-max max-w-9/10 -translate-x-1/2 rounded border border-border bg-panel px-2 py-0.5 text-center text-xs text-muted">{text}</span>
);
export const VIEW_KEYS_HELP = N_('Keys: Space Run/Stop · S Single · ←/→ Time/div · ↑/↓ Volts/div · 1–4 pick the channel for ↑/↓ · Esc end the zoom · stopped: , / . an older / newer frame, Home/End the oldest / held one');

// The side's folds: which are open (`initial` at first, then as left: kept under `key`), and each one's open / onToggle.
export function useFolds(key: string, initial: string[]) {
  const [open, setOpen] = useState(() => remembered<{ open: string[] }>(key, (s) => ({ open: Array.isArray(s.open) ? s.open : initial })).open);
  const toggle = (id: string) => {
    const now = open.includes(id) ? open.filter((x) => x !== id) : [...open, id];
    setOpen(now);
    remember(key, { open: now });
  };
  return (id: string) => ({ open: open.includes(id), onToggle: () => toggle(id) });
}

// Auto sweep draws without a trigger too, Normal on a trigger only.
export function SweepPick({ value, onChange }: { value: 'AUTO' | 'NORM'; onChange: (v: 'AUTO' | 'NORM') => void }) {
  return <Seg size="xs" value={value} onChange={onChange}
    options={[{ id: 'AUTO', label: t('Auto'), title: t('Draws without a trigger too') }, { id: 'NORM', label: t('Normal'), title: t('Draws on a trigger only') }]} />;
}

export function ScopeExportMenu({ id, children }: { id: string; children: ReactNode }) {
  return <Menu id={id} title={t('Export')} className="w-64 text-xs" trigger={menuTrigger(<Download size={13} />, t('Export'))}>{children}</Menu>;
}

// The zoom on or off, one button (the VirtualBench's deep memory, the Tektronix's own zoom).
export function ZoomToggle({ on, onChange, title, disabled }: { on: boolean; onChange: (on: boolean) => void; title: string; disabled?: boolean }) {
  return <Btn active={on} disabled={disabled} onClick={() => onChange(!on)} title={title}><ZoomIn size={13} /> <ToolLabel>{t('Zoom')}</ToolLabel></Btn>;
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
