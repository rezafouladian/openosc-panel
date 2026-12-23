import { clsx } from 'clsx';
import { Download, Pause, Play, Trash2, TriangleAlert } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import uPlot from 'uplot';
import { dmmBase, dmmLabel, dmmFormatter, dmmLimits, dmmScale, funcInfo, fwHas, hazard, HOLD_MODES, MODELS, scaleFor, type DmmFunc } from '../device';
import { dmmRangeText, fmtCharge, fmtStable, type DmmFormat } from '../format';
import { junctionWindow, TC_TYPES, type TcType } from '../thermocouple';
import { heldIdx, histogram, stdDev, windowExtent } from '../stats';
import * as io from '../io';
import { atLimit, dmmRec, liveReading, liveTrig, logMatches, setDmmFunc, setThermocouple, setTrig, shownFunc, startDmmLog, stopDmmLog } from '../dmmlog';
import { axis, legendIn, legendValue, Plot } from '../Plot';
import { ChartNote, gapTicks, histData, histNote, histOpts, ManualY, RangeNotes, TrendPanel, yAuto, YInput, type TrendKind } from './meterTrend';
import { SavedOffer, SaveStatus } from './SavedRec';
import { decimate, REC_MAX, type Trace } from '../recording';
import { useDev, type Cond, type State } from '../store';
import { colors } from '../theme';
import { N_, t } from '../i18n';
import { Btn, Panel, Refusal, Row, Seg, SIDE, SPLIT, Stat, Toggle, useNow } from '../ui';

// In the meter's key order: F1 V, F2 Ω → •)) → →| → ⊣⊢, F3 A, F4 mV → Type K (mA with the probe in
// the mA jack). A pair is one button: clicking it again flips DC ⇄ AC.
const GROUPS: DmmFunc[][] = [['VDC', 'VAC'], ['RES'], ['CONT'], ['DIOD'], ['CAP'], ['ADC', 'AAC'], ['MVDC', 'MVAC'], ['TEMP'], ['MADC', 'MAAC']];

// A reading holds until the next one: the meter never shows the values a sloped segment would claim.
const STEPPED = uPlot.paths.stepped!({ align: 1 });
const CLOCK = uPlot.fmtDate('{HH}:{mm}:{ss}');
// uPlot picks the tick step from these (whole seconds: readings come ~3/s) and formats with its
// template table: [min step, format, year, month, day, hour, min, sec, mode]; day shown on change.
const TIME_INCRS = [1, 2, 5, 10, 15, 30, 60, 120, 300, 600, 900, 1800, 3600, 7200, 10800, 21600, 43200, 86400];
const TIME_FMT: uPlot.Axis.Values = [
  [60, '{HH}:{mm}', null, null, '\n{D}.{MM}', null, null, null, 1],
  [1, '{HH}:{mm}:{ss}', null, null, '\n{D}.{MM}', null, null, null, 1],
];

const siLabel = (v: number, base: string) => {
  const s = scaleFor(v, base);
  return `${+(v / s.div).toPrecision(4)} ${s.unit}`;
};

export function Dmm() {
  const func = useDev((s) => (shownFunc(s).tc ? 'TEMP' : s.dmm.func)); // what the readout is in
  const rangeMax = useDev((s) => s.ranges[s.dmm.range]);
  const fahrenheit = useDev((s) => s.fahrenheit);
  const sc = dmmScale(func, rangeMax, fahrenheit);
  const recordedSc = useRecordedScale(sc);
  return (
    <div className={`${SPLIT} @[77rem]/main:grid-cols-[1fr_320px]`}>
      <div className="min-w-0 space-y-4">
        <Readout sc={sc} />

        <SavedNotice />

        <Trend sc={recordedSc} />

        <Statistics sc={recordedSc} />
      </div>

      <aside className={`space-y-4 ${SIDE}`}>
        <FunctionPanel />

        <RangePanel />

        <HoldPanel />

        <ThermocouplePanel />

        <LogPanel sc={sc} />
      </aside>
    </div>
  );
}

// The live reading as the meter's screen shows it, its state badges and range, secondary and resolution.
function Readout({ sc }: { sc: Scale }) {
  const dmm = useDev((s) => s.dmm);
  const ranges = useDev((s) => s.ranges);
  const reading = useDev(liveReading);
  const n = useDev((s) => s.dstats.n);
  const tc = useDev((s) => shownFunc(s).tc);
  const func = tc ? 'TEMP' : dmm.func;
  const format = useDev((s) => dmmFormatter(s.idn?.fw, func));
  const shown = readoutText(reading, sc, format);
  const live = reading !== null && !reading.blank && !reading.over;
  return (
    <Panel title={dmmLabel(func, tc)} right={<ReadoutBadges live={live} />}>
      <div className="@container flex items-end justify-center gap-4 py-6">
        <span
          className={clsx(
            'font-mono text-[length:clamp(3rem,14cqw,7rem)] leading-none font-bold tabular-nums',
            reading?.over ? 'text-danger' : dmm.hold ? 'text-amber' : live ? 'text-accent' : 'text-muted',
          )}
          style={live ? { textShadow: `0 0 28px color-mix(in srgb, var(--color-${dmm.hold ? 'amber' : 'accent'}) var(--glow-text), transparent)` } : undefined}
        >
          {shown.text}
        </span>
        <span className="mb-2 font-mono text-3xl font-semibold text-muted">{shown.unit}</span>
      </div>
      <Warnings />
      <div className="flex flex-wrap justify-around gap-x-4 gap-y-1 border-t border-border pt-3 text-xs">
        <Meta label={t('Range')} value={rangeText(dmm, ranges)} />
        <Meta label={t('Secondary')} value={secondaryText(reading?.sec ?? null, dmm.func, tc)} />
        <Meta label={t('Resolution')} value={`${(10 ** -sc.dp).toFixed(sc.dp)} ${sc.unit}`} />
        <Meta label={t('Samples')} value={n.toLocaleString('en')} />
      </div>
    </Panel>
  );
}

function ReadoutBadges({ live }: { live: boolean }) {
  const dmm = useDev((s) => s.dmm);
  const ranged = useDev((s) => s.ranges.length > 0);
  return (
    <div className="flex gap-1.5 text-xs font-semibold">
      {dmm.auto && ranged && <Badge tone="muted">{t('AUTO')}</Badge>}
      {dmm.rel && <Badge tone="accent">REL Δ</Badge>}
      {dmm.hold && <Badge tone="amber">{t('HOLD')}</Badge>}
      <LogBadge />
      {!dmm.hold && live && <Badge tone="success">{t('LIVE')}</Badge>}
    </div>
  );
}

// In the meter's function's unit: its ranges are.
function rangeText(dmm: State['dmm'], ranges: number[]): string {
  if (!ranges.length) return '—';
  const r = ranges[dmm.range];
  const text = r !== undefined ? siLabel(r, funcInfo(dmm.func).base) : '?';
  return dmm.auto ? t('Auto · {range}', { range: text }) : text;
}

// AC: the frequency; an app thermocouple type: the DC mV it was converted from.
function secondaryText(sec: number | null, func: DmmFunc, tc: TcType | null): string {
  if (sec === null) return '—';
  if (func.endsWith('AC')) return siLabel(sec, 'Hz');
  return tc ? `${(sec * 1000).toFixed(3)} mV` : String(sec);
}

const HOLD_LABEL = { MAN: N_('Manual'), DEL: N_('Delay'), STAB: N_('Stable'), AUTO: 'Auto' };

function HoldPanel() {
  const dmm = useDev((s) => s.dmm);
  const patch = useDev((s) => s.patch);
  return (
    <Panel title={t('Hold & Relative')}>
      <div className="space-y-3">
        <Seg size="xs" className="w-full" value={dmm.holdMode} options={HOLD_MODES.map((h) => ({ id: h, label: t(HOLD_LABEL[h]) }))} onChange={(holdMode) => patch('dmm', { holdMode })} />
        <div className="grid grid-cols-2 gap-2">
          <Btn tone="amber" active={dmm.hold} onClick={() => patch('dmm', { hold: !dmm.hold })}>{t('HOLD')}</Btn>
          <Btn tone="neutral" active={dmm.rel} onClick={() => patch('dmm', { rel: !dmm.rel })}>REL Δ</Btn>
        </div>
        {dmm.holdMode !== 'MAN' && <p className="text-[11px] text-muted">{dmm.holdMode === 'STAB' ? t('Device arms and captures by itself (when the reading settles).') : dmm.holdMode === 'DEL' ? t('Device arms and captures by itself (after a delay).') : t('Device arms and captures by itself (on each new stable value).')}</p>}
      </div>
    </Panel>
  );
}

// K is the meter's own conversion (its manual junction is a meter setting). The other types: on the 0.22
// level the meter's too, with its junction; below it DC mV converted here with a junction that stays in the panel.
function ThermocouplePanel() {
  const shown = useDev((s) => shownFunc(s).func === 'TEMP' || s.junctionNeeded);
  const tc = useDev((s) => shownFunc(s).tc);
  const native = useDev((s) => fwHas(s.idn?.fw, 'v022'));
  const noTemp = useDev((s) => native && shownFunc(s).func === 'TEMP' && !!liveReading(s)?.blank);
  const cj = useDev((s) => s.dmm.cj);
  const tcCj = useDev((s) => s.tcCj);
  const patch = useDev((s) => s.patch);
  const setView = useDev((s) => s.set);
  if (!shown) return null;
  return (
    <Panel title={t('Thermocouple')}>
      <div className="space-y-2">
        <Seg size="xs" className="w-full" value={tc ?? 'K'} options={TC_TYPES.map((id) => ({ id, label: id }))} onChange={setThermocouple} />
        {tc && !native ? (
          <>
            <JunctionField label={t('Junction °C')} value={tcCj} onCommit={(v) => setView({ tcCj: v })} />
            <p className="text-[11px] text-muted">{t('The meter measures DC mV; the panel converts it (NIST ITS-90) with this junction temperature, which stays in the panel.')}</p>
          </>
        ) : (
          <>
            <JunctionField label={t('Manual junction °C')} value={cj} onCommit={(v) => patch('dmm', { cj: v })} />
            <p className="text-[11px] text-muted">{t('Entering a value switches the meter to this manual junction. Back to the built-in sensor: MENU → Measurement → Junction source on the meter.')}</p>
          </>
        )}
        {noTemp && <p role="alert" className="text-[11px] text-amber">{noTempHint(tc ?? 'K')}</p>}
      </div>
    </Panel>
  );
}

// The meter gives no temperature: the panel can't tell which junction it uses (manual or its own sensor;
// no SCPI for the source), so it names the window, not a value.
function noTempHint(type: 'K' | TcType): string {
  const w = junctionWindow(type);
  if (!w) return t('No temperature: the meter needs a cold junction, a manual one or its own sensor.');
  return t("No temperature: for type {type} the meter's cold junction, manual or its own sensor, must be from {from} to {to} °C.", { type, from: w[0], to: w[1] });
}

// The firmware's junction range and step, −50.0 … 100.0 °C in 0.1 °C (TemperatureSettings, else -222);
// the app's junction keeps the same. Empty input keeps the value; junk or a value out of range keeps it
// and says so. The field then shows what is used.
function JunctionField({ label, value, onCommit }: { label: string; value: number | null; onCommit: (v: number) => void }) {
  const [note, setNote] = useState<string | null>(null);
  return (
    <div className="space-y-1">
      <label className="flex items-center justify-between text-xs">
        <span className="text-muted">{label}</span>
        <input
          key={value ?? 'unset'}
          type="number"
          step="0.1"
          min={-50}
          max={100}
          placeholder="—"
          defaultValue={value ?? ''}
          onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); }}
          onBlur={(e) => {
            const v = e.target.value.trim() === '' ? NaN : +e.target.value;
            const inRange = v >= -50 && v <= 100; // false for NaN
            const next = inRange ? Math.round(v * 10) / 10 : value;
            setNote(e.target.validity.badInput ? t('Not a number: the junction is unchanged.')
              : Number.isFinite(v) && !inRange ? t('{v} °C is outside the junction range −50 … 100 °C: unchanged.', { v }) : null);
            if (next !== null && next !== value) onCommit(next);
            e.target.value = next === null ? '' : String(next);
          }}
          className="w-20 rounded border border-border bg-canvas px-2 py-1 text-right font-mono"
        />
      </label>
      <Refusal text={note} className="text-[11px]" />
    </div>
  );
}

const CURRENT: DmmFunc[] = ['ADC', 'AAC', 'MADC', 'MAAC'];
const PROBE_WARN_MS = 2000;

// Hazardous voltage while it lasts; the probe reminder for 2 s after leaving A / mA (panel or meter keys).
export function Warnings() {
  const func = useDev((s) => s.dmm.func);
  const showing = useRef(false); // the meter's 95 % hold needs the last outcome
  const danger = useDev((s) => {
    const r = liveReading(s);
    return r && hazard(s.dmm.func, r.v, r.over, s.dmm.range === s.ranges.length - 1, s.voltWarn, showing.current);
  });
  showing.current = !!danger;
  const probes = useProbeWarning(func);
  if (!danger && !probes) return null;
  const banner = 'mb-3 flex items-center justify-center gap-2 rounded-md border px-3 py-1.5 text-sm font-semibold';
  return (
    <>
      {danger && <p role="alert" className={clsx(banner, 'border-danger/50 text-danger')}><TriangleAlert size={16} /> {danger}</p>}
      {probes && <p role="status" className={clsx(banner, 'border-amber/50 text-amber')}><TriangleAlert size={16} /> {t('Check the probes: move the red lead out of the A / mA jack.')}</p>}
    </>
  );
}

// The timer lives in a ref: a second change within the 2 s (A → V → Ω) must not cancel the hide.
function useProbeWarning(func: DmmFunc) {
  const prev = useRef(func);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const [on, setOn] = useState(false);
  useEffect(() => {
    const left = CURRENT.includes(prev.current) && !CURRENT.includes(func);
    prev.current = func;
    if (!left) return;
    setOn(true);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setOn(false), PROBE_WARN_MS);
  }, [func]);
  useEffect(() => () => clearTimeout(timer.current), []);
  return on;
}

type Scale = ReturnType<typeof dmmScale>;

function readoutText(reading: State['reading'], sc: Scale, format: DmmFormat): { text: string; unit: string } {
  if (reading === null) return { text: '- - - -', unit: sc.unit };
  if (reading.over) return { text: 'OL', unit: sc.unit };
  if (reading.blank || reading.v === null) return { text: '----', unit: sc.unit };
  return format(reading.v, sc);
}

// Chart and statistics are in the recording's unit and decimals, whatever the meter measures now.
function useRecordedScale(live: Scale): Scale {
  const recorded = useDev((s) => s.recorded);
  return recorded ? dmmScale(recorded.func, recorded.rangeMax, recorded.fahrenheit) : live;
}

// The meter counts charge on DC current only (A and mA inputs).
const CHARGED: DmmFunc[] = ['ADC', 'MADC'];

function Statistics({ sc }: { sc: Scale }) {
  const dstats = useDev((s) => s.dstats);
  const charged = useDev((s) => s.recorded !== null && CHARGED.includes(s.recorded.func));
  const format = useDev((s) => dmmFormatter(s.idn?.fw, s.recorded?.func));
  const n = dstats.n;
  // Average and σ resolve below one display count, so they get two extra decimals.
  const fmt = (x: number, extra = 0) => (n ? Object.values(format(x, sc, extra)).join(' ') : '—');
  return (
    <Panel title={t('Statistics')}>
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 2xl:grid-cols-6">
        <Stat label={t('Average')} value={fmt(dstats.mean, 2)} />
        <Stat label={t('Minimum')} value={fmt(dstats.min)} tone="text-success" />
        <Stat label={t('Maximum')} value={fmt(dstats.max)} tone="text-danger" />
        <Stat label={t('Peak to peak')} value={fmt(dstats.max - dstats.min)} />
        <Stat label={t('Std dev σ')} value={fmt(stdDev(dstats), 2)} />
        <Stat label={t('Count')} value={n ? n.toLocaleString('en') : '—'} />
        {/* `dstats` moves with every recorded reading, so this re-renders with the recording. */}
        {charged && <Stat label={t('Charge')} value={fmtCharge(dmmRec.coulombs / 3600)} />}
      </div>
    </Panel>
  );
}

function Trend({ sc }: { sc: Scale }) {
  const recRev = useDev((s) => s.recRev);
  const dstats = useDev((s) => s.dstats);
  const center = useDev((s) => s.reading?.v ?? 0);
  const [kind, setKind] = useState<TrendKind>('line');
  const win = useDev((s) => s.trendWin);
  const [manual, setManual] = useManualY();
  const legend = useRef<HTMLDivElement>(null);
  const theme = useDev((s) => s.theme);
  const { end, x0, x1 } = useTimeWindow(win);
  // `recRev` is the recording's change signal: `dmmRec` itself keeps its identity.
  const trace = useMemo(() => decimate(dmmRec, x0, x1), [recRev, x0, x1]);
  const gaps = useRef(trace.gaps);
  gaps.current = trace.gaps;
  const width = dstats.lsd || sc.lsd;
  const bins = useMemo(() => (kind === 'hist' ? histogram(dstats.counts, width, center) : []), [kind, dstats, width, center]);
  const hdp = Math.max(0, Math.round(-Math.log10(width / sc.div)));

  // Rebuilt only when the axis format or the theme changes: `sc` is a new object on every reading.
  const opts = useMemo(
    () => ({ ...trendOpts(kind, sc, manual, hdp), legend: legendIn(legend), ...(kind === 'line' ? { hooks: { draw: [gapTicks(gaps)] } } : {}) }),
    [kind, sc.unit, sc.div, sc.dp, sc.lsd, manual, hdp, theme],
  );
  const data = useMemo<uPlot.AlignedData>(
    () => (kind === 'hist'
      ? histData(bins)
      // The last reading holds until now: a stepped line ends at its last point, so without this tail
      // HOLD or a slow function (large CAP) scrolls the trace out of a short window.
      : trace.v.at(-1) != null && end > trace.t.at(-1)! ? [[...trace.t, end], [...trace.v, trace.v.at(-1)!]] : [trace.t, trace.v]),
    [kind, bins, trace, end],
  );

  return (
    <TrendPanel kind={kind} setKind={setKind} win={win} setWin={(trendWin) => useDev.getState().set({ trendWin })} legend={legend}>
      <div className="relative">
        <Plot opts={opts} data={data} x={kind === 'line' ? [x0, x1] : undefined} className="h-64" />
        <ChartNotes manual={kind === 'line' ? manual : null} trace={trace} x0={x0} x1={x1} sc={sc} />
      </div>
      {kind === 'line' ? (
        <ManualY manual={manual} setManual={setManual} sc={sc} auto={() => yAuto(...windowExtent(trace.t, trace.v, x0, x1), sc.lsd)}
          check={(x) => unreadable(x, chartFunc(useDev.getState()))} />
      ) : (
        <p className="mt-3 text-[11px] text-muted">{histNote(bins, dstats.n)}</p>
      )}
    </TrendPanel>
  );
}

// The line view's x window. A bounded one starts at the first reading while it fills (the trace grows
// rightward), then rolls with the clock while logging (also when HOLD stops new readings). Not logging,
// it ends at the last point.
function useTimeWindow(win: number) {
  const logging = useDev((s) => s.logging);
  useDev((s) => s.recRev); // re-read dmmRec when the recording changes
  const now = useNow();
  const { first, last } = dmmRec;
  const end = !logging && last !== undefined ? last : Math.max(now, last ?? 0), t0 = first ?? end;
  const x0 = win ? Math.max(t0, end - win) : t0, x1 = win ? x0 + win : Math.max(end, t0 + 10);
  return { end, x0, x1 };
}

// Text over the plot: how to fill an empty chart, and which side of a manual Y range cuts readings off.
function ChartNotes({ manual, trace, x0, x1, sc }: { manual: { lo: number; hi: number } | null; trace: Trace; x0: number; x1: number; sc: Scale }) {
  if (!dmmRec.length) return <EmptyNote sc={sc} />;
  if (!manual) return null;
  const [lo, hi] = windowExtent(trace.t, trace.v, x0, x1);
  return <RangeNotes manual={manual} lo={lo} hi={hi} fmt={(x) => fmtIn(x, sc)} />;
}

const fmtIn = (x: number, sc: Scale) => Object.values(dmmRangeText(x, sc)).join(' '); // chart text: the axis's unit

// An empty chart names the start control as it reads now, or, armed, the condition it waits for.
function EmptyNote({ sc }: { sc: Scale }) {
  const logging = useDev((s) => s.logging);
  const armed = useDev(shownArmed);
  const start = useDev((s) => liveTrig(s).start);
  if (logging) return null;
  const text = armed && start
    ? (start.above ? t('Waiting for the start condition: above {value}', { value: fmtIn(start.v, sc) }) : t('Waiting for the start condition: below {value}', { value: fmtIn(start.v, sc) }))
    : start ? t('Press "Arm" to chart readings and collect statistics') : t('Press "Start logging" to chart readings and collect statistics');
  return <ChartNote text={text} />;
}

// Null when the meter can read `x` in that function, else why not (dmmLimits). The top range is known
// only for the live function; a chart of another one is checked without it.
function unreadable(x: number, { func, tc }: { func: DmmFunc; tc: TcType | null }): string | null {
  const s = useDev.getState(), live = shownFunc(s);
  const top = live.func === func && live.tc === tc && s.ranges.length ? Math.max(...s.ranges) : null;
  const [lo, hi] = dmmLimits(func, top, MODELS[s.model].counts, tc, s.fahrenheit, s.dmm.rel);
  if (x >= lo && x <= hi) return null;
  const unit = dmmBase(func, s.fahrenheit);
  const f = (v: number) => (unit.startsWith('°') ? `${Math.round(v)} ${unit}` : fmtStable(v, unit, 4).text);
  return s.dmm.rel ? t('{func} reads {lo} … {hi} (REL)', { func: dmmLabel(func, tc), lo: f(lo), hi: f(hi) }) : t('{func} reads {lo} … {hi}', { func: dmmLabel(func, tc), lo: f(lo), hi: f(hi) });
}

const chartFunc = (s: State) => (s.recorded ? { func: s.recorded.func, tc: s.recorded.tc ?? null } : shownFunc(s));

// The manual Y range is in one unit: a chart of another function or unit drops back to auto.
function useManualY() {
  const key = useDev((s) => {
    const { func, fahrenheit } = s.recorded ?? { func: s.dmm.func, fahrenheit: s.fahrenheit };
    return `${func} ${dmmBase(func, fahrenheit)}`;
  });
  const y = useDev((s) => s.trendY);
  return [y?.key === key ? y : null, (r: { lo: number; hi: number } | null) => useDev.getState().set({ trendY: r && { key, ...r } })] as const;
}


// Line: time axis, x window set by Plot's `x`; Histogram: ordinal x over the bin values.
function trendOpts(kind: 'line' | 'hist', sc: Scale, manual: { lo: number; hi: number } | null, hdp: number): Omit<uPlot.Options, 'width' | 'height'> {
  const cursor = { y: false, drag: { x: false } }, c = colors();
  if (kind === 'hist') return histOpts((v) => (v / sc.div).toFixed(hdp), sc.unit);
  return {
    // The value under the cursor is the one the stepped line shows there, with that reading's time.
    cursor: { ...cursor, dataIdx: (u, _series, near, x) => heldIdx(u.data[0], near, x) },
    scales: {
      x: { time: true, auto: false },
      y: { range: manual ? [manual.lo, manual.hi] : (_u, mn, mx) => yAuto(mn, mx, sc.lsd) },
    },
    axes: [
      { ...axis(), space: 70, incrs: TIME_INCRS, values: TIME_FMT },
      { ...axis(), size: 70, values: (_u, t) => t.map((v) => (v == null ? '' : (v / sc.div).toFixed(sc.dp))) },
    ],
    series: [
      { label: t('Time'), value: legendValue((t) => CLOCK(new Date(t * 1000))) },
      { label: t('Value'), value: legendValue((v) => `${(v / sc.div).toFixed(sc.dp)} ${sc.unit}`), stroke: c.accent, width: 1.5, fill: `${c.accent}14`, paths: STEPPED, points: { show: false } },
    ],
  };
}



function FunctionPanel() {
  const func = useDev((s) => shownFunc(s).func); // °C lights up for an app thermocouple type too
  const junctionNeeded = useDev((s) => s.junctionNeeded);
  return (
    <Panel title={t('Function')}>
      <div className="grid grid-cols-3 gap-1.5">
        {GROUPS.map((g) => {
          const active = g.includes(func);
          const cur = funcInfo(active ? func : g[0]);
          const next = active && g.length > 1 ? g[1 - g.indexOf(func)] : g[0];
          return (
            <button
              key={g[0]}
              title={g.length > 1 ? t('{label} · click again for {next}', { label: cur.label, next: funcInfo(g[1 - g.indexOf(cur.id)]).label }) : cur.label}
              onClick={() => setDmmFunc(next)}
              className={clsx(
                'flex min-h-14 flex-col items-center justify-center gap-0.5 rounded-md border font-mono text-sm font-semibold transition-colors',
                active ? 'border-accent bg-accent/15 text-fg' : 'border-border bg-canvas text-muted hover:text-fg',
              )}
            >
              {g.length > 1 ? cur.short.replace(/[⎓~]/, '') : cur.short}
              {g.length > 1 && (
                <span className="flex gap-1.5 text-xs">
                  {g.map((id) => <span key={id} className={id === func ? 'font-bold text-accent' : 'font-normal text-muted'}>{id.endsWith('AC') ? 'AC' : 'DC'}</span>)}
                </span>
              )}
            </button>
          );
        })}
      </div>
      {junctionNeeded && (
        <p className="mt-2 text-[11px] text-amber">{t('Type K needs a cold junction: enter a manual junction below, or pick MCU in MENU → Measurement → Junction source on the meter. Then press °C again.')}</p>
      )}
    </Panel>
  );
}

function RangePanel() {
  const dmm = useDev((s) => s.dmm);
  const ranges = useDev((s) => s.ranges);
  const patch = useDev((s) => s.patch);
  const base = funcInfo(dmm.func).base;
  if (!ranges.length) return null; // RANG:LIST? is empty for continuity, diode and Type K: nothing to choose
  return (
    <Panel title={t('Range')}>
      <div className="space-y-3">
        <Toggle label={t('Auto range')} on={dmm.auto} onChange={(auto) => patch('dmm', { auto })} />
        <div className="flex flex-wrap gap-1">
          {ranges.map((r, i) => (
            <button
              key={i}
              disabled={dmm.auto}
              onClick={() => patch('dmm', { range: i })}
              className={clsx(
                'rounded border px-2 py-1 font-mono text-[11px] disabled:opacity-40',
                i === dmm.range ? 'border-accent bg-accent/15 text-fg' : 'border-border text-muted hover:text-fg',
              )}
            >
              {siLabel(r, base)}
            </button>
          ))}
        </div>
      </div>
    </Panel>
  );
}

// Armed as the panel shows it: not for conditions of another function, cleared by its first reading.
const shownArmed = (s: State) => s.armed && liveTrig(s) === s.trig;

function LogBadge() {
  const logging = useDev((s) => s.logging);
  const armed = useDev(shownArmed);
  if (logging) return <Badge tone="danger" pulse>{t('REC')}</Badge>;
  return armed ? <Badge tone="amber">{t('ARM')}</Badge> : null;
}

function LogPanel({ sc }: { sc: Scale }) {
  const logged = useDev((s) => s.dstats.n);
  const logging = useDev((s) => s.logging);
  const link = useDev((s) => s.link);
  const recorded = useDev((s) => s.recorded);
  const func = useDev((s) => shownFunc(s).func);
  const tc = useDev((s) => shownFunc(s).tc);
  const fahrenheit = useDev((s) => s.fahrenheit);
  const full = useDev(atLimit);
  const offered = useDev((s) => s.savedOffer !== null);
  // Data of another function or unit stays until cleared: nothing can be added to it.
  const other = !logging && logged > 0 && !logMatches(recorded, func, fahrenheit, tc) ? recorded : null;
  const blocked = offered
    ? t('Restore or discard the saved recording first.')
    : full
    ? t('The limit of {n} readings is reached. Export the CSV, then press "Clear data" to start a new recording.', { n: REC_MAX.toLocaleString('en') })
    : other && t('The data is from {name}. Switch back to it, or press "Clear data" to record something else.', { name: funcName(other.func, other.fahrenheit, other.tc) });
  return (
    <Panel title={t('Logging')}>
      <div className="space-y-2">
        <Row label={t('Logged rows')}><span className="font-mono">{logged.toLocaleString('en')}</span></Row>
        <SaveStatusRow />
        <TriggerRows sc={sc} />
        <StartButton blocked={blocked || null} />
        <div className="grid grid-cols-2 gap-2">
          <Btn disabled={!logged} onClick={io.exportDmmLog}><Download size={13} /> CSV</Btn>
          {/* Also resets the meter's own statistics, so it works with nothing recorded. */}
          <Btn tone="danger" disabled={link !== 'connected' && !logged} onClick={() => void io.clearDmmData()}><Trash2 size={13} /> {t('Clear data')}</Btn>
        </div>
      </div>
    </Panel>
  );
}

// Start logging / Arm while idle (refused with the reason when `blocked`), Disarm / Stop logging after.
function StartButton({ blocked }: { blocked: string | null }) {
  const logging = useDev((s) => s.logging);
  const armed = useDev(shownArmed);
  const arms = useDev((s) => liveTrig(s).start !== null);
  if (logging || armed) {
    return <Btn tone={logging ? 'danger' : 'amber'} className="w-full" onClick={stopDmmLog}><Pause size={13} /> {logging ? t('Stop logging') : t('Disarm')}</Btn>;
  }
  return (
    <>
      <Btn tone="success" className="w-full" disabled={!!blocked} onClick={startDmmLog}><Play size={13} /> {arms ? t('Arm') : t('Start logging')}</Btn>
      {blocked && <p className="text-[11px] text-amber">{blocked}</p>}
    </>
  );
}

// Start and stop conditions in the live function's unit. The start is locked once armed or logging.
function TriggerRows({ sc }: { sc: Scale }) {
  const trig = useDev(liveTrig);
  const locked = useDev((s) => s.armed || s.logging);
  return (
    <div className="space-y-2 border-t border-border pt-2">
      <CondRow label={t('Start when')} c={trig.start} sc={sc} disabled={locked} onChange={(start) => setTrig({ start })} />
      <CondRow label={t('Stop when')} c={trig.stop} sc={sc} onChange={(stop) => setTrig({ stop })} />
      {trig.start && <Toggle label={t('Repeat (arm again after each stop)')} on={trig.repeat} onChange={(repeat) => setTrig({ repeat })} />}
    </div>
  );
}

const DIRS = [{ id: 'above' as const, label: 'above' }, { id: 'below' as const, label: 'below' }];

function CondRow({ label, c, sc, disabled, onChange }: { label: string; c: Cond | null; sc: Scale; disabled?: boolean; onChange: (c: Cond | null) => void }) {
  // Starts at the reading now: the value the user is most likely to want near.
  const turnOn = () => onChange({ above: true, v: useDev.getState().reading?.v ?? 0 });
  return (
    <div className="space-y-1.5">
      <Toggle label={label} on={c !== null} disabled={disabled} onChange={(on) => (on ? turnOn() : onChange(null))} />
      {c && (
        <div className="flex items-center justify-between gap-2">
          <Seg size="xs" value={c.above ? 'above' : 'below'} options={DIRS.map((d) => ({ ...d, label: t(d.label), disabled }))} onChange={(d) => onChange({ ...c, above: d === 'above' })} />
          <YInput label="" v={c.v} sc={sc} disabled={disabled} onCommit={(v) => {
            const why = unreadable(v, shownFunc(useDev.getState()));
            if (!why) onChange({ ...c, v });
            return why;
          }} />
        </div>
      )}
    </div>
  );
}

// Whether the recording would survive a reload.
const SaveStatusRow = () => <SaveStatus st={useDev((s) => s.saveState)} />;

// A recording found in storage when the page opened.
function SavedNotice() {
  const offer = useDev((s) => s.savedOffer);
  return offer && <SavedOffer offer={offer} name={funcName(offer.func, offer.fahrenheit, offer.tc)} restore={io.restoreSaved} discard={io.discardSaved} />;
}

// A function as the message names it; temperature with its unit, which also has to match.
const funcName = (func: DmmFunc, fahrenheit: boolean, tc?: TcType) =>
  func === 'TEMP' ? t('{name} in {unit}', { name: dmmLabel(func, tc), unit: dmmBase(func, fahrenheit) }) : dmmLabel(func, tc);

function Badge({ tone, pulse, children }: { tone: 'muted' | 'accent' | 'amber' | 'danger' | 'success'; pulse?: boolean; children: React.ReactNode }) {
  const c = { muted: 'border-border text-muted', accent: 'border-accent/50 text-accent', amber: 'border-amber/50 text-amber', danger: 'border-danger/50 text-danger', success: 'border-success/40 text-success' }[tone];
  return (
    <span className={clsx('flex items-center gap-1.5 rounded border px-2 py-0.5', c)}>
      {pulse && <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-danger" />}
      {children}
    </span>
  );
}

function Meta({ label, value }: { label: string; value: string }) {
  return <span><span className="text-muted">{label}: </span><span className="font-medium">{value}</span></span>;
}
