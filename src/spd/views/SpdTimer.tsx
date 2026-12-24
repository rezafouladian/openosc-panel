// The supply's timer: five steps a channel (voltage, current limit, seconds), run by the supply itself.
import { clsx } from 'clsx';
import { Play, Square } from 'lucide-react';
import { useState } from 'react';
import { clamp, parseSI } from '../../format';
import { t } from '../../i18n';
import { Btn, Panel, Refusal, Seg, SiField } from '../../ui';
import { SPD_MAX, type SpdStep } from '../model';
import { patchStep, patchTimer, useSpd } from '../store';
import { useFormat } from './useFormat';

const CELL = 'w-full min-w-0 rounded-md border border-border bg-canvas px-2 py-1 text-right font-mono text-sm outline-none focus:border-accent';

export function SpdTimer() {
  const [k, setK] = useState(0), [note, setNote] = useState<string | null>(null);
  const { dp, volt, amp } = useFormat();
  const timer = useSpd((s) => s.setup.timer[k]), total = timer.steps.reduce((sum, s) => sum + s.t, 0), name = `CH${k + 1}`;
  const cols: { key: keyof SpdStep; label: string; unit: string; fmt: (x: number) => string; dp: number }[] = [
    { key: 'v', label: t('Voltage'), unit: 'V', fmt: volt, dp }, { key: 'i', label: t('Current limit'), unit: 'A', fmt: amp, dp }, { key: 't', label: t('Time'), unit: 's', fmt: (x) => `${x} s`, dp: 0 },
  ];
  const commit = (n: number, c: (typeof cols)[number], text: string) => {
    const x = parseSI(text, c.unit), hi = SPD_MAX[c.key];
    if (x === null) return setNote(t('"{text}" is not a number.', { text: text.trim() }));
    setNote(x < 0 || x > hi ? t('{label} is limited to {lo} … {hi}.', { label: c.label, lo: c.fmt(0), hi: c.fmt(hi) }) : null);
    patchStep(k, n, { [c.key]: +clamp(x, 0, hi).toFixed(c.dp) });
  };
  return (
    <Panel title={t('Timer')} right={
      <div className="flex items-center gap-2">
        <Seg size="xs" value={k} options={[0, 1].map((id) => ({ id, label: `CH${id + 1}` }))} onChange={setK} />
        <Btn tone={timer.on ? 'success' : 'neutral'} active={timer.on} disabled={!timer.on && !total} onClick={() => patchTimer(k, { on: !timer.on })}
          title={total ? (timer.on ? t('Stops the timer and turns {output} off', { output: name }) : t('Turns {output} on and runs its steps', { output: name })) : t('Give a step a time first')}>
          {timer.on ? <><Square size={13} /> {t('Stop')}</> : <><Play size={13} /> {t('Start')}</>}
        </Btn>
      </div>
    }>
      <div className="grid grid-cols-[1.5rem_1fr_1fr_1fr] items-center gap-2">
        <span />{cols.map((c) => <span key={c.key} className="text-right text-xs text-muted">{c.label}</span>)}
        {timer.steps.map((s, n) => [
          <span key={`${k}.${n}`} className={clsx('font-mono text-sm', !s.t && 'text-muted')}>{n + 1}</span>,
          ...cols.map((c) => <SiField key={`${k}.${n}${c.key}`} label={`${name} ${t('step {n}', { n: n + 1 })}: ${c.label}`} value={s[c.key]} fmt={c.fmt} onCommit={(x) => commit(n, c, x)} className={CELL} />),
        ])}
      </div>
      <Refusal text={note} className="mt-2 text-xs" />
      <p className="mt-3 text-xs text-muted">{t('Start turns {output} on. The steps run one after another, {total} s in all, then the supply turns it off and keeps the last step\'s voltage and current limit as its settings.', { output: name, total: total.toLocaleString('en') })}</p>
    </Panel>
  );
}
