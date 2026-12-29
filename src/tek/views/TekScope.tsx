// The Tektronix scope, laid out as the VirtualBench's (src/vb/views/VbScope.tsx): the toolbar over the plot, the
// traces of the channels that are on, the readouts under it, and the scope's own settings in folds on the side (the
// same ones its front panel shows: a change on either side shows on the other within a second). Space: Run/Stop,
// S: Single.
import { clsx } from 'clsx';
import { FileSpreadsheet, ImageDown } from 'lucide-react';
import { useRef } from 'react';
import { useShallow } from 'zustand/react/shallow';
import { probeText, type Unit } from '../../device';
import { clamp, fmtTime, fmtVolt } from '../../format';
import { t } from '../../i18n';
import { useDev } from '../../store';
import { CH_COLOR, Columns, M, MenuItem, Panel, Row, Seg, Select, SIDE, SiField, Slider, SPLIT, Stepper, Toggle, useChangedDraw } from '../../ui';
import { ItemText } from '../../views/exports';
import { CURSOR_CLASS, hasT, useCursorPointer } from '../../views/cursors';
import { CursorPick, InterpPick } from '../../views/Pickers';
import { FIELD, StepField, typed } from '../../views/ScopeFields';
import { usePicture } from '../../views/pip';
import { ScopeExportMenu, FftToggle, KeyNote, RunButtons, ScopeToolbar, scopePicture, StateBadge, SweepPick, useFolds, useRunKeys, VIEW_KEYS_HELP, ZoomToggle, type StepKeys } from '../../views/ScopeRun';
import { Fold } from '../../views/ScopeCapture';
import { autoset, exportCsv, exportDecoded, force, resetStats, scopeData, setRun } from '../io';
import { ClipNote, ResetStatsButton } from '../../views/MeasPanel';
import { TekDvmFold } from './TekDvm';
import { showLines } from '../io/buses';
import { TekLineRows, useDrawnLines } from './TekLines';
import { TekMeasPicker, TekMeasRows, TekMeasureButton } from './TekMeas';
import { tekFft } from './TekFft';
import { otherKey, TekHistoryMenu, TekHistorySteps, TekViewLabels } from './TekHistory';
import { saveTekPng, tekShot } from './tekPng';
import { TekMathFold, tekMath, tekMathLabel, tekMathMissing, TekMathPick } from './TekMath';
import { MATH_COLOR } from '../../views/ScopeMath';
import { offsetDrag } from '../../views/grab';
import { NameField } from '../../views/NameField';
import { asLabel, asSeen, bandwidths, DESKEW_MAX, digLabel, DIVS_Y, interpFor, LABEL_MAX, lineName, RECORD_LENGTHS, recordWindow, seenLevel, TDIVS, THRESHOLD, vdivs, viewWindow, zoomScales, type TekChannel, type TekCoupling, type TekScope } from '../model';
import { patchTekChannel, patchTekDig, patchTekTrig, useTek, type TekState } from '../store';
import { drawTekLogic } from './tekLogic';
import { tekDecode } from './TekDecode';
import { awayText, DIG_COLOR, HiddenNote, lineButtons, LineGroup, ThresholdControls } from '../../views/DigLines';
import { laneHeight, useLaneHeight } from '../../laneHeight';
import { movedLine } from '../../lineView';
import { LaneGrip, LaneHeight } from '../../views/LaneGrip';
import { LaneOrder } from '../../views/LaneOrder';
import { SetupsMenu } from '../../views/SetupsMenu';
import { tekSetups } from '../io/setups';
import { DragHandles } from '../../views/DragHandles';
import { useWheelSteps } from '../../views/wheelSteps';
import { CLAMPS, MATH_KEY, measMarkOf, shownRefs, xyTag } from '../../scopeAnalysis';
import { drawChannels } from '../../views/channelCanvas';
import { ChannelType, perDivLabel } from '../../views/ChannelType';
import { ChanXyControls, drawChanXy } from '../../views/ChanXy';
import { useXyPointer, xyReadout } from '../../views/ScopeXy';
import { AcquireFold, FastNote } from './TekAcquire';
import { TekTriggerFold } from './TekTrigger';
import { TekZoomBar } from './TekZoomBar';
import { chLabel, cursorCells, edgeMark, fmtPoints, probeOf, runState, timeText, trigText } from './tekText';
import { plotLevels, POS_RANGE, tekDragPatch, tekHandles, tekWheel, type TekHandleId } from './tekHandles';

const setScope = (p: Partial<TekScope>) => useTek.getState().patch('scope', p);
// A step of what is under the pointer or of an arrow key (tekWheel): `over` a channel's V/div, else the time/div.
const step = (over: string | null, dir: 1 | -1) => {
  const p = tekWheel(useTek.getState().scope, over, dir, scopeData.record);
  if (p) setScope(p);
};
const stepKeys: StepKeys = { channels: () => useTek.getState().scope.ch, tdiv: (dir) => step(null, dir), vdiv: (i, dir) => step(`ch${i}`, dir) };

export function TekScopeView() {
  const canvas = useRef<HTMLCanvasElement>(null), box = useRef<HTMLDivElement>(null);
  useWheel(box);
  const note = useRunKeys(runStop, single, stepKeys, otherKey);
  const xy = useTek((s) => s.xy), xyp = useXyPointer(xy);
  usePlotDraw(canvas, xyp);
  usePicture(() => { const { scope, trigState, frameSeq } = useTek.getState(); return scopePicture(runState(trigState, scope.run), frameSeq, 10 * scope.tdiv, tekShot(false)); });
  const cursors = useTek(cursorsOf), pointer = useCursorPointer(cursors, useTek.getState);
  return (
    <div className={`${SPLIT} @[77rem]/main:grid-cols-[1fr_340px]`}>
      <div className="min-w-0 space-y-3">
        <Toolbar />
        <FastNote />
        <TekZoomBar />
        <div ref={box} className="relative overflow-hidden rounded-lg border border-border bg-plot"
          title={t('Wheel: time/div (zoomed: the zoom\'s); over a channel\'s marker, its V/div. Drag a marker: position, trigger level, trigger point')}>
          <PlotHeader />
          <KeyNote text={note} />
          <canvas ref={canvas} data-tek-png="plot" {...(xy ? { onPointerDown: xyp.handle, onPointerMove: xyp.handle, onPointerUp: xyp.handle } : pointer)} onPointerLeave={xyp.leave}
            className={clsx('block h-[clamp(320px,58vh,680px)]', xy ? 'mx-auto aspect-5/4 max-w-full' : 'w-full', CURSOR_CLASS[cursors])} />
          {!xy && <Handles />}
          <TekHistorySteps />
          <ChannelLabels />
          <TekMeasPicker />
        </div>
        {/* X-Y: the point at the pointer, written by the draw loop. */}
        {xy && <p ref={xyp.line} className="min-h-4 font-mono text-[11px] text-muted" aria-live="off" />}
        <LogicLanes />
        {!xy && <tekDecode.Lanes />}
        <tekDecode.Messages />
        <Spectrum />
        <Measurements />
      </div>
      <Sidebar />
    </div>
  );
}

// X-Y has no time axis: the cursors, the spectrum, the references and persistence wait in Y-T.
const cursorsOf = (s: TekState) => (s.xy ? 'OFF' : s.cursors);
const fftOn = (s: TekState) => s.fft && !s.xy;

// The plot drawn only when something it shows changed: Y-T, or X-Y (its readout line too).
function usePlotDraw(canvas: React.RefObject<HTMLCanvasElement | null>, { at, line }: ReturnType<typeof useXyPointer>) {
  useChangedDraw(() => {
    const s = useTek.getState(), c = canvas.current;
    return c && { key: [s.frameSeq, s.mathSeq, s.refSeq, s.measMark, s.math, s.units, s.scope, s.cursors, s.cur, s.interp, s.persist, scopeData.persist.version, s.xy, s.xyStyle, s.xyAxes, at.current, c.clientWidth, c.clientHeight, useDev.getState().theme], draw: () => {
      const { traces, math, refs, persist } = scopeData, win = viewOf(s.scope);
      if (!s.xy) return drawChannels(c, plotScope(s.scope), traces, math, win, s, { mark: measMarkOf(scopeData, s.measMark), interp: interpFor(s.scope.acqMode, s.interp), refs: shownRefs(refs, s.units), persist: s.persist ? persist : undefined });
      const shown = drawChanXy(c, s.scope.ch.map(asSeen), scopeData, s, at.current, win);
      if (line.current) line.current.textContent = shown ? xyReadout() : '';
    } };
  }, [canvas, at, line]);
}

// The channels and the trigger's levels as the shared canvas takes them (no level: no source).
function plotScope({ ch, trig }: TekScope) {
  const { level, upper } = plotLevels(trig), seen = (v: number) => seenLevel(ch[trig.src], v);
  return { ch: ch.map(asSeen), trig: level === undefined ? { src: -1, level: 0 } : { src: trig.src, level: seen(level), upper: upper === undefined ? upper : seen(upper) } };
}

// The time the plot shows: the screen, or the zoom's window in the record read.
const viewOf = (s: TekScope) => viewWindow(s, scopeData.record);

// Space: Run / Stop, S: Single, as on the VirtualBench's.
const runStop = () => setRun(useTek.getState().scope.run === 'STOP' ? 'RUN' : 'STOP');
const single = () => setRun('SINGLE');

function Toolbar() {
  const { run, state, mode } = useTek(useShallow((s) => ({ run: s.scope.run, state: s.trigState, mode: s.scope.trig.mode })));
  const shown = runState(state, run), running = run !== 'STOP';
  return (
    <ScopeToolbar keys={t(VIEW_KEYS_HELP)} run={<>
      <RunButtons running={running} single={run === 'SINGLE'} runStop={runStop} onSingle={single} force={() => void force()} canForce={running && shown !== 'TRIG'}
        auto={autoset} autoTitle={t('The scope\'s Autoset: it changes the vertical, timebase and trigger settings')} />
      {shown && <StateBadge state={shown} />}
    </>}>
      <TekMathPick />
      <TekZoomToggle />
      <XyControls />
      <YtTools />
      <SweepPick value={mode} onChange={(m) => patchTekTrig({ mode: m })} />
      <SetupsMenu id="tek-scope-setups" setups={tekSetups} note={t('Channels, lines, names, buses, trigger, timebase, acquisition and MATH. The generator, the multimeter and the spectrum are not part of a setup.')} />
      <TekExport />
    </ScopeToolbar>
  );
}

function XyControls() {
  const s = useTek(useShallow(({ xy, xyStyle, xyAxes }) => ({ xy, xyStyle, xyAxes }))), n = useTek((x) => x.info?.channels ?? 4);
  return <ChanXyControls s={s} set={useTek.getState().set} ch={useTek((x) => x.scope.ch).slice(0, n)} mathOn={useTek((x) => x.math.op !== 'OFF')} apart />;
}

// Cursors, the FFT, persistence and the references: Y-T only (X-Y keeps their settings).
function YtTools() {
  const xy = useTek((s) => s.xy), cursors = useTek((s) => s.cursors), fft = useTek((s) => s.fft), { set } = useTek.getState();
  return !xy && <>
    <CursorPick value={cursors} onChange={(v) => set({ cursors: v })} />
    <FftToggle on={fft} onChange={(on) => set({ fft: on })} />
    <TekHistoryMenu />
  </>;
}

function TekExport() {
  const decoding = useTek((s) => s.buses.some(Boolean));
  return (
    <ScopeExportMenu id="tek-scope-export">
      <MenuItem onClick={exportCsv}><ItemText Icon={FileSpreadsheet} label="CSV" hint={t('The traces and lines shown, as CSV')} /></MenuItem>
      {decoding && <MenuItem onClick={exportDecoded}><ItemText Icon={FileSpreadsheet} label={t('Decoded CSV')} hint={t('The decoded messages of the capture shown, as CSV')} /></MenuItem>}
      <MenuItem onClick={saveTekPng}><ItemText Icon={ImageDown} label="PNG" hint={t('Plot image, as shown, with the settings and readouts')} /></MenuItem>
    </ScopeExportMenu>
  );
}

// The wheel over the plot steps the time/div (zoomed: the zoom's), over a channel's marker its V/div (tekWheel), a
// notch a step as on the other scopes; on the box, to catch the markers' grab areas over the canvas too.
function useWheel(ref: React.RefObject<HTMLDivElement | null>) {
  useWheelSteps(ref, (dir, e) => {
    step((e.target as Element).closest<HTMLElement>('[data-handle]')?.dataset.handle ?? null, dir);
  });
}

// The markers' grab areas over the canvas: a channel's position, the trigger level and point (tekHandles.ts).
// MATH's marker (when its trace is shown) moves its offset, the panel's own.
function Handles() {
  const s = useTek((x) => x.scope), math = useTek((x) => (x.mathSeq >= 0 && scopeData.math ? x.math : null));
  const onDrag = (id: TekHandleId, from: number, dx: number, dy: number) => (id === 'math'
    ? useTek.getState().set({ math: { ...useTek.getState().math, offsetDiv: offsetDrag(from, dy, DIVS_Y) } })
    : setScope(tekDragPatch(useTek.getState().scope, id, from, dx, dy)));
  return <DragHandles grabs={tekHandles(s, math)} onDrag={onDrag} />;
}

// The digital lines shown, a lane each under the plot (tekLogic.ts), on its time axis: the wheel steps the
// time/div there too, a drag moves the time cursors. The grip under them sets a lane's height, their names
// drag them into another order (both kept).
function LogicLanes() {
  const lines = useDrawnLines();
  return lines.length ? <Lanes lines={lines} /> : null;
}

// Mounted only while a line is on: the draw loop starts with its canvas there.
const LANES = 'openosc-panel-tek-lanes'; // their height's key
function Lanes({ lines }: { lines: number[] }) {
  const canvas = useRef<HTMLCanvasElement>(null), box = useRef<HTMLDivElement>(null);
  useWheel(box);
  useChangedDraw(() => {
    const s = useTek.getState(), c = canvas.current;
    return c && { key: [s.frameSeq, s.mathSeq, s.scope, lines, cursorsOf(s), s.cur, c.clientWidth, c.clientHeight, useDev.getState().theme], draw: () => drawTekLogic(c, s.scope, lines, scopeData.logic, viewOf(s.scope), { cursors: cursorsOf(s), cur: s.cur }) };
  }, [lines]);
  const time = hasT(useTek(cursorsOf)), pointer = useCursorPointer(time ? 'T' : 'OFF', useTek.getState);
  const [chosen, setLane] = useLaneHeight(LANES), lane = chosen ?? laneHeight(lines.length), dig = useTek((s) => s.scope.dig);
  return (
    <div ref={box} className="relative overflow-hidden rounded-lg border border-border bg-plot">
      <canvas ref={canvas} data-tek-png="lanes" {...pointer} className={clsx('block w-full', time && CURSOR_CLASS.T)} style={{ height: lines.length * lane }} />
      <LaneOrder lines={lines} lane={lane} label={(k) => lineName(dig, k)} onMove={(k, to) => { const s = useTek.getState(); s.set({ lineOrder: movedLine(s.lineOrder, lines, k, to) }); }} />
      <LaneGrip px={lane} lanes={lines.length} set={setLane} />
    </div>
  );
}

// Mounted only while on: its hooks look at each frame.
function Spectrum() {
  return useTek(fftOn) ? <tekFft.Spectrum /> : null;
}

// Over the plot's top: the timebase on the left, the trigger on the right (the run state: the toolbar's badge).
function PlotHeader() {
  const { scope, units, back } = useTek(useShallow((s) => ({ scope: s.scope, units: s.units, back: s.back, seq: s.frameSeq })));
  return (
    <div className="pointer-events-none absolute inset-x-0 top-0 z-10 flex justify-between gap-3 px-3 py-1.5 font-mono text-[11px] text-muted">
      <span><span className={clsx(scope.zoom.on && 'text-accent')}>{timeText(scope, scopeData.traces[0]?.frame.xinc, scopeData.record)}</span>
        {back > 0 && <span className="text-accent"> · {t('history −{n}', { n: back })}</span>}</span>
      <span>T {trigText(scope.trig, scope.dig, scope.busTrig, units)}</span>
    </div>
  );
}

// Along the plot's bottom: each channel on, in its colour, with CLIP or an arrow when its trace leaves the screen.
function ChannelLabels() {
  const { scope, units, full } = useTek(useShallow((s) => ({ scope: s.scope, units: s.units, full: s.info?.bandwidth ?? 1e9, seq: s.frameSeq + s.mathSeq })));
  const xy = useTek((s) => s.xy), axes = useTek((s) => s.xyAxes);
  const tag = (src: number) => { const k = xy ? xyTag(src, axes) : ''; return k && `${k} `; }; // X-Y: the axes it is on
  const math = useTek((s) => (s.mathSeq >= 0 && scopeData.math ? tekMathLabel(s) : '')), missing = useTek(tekMathMissing);
  return (
    <div className="pointer-events-none absolute inset-x-0 bottom-0 flex flex-wrap gap-x-4 px-3 py-1.5 font-mono text-[11px]">
      {scope.ch.map((c, i) => c.on && (
        <span key={i} style={{ color: CH_COLOR[i] }}>{tag(i)}{chLabel(i, c, full, units[i])}<EdgeMark mark={markOf(i, scope)} /></span>
      ))}
      {math && <span style={{ color: MATH_COLOR }}>{tag(MATH_KEY)}{math}{scopeData.math?.clipped && <EdgeMark mark="clip" />}</span>}
      {missing && <span className="text-amber">{missing}</span>}
      {!xy && <TekViewLabels />}
    </div>
  );
}

const markOf = (i: number, s: TekScope) => {
  const f = scopeData.traces.find((x) => x.ch === i)?.frame;
  return f ? edgeMark(f, asSeen(s.ch[i]), viewOf(s)) : '';
};

const CLIP_NOTE = 'The ADC clipped: levels read wrong. Raise volts/div or move the trace.';
function EdgeMark({ mark }: { mark: string }) {
  if (mark === 'clip') return <b className="ml-1.5 rounded bg-danger px-1 text-on-danger" title={t(CLIP_NOTE)}>CLIP</b>;
  return mark && <b className="ml-1.5 text-amber" title={t('Off screen: raise volts/div or move the trace.')}>{mark}</b>;
}

// Under the plot, as the VirtualBench's Measurements panel: the clipped channels, the readouts and the cursors' (shown
// only when there are some).
function Measurements() {
  const { cursors, cur, scope, units, fft, back } = useTek(useShallow((s) => ({ units: s.units, cursors: cursorsOf(s), cur: s.cur, scope: s.scope, fft: fftOn(s), back: s.back, seq: s.frameSeq + s.mathSeq })));
  const chans = scope.ch.flatMap((c, i) => (c.on && markOf(i, scope) === 'clip' ? [`CH${i + 1}`] : []));
  const clipped = scopeData.math?.clipped ? [...chans, 'M'] : chans;
  return (
    <Panel title={t('Measurements')} right={<span className="flex gap-2"><TekMeasureButton /><ResetStatsButton onClick={resetStats} /></span>}>
      {clipped.map((name) => <ClipNote key={name} name={name} />)}
      {back > 0 && <p className="mb-1.5 text-xs text-accent">{t('History −{back}: the values of that capture; the statistics stay those of every capture', { back })}</p>}
      <TekMeasRows />
      <TekLineRows />
      {cursors !== 'OFF' && (
        <Columns className="mt-2 border-t border-border pt-1.5 font-mono text-xs text-accent" head={<span className="font-bold" title={t('drag the lines on the plot')}>{t('CUR')}</span>}>
          {cursorCells(cursors, cur, scope, viewOf(scope), units).map((c) => <M key={c.l} {...c} />)}
        </Columns>
      )}
      {fft && <div className="mt-2 font-mono text-xs"><tekFft.Cells /></div>}
    </Panel>
  );
}

// ---------------------------------------------------------------- controls
type FoldProps = { open: boolean; onToggle: () => void };

function Sidebar() {
  const ch = useTek((s) => s.scope.ch), lines = useTek((s) => s.info?.lines ?? 0), fold = useFolds('openosc-panel-tek-folds', ['ch0', 'math', 'hor', 'trig']);
  return (
    <aside className={`space-y-3 ${SIDE}`}>
      <TekDvmFold />
      {ch.map((_, i) => <ChannelFold key={i} i={i} {...fold(`ch${i}`)} />)}
      {lines > 0 && <DigitalFold {...fold('dig')} />}
      <tekDecode.Fold {...fold('dec')} />
      <TekMathFold {...fold('math')} />
      <HorizontalFold {...fold('hor')} />
      <AcquireFold {...fold('acq')} />
      <TekTriggerFold {...fold('trig')} />
    </aside>
  );
}

const COUPLINGS: { id: TekCoupling; label: string }[] = [{ id: 'DC', label: 'DC' }, { id: 'AC', label: 'AC' }];

// A channel's settings, also while it is off (the scope takes them then too).
function ChannelFold({ i, open, onToggle }: { i: number } & FoldProps) {
  const c: TekChannel = useTek((s) => s.scope.ch[i]);
  const color = CH_COLOR[i], probe = probeOf(c), unit = useTek((s) => s.units[i]);
  const bws = bandwidths(useTek((s) => s.info?.bandwidth ?? 1e9)), full = bws[bws.length - 1];
  return (
    <Fold title={`CH${i + 1}${c.label && ` · ${c.label}`}`} color={color} summary={c.on ? `${fmtVolt(c.scale, unit)}/div ${c.coupling} ${probeText(probe, unit)}` : t('off')} {...{ open, onToggle }}
      lead={<input type="checkbox" aria-label={t('CH{n} on', { n: i + 1 })} checked={c.on} onChange={(e) => patchTekChannel(i, { on: e.target.checked })} style={{ accentColor: color }} />}>
      <div className="space-y-3">
        <ChannelType unit={unit} onChange={(u) => tekMath.setUnit(i, u)} />
        <StepField label={perDivLabel(unit)} value={c.scale} steps={vdivs(c.probeGain)} unit={unit} color={color} onChange={(scale) => patchTekChannel(i, { scale })} />
        <Slider label={t('Position')} value={c.pos} min={POS_RANGE.min} max={POS_RANGE.max} step={0.02} show={`${c.pos.toFixed(2)} div`} color={color} onChange={(pos) => patchTekChannel(i, { pos })} />
        <Row label={t('Offset')}><SiField className={FIELD} label={t('CH{n} offset', { n: i + 1 })} value={c.offset} fmt={(v) => fmtVolt(v, unit)} onCommit={typed(unit, (offset) => patchTekChannel(i, { offset }))} /></Row>
        <Row label={t('Coupling')}><Seg size="xs" value={c.coupling === 'AC' ? 'AC' : 'DC'} options={COUPLINGS} onChange={(coupling) => patchTekChannel(i, { coupling })} /></Row>
        <Row label={t('Termination')}><Seg size="xs" value={c.term < 1000 ? 50 : 1e6} options={[{ id: 1e6, label: '1 MΩ' }, { id: 50, label: '50 Ω' }]} onChange={(term) => patchTekChannel(i, { term })} /></Row>
        <Row label={t('Bandwidth')}>
          <Select label={t('CH{n} bandwidth', { n: i + 1 })} value={bws.find((b) => b >= c.bw * 0.999) ?? full} options={bws.map((b) => ({ id: b, label: b === full ? t('Full') : `${b / 1e6} MHz` }))} onChange={(bw) => patchTekChannel(i, { bw })} />
        </Row>
        <ProbeRow i={i} c={c} unit={unit} />
        <Row label={t('Label')}><NameField label={t('CH{n} label', { n: i + 1 })} value={c.label} max={LABEL_MAX} clean={asLabel} onCommit={(label) => patchTekChannel(i, { label })} /></Row>
        <Row label={t('Deskew')}>
          <SiField className={FIELD} label={t('CH{n} deskew', { n: i + 1 })} value={c.deskew} fmt={fmtTime} onCommit={typed('s', (v) => patchTekChannel(i, { deskew: clamp(v, -DESKEW_MAX, DESKEW_MAX) }))} />
        </Row>
        <Toggle label={t('Invert')} on={c.inv} onChange={(inv) => patchTekChannel(i, { inv })} />
        {c.inv && <p className="text-[11px] text-muted">{t('Only the trace is turned over: the trigger still works on the signal as it comes in, so a rising edge shows falling.')}</p>}
      </div>
    </Fold>
  );
}

// The ratio: most probes tell the scope theirs, a plain BNC lead or clamp has what is set here. The scale goes with it, so the trace stays in place.
function ProbeRow({ i, c, unit }: { i: number; c: TekChannel; unit: Unit }) {
  const probe = probeOf(c), ratios = [...new Set([...(unit === 'A' ? CLAMPS : [1, 10, 100, 1000]), probe])].sort((a, b) => a - b);
  return (
    <Row label={t('Probe')}>
      <Select label={t('CH{n} probe', { n: i + 1 })} value={probe} options={ratios.map((id) => ({ id, label: probeText(id, unit) }))}
        onChange={(to) => patchTekChannel(i, { probeGain: +(1 / to).toPrecision(6), scale: +((c.scale * to) / probe).toPrecision(6) })} />
    </Row>
  );
}

// D0–D15 in the scope's two groups, each with its threshold (the MDO3000 has one a group; it is also the trigger
// level of the group's lines).
function DigitalFold({ open, onToggle }: FoldProps) {
  const dig = useTek((s) => s.scope.dig), { drawn, on, hidden, away } = lineButtons(dig.on, useDrawnLines()), n = drawn.length;
  const setThr = (i: number, v: number) => patchTekDig({ thr: useTek.getState().scope.dig.thr.map((x, j) => (j === i ? v : x)) as [number, number] });
  const setLabel = (line: number, v: string) => patchTekDig({ labels: useTek.getState().scope.dig.labels.map((x, k) => (k === line ? v : x)) });
  const thr = dig.thr[0] === dig.thr[1] ? fmtVolt(dig.thr[0]) : `${fmtVolt(dig.thr[0])} / ${fmtVolt(dig.thr[1])}`;
  return (
    <Fold title={t('Digital')} color={DIG_COLOR} summary={n || away ? t('{n} lines · {v}', { n, v: thr }) + awayText(away) : t('off')} {...{ open, onToggle }}>
      <div className="space-y-4">
        {[0, 8].map((a, i) => (
          <div key={a} className="space-y-3">
            <LineGroup name={`D${a}–${a + 7}`} a={a} b={a + 8} on={on} hidden={hidden} label={(k) => lineName(dig, k)} short={String} onSet={showLines} />
            {dig.on.slice(a, a + 8).map((on, j) => on && (
              <Row key={j} label={t('{line} label', { line: digLabel(a + j) })}>
                <NameField label={t('{line} label', { line: digLabel(a + j) })} value={dig.labels[a + j]} max={LABEL_MAX} clean={asLabel} onCommit={(v) => setLabel(a + j, v)} />
              </Row>
            ))}
            <ThresholdControls label={t('Threshold D{a}–D{b}', { a, b: a + 7 })} value={dig.thr[i]} min={THRESHOLD.min} max={THRESHOLD.max} onChange={(v) => setThr(i, v)} />
          </div>
        ))}
        <HiddenNote n={away} />
        {n > 0 && <LaneHeight id={LANES} lines={n} />}
      </div>
    </Fold>
  );
}

function HorizontalFold({ open, onToggle }: FoldProps) {
  const s = useTek((x) => x.scope), interp = useTek((x) => x.interp);
  const where = s.delayOn ? t('delay {t}', { t: fmtTime(s.delay) }) : `${s.pos.toFixed(0)} %`;
  const summary = [`${fmtTime(s.tdiv)}/div`, t('{n} pts', { n: fmtPoints(s.recLen) }), where, s.zoom.on && t('zoom {t}/div', { t: fmtTime(s.zoom.scale) })].filter(Boolean).join(' · ');
  return (
    <Fold title={t('Horizontal')} summary={summary} {...{ open, onToggle }}>
      <div className="space-y-3">
        <StepField label={t('Time/div')} value={s.tdiv} steps={TDIVS} unit="s" onChange={(tdiv) => setScope({ tdiv })} />
        <Row label={t('Record length')}>
          <Select label={t('Record length')} value={s.recLen} options={RECORD_LENGTHS.map((n) => ({ id: n, label: fmtPoints(n) }))} onChange={(recLen) => setScope({ recLen })} />
        </Row>
        <Toggle label={t('Delay mode')} on={s.delayOn} onChange={(delayOn) => setScope({ delayOn })} />
        {s.delayOn ? (
          <Row label={t('Centre after trigger')}><SiField className={FIELD} label={t('Delay time')} value={s.delay} fmt={fmtTime} onCommit={typed('s', (delay) => setScope({ delay }))} /></Row>
        ) : (
          <Slider label={t('Trigger position')} value={s.pos} min={0} max={100} step={1} show={`${s.pos.toFixed(0)} %`} reset={50} onChange={(pos) => setScope({ pos })} />
        )}
        <ZoomControls />
        {/* View-only: the scope sends its samples, the panel interpolates. */}
        <InterpPick value={interp} onChange={(v) => useTek.getState().set({ interp: v })}
          note={t('Between samples when they are wider apart than a pixel: short records, fast timebases, or zoomed in. The measurements use the samples.')} />
      </div>
    </Fold>
  );
}

// The scope's own zoom, on or off (the toolbar), the same as its front panel's.
function TekZoomToggle() {
  const on = useTek((x) => x.scope.zoom.on);
  return <ZoomToggle on={on} title={t('The scope\'s zoom: the plot shows a window of the record, the whole record in the bar above it')}
    onChange={(o) => setScope({ zoom: { ...useTek.getState().scope.zoom, on: o } })} />;
}

// While zoomed: the zoom's time/div (the steps its record allows) and its window's centre in the record.
function ZoomControls() {
  const z = useTek((x) => x.scope.zoom);
  useTek((x) => x.frameSeq); // the record's span comes with the captures
  const setZoom = (p: Partial<TekScope['zoom']>) => setScope({ zoom: { ...useTek.getState().scope.zoom, ...p } });
  const scales = zoomScales(recordWindow(useTek.getState().scope, scopeData.record));
  const at = scales.findIndex((v) => v >= z.scale * (1 - 1e-6));
  return z.on && scales.length > 0 && (
    <>
      <Stepper label={t('Zoom time/div')} value={at < 0 ? scales.length - 1 : at} count={scales.length} display={fmtTime(z.scale)} onChange={(k) => setZoom({ scale: scales[k] })} />
      <Slider label={t('Zoom position')} value={z.pos} min={0} max={100} step={0.1} show={`${z.pos.toFixed(1)} %`} reset={50} onChange={(pos) => setZoom({ pos })} />
    </>
  );
}
