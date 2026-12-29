// The Tektronix DVM (option DVM, MDO3000): the reading, its trend and the panel's statistics beside the scope's own
// (its history and the minimum / maximum since Reset), the frequency beside an AC reading; mode, source channel and
// auto range on the side. Laid out as the other meters (src/vb/views/VbDmm.tsx). On the scope's page: a small panel (TekDvmFold).
import { clsx } from 'clsx';
import { fmtStable } from '../../format';
import { downloadCsv } from '../../io/core';
import { N_, t } from '../../i18n';
import { dbViews } from '../../views/DbLevel';
import { METER_COLUMN, MeterBigValue, MeterEmptyNote, MeterStats, MeterTrendViews, pipFacts, PipOf, type MeterPip } from '../../views/meterTrend';
import { colors } from '../../theme';
import { CH_COLOR, Panel, Seg, Select, SIDE, SPLIT, Stat, Toggle } from '../../ui';
import { MeterBadges, MeterLogging, meterTags } from '../../views/MeterLogging';
import { MeterFold, SmallExtremes, SmallMeterHead } from '../../views/MeterFold';
import { MeterRecording, SavedOffer } from '../../views/SavedRec';
import { dvmCsv, dvmFull, dvmLog, dvmReset, dvmSaving, dvmTrend, pauseDvm, setTab } from '../io';
import { DVM_MODES, dvmUnit, type TekDvm, type TekDvmMode, type TekDvmReading } from '../model';
import { useTek, type TekState } from '../store';

const DIGITS = 4; // the scope's readout: 7.113E-01
const si = (v: number | null, unit: string, digits = DIGITS) => (v === null ? '—' : fmtStable(v, unit, digits).text);
const setDvm = (p: Partial<ReturnType<typeof useTek.getState>['dvm']>) => useTek.getState().patch('dvm', p);

export function TekDvmView() {
  return (
    <div className={SPLIT}>
      <div className={METER_COLUMN}>
        <SavedNotice />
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
const MODES: TekDvmMode[] = [...DVM_MODES.map((m) => m.id), 'OFF'];

const unitNow = (s: TekState) => dvmUnit(s.dvm.mode, s.units[s.dvm.src]);
const dvmName = (d: TekDvm) => `${t(MODE_LABEL[d.mode])} CH${d.src + 1}`;
function SavedNotice() {
  const offer = useTek((s) => s.savedOffer);
  if (!offer) return null;
  const name = offer.known ? dvmName(offer.setup) : '';
  return <SavedOffer offer={offer} name={name} hint={t('Restore switches the meter to {name} and carries on recording.', { name })}
    restore={() => dvmSaving.restore()} discard={dvmSaving.discard} />;
}

function Readout() {
  const d = useTek((s) => s.dvm), r = useTek((s) => s.dvmReading), note = useTek((s) => s.dvmNote), ranging = useTek((s) => s.dvmRanging), paused = useTek((s) => s.dvmPaused);
  useTek((s) => s.dvmCount);
  const unit = useTek(unitNow), live = d.mode !== 'OFF' && r?.v != null && !ranging && !paused, pip = pipOf(useTek.getState(), live);
  return (
    <Panel title={d.mode === 'OFF' ? t('Multimeter') : t(MODE_LABEL[d.mode])} right={<Badges live={live} />}>
      {d.mode === 'OFF'
        ? <p className="py-10 text-center text-sm text-muted">{t('The DVM is off: pick a mode to measure.')}<PipOf picture={{ ...pip, reading: { text: t('Off'), unit: '', tone: 'muted' } }} /></p>
        : <BigValue r={r} unit={unit} live={live} pip={pip} />}
      {d.mode !== 'OFF' && r?.freq != null && <p className="-mt-3 mb-2 text-center font-mono text-lg text-muted">{si(r.freq, 'Hz', 5)}</p>}
      {d.mode !== 'OFF' && <ReadoutNote note={note} ranging={ranging} waiting={!paused && (r === null || r.v === null)} />}
      <div className="flex justify-around border-t border-border pt-3 text-xs empty:hidden"><Db.Level /></div>
    </Panel>
  );
}

// The picture-in-picture window around the reading.
function pipOf({ units, dvm: d, dvmReading: r, dvmNote: note, dvmRanging: ranging, dvmPaused: paused, dvmLog: { phase } }: TekState, live: boolean): MeterPip {
  const off = d.mode === 'OFF', facts = pipFacts(r?.freq != null ? [si(r.freq, 'Hz', 5)] : [], dvmTrend.stats, (x) => si(x, dvmUnit(d.mode, units[d.src])));
  return {
    title: off ? t('Multimeter') : dvmName(d), tags: meterTags({ auto: d.auto, phase, ranging, paused, live }), data: r, frozen: paused || off,
    rows: off ? [] : note ? [{ parts: t('The scope says: {note}', { note }).split(' '), sep: ' ', color: colors().amber }, facts] : [facts],
  };
}

// The source channel in its colour, then the DVM's state.
function Badges({ live }: { live: boolean }) {
  const d = useTek((s) => s.dvm), ranging = useTek((s) => s.dvmRanging), paused = useTek((s) => s.dvmPaused);
  return (
    <MeterBadges auto={d.auto} phase={useTek((s) => s.dvmLog.phase)} {...{ ranging, paused, live }}>
      <span className="rounded border border-border px-1.5 py-0.5" style={{ color: CH_COLOR[d.src] }}>CH{d.src + 1}</span>
    </MeterBadges>
  );
}

// None while auto range moves the V/div (clipped).
const readingNow = (s: TekState) => (s.dvmRanging ? null : (s.dvmReading?.v ?? null));
// AC RMS: the reading's dB level and its settings (views/DbLevel.tsx).
const Db = dbViews(() => useTek((s) => s.dvm.mode === 'ACRMS' && unitNow(s) === 'V'), () => useTek(readingNow), () => useTek((s) => s.dbRef), (dbRef) => useTek.getState().set({ dbRef }));

function BigValue({ r, unit, live, small, pip }: { r: TekDvmReading | null; unit: string; live: boolean; small?: boolean; pip?: MeterPip }) {
  return <MeterBigValue small={small} pip={pip} value={r?.v ?? null} over={false} unit={unit} live={live} digits={unit === 'Hz' ? 5 : DIGITS} />;
}

// Why the reading is missing or doubtful: auto range still moving the V/div, the scope's qualifier, or no value yet.
function ReadoutNote({ note, ranging, waiting }: { note: string | null; ranging: boolean; waiting: boolean }) {
  const text = ranging ? t('Auto range is setting the channel\'s V/div: readings until it settles are left out.')
    : note ? t('The scope says: {note}', { note })
      : waiting ? t('No value: the DVM is starting over after a change, or the signal is past the channel\'s range (raise its V/div, or turn on auto range).') : null;
  return text && <p className={clsx('mb-2 text-center text-xs', ranging || note ? 'text-amber' : 'text-muted')}>{text}</p>;
}

// ---------------------------------------------------------------- trend: the line (gaps: no value, ranging, paused) or
// the distribution, one bar per count of the readout's last digit
function Trend() {
  const count = useTek((s) => s.dvmCount), unit = useTek(unitNow), center = useTek((s) => s.dvmReading?.v ?? 0);
  const paused = useTek((s) => s.dvmPaused), offered = useTek((s) => s.savedOffer !== null), lsd = useTek((s) => dvmTrend.stats.lsd || s.dvmReading?.lsd || 1e-3);
  return <MeterTrendViews rec={dvmTrend.rec} count={count} log={dvmLog} logState={useTek((s) => s.dvmLog)} still={paused || dvmFull()} unit={unit} center={center} stats={dvmTrend.stats}
    lsd={lsd} digits={DIGITS} manual={null}
    empty={(shown) => <MeterEmptyNote shown={shown} offered={offered} paused={paused} over={false} full={dvmFull()} />} />;
}

// ---------------------------------------------------------------- statistics: the panel's, then the scope's own
function Statistics() {
  useTek((s) => s.dvmCount);
  const unit = useTek(unitNow), r = useTek((s) => s.dvmReading);
  return (
    <MeterStats stats={dvmTrend.stats} fmt={(x) => si(x, unit)}>
      <p className="mt-4 mb-2 text-xs text-muted">{t('The scope\'s own: its history, and the minimum and maximum since the mode or source changed or Clear')}</p>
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
        {MODES.map((m) => (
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

const sources = (n: number) => Array.from({ length: n }, (_, k) => ({ id: k, label: `CH${k + 1}` }));
const AutoRange = () => <Toggle label={t('Auto range')} on={useTek((s) => s.dvm.auto)} onChange={(auto) => setDvm({ auto })} />;

function InputPanel() {
  const d = useTek((s) => s.dvm), n = useTek((s) => s.info?.channels ?? 4);
  return (
    <Panel title={t('Input')}>
      <div className="space-y-3">
        <Seg value={d.src} onChange={(src) => setDvm({ src })} options={sources(n)} />
        <AutoRange />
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
  const unit = useTek(unitNow), paused = useTek((s) => s.dvmPaused), off = useTek((s) => s.dvm.mode === 'OFF');
  const log = useTek((s) => s.dvmLog), value = useTek(readingNow);
  useTek((s) => s.dvmCount); // re-render per reading
  return (
    <MeterRecording paused={paused} count={dvmTrend.rec.valid} full={dvmFull()} offered={useTek((s) => s.savedOffer !== null)}
      note={`${t('Readings are recorded while this page or the scope\'s is shown, and saved in the browser. A mode or source change starts a new recording; Clear also resets the scope\'s own history, minimum and maximum.')} ${t('The conditions below are watched only then too.')}`}
      saveState={useTek((s) => s.saveState)} restored={useTek((s) => s.restored)}
      pause={() => pauseDvm(!paused)} clear={() => void dvmReset()} csv={() => downloadCsv('tek-dvm', dvmCsv(unit))}>
      {!off && <MeterLogging log={dvmLog} state={log} rec={dvmTrend.rec} unit={unit} value={value} check={() => null} />}
    </MeterRecording>
  );
}

// ---------------------------------------------------------------- on the scope's page
// Its reading in a line: folded, and in the PNG. Empty: off, paused, or no value.
export function dvmText(s: TekState) {
  const v = s.dvm.mode === 'OFF' || s.dvmPaused ? null : readingNow(s);
  return v === null ? '' : `${dvmName(s.dvm)} ${si(v, unitNow(s), s.dvm.mode === 'FREQUENCY' ? 5 : DIGITS)}`;
}

// The DVM as a small panel over the scope's settings, as the scope's own screen shows it beside the traces: the reading, its
// extremes since the mode or source changed, and its settings. Folded: the reading alone. The rest is on the Multimeter page.
export function TekDvmFold() {
  const has = useTek((s) => !!s.info?.dvm), mode = useTek((s) => s.dvm.mode), off = mode === 'OFF';
  const text = useTek(dvmText), paused = useTek((s) => s.dvmPaused), src = useTek((s) => s.dvm.src), n = useTek((s) => s.info?.channels ?? 4);
  const offered = useTek((s) => s.savedOffer !== null);
  if (!has) return null;
  return (
    <MeterFold keep="openosc-panel-tek-dvm-fold" summary={off ? t('off') : paused ? t('PAUSED') : text || '—'} onPage={() => setTab('dvm')} offered={offered}>
      {!off && <SmallReadout />}
      <div className="flex justify-between gap-2">
        <Select label={t('Multimeter mode')} value={mode} options={MODES.map((id) => ({ id, label: t(MODE_LABEL[id]) }))} onChange={(m) => setDvm({ mode: m })} />
        <Select label={t('Multimeter source')} value={src} options={sources(n)} onChange={(k) => setDvm({ src: k })} />
      </div>
      <AutoRange />
    </MeterFold>
  );
}

function SmallReadout() {
  const unit = useTek(unitNow), r = useTek((s) => s.dvmReading), note = useTek((s) => s.dvmNote), ranging = useTek((s) => s.dvmRanging), paused = useTek((s) => s.dvmPaused);
  const none = (r?.v ?? null) === null, live = !none && !ranging && !paused;
  return (
    <div>
      <SmallMeterHead badges={<Badges live={live} />} paused={paused} resume={() => pauseDvm(false)} />
      <BigValue small r={r} unit={unit} live={live} />
      {r && <Extremes r={r} unit={unit} />}
      <ReadoutNote note={note} ranging={ranging} waiting={!paused && none} />
    </div>
  );
}

// Under the small reading: the frequency beside an AC one, the scope's minimum and maximum.
function Extremes({ r, unit }: { r: TekDvmReading; unit: string }) {
  return <>
    {r.freq !== null && <p className="text-center font-mono text-sm text-muted">{si(r.freq, 'Hz', 5)}</p>}
    <SmallExtremes min={si(r.infMin, unit)} max={si(r.infMax, unit)} titles={[t('Minimum since reset'), t('Maximum since reset')]} />
  </>;
}
