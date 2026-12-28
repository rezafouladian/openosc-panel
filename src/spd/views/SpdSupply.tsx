// The Siglent SPD3303X's page: CH1 and CH2 with their settings and measured output, how the two work together, CH3 (switched
// here, its voltage by the slide switch on the supply), the recording and the timer.
import { clsx } from 'clsx';
import { Link2, Power } from 'lucide-react';
import { useState } from 'react';
import { fmtStable } from '../../format';
import { t } from '../../i18n';
import { Btn, CH_COLOR, Panel, Refusal, Row, Seg } from '../../ui';
import { colors } from '../../theme';
import { NumField } from '../../views/NumField';
import { usePicture } from '../../views/pip';
import { supplyPicture } from '../../views/supplyPicture';
import * as spd from '../io';
import { SPD_MAX, together, type SpdMode, type SpdRead } from '../model';
import { patchOut, useSpd } from '../store';
import { useFormat } from './useFormat';
import { SpdTimer } from './SpdTimer';
import { SpdTrend } from './SpdTrend';

export function SpdSupply() {
  const mode = useSpd((s) => s.setup.mode), fmt = useFormat();
  usePicture(() => spdPicture(fmt));
  return (
    <div className="mx-auto max-w-6xl space-y-4">
      <Together />
      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-[1fr_1fr_16rem]">
        <Channel k={0} />
        <Channel k={1} />
        <Fixed />
      </div>
      <SpdTrend />
      {mode === 'ind' ? <SpdTimer /> : <Panel title={t('Timer')}><p className="text-xs text-muted">{t('The timer works only while the channels are independent.')}</p></Panel>}
    </div>
  );
}

// CH3 is left out: the supply tells nothing of it.
function spdPicture(fmt: Pick<ReturnType<typeof useFormat>, 'volt' | 'amp'>) {
  const { setup: { mode, out }, read } = useSpd.getState();
  const outs = out.map((o, k) => ({ name: `CH${k + 1}`, color: colors().ch[k], on: o.on, read: read[k], badge: !(mode === 'par' && k === 1), set: o }));
  return supplyPicture(outs, read, mode === 'ind' ? [] : [{ text: mode === 'ser' ? t('Series') : t('Parallel'), tone: 'accent' }], fmt);
}

// How CH1 and CH2 work together, and everything off.
function Together() {
  const { volt, amp } = useFormat();
  const mode = useSpd((s) => s.setup.mode), first = useSpd((s) => s.setup.out[0]), live = useSpd((s) => s.setup.out.some((o) => o.on) || s.setup.timer.some((x) => x.on));
  const patch = useSpd((s) => s.patch), sum = together(mode, first);
  const modes: { id: SpdMode; label: string }[] = [{ id: 'ind', label: t('Independent') }, { id: 'ser', label: t('Series') }, { id: 'par', label: t('Parallel') }];
  const pick = (to: SpdMode) => patch({ mode: to, ...(to === 'ind' ? {} : { out: [first, first] }) });
  return (
    <Panel title={t('Power supply')} right={<Btn tone="danger" onClick={() => void spd.allOff()} title={t('Turns CH1, CH2 and CH3 off at once')}><Power size={13} /> {t('All off')}</Btn>}>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <Seg value={mode} options={modes.map((m) => ({ ...m, disabled: live && m.id !== mode }))} onChange={pick} />
        <p className="min-w-0 flex-1 basis-60 text-xs text-muted">
          {live ? t('Turn CH1 and CH2 off to change how they work together.')
            : mode === 'ind' ? t('In series or parallel CH2 takes CH1\'s settings, and keeps them afterwards.') : null}
          {sum && <span className="block font-medium text-fg">
            {mode === 'ser' ? t('{v}, up to {i}, between CH2 + and CH1 −', { v: volt(sum.v), i: amp(sum.i) }) : t('{v}, up to {i}, at CH1\'s terminals', { v: volt(sum.v), i: amp(sum.i) })}
          </span>}
        </p>
      </div>
    </Panel>
  );
}

function Channel({ k }: { k: number }) {
  const { dp, volt, amp } = useFormat();
  const out = useSpd((s) => s.setup.out[k]), read = useSpd((s) => s.read[k]), mode = useSpd((s) => s.setup.mode), follows = mode !== 'ind' && k === 1;
  const [note, setNote] = useState<string | null>(null);
  const name = `CH${k + 1}`, round = (x: number) => +x.toFixed(dp);
  return (
    <Panel
      title={<span className="flex items-center gap-2 font-mono"><span className="size-2 rounded-full" style={{ background: CH_COLOR[k] }} />{name}</span>}
      right={follows ? <span className="flex items-center gap-1 text-xs text-muted"><Link2 size={12} /> {t('Follows CH1')}</span>
        : <Btn tone={out.on ? 'success' : 'neutral'} active={out.on} onClick={() => patchOut(k, { on: !out.on })} title={out.on ? t('Turn {output} off', { output: name }) : t('Turn {output} on', { output: name })}>
          <Power size={13} /> {out.on ? t('On') : t('Off')}
        </Btn>}
    >
      <Measured on={out.on} read={read} badge={!(follows && mode === 'par')} />
      {follows ? (
        <div className="space-y-2 border-t border-border pt-3 font-mono text-sm text-muted">
          <Row label={t('Voltage')}>{volt(out.v)}</Row>
          <Row label={t('Current limit')}>{amp(out.i)}</Row>
        </div>
      ) : (
        <div className="space-y-2 border-t border-border pt-3">
          <NumField label={t('Voltage')} value={out.v} unit="V" lo={0} hi={SPD_MAX.v} fmt={volt} onSet={(v) => patchOut(k, { v: round(v) })} setNote={setNote} />
          <NumField label={t('Current limit')} value={out.i} unit="A" lo={0} hi={SPD_MAX.i} fmt={amp} onSet={(i) => patchOut(k, { i: round(i) })} setNote={setNote} />
          <Refusal text={note} />
        </div>
      )}
    </Panel>
  );
}

// `badge`: CV / CC shown; not for CH2 in parallel, which always reports CC there.
function Measured({ on, read, badge }: { on: boolean; read: SpdRead | null; badge: boolean }) {
  const { volt, amp } = useFormat(), cc = badge && read?.cc;
  return (
    <div className={clsx('relative space-y-1 py-3 text-center font-mono tabular-nums', on ? 'text-fg' : 'text-muted')}>
      {read && badge && <span className={clsx('absolute right-0 top-0 rounded border px-1.5 py-0.5 text-xs font-semibold', cc ? 'border-amber/50 text-amber' : 'border-success/50 text-success')}
        title={cc ? t('Constant current: held at the current limit') : t('Constant voltage')}>{cc ? 'CC' : 'CV'}</span>}
      <div className={clsx('text-4xl font-bold', on && (cc ? 'text-amber' : 'text-success'))}>{read ? volt(read.v) : on ? '…' : t('OFF')}</div>
      <div className="text-lg">{read ? amp(read.i) : ' '}</div>
      <div className="text-xs text-muted">{read ? fmtStable(read.v * read.i, 'W', 4).text : ' '}</div>
    </div>
  );
}

// CH3: 2.5, 3.3 or 5 V by the switch on the supply. It tells nothing about it, not even whether it is on.
function Fixed() {
  const last = useSpd((s) => s.ch3);
  return (
    <Panel title={<span className="font-mono">CH3</span>} className="md:col-span-2 xl:col-span-1">
      <div className="space-y-3">
        <div className="flex gap-2">
          <Btn className="flex-1" onClick={() => void spd.setCh3(true)} title={t('Turn {output} on', { output: 'CH3' })}><Power size={13} /> {t('On')}</Btn>
          <Btn className="flex-1" onClick={() => void spd.setCh3(false)} title={t('Turn {output} off', { output: 'CH3' })}>{t('Off')}</Btn>
        </div>
        <p className="text-sm">{last === null ? t('Not switched from here yet') : last ? t('Last switched on from here') : t('Last switched off from here')}</p>
        <p className="text-xs text-muted">{t('2.5, 3.3 or 5 V, up to 3.2 A: set by the switch on the supply. The supply does not report CH3, so check its light for whether it is on.')}</p>
      </div>
    </Panel>
  );
}
