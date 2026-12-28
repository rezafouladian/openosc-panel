// The VirtualBench power supply: three outputs (+6 V, +25 V, −25 V) behind one enable, with ±25 V tracking. Each
// output's setpoint and current limit, and while enabled its measured voltage, current and regulation (CV / CC), with
// their trend.
import { clsx } from 'clsx';
import { Link2, Power } from 'lucide-react';
import { useState } from 'react';
import { clamp, fmtStable, fmtVolt, parseSI } from '../../format';
import { t } from '../../i18n';
import { Btn, Panel, Refusal, Row, SiField, Toggle } from '../../ui';
import { usePicture } from '../../views/pip';
import { supplyPicture } from '../../views/supplyPicture';
import { SupplyTrend } from '../../views/SupplyTrend';
import { psTrend } from '../io';
import { PS_LABELS, psLimits } from '../model';
import { patchPsOut, useVb } from '../store';

const field = 'w-28 rounded-md border border-border bg-canvas px-2 py-1 text-right font-mono text-sm outline-none focus:border-accent';
const fmtAmp = (a: number) => fmtStable(a, 'A', 4).text;
const TREND_FMT = { v: fmtVolt, i: fmtAmp }, TREND_LEAST = { v: 0.05, i: 0.005 };

export function VbPower() {
  const on = useVb((s) => s.ps.on);
  const tracking = useVb((s) => s.ps.tracking);
  const patch = useVb((s) => s.patch);
  usePicture(() => {
    const { ps, psRead } = useVb.getState();
    return supplyPicture(ps.out.map((set, i) => ({ name: PS_LABELS[i], on: ps.on, read: psRead?.[i] ?? null, set })), psRead, [], { volt: fmtVolt, amp: fmtAmp });
  });
  return (
    <div className="mx-auto max-w-5xl space-y-4">
      <Panel
        title={t('Power supply')}
        right={
          <Btn tone={on ? 'success' : 'neutral'} active={on} onClick={() => patch('ps', { on: !on })} title={t('All three outputs turn on and off together')}>
            <Power size={13} /> {on ? t('Outputs on') : t('Outputs off')}
          </Btn>
        }
      >
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="text-xs text-muted">{t('Set the voltage and current limit of each output, then turn the outputs on. Changes apply to live outputs at once.')}</p>
          <div className="w-64"><Toggle label={t('Track ±25 V')} on={tracking} onChange={(tr) => patch('ps', { tracking: tr })} /></div>
        </div>
      </Panel>
      <div className="grid gap-4 md:grid-cols-3">
        {PS_LABELS.map((_, i) => <Output key={i} i={i} />)}
      </div>
      <SupplyTrend rec={psTrend} count={useVb((s) => s.psCount)} file="virtualbench-supply" labels={PS_LABELS} fmt={TREND_FMT} least={TREND_LEAST} pick empty={t('Recorded while the outputs are on')} />
    </div>
  );
}

function Output({ i }: { i: number }) {
  const out = useVb((s) => s.ps.out[i]);
  const on = useVb((s) => s.ps.on);
  const tracking = useVb((s) => s.ps.tracking);
  const read = useVb((s) => s.psRead?.[i] ?? null);
  const [note, setNote] = useState<string | null>(null);
  const lim = useVb((s) => psLimits(s.info?.model)[i]);
  const tracked = tracking && i === 2; // −25 V follows +25 V
  const commit = (unit: 'V' | 'A', text: string) => {
    const v = parseSI(text, unit), [lo, hi] = unit === 'V' ? lim.v : lim.i, fmt = unit === 'V' ? fmtVolt : fmtAmp;
    if (v === null) return setNote(t('"{text}" is not a number.', { text: text.trim() }));
    setNote(v < lo || v > hi ? t('This output takes {lo} … {hi}.', { lo: fmt(lo), hi: fmt(hi) }) : null);
    patchPsOut(i, unit === 'V' ? { v: clamp(v, lo, hi) } : { i: clamp(v, lo, hi) });
  };
  const mode = read ? (read.cc ? 'CC' : 'CV') : null;
  return (
    <Panel
      title={<span className="font-mono">{PS_LABELS[i]}</span>}
      right={mode && <span className={clsx('rounded border px-1.5 py-0.5 text-xs font-semibold', mode === 'CC' ? 'border-amber/50 text-amber' : 'border-success/50 text-success')}>{mode}</span>}
    >
      <div className={clsx('space-y-1 py-3 text-center font-mono tabular-nums', on ? 'text-fg' : 'text-muted')}>
        <div className={clsx('text-4xl font-bold', on && (mode === 'CC' ? 'text-amber' : 'text-success'))}>{read ? fmtVolt(read.v) : on ? '…' : t('OFF')}</div>
        <div className="text-lg">{read ? fmtAmp(read.i) : ' '}</div>
        <div className="text-xs text-muted">{read ? fmtStable(Math.abs(read.v * read.i), 'W', 3).text : ' '}</div>
      </div>
      <div className="space-y-2 border-t border-border pt-3">
        <Row label={t('Voltage')}>
          {tracked ? <span className="flex items-center gap-1 font-mono text-sm text-muted"><Link2 size={12} /> {fmtVolt(out.v)}</span>
            : <SiField label={t('{output} voltage', { output: PS_LABELS[i] })} value={out.v} fmt={fmtVolt} onCommit={(x) => commit('V', x)} className={field} />}
        </Row>
        <Row label={t('Current limit')}>
          <SiField label={t('{output} current limit', { output: PS_LABELS[i] })} value={out.i} fmt={fmtAmp} onCommit={(x) => commit('A', x)} className={field} />
        </Row>
        <Refusal text={note} />
      </div>
    </Panel>
  );
}
