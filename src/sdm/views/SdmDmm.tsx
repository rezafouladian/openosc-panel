// The Siglent SDM3055 multimeter: readout, trend, statistics; function, range, NPLC and NULL on the side, laid out as
// the VirtualBench's and ZOYI's multimeter views (views/Dmm.tsx, vb/views/VbDmm.tsx).
import { useState } from 'react';
import { MeterRecording, SavedOffer } from '../../views/SavedRec';
import { dbViews } from '../../views/DbLevel';
import { MeterBadges, MeterLogging, meterTags } from '../../views/MeterLogging';
import { NumField } from '../../views/NumField';
import { fmtCharge, fmtStable, parseR } from '../../format';
import { t } from '../../i18n';
import { Btn, Panel, Refusal, Row, Seg, Select, SIDE, SiField, SPLIT, Stat, Toggle } from '../../ui';
import { MeterEmptyNote, FunctionButtons, manualYOf, METER_COLUMN, MeterBigValue, MeterMeta, MeterSettling, MeterStats, MeterRate, MeterTrendViews, pipFacts, type MeterPip, type YRange } from '../../views/meterTrend';
import { colors } from '../../theme';
import * as sdm from '../io';
import { CONT_OHMS, rangeUnit, readingUnit, voltageInput, sdmSpec, SDM_FUNCS, SDM_NPLCS, SDM_SENSORS, type SdmFunc, type SdmTrig } from '../model';
import { useSdm, type SdmSetup, type SdmState } from '../store';

const DIGITS = 6; // 5½ digits
const si = (v: number, unit: string, digits = DIGITS) => fmtStable(v, unit, digits).text;

export function SdmDmm() {
  return (
    <div className={`${SPLIT} @[77rem]/main:grid-cols-[1fr_320px]`}>
      <div className={METER_COLUMN}>
        <Readout />
        <SavedNotice />
        <Trend />
        <Statistics />
      </div>
      <aside className={`space-y-4 ${SIDE}`}>
        <FunctionPanel />
        <RangePanel />
        <RecordingPanel />
      </aside>
    </div>
  );
}

function Readout() {
  const setup = useSdm((s) => s.setup);
  const reading = useSdm((s) => s.reading);
  const paused = useSdm((s) => s.paused);
  const spec = sdmSpec(setup.func);
  const phase = useSdm((s) => s.log.phase), held = useSdm((s) => s.held);
  const live = reading !== null && reading.v !== null && !paused && !held, state = { auto: setup.auto && spec.ranges.length > 0, rel: setup.null, phase, paused, live };
  return (
    <Panel title={t(spec.label)} right={<MeterBadges {...state} />}>
      <MeterBigValue value={reading?.v ?? null} over={reading?.over ?? false} unit={readingUnit(setup)} live={live}
        pip={pipOf(useSdm.getState(), meterTags(state))} />
      {held && <HeldNote held={held} />}
      {reading === null && !paused && !held && <MeterSettling text={t('The meter is settling: the first reading after a change can take a few seconds.')} />}
      {setup.func === 'CONT' && live && <Continuity v={reading.v!} ohms={setup.cont} />}
      <Facts />
    </Panel>
  );
}

// The picture-in-picture window around the reading: what holds the meter, its range, the recording's extremes.
function pipOf({ setup, held, reading, paused }: SdmState, tags: MeterPip['tags']): MeterPip {
  const spec = sdmSpec(setup.func), range = spec.ranges.length > 0 && !voltageInput(setup.func) ? [`${t('Range')}: ${rangeText(setup.func, setup.auto, setup.range)}`] : [];
  const facts = pipFacts(range, sdm.trend.stats, (x) => si(x, readingUnit(setup)));
  return { title: t(spec.label), tags, data: reading, frozen: paused || held !== null, rows: held ? [{ parts: heldText(held).split(' '), sep: ' ', color: colors().amber }, facts] : [facts] };
}

function Continuity({ v, ohms }: { v: number; ohms: number }) {
  return v <= ohms && <p className="mb-2 text-center text-sm font-semibold text-success">{t('Continuity: {ohms} Ω or less', { ohms })}</p>;
}

function Facts() {
  const setup = useSdm((s) => s.setup), count = useSdm((s) => s.count), phase = useSdm((s) => s.log.phase), spec = sdmSpec(setup.func);
  return (
    <div className="flex flex-wrap justify-around gap-x-4 gap-y-1 border-t border-border pt-3 text-xs">
      {spec.ranges.length > 0 && <MeterMeta label={voltageInput(setup.func) ? t('Input range') : t('Range')} value={rangeText(setup.func, setup.auto, setup.range)} />}
      {setup.func === 'VDC' && <MeterMeta label={t('Input')} value={setup.hiZ && setup.range <= 2 ? '10 GΩ' : '10 MΩ'} />}
      {spec.nplc && <MeterMeta label="NPLC" value={String(setup.nplc)} />}
      {setup.func === 'TEMP' && <MeterMeta label={t('Sensor')} value={sensorName(setup.sensor)} />}
      {spec.filter && setup.filter && <MeterMeta label={t('Filter')} value={t('On')} />}
      {setup.nullAt !== null && <MeterMeta label="NULL" value={si(setup.nullAt, readingUnit(setup))} />}
      <Db.Level />
      <MeterRate rec={sdm.trend.rec} log={sdm.meterLogging} phase={phase} />
      <MeterMeta label={t('Samples')} value={count.toLocaleString('en')} />
    </div>
  );
}

// The meter's trigger keeps the panel from reading it: why, and the way out.
const heldText = (held: SdmTrig) => (held.src === 'EXT' ? t('The meter is waiting for a signal at its Ext Trig input, so the panel leaves it alone.')
  : held.src !== 'IMM' ? t('The meter is waiting for a trigger command, so the panel leaves it alone.')
    : t('The meter is set to {n} delayed or grouped readings per trigger: too slow for the panel to follow.', { n: held.n }));
function HeldNote({ held }: { held: SdmTrig }) {
  return (
    <div className="mb-3 flex flex-wrap items-center justify-center gap-x-3 gap-y-2 text-sm text-amber">
      <span>{heldText(held)}</span>
      <Btn onClick={() => void sdm.freeRun()} title={t('Sets the meter to trigger by itself, one reading at a time')}>{t('Read continuously')}</Btn>
    </div>
  );
}

const sensorName = (id: string) => {
  const s = SDM_SENSORS.find((x) => x.id === id);
  return !s ? id.split(',').at(-1)!.trim() : s.kind === 'RTD' ? s.type.replace('PT', 'Pt') : t('Type {letter}', { letter: s.type });
};

// AC volts: the reading's dB level and its settings (views/DbLevel.tsx); none under NULL, a difference.
const dbReading = (s: SdmState) => (s.setup.null ? null : (s.reading?.v ?? null));
const Db = dbViews(() => useSdm((s) => s.setup.func === 'VAC'), () => useSdm(dbReading), () => useSdm((s) => s.dbRef), (dbRef) => useSdm.getState().set({ dbRef }));

function rangeText(func: SdmFunc, auto: boolean, range: number) {
  const r = si(range, rangeUnit(func), 3);
  return auto ? t('Auto · {range}', { range: r }) : r;
}

// ---------------------------------------------------------------- trend
function Trend() {
  const { setup, count, reading, paused, savedOffer, log } = useSdm(), func = setup.func, center = reading?.v ?? 0;
  const lsd = sdm.trend.stats.lsd || sdm.countOf(setup, center);
  const manual = manualYOf(useSdm((s) => s.trendY), func);
  const setManual = (r: YRange | null) => useSdm.getState().set({ trendY: r && { func, ...r } });
  return <MeterTrendViews rec={sdm.trend.rec} count={count} log={sdm.meterLogging} logState={log} still={paused || sdm.recFull()} unit={readingUnit(setup)} center={center} stats={sdm.trend.stats} lsd={lsd}
    manual={manual} setManual={setManual} check={(x) => unreadable(x, func)}
    empty={(shown) => <MeterEmptyNote shown={shown} offered={!!savedOffer} paused={paused} over={!!reading?.over} full={sdm.recFull()} />} />;
}

// Null when the meter reads `x` in `func`, else why not.
function unreadable(x: number, func: SdmFunc) {
  const spec = sdmSpec(func);
  // Frequency and period's range list is their voltage input (FREQ:VOLT:RANG), not what they read: any Y range goes.
  if (voltageInput(func)) return null;
  const top = spec.ranges.length ? spec.ranges[spec.ranges.length - 1] : Infinity;
  if (x >= -top && x <= top) return null;
  return t('{func} reads {lo} … {hi}', { func: t(spec.label), lo: si(-top, spec.unit, 4), hi: Number.isFinite(top) ? si(top, spec.unit, 4) : '∞' });
}

function Statistics() {
  useSdm((s) => s.count); // re-render per reading
  const setup = useSdm((s) => s.setup);
  const charge = setup.func === 'ADC' && !setup.null && <Stat label={t('Charge')} value={fmtCharge(sdm.trend.rec.coulombs / 3600)} />;
  return <MeterStats stats={sdm.trend.stats} fmt={(x) => si(x, readingUnit(setup))} extra={charge} />;
}

// ---------------------------------------------------------------- controls
function FunctionPanel() {
  const func = useSdm((s) => s.setup.func);
  return (
    <Panel title={t('Function')}>
      <FunctionButtons funcs={SDM_FUNCS} current={func} pick={sdm.setFunc} />
      <Db.Settings />
    </Panel>
  );
}

function RangePanel() {
  const setup = useSdm((s) => s.setup);
  const patch = useSdm((s) => s.patch);
  const spec = sdmSpec(setup.func);
  if (setup.func === 'CONT') return <ContinuityPanel />;
  if (setup.func === 'DIOD') return null;
  const title = voltageInput(setup.func) ? t('Input range') : spec.nplc ? t('Range & speed') : setup.func === 'TEMP' ? t('Temperature') : t('Range');
  return (
    <Panel title={title}>
      <div className="space-y-3">
        {spec.ranges.length > 0 && <>
          <Toggle label={t('Auto range')} on={setup.auto} onChange={(auto) => patch({ auto })} />
          <div className="flex flex-wrap gap-1.5">
            {spec.ranges.map((r) => (
              <Btn key={r} active={!setup.auto && setup.range === r} onClick={() => patch({ auto: false, range: r })} className="font-mono">{si(r, rangeUnit(setup.func), 3)}</Btn>
            ))}
          </div>
        </>}
        {spec.nplc && (
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs text-muted">NPLC</span>
            <Seg size="xs" value={setup.nplc} options={SDM_NPLCS.map((n) => ({ id: n, label: String(n) }))} onChange={(nplc) => patch({ nplc })} />
          </div>
        )}
        {setup.func === 'VDC' && (
          <Row label={t('Input resistance')}>
            <Seg size="xs" value={setup.hiZ && setup.range <= 2 ? 'hi' : 'lo'} onChange={(v) => patch({ hiZ: v === 'hi' })}
              options={[{ id: 'lo', label: '10 MΩ' }, { id: 'hi', label: '10 GΩ', disabled: setup.range > 2, title: t('Available on the 200 mV and 2 V ranges') }]} />
          </Row>
        )}
        {setup.func === 'TEMP' && <Row label={t('Unit')}>
          <Seg size="xs" value={setup.temp} options={[{ id: 'C', label: '°C' }, { id: 'F', label: '°F' }, { id: 'K', label: 'K' }]} onChange={(temp) => patch({ temp })} />
        </Row>}
        {setup.func === 'TEMP' && <Row label={t('Sensor')}>
          <Select label={t('Temperature sensor')} value={setup.sensor} onChange={(sensor) => patch({ sensor })} options={sensorOptions(setup.sensor)} />
        </Row>}
        {spec.filter && <Toggle label={t('DC filter')} on={setup.filter} onChange={(filter) => patch({ filter })} />}
        <NullControls setup={setup} max={spec.nullMax ?? 0} />
      </div>
    </Panel>
  );
}

// The meter's sensors, with the one in use when it is none of them (defined by the user at the meter).
const sensorOptions = (id: string) => {
  const all = SDM_SENSORS.map((s) => ({ id: s.id, label: s.kind === 'RTD' ? sensorName(s.id) : t('Thermocouple {letter}', { letter: s.type }) }));
  return all.some((s) => s.id === id) ? all : [{ id, label: sensorName(id) }, ...all];
};

// NULL: on, the next reading is subtracted from those after it, or the value typed.
function NullControls({ setup, max }: { setup: SdmSetup; max: number }) {
  const patch = useSdm((s) => s.patch), unit = readingUnit(setup);
  const [note, setNote] = useState<string | null>(null);
  return (
    <>
      <Toggle label={t('NULL (relative)')} on={setup.null} onChange={(nul) => { setNote(null); patch({ null: nul, nullAt: null }); }} />
      {setup.null && setup.nullAt !== null && (
        <NumField label={t('Subtracted value')} value={setup.nullAt} unit={unit} lo={-max} hi={max} fmt={(v) => si(v, unit)} onSet={(nullAt) => patch({ nullAt })} setNote={setNote} />
      )}
      <Refusal text={note} />
    </>
  );
}

// The continuity threshold (the meter beeps at or below it), typed in ohms.
function ContinuityPanel() {
  const cont = useSdm((s) => s.setup.cont);
  const patch = useSdm((s) => s.patch);
  const [note, setNote] = useState<string | null>(null);
  const commit = (text: string) => {
    const v = parseR(text, CONT_OHMS.min, CONT_OHMS.max);
    setNote(typeof v === 'string' ? v : null);
    if (typeof v === 'number') patch({ cont: v });
  };
  return (
    <Panel title={t('Continuity')}>
      <div className="space-y-2">
        <Row label={t('Threshold')}>
          <SiField className="w-28 rounded-md border border-border bg-canvas px-2 py-1 text-right font-mono text-xs text-fg outline-none focus:border-accent"
            label={t('Continuity threshold')} value={cont} fmt={(v) => si(v, 'Ω', 4)} onCommit={commit} />
        </Row>
        <Refusal text={note} />
      </div>
    </Panel>
  );
}

function SavedNotice() {
  const offer = useSdm((s) => s.savedOffer);
  if (!offer) return null;
  const name = offer.known ? t(sdmSpec(offer.setup.func).label) : '';
  return <SavedOffer offer={offer} name={name} hint={t('Restore switches the meter to {name} and carries on recording.', { name })}
    restore={() => sdm.restore()} discard={sdm.discard} />;
}

function RecordingPanel() {
  const { paused, savedOffer, saveState, restored, setup, reading, log } = useSdm();
  return <MeterRecording paused={paused} count={sdm.trend.rec.valid} full={sdm.recFull()} offered={!!savedOffer}
    note={t('This browser saves up to 1.8 million readings per meter. Changing the function, temperature unit, sensor or NULL setting starts a new recording. Export CSV first to keep the current one.')}
    saveState={saveState} restored={restored} pause={sdm.togglePause} clear={sdm.clearTrend} csv={sdm.exportCsv}>
    <MeterLogging log={sdm.meterLogging} state={log} rec={sdm.trend.rec} unit={readingUnit(setup)} value={reading?.v ?? null} check={(x) => unreadable(x, setup.func)} />
  </MeterRecording>;
}
