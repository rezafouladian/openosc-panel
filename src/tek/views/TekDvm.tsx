// The Tektronix DVM (option DVM, MDO3000): the reading, its trend and the panel's statistics beside the scope's own
// (its history and the minimum / maximum since Reset), the frequency beside an AC reading; mode, source channel and
// auto range on the side. Laid out as the other meters (src/vb/views/VbDmm.tsx).
import { clsx } from 'clsx';
import { Download, Pause, Play, RotateCcw } from 'lucide-react';
import { fmtStable } from '../../format';
import { downloadCsv } from '../../io/core';
import { N_, t } from '../../i18n';
import { dbViews } from '../../views/DbLevel';
import { ChartNote, METER_COLUMN, MeterBigValue, MeterStats, MeterTrendViews } from '../../views/meterTrend';
import { Btn, CH_COLOR, Panel, Seg, SIDE, SPLIT, Stat, Toggle } from '../../ui';
import { MeterLogging, PhaseBadge } from '../../views/MeterLogging';
import { dvmCsv, dvmFull, dvmLog, dvmReset, dvmTrend, pauseDvm } from '../io';
import { DVM_MODES, dvmUnit, type TekDvmMode, type TekDvmReading } from '../model';
import { useTek, type TekState } from '../store';

const DIGITS = 4; // the scope's readout: 7.113E-01
const si = (v: number | null, unit: string, digits = DIGITS) => (v === null ? '—' : fmtStable(v, unit, digits).text);
const setDvm = (p: Partial<ReturnType<typeof useTek.getState>['dvm']>) => useTek.getState().patch('dvm', p);

export function TekDvmView() {
  return (
    <div className={SPLIT}>
      <div className={METER_COLUMN}>
        <Readout />
        <Trend />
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
  const d = useTek((s) => s.dvm), r = useTek((s) => s.dvmReading), note = useTek((s) => s.dvmNote), ranging = useTek((s) => s.dvmRanging), paused = useTek((s) => s.dvmPaused);
  useTek((s) => s.dvmCount);
  const unit = dvmUnit(d.mode), live = d.mode !== 'OFF' && r?.v != null && !ranging && !paused;
  return (
    <Panel title={d.mode === 'OFF' ? t('Multimeter') : t(MODE_LABEL[d.mode])} right={<Badges live={live} />}>
      {d.mode === 'OFF'
        ? <p className="py-10 text-center text-sm text-muted">{t('The DVM is off: pick a mode to measure.')}</p>
        : <BigValue r={r} unit={unit} live={live} />}
      {d.mode !== 'OFF' && r?.freq != null && <p className="-mt-3 mb-2 text-center font-mono text-lg text-muted">{si(r.freq, 'Hz', 5)}</p>}
      {d.mode !== 'OFF' && <ReadoutNote note={note} ranging={ranging} waiting={!paused && (r === null || r.v === null)} />}
      <div className="flex justify-around border-t border-border pt-3 text-xs empty:hidden"><Db.Level /></div>
    </Panel>
  );
}

// The source channel in its colour, then the DVM's state.
function Badges({ live }: { live: boolean }) {
  const d = useTek((s) => s.dvm), ranging = useTek((s) => s.dvmRanging), paused = useTek((s) => s.dvmPaused);
  const badge = 'rounded border px-1.5 py-0.5';
  return (
    <div className="flex gap-1.5 text-xs font-semibold">
      <span className={`${badge} border-border`} style={{ color: CH_COLOR[d.src] }}>CH{d.src + 1}</span>
      {d.auto && <span className={`${badge} border-border text-muted`}>{t('AUTO')}</span>}
      <PhaseBadge phase={useTek((s) => s.dvmLog.phase)} />
      {ranging && <span className={`${badge} border-amber/50 text-amber`}>{t('RANGING')}</span>}
      {paused && <span className={`${badge} border-amber/50 text-amber`}>{t('PAUSED')}</span>}
      {live && <span className={`${badge} border-success/50 text-success`}>{t('LIVE')}</span>}
    </div>
  );
}

// None while auto range moves the V/div (clipped).
const readingNow = (s: TekState) => (s.dvmRanging ? null : (s.dvmReading?.v ?? null));
// AC RMS: the reading's dB level and its settings (views/DbLevel.tsx).
const Db = dbViews(() => useTek((s) => s.dvm.mode === 'ACRMS'), () => useTek(readingNow), () => useTek((s) => s.dbRef), (dbRef) => useTek.getState().set({ dbRef }));

function BigValue({ r, unit, live }: { r: TekDvmReading | null; unit: string; live: boolean }) {
  return <MeterBigValue value={r?.v ?? null} over={false} unit={unit} live={live} digits={unit === 'Hz' ? 5 : DIGITS} />;
}

// Why the reading is missing or doubtful: auto range still moving the V/div, the scope's qualifier, or no value yet.
function ReadoutNote({ note, ranging, waiting }: { note: string | null; ranging: boolean; waiting: boolean }) {
  const text = ranging ? t('Auto range is setting the channel\'s V/div: readings until it settles are left out.')
    : note ? t('The scope says: {note}', { note })
      : waiting ? t('No value yet: the DVM measures after a change, or finds nothing to measure.') : null;
  return text && <p className={clsx('mb-2 text-center text-xs', ranging || note ? 'text-amber' : 'text-muted')}>{text}</p>;
}

// ---------------------------------------------------------------- trend: the line (gaps: no value, ranging, paused) or
// the distribution, one bar per count of the readout's last digit
function Trend() {
  const count = useTek((s) => s.dvmCount), unit = useTek((s) => dvmUnit(s.dvm.mode)), center = useTek((s) => s.dvmReading?.v ?? 0);
  const paused = useTek((s) => s.dvmPaused), lsd = useTek((s) => dvmTrend.stats.lsd || s.dvmReading?.lsd || 1e-3);
  return <MeterTrendViews rec={dvmTrend.rec} count={count} log={dvmLog} logState={useTek((s) => s.dvmLog)} still={paused || dvmFull()} unit={unit} center={center} stats={dvmTrend.stats}
    lsd={lsd} digits={DIGITS} manual={null}
    empty={(shown) => !shown && <ChartNote text={paused ? t('Paused: press "Resume" to chart readings and collect statistics') : t('No readings in this window yet')} />} />;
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
      <Db.Settings />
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
  const unit = useTek((s) => dvmUnit(s.dvm.mode)), paused = useTek((s) => s.dvmPaused), off = useTek((s) => s.dvm.mode === 'OFF');
  const log = useTek((s) => s.dvmLog), value = useTek(readingNow);
  useTek((s) => s.dvmCount); // re-render per reading
  return (
    <Panel title={t('Recording')}>
      <div className="flex flex-wrap gap-2">
        <Btn onClick={() => pauseDvm(!paused)} active={paused}>{paused ? <><Play size={13} /> {t('Resume')}</> : <><Pause size={13} /> {t('Pause')}</>}</Btn>
        <Btn onClick={() => void dvmReset()} title={t('Reset the scope\'s DVM history and minimum / maximum, and clear the panel\'s recording')}>
          <RotateCcw size={13} /> {t('Reset')}
        </Btn>
        <Btn disabled={!dvmTrend.rec.valid} onClick={() => downloadCsv('tek-dvm', dvmCsv(unit))} title={t('Download the readings as CSV')}>
          <Download size={13} /> CSV
        </Btn>
      </div>
      <p className="mt-2 text-xs text-muted">{t('Readings are recorded while this page is shown; a mode or source change starts a new recording.')} {t('The conditions below are watched only then too.')}</p>
      {!off && <MeterLogging log={dvmLog} state={log} rec={dvmTrend.rec} unit={unit} value={value} check={() => null} />}
    </Panel>
  );
}
