// The VirtualBench multimeter: readout, trend, statistics; function, range and input on the side, as the ZOYI
// multimeter view lays them out (views/Dmm.tsx). On the scope's page: a small panel (VbDmmFold).
import { fmtCharge, fmtStable } from '../../format';
import { t } from '../../i18n';
import { dbViews } from '../../views/DbLevel';
import { SavedOffer, MeterRecording } from '../../views/SavedRec';
import { MeterEmptyNote, FunctionButtons, manualYOf, METER_COLUMN, MeterBigValue, MeterMeta, MeterSettling, MeterStats, MeterRate, MeterTrendViews, pipFacts, type MeterPip, type YRange } from '../../views/meterTrend';
import { MeterFold, SmallExtremes, SmallMeterHead } from '../../views/MeterFold';
import { MeterBadges, MeterLogging, meterTags } from '../../views/MeterLogging';
import { Btn, Panel, Row, Seg, Select, SIDE, SPLIT, Stat, Toggle } from '../../ui';
import * as vb from '../io';
import { CONT_OHMS, DMM_FUNCS, dmmLsd, isCurrent, jackOf, leastRange, dmmReads, dmmSpec, dmmText, type VbDmmFunc } from '../model';
import { useVb, type VbState } from '../store';

const DIGITS = 6; // 5½ digits
const si = (v: number, unit: string, digits = DIGITS) => fmtStable(v, unit, digits).text;

export function VbDmm() {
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
        <LogPanel />
      </aside>
    </div>
  );
}

function Readout() {
  const dmm = useVb((s) => s.dmm);
  const auto = useVb((s) => s.dmm.auto && dmmSpec(s.dmm.func).ranges.length > 0);
  const reading = useVb((s) => s.reading);
  const paused = useVb((s) => s.dmmPaused);
  const count = useVb((s) => s.dmmCount);
  const spec = dmmSpec(dmm.func);
  const phase = useVb((s) => s.dmmLog.phase);
  const live = reading !== null && !reading.over && !paused, state = { auto, phase, paused, live };
  const pip = { title: t(spec.label), tags: meterTags(state), data: reading, frozen: paused, rows: [pipFacts([`${t('Range')}: ${rangeText(dmm)}`], vb.trend.stats, (x) => si(x, spec.unit))] };
  return (
    <Panel title={t(spec.label)} right={<MeterBadges {...state} />}>
      <Value live={live} pip={pip} />
      <div className="flex flex-wrap justify-around gap-x-4 gap-y-1 border-t border-border pt-3 text-xs">
        <MeterMeta label={t('Range')} value={rangeText(dmm)} />
        {dmm.func === 'DCV' && <MeterMeta label={t('Input')} value={dmm.hiZ ? '> 10 GΩ' : '10 MΩ'} />}
        <Db.Level />
        <MeterRate rec={vb.trend.rec} log={vb.dmmLog} phase={phase} />
        <MeterMeta label={t('Samples')} value={count.toLocaleString('en')} />
      </div>
    </Panel>
  );
}

// The reading, and under it: still settling, or continuity found.
function Value({ live, small, pip }: { live: boolean; small?: boolean; pip?: MeterPip }) {
  const reading = useVb((s) => s.reading), func = useVb((s) => s.dmm.func), paused = useVb((s) => s.dmmPaused);
  const beep = func === 'CONT' && live && reading !== null && reading.v < CONT_OHMS;
  return <>
    <MeterBigValue small={small} pip={pip} value={reading && !reading.over ? reading.v : null} over={reading?.over ?? false} unit={dmmSpec(func).unit} live={live} />
    {reading === null && !paused && <MeterSettling text={t('The meter is settling: the first AC reading on auto range takes about 5 s.')} />}
    {beep && <p className="mb-2 text-center text-sm font-semibold text-success">{t('Continuity: below {ohms} Ω', { ohms: CONT_OHMS })}</p>}
  </>;
}

const readingNow = (s: VbState) => (s.reading && !s.reading.over ? s.reading.v : null);
// AC volts: the reading's dB level and its settings (views/DbLevel.tsx).
const Db = dbViews(() => useVb((s) => s.dmm.func === 'ACV'), () => useVb(readingNow), () => useVb((s) => s.dbRef), (dbRef) => useVb.getState().set({ dbRef }));

function rangeText(dmm: ReturnType<typeof useVb.getState>['dmm']) {
  const spec = dmmSpec(dmm.func);
  if (!spec.ranges.length) return '—';
  const r = si(dmm.range, spec.unit, 3);
  return dmm.auto ? t('Auto · {range}', { range: r }) : r;
}

// ---------------------------------------------------------------- trend

// Line: the readings over time; Histogram: their distribution (one bar per display count, model.ts dmmLsd), as the
// ZOYI's (views/meterTrend.tsx).
function Trend() {
  const count = useVb((s) => s.dmmCount), func = useVb((s) => s.dmm.func), center = useVb((s) => s.reading?.v ?? 0);
  const lsd = useVb((s) => vb.trend.stats.lsd || dmmLsd(s.dmm.func, 0, leastRange(s.dmm)));
  const paused = useVb((s) => s.dmmPaused);
  const manual = manualYOf(useVb((s) => s.trendY), func);
  const setManual = (r: YRange | null) => useVb.getState().set({ trendY: r && { func, ...r } });
  return <MeterTrendViews rec={vb.trend.rec} count={count} log={vb.dmmLog} logState={useVb((s) => s.dmmLog)} still={paused || vb.recFull()} unit={dmmSpec(func).unit} center={center} stats={vb.trend.stats} lsd={lsd}
    manual={manual} setManual={setManual} check={(x) => unreadable(x, func)} empty={(shown) => <EmptyNote shown={shown} />} />;
}

// No reading in the window: why. A pause and an overload are gaps (the amber ticks under the line).
function EmptyNote({ shown }: { shown: boolean }) {
  const paused = useVb((s) => s.dmmPaused);
  const over = useVb((s) => s.reading?.over ?? false);
  const offered = useVb((s) => s.savedOffer !== null);
  return <MeterEmptyNote shown={shown} offered={offered} paused={paused} over={over} full={vb.recFull()} />;
}

// Null when the meter reads `x` in `func`, else why not.
function unreadable(x: number, func: VbDmmFunc) {
  const [lo, hi] = dmmReads(func);
  if (x >= lo && x <= hi) return null;
  const unit = dmmSpec(func).unit;
  return t('{func} reads {lo} … {hi}', { func: t(dmmSpec(func).label), lo: si(lo, unit, 4), hi: Number.isFinite(hi) ? si(hi, unit, 4) : '∞' });
}

function Statistics() {
  useVb((s) => s.dmmCount); // re-render per reading
  const unit = useVb((s) => dmmSpec(s.dmm.func).unit);
  const isCurrent = useVb((s) => s.dmm.func === 'DCI');
  return <MeterStats stats={vb.trend.stats} fmt={(x) => si(x, unit)} extra={isCurrent && <Stat label={t('Charge')} value={fmtCharge(vb.trend.rec.coulombs / 3600)} />} />;
}

// ---------------------------------------------------------------- controls
const pick = (func: VbDmmFunc) => useVb.getState().patch('dmm', { func, auto: true });

function FunctionPanel() {
  const func = useVb((s) => s.dmm.func);
  return (
    <Panel title={t('Function')}>
      <FunctionButtons funcs={DMM_FUNCS} current={func} pick={pick} />
      <Db.Settings />
    </Panel>
  );
}

function RangePanel() {
  const dmm = useVb((s) => s.dmm);
  const patch = useVb((s) => s.patch);
  const spec = dmmSpec(dmm.func);
  if (!spec.ranges.length && dmm.func !== 'DCV') return null;
  return (
    <Panel title={t('Range')}>
      <div className="space-y-3">
        {spec.ranges.length > 0 && <>
          <Toggle label={t('Auto range')} on={dmm.auto} onChange={(auto) => patch('dmm', { auto })} />
          <div className="flex flex-wrap gap-1.5">
            {spec.ranges.map((r) => (
              <Btn key={r} active={!dmm.auto && dmm.range === r} onClick={() => patch('dmm', { auto: false, range: r })} className="font-mono">{si(r, spec.unit, 3)}</Btn>
            ))}
          </div>
        </>}
        {isCurrent(dmm.func) && <CurrentInput />}
        {dmm.func === 'DCV' && (
          <Row label={t('Input resistance')}>
            <Seg size="xs" value={dmm.hiZ ? 'hi' : 'lo'} onChange={(v) => patch('dmm', { hiZ: v === 'hi' })} options={[{ id: 'lo', label: '10 MΩ' }, { id: 'hi', label: '> 10 GΩ' }]} />
          </Row>
        )}
      </div>
    </Panel>
  );
}

// The input the lead is in: picked on auto range (which stays on that input's two ranges), named by a manual one.
function CurrentInput() {
  const dmm = useVb((s) => s.dmm);
  const patch = useVb((s) => s.patch);
  return (
    <div className="space-y-1">
      <Row label={t('Current input')}>
        {dmm.auto ? <Seg size="xs" value={dmm.jack} onChange={(jack) => patch('dmm', { jack })} options={[{ id: 'mA', label: 'mA' }, { id: 'A', label: 'A' }]} />
          : <span className="font-mono text-sm">{jackOf(dmm)}</span>}
      </Row>
      <p className="text-xs text-muted">{dmm.auto ? t('Pick the jack the red lead is in: auto range measures only there.') : t('This range measures on the {jack} jack.', { jack: jackOf(dmm) })}</p>
    </div>
  );
}

// A recording saved by an earlier page, of another function than the meter's (one of the same carries on by itself:
// src/vb/io/dmm.ts autoRestore). Restore puts the meter back in its function.
function SavedNotice() {
  const offer = useVb((s) => s.savedOffer);
  const func = useVb((s) => s.dmm.func);
  if (!offer) return null;
  const name = t(dmmSpec(offer.func).label);
  const hint = offer.func !== func ? t('Restore switches the meter to {name} and carries on recording.', { name }) : undefined;
  return <SavedOffer offer={offer} name={name} hint={hint} restore={() => vb.restoreDmm()} discard={vb.discardDmm} />;
}

function LogPanel() {
  const paused = useVb((s) => s.dmmPaused), log = useVb((s) => s.dmmLog), func = useVb((s) => s.dmm.func);
  useVb((s) => s.dmmCount); // re-render per reading
  return <MeterRecording paused={paused} count={vb.trend.rec.valid} full={useVb(() => vb.recFull())}
    offered={useVb((s) => !!s.savedOffer)} saveState={useVb((s) => s.saveState)} restored={useVb((s) => s.restored)}
    pause={() => vb.pauseDmm(!paused)} clear={vb.clearTrend} csv={vb.exportDmmCsv}>
    <MeterLogging log={vb.dmmLog} state={log} rec={vb.trend.rec} unit={dmmSpec(func).unit} value={useVb(readingNow)} check={(x) => unreadable(x, func)} />
  </MeterRecording>;
}

// ---------------------------------------------------------------- on the scope's page
// The meter as a small panel over the scope's settings. It is read on every page, on its own connection, so it costs the
// captures nothing (live VB-8034: the same frames a second with the meter paused).
export function VbDmmFold() {
  const open = useVb((s) => s.open.dmm), text = useVb(dmmText), paused = useVb((s) => s.dmmPaused), dmm = useVb((s) => s.dmm), spec = dmmSpec(dmm.func);
  const offered = useVb((s) => s.savedOffer !== null);
  if (!open) return null;
  return (
    <MeterFold keep="openosc-panel-vb-dmm-fold" summary={paused ? t('PAUSED') : text || '—'} onPage={() => vb.setTab('dmm')} offered={offered}>
      <SmallReadout />
      <div className="flex justify-between gap-2">
        <Select label={t('Multimeter function')} value={dmm.func} options={DMM_FUNCS.map(({ id, label }) => ({ id, label: t(label) }))} onChange={pick} />
        {spec.ranges.length > 0 && <Select label={t('Multimeter range')} value={dmm.auto ? 0 : dmm.range} onChange={(range) => useVb.getState().patch('dmm', range ? { auto: false, range } : { auto: true })}
          options={[{ id: 0, label: t('Auto') }, ...spec.ranges.map((r) => ({ id: r, label: si(r, spec.unit, 3) }))]} />}
      </div>
      {isCurrent(dmm.func) && <CurrentInput />}
    </MeterFold>
  );
}

function SmallReadout() {
  const reading = useVb((s) => s.reading), paused = useVb((s) => s.dmmPaused), unit = useVb((s) => dmmSpec(s.dmm.func).unit), phase = useVb((s) => s.dmmLog.phase);
  useVb((s) => s.dmmCount); // re-render per reading
  const live = reading !== null && !reading.over && !paused, { n, min, max } = vb.trend.stats;
  return (
    <div>
      <SmallMeterHead badges={<MeterBadges phase={phase} paused={paused} live={live} />} paused={paused} resume={() => vb.pauseDmm(false)} />
      <Value small live={live} />
      {n > 0 && <SmallExtremes min={si(min, unit)} max={si(max, unit)} titles={[t('The recording\'s lowest reading'), t('The recording\'s highest reading')]} />}
    </div>
  );
}
