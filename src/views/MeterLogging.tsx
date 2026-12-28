// The multimeters' logging controls: the session's clock and laps, the start and stop conditions, and for the meters
// that record from connection (meterLog.ts) the whole block under their recording's buttons. The ZOYI's Logging panel
// (Dmm.tsx) uses the first two.
import { clsx } from 'clsx';
import { Pause, Play } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { fmtDuration, fmtStable, parseSI } from '../format';
import { t } from '../i18n';
import type { LogPhase, MeterLog, MeterLogState } from '../meterLog';
import type { Recording } from '../recording';
import type { Cond, Trig } from '../store';
import { unlockTone } from '../tone';
import { Btn, Refusal, Row, Seg, SiField, Toggle, useNow } from '../ui';
import { startLabel } from './logTrend';
import type { Tag } from './pip';

// The session (Start/Arm to Stop/Disarm): Elapsed, and with a start condition (`arms`) its laps. The caller re-renders
// with the recording; `now` ticks the running clocks. lapNote: what the lap times resolve to.
export function SessionRows({ rec, logging, armed, arms, lapNote }: { rec: Recording; logging: boolean; armed: boolean; arms: boolean; lapNote: string }) {
  const now = useNow(logging || armed), elapsed = rec.elapsed(now);
  const laps = rec.sessionLaps();
  return (
    <>
      <Row label={t('Elapsed')}><span className="font-mono">{elapsed === null ? '—' : fmtDuration(elapsed)}</span></Row>
      {(arms || laps > 1) && (
        <Row label={t('Laps')}>
          <span className="font-mono" title={lapNote}>
            {laps ? t('{n} · longest {time}', { n: laps, time: fmtDuration(rec.longestLap(logging ? now : null), true) }) : '0'}
          </span>
        </Row>
      )}
    </>
  );
}

// Start and stop conditions in the readings' unit. The start is `locked` in a session. at: the value a condition starts
// from (near what the user is most likely to want); field: its input.
type Field = (c: Cond, onCommit: (v: number) => void, disabled?: boolean) => ReactNode;
export function TriggerRows({ trig, locked, sound, at, field, setTrig, setSound }: {
  trig: Trig; locked: boolean; sound: boolean; at: () => number; field: Field;
  setTrig: (p: Partial<Omit<Trig, 'key'>>) => void; setSound: (on: boolean) => void;
}) {
  return (
    <div className="space-y-2 border-t border-border pt-2">
      <CondRow label={t('Start when')} c={trig.start} at={at} field={field} disabled={locked} onChange={(start) => setTrig({ start })} />
      <CondRow label={t('Stop when')} c={trig.stop} at={at} field={field} onChange={(stop) => setTrig({ stop })} />
      {trig.start && <Toggle label={t('Repeat (arm again after each stop)')} on={trig.repeat} onChange={(repeat) => setTrig({ repeat })} />}
      {(trig.start || trig.stop) && <Toggle label={t('Sound on trigger start / stop')} on={sound} onChange={(on) => { if (on) unlockTone(); setSound(on); }} />}
    </div>
  );
}

const DIRS = [{ id: 'above' as const, label: 'above' }, { id: 'below' as const, label: 'below' }];

function CondRow({ label, c, at, field, disabled, onChange }: { label: string; c: Cond | null; at: () => number; field: Field; disabled?: boolean; onChange: (c: Cond | null) => void }) {
  return (
    <div className="space-y-1.5">
      <Toggle label={label} on={c !== null} disabled={disabled} onChange={(on) => onChange(on ? { above: true, v: at() } : null)} />
      {c && (
        <div className="flex items-center justify-between gap-2">
          <Seg size="xs" value={c.above ? 'above' : 'below'} options={DIRS.map((d) => ({ ...d, label: t(d.label), disabled }))} onChange={(d) => onChange({ ...c, above: d === 'above' })} />
          {field(c, (v) => onChange({ ...c, v }), disabled)}
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------- the meters that record from connection

// A badge's words and tone: the readout's, and the picture-in-picture window's.
export const TAG_CLASS: Record<Tag['tone'], string> = {
  muted: 'border-border text-muted', accent: 'border-accent/50 text-accent', amber: 'border-amber/50 text-amber', danger: 'border-danger/50 text-danger', success: 'border-success/50 text-success',
};
type MeterState = { auto?: boolean; rel?: boolean; phase: LogPhase; ranging?: boolean; paused?: boolean; live?: boolean };
// No phase while the free recording runs: that is how these meters always are.
export function meterTags({ auto, rel, phase, ranging, paused, live }: MeterState): Tag[] {
  const phases: Record<LogPhase, Tag | null> = { free: null, armed: { text: t('ARM'), tone: 'amber' }, logging: { text: t('REC'), tone: 'danger' }, stopped: { text: t('STOPPED'), tone: 'muted' } };
  return [
    auto && { text: t('AUTO'), tone: 'muted' as const }, rel && { text: 'REL Δ', tone: 'accent' as const }, phases[phase], ranging && { text: t('RANGING'), tone: 'amber' as const },
    paused && { text: t('PAUSED'), tone: 'amber' as const }, live && { text: t('LIVE'), tone: 'success' as const },
  ].filter((x) => !!x);
}
export function MeterBadges({ children, ...state }: MeterState & { children?: ReactNode }) {
  return (
    <div className="flex gap-1.5 text-xs font-semibold">
      {children}
      {meterTags(state).map(({ text, tone }) => <span key={text} className={clsx('rounded border px-1.5 py-0.5', TAG_CLASS[tone])}>{text}</span>)}
    </div>
  );
}

// A condition's value, typed with a prefix ("200m", "1.5 kΩ"): unlike the trend's Min / Max, its unit does not follow
// the readings, so an auto range step cannot change it while it is typed.
function CondField({ v, unit, check, disabled, onCommit }: { v: number; unit: string; check: (x: number) => string | null; disabled?: boolean; onCommit: (v: number) => void }) {
  const [note, setNote] = useState<string | null>(null);
  const commit = (text: string) => {
    const x = parseSI(text, unit), why = x === null ? t('Not a number') : check(x);
    setNote(why);
    if (x !== null && !why) onCommit(x);
  };
  return (
    <span className="flex flex-col items-end gap-1">
      <SiField className="w-28 rounded border border-border bg-canvas px-2 py-1 text-right font-mono text-xs disabled:opacity-40"
        label={t('Trigger level')} value={v} fmt={(x) => fmtStable(x, unit, 5).text} onCommit={commit} disabled={disabled} />
      <Refusal text={note} className="text-[11px]" />
    </span>
  );
}

// The session's clock, conditions and button. Without a condition the free recording has no button of its own here:
// Pause is enough. value: the reading now; check: why the meter cannot read a typed level (null: it can).
export function MeterLogging({ log, state, rec, unit, value, check }: {
  log: MeterLog; state: MeterLogState; rec: Recording; unit: string; value: number | null; check: (x: number) => string | null;
}) {
  const { phase, trig, sound } = state, logging = phase === 'logging', armed = phase === 'armed', arms = trig.start !== null;
  return (
    <div className="mt-3 space-y-2">
      {rec.sessions.length > 0 && <SessionRows rec={rec} logging={rec.inSession && !armed} armed={armed} arms={arms} lapNote={t('Lap times resolve to one reading.')} />}
      <TriggerRows trig={trig} locked={armed || logging} sound={sound} at={() => +(value ?? 0).toPrecision(4)} setTrig={log.setTrig} setSound={log.setSound}
        field={(c, onCommit, disabled) => <CondField v={c.v} unit={unit} check={check} disabled={disabled} onCommit={onCommit} />} />
      {logging || armed
        ? <Btn tone={logging ? 'danger' : 'amber'} className="w-full" onClick={log.stop}><Pause size={13} /> {logging ? t('Stop logging') : t('Disarm')}</Btn>
        : (phase === 'stopped' || arms || trig.stop) && (
          <Btn tone="success" className="w-full" disabled={!log.canStart()} onClick={log.start}
            title={rec.valid ? t('Adds a new session to this recording; "Clear" starts over.') : undefined}><Play size={13} /> {startLabel(arms, rec.valid > 0)}</Btn>
        )}
      {phase === 'free' && (arms || trig.stop) && <p className="text-[11px] text-muted">{t('The conditions act once this is pressed; until then every reading is recorded.')}</p>}
    </div>
  );
}
