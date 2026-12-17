// The Tektronix DVM (option DVM, MDO3000): the reading, its trend and the panel's statistics beside the scope's own
// (its history and the minimum / maximum since Reset), the frequency beside an AC reading; mode, source channel and
// auto range on the side. Laid out as the other meters (src/vb/views/VbDmm.tsx).
import { clsx } from 'clsx';
import { Download, RotateCcw } from 'lucide-react';
import { useMemo, useRef } from 'react';
import uPlot from 'uplot';
import { fmtStable } from '../../format';
import { downloadCsv } from '../../io/core';
import { N_, t } from '../../i18n';
import { axis, legendIn, legendValue, Plot } from '../../Plot';
import { decimate } from '../../recording';
import { heldIdx, spanAtLeast, windowExtent } from '../../stats';
import { METER_STEPS, MeterDistribution, MeterStats, MeterTrend } from '../../views/dmmTrend';
import { useDev } from '../../store';
import { colors } from '../../theme';
import { Btn, CH_COLOR, Panel, Seg, SIDE, SPLIT, Stat, Toggle, useNow } from '../../ui';
import { dvmCsv, dvmReset, dvmTrend } from '../io';
import { DVM_MODES, dvmUnit, type TekDvmMode, type TekDvmReading } from '../model';
import { useTek } from '../store';

const DIGITS = 4; // the scope's readout: 7.113E-01
const si = (v: number | null, unit: string, digits = DIGITS) => (v === null ? '—' : fmtStable(v, unit, digits).text);
const setDvm = (p: Partial<ReturnType<typeof useTek.getState>['dvm']>) => useTek.getState().patch('dvm', p);

export function TekDvmView() {
  return (
    <div className={SPLIT}>
      <div className="min-w-0 space-y-4">
        <Readout />
        <MeterTrend line={(legend, win) => <TrendLine legend={legend} win={win} />} hist={(legend) => <Distribution legend={legend} />} />
        <Statistics />
      </div>
      <aside className={`space-y-4 ${SIDE}`}>
        <ModePanel />
        <InputPanel />
        <RecordPanel />
      </aside>
    </div>
  );
}

const MODE_LABEL: Record<TekDvmMode, string> = { OFF: N_('Off'), DC: N_('DC'), ACRMS: N_('AC RMS'), ACDCRMS: N_('AC+DC RMS'), FREQUENCY: N_('Frequency') };

function Readout() {
  const d = useTek((s) => s.dvm), r = useTek((s) => s.dvmReading), note = useTek((s) => s.dvmNote), ranging = useTek((s) => s.dvmRanging);
  useTek((s) => s.dvmCount);
  const unit = dvmUnit(d.mode), live = d.mode !== 'OFF' && r?.v != null && !ranging;
  const badge = 'rounded border px-1.5 py-0.5';
  return (
    <Panel title={d.mode === 'OFF' ? t('Multimeter') : t(MODE_LABEL[d.mode])} right={
      <div className="flex gap-1.5 text-xs font-semibold">
        <span className={`${badge} border-border`} style={{ color: CH_COLOR[d.src] }}>CH{d.src + 1}</span>
        {d.auto && <span className={`${badge} border-border text-muted`}>{t('AUTO')}</span>}
        {ranging && <span className={`${badge} border-amber/50 text-amber`}>{t('RANGING')}</span>}
        {live && <span className={`${badge} border-success/50 text-success`}>{t('LIVE')}</span>}
      </div>
    }>
      {d.mode === 'OFF'
        ? <p className="py-10 text-center text-sm text-muted">{t('The DVM is off: pick a mode to measure.')}</p>
        : <BigValue r={r} unit={unit} live={live} />}
      {d.mode !== 'OFF' && r?.freq != null && <p className="-mt-3 mb-2 text-center font-mono text-lg text-muted">{si(r.freq, 'Hz', 5)}</p>}
      {d.mode !== 'OFF' && <ReadoutNote note={note} ranging={ranging} waiting={r === null || r.v === null} />}
    </Panel>
  );
}

function BigValue({ r, unit, live }: { r: TekDvmReading | null; unit: string; live: boolean }) {
  const prev = useRef<number | undefined>(undefined);
  let text = '—', shown = unit;
  if (r?.v != null) {
    const f = fmtStable(r.v, unit, unit === 'Hz' ? 5 : DIGITS, prev.current);
    prev.current = f.exp;
    const i = f.text.lastIndexOf(' ');
    [text, shown] = [f.text.slice(0, i), f.text.slice(i + 1)];
  }
  return (
    <div className="@container flex items-end justify-center gap-4 py-6">
      <span className={clsx('font-mono text-[length:clamp(3rem,14cqw,7rem)] leading-none font-bold tabular-nums', live ? 'text-accent' : 'text-muted')}
        style={live ? { textShadow: '0 0 28px color-mix(in srgb, var(--color-accent) var(--glow-text), transparent)' } : undefined}>
        {text}
      </span>
      <span className="mb-2 font-mono text-3xl font-semibold text-muted">{shown}</span>
    </div>
  );
}

// Why the reading is missing or doubtful: auto range still moving the V/div, the scope's qualifier, or no value yet.
function ReadoutNote({ note, ranging, waiting }: { note: string | null; ranging: boolean; waiting: boolean }) {
  const text = ranging ? t('Auto range is setting the channel\'s V/div: readings until it settles are left out.')
    : note ? t('The scope says: {note}', { note })
      : waiting ? t('No value yet: the DVM measures after a change, or finds nothing to measure.') : null;
  return text && <p className={clsx('mb-2 text-center text-xs', ranging || note ? 'text-amber' : 'text-muted')}>{text}</p>;
}

// ---------------------------------------------------------------- trend (MeterTrend: Line or Histogram)

// The readings over time, stepped; Y fitted to the window, never narrower than ±20 counts. Gaps: no value, ranging.
function TrendLine({ legend, win }: { legend: React.RefObject<HTMLDivElement | null>; win: number }) {
  const count = useTek((s) => s.dvmCount), unit = useTek((s) => dvmUnit(s.dvm.mode));
  const lsd = dvmTrend.stats.lsd || 1e-3;
  const theme = useDev((s) => s.theme);
  const now = useNow(), rec = dvmTrend.rec;
  const x1 = Math.max(now, rec.last ?? 0), x0 = win ? x1 - win : (rec.first ?? x1 - 10);
  const trace = useMemo(() => decimate(rec, x0, x1), [count, x0, x1]);
  const opts = useMemo<Omit<uPlot.Options, 'width' | 'height'>>(() => ({
    legend: legendIn(legend),
    cursor: { y: false, drag: { x: false }, dataIdx: (u, _s, near, x) => heldIdx(u.data[0], near, x) },
    scales: { x: { time: true, auto: false }, y: { range: (_u, mn, mx) => uPlot.rangeNum(...spanAtLeast(mn, mx, 40 * lsd), 0.1, true) as [number, number] } },
    axes: [{ ...axis(), space: 70 }, { ...axis(), size: 80, values: (_u, ticks) => ticks.map((v) => si(v, unit, 4)) }],
    series: [{}, { label: t('Reading'), value: legendValue((v) => si(v, unit)), stroke: colors().accent, width: 1.5, paths: METER_STEPS, points: { show: false } }],
  }), [unit, theme, legend, lsd]);
  const [lo] = windowExtent(trace.t, trace.v, x0, x1);
  return (
    <div className="relative">
      <Plot opts={opts} data={[trace.t, trace.v]} x={[x0, x1]} className="h-64" />
      {!Number.isFinite(lo) && <p className="pointer-events-none absolute inset-0 grid place-items-center text-xs text-muted">{t('No readings in this window yet')}</p>}
    </div>
  );
}

// One bar per display count (the readout's last digit).
function Distribution({ legend }: { legend: React.RefObject<HTMLDivElement | null> }) {
  const count = useTek((s) => s.dvmCount), unit = useTek((s) => dvmUnit(s.dvm.mode)), center = useTek((s) => s.dvmReading?.v ?? 0);
  return <MeterDistribution legend={legend} stats={dvmTrend.stats} center={center} unit={unit} digits={DIGITS} count={count} />;
}

// ---------------------------------------------------------------- statistics: the panel's, then the scope's own
function Statistics() {
  useTek((s) => s.dvmCount);
  const unit = useTek((s) => dvmUnit(s.dvm.mode)), r = useTek((s) => s.dvmReading);
  return (
    <MeterStats stats={dvmTrend.stats} fmt={(x) => si(x, unit)}>
      <p className="mt-4 mb-2 text-xs text-muted">{t('The scope\'s own: its history, and the minimum and maximum since the mode or source changed or Reset')}</p>
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 2xl:grid-cols-5">
        <Stat label={t('History average')} value={si(r?.avg ?? null, unit)} />
        <Stat label={t('History minimum')} value={si(r?.min ?? null, unit)} tone="text-success" />
        <Stat label={t('History maximum')} value={si(r?.max ?? null, unit)} tone="text-danger" />
        <Stat label={t('Minimum since reset')} value={si(r?.infMin ?? null, unit)} tone="text-success" />
        <Stat label={t('Maximum since reset')} value={si(r?.infMax ?? null, unit)} tone="text-danger" />
      </div>
    </MeterStats>
  );
}

// ---------------------------------------------------------------- controls
function ModePanel() {
  const mode = useTek((s) => s.dvm.mode);
  return (
    <Panel title={t('Mode')}>
      <div className="grid grid-cols-2 gap-2">
        {[...DVM_MODES.map((m) => m.id), 'OFF' as const].map((m) => (
          <button key={m} onClick={() => setDvm({ mode: m })} aria-pressed={mode === m}
            className={clsx('rounded-md border px-3 py-2 text-sm font-medium', mode === m ? 'border-accent bg-accent text-on-accent' : 'border-border bg-canvas text-muted hover:text-fg')}>
            {t(MODE_LABEL[m])}
          </button>
        ))}
      </div>
    </Panel>
  );
}

function InputPanel() {
  const d = useTek((s) => s.dvm), n = useTek((s) => s.info?.channels ?? 4);
  return (
    <Panel title={t('Input')}>
      <div className="space-y-3">
        <Seg value={d.src} onChange={(src) => setDvm({ src })} options={Array.from({ length: n }, (_, k) => ({ id: k, label: `CH${k + 1}` }))} />
        <Toggle label={t('Auto range')} on={d.auto} onChange={(auto) => setDvm({ auto })} />
        <p className="text-xs text-muted">
          {d.auto
            ? t('Auto range moves the channel\'s V/div until the signal fits, about one step a second.')
            : t('The DVM measures through the channel at its V/div: a signal past the screen\'s range reads wrong, with no warning from the scope. The channel need not be on.')}
        </p>
      </div>
    </Panel>
  );
}

function RecordPanel() {
  const count = useTek((s) => s.dvmCount), unit = useTek((s) => dvmUnit(s.dvm.mode));
  return (
    <Panel title={t('Recording')}>
      <div className="flex flex-wrap gap-2">
        <Btn onClick={() => void dvmReset()} title={t('Reset the scope\'s DVM history and minimum / maximum, and clear the panel\'s recording')}>
          <RotateCcw size={13} /> {t('Reset')}
        </Btn>
        <Btn disabled={!count} onClick={() => downloadCsv('tek-dvm', dvmCsv(unit))} title={t('Download the readings as CSV')}>
          <Download size={13} /> CSV
        </Btn>
      </div>
      <p className="mt-2 text-xs text-muted">{t('Readings are recorded while this page is shown; a mode or source change starts a new recording.')}</p>
    </Panel>
  );
}
