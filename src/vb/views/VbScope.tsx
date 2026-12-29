// The VirtualBench oscilloscope: trace, logic lanes, measurements, and channel / digital / horizontal / trigger
// controls on the side, laid out as the ZOYI scope view (views/Scope.tsx). Space: Run/Stop, S: Single.
import { clsx } from 'clsx';
import { FileSpreadsheet, ImageDown, ZoomIn } from 'lucide-react';
import { useRef, useState } from 'react';
import { probeText, type Unit } from '../../device';
import { clamp, fmtTime, fmtVolt, stepIn } from '../../format';
import type { Meas } from '../../meas';
import { CLAMPS, measMarkOf, shownRefs, xyTag } from '../../scopeAnalysis';
import { t } from '../../i18n';
import { useDev, type CursorMode } from '../../store';
import { Btn, CH_COLOR, Columns, M, MenuItem, Panel, Refusal, Row, Seg, Select, SIDE, SPLIT, Slider, useChangedDraw } from '../../ui';
import { ItemText } from '../../views/exports';
import { useCursorPointer, CURSOR_CLASS, hasT, SIDEWAYS } from '../../views/cursors';
import { Fold } from '../../views/ScopeCapture';
import * as vb from '../io';
import { clampOf, DIG_GROUPS, DIG_SRC, digLabel, DIVS_X, EXT_SRC, hwProbe, isDigSrc, isLineSrc, logicPeriod, PATTERN_ANY, SLOPES, TDIVS, THRESHOLD, VDIVS, WIDTH } from '../model';
import { asBusName, BUS_NAME_MAX } from '../../names';
import { asLineName, LINE_NAME_MAX } from '../bus';
import { showLines } from '../io/buses';
import { movedLine } from '../../lineView';
import { patchVbChannel, useVb, type VbScope as Scope, type VbTrig } from '../store';
import { NameField } from '../../views/NameField';
import { NumField } from '../../views/NumField';
import { saveVbPng, vbShot } from './vbPng';
import { ARROW, chText, vbCursorCells, fmtSps, tdivText, trigText } from './vbText';
import { DragHandles } from '../../views/DragHandles';
import { useWheelSteps } from '../../views/wheelSteps';
import { drawVb } from './vbCanvas';
import { VbDmmFold } from './VbDmm';
import { VbFftCells, VbSpectrum } from './VbFft';
import { historyKey, HistorySteps } from '../../views/HistorySteps';
import { CursorPick, InterpPick, interpLabel } from '../../views/Pickers';
import { ChannelType, perDivLabel } from '../../views/ChannelType';
import { LevelField, StepField } from '../../views/ScopeFields';
import { usePicture } from '../../views/pip';
import { ScopeExportMenu, FftToggle, KeyNote, RunButtons, ScopeToolbar, scopePicture, StateBadge, SweepPick, useFolds, useRunKeys, VIEW_KEYS_HELP, ZoomToggle, type StepKeys } from '../../views/ScopeRun';
import { mathMissing, vbMath, VbMathFold, VbMathPick, vbMathLabel } from './VbMath';
import { drawVbXy, VbXyControls } from './VbXy';
import { LogicRate, rateText, useDrawnLines, useLineName, VbLineRows } from './VbLines';
import { VbMeasPicker, VbMeasRows, VbMeasureButton } from './VbMeas';
import { ClipNote, ResetStatsButton } from '../../views/MeasPanel';
import { VbPhosphorChip } from './VbPhosphor';
import { HistoryMenu, VbPersistChip, VbRefLabels } from './VbHistory';
import { useXyPointer, xyReadout, type XyPointer } from '../../views/ScopeXy';
import { MATH_COLOR } from '../../views/ScopeMath';
import { drawLogic } from './vbLogic';
import { laneHeight, useLaneHeight } from '../../laneHeight';
import { LaneGrip, LaneHeight } from '../../views/LaneGrip';
import { LaneOrder } from '../../views/LaneOrder';
import { SetupsMenu } from '../../views/SetupsMenu';
import { vbSetups } from '../io/setups';
import { PatternLine } from '../../views/PatternLine';
import { awayText, DIG_COLOR, HiddenNote, lineButtons, LineGroup, ThresholdControls, TriggerLine } from '../../views/DigLines';
import { BUS_LANE } from '../../views/busLanes';
import { busCount } from './vbBus';
import { DecodedMessages, DecodeFold } from './VbDecode';
import { VbOverview } from './VbOverview';
import { dragOffset, levelRange, OFFSET_RANGE, offScreen, vbDragPatch, vbHandles, type VbHandleId } from './vbHandles';

const get = useVb.getState;
const patchScope = (p: Partial<Scope>) => get().patch('scope', p);
const vdivs = (probe: number) => VDIVS.map((v) => +(v * probe).toPrecision(6));
const stepKeys: StepKeys = {
  channels: () => get().scope.ch.slice(0, get().info?.channels ?? 4),
  tdiv: (dir) => patchScope({ tdiv: stepIn(TDIVS, get().scope.tdiv, dir) }),
  vdiv: (i, dir) => { const c = get().scope.ch[i]; patchVbChannel(i, { vdiv: stepIn(vdivs(c.probe), c.vdiv, dir) }); },
};

export function VbScope() {
  const canvas = useRef<HTMLCanvasElement>(null);
  const xy = useVb((s) => s.xy), xyp = useXyPointer(xy);
  useDrawLoop(canvas, xyp.at, xyp.line);
  usePicture(() => scopePicture(get().stat, vb.scopeData.captures, 10 * get().scope.tdiv, vbShot(false)));
  const note = useRunKeys(vb.scopeRunStop, vb.scopeSingle, stepKeys, otherKey);
  const analog = useVb((s) => s.scope.ch.some((c) => c.on));
  const cursors = useVb((s) => (s.xy ? 'OFF' : s.cursors)); // X-Y has no time axis: the cursors wait in Y-T
  const pointer = usePlotPointer(cursors, xyp.handle);
  const box = useRef<HTMLDivElement>(null);
  useWheelZoom(box);
  return (
    <div className={`${SPLIT} @[77rem]/main:grid-cols-[1fr_340px]`}>
      <div className="min-w-0 space-y-3">
        <Toolbar />
        <VbOverview />
        <div ref={box} className="relative overflow-hidden rounded-lg border border-border bg-plot">
          <PlotHeader />
          <KeyNote text={note} />
          {/* Lines alone: a short plot, still the trigger position's handle and the messages. */}
          <canvas ref={canvas} data-vb-png="plot" {...pointer.handlers} onPointerLeave={xyp.leave}
            className={clsx('block', xy ? 'mx-auto aspect-5/4 max-w-full' : 'w-full', analog || xy ? 'h-[clamp(320px,58vh,680px)]' : 'h-24', pointerClass(cursors, pointer.pans))} />
          {!xy && <><Handles /><ZoomButtons /></>}
          <HistoryButtons />
          <ChannelLabels />
          <VbMeasPicker />
        </div>
        {/* X-Y: the point at the pointer, written by the draw loop. */}
        {xy && <p ref={xyp.line} className="min-h-4 font-mono text-[11px] text-muted" aria-live="off" />}
        <LogicLanes />
        <DecodedMessages />
        <Spectrum />
        <Measurements />
      </div>
      <Sidebar />
    </div>
  );
}

// The plot drawn only when something it shows changed: Y-T, or X-Y (its readout line too).
function useDrawLoop(canvas: React.RefObject<HTMLCanvasElement | null>, at: React.RefObject<XyPointer>, line: React.RefObject<HTMLParagraphElement | null>) {
  useChangedDraw(() => {
    const s = get(), c = canvas.current, { traces, math, refs, persist } = vb.scopeData, phos = vb.phosphorOn(s) ? vb.scopeData.phos : null;
    const draw = () => {
      if (!c) return;
      if (!s.xy) return drawVb(c, s.scope, traces, math, shownRefs(refs, s.units), s.persist ? persist : null, s, measMarkOf(vb.scopeData, s.measMark), phos);
      const shown = drawVbXy(c, s, at.current);
      if (line.current) line.current.textContent = shown ? xyReadout() : '';
    };
    return { key: [s.frameSeq, s.mathSeq, s.measMark, s.refSeq, s.interp, s.persist, persist.version, phos, s.math, s.mathR, s.units, s.scope, s.cursors, s.cur, s.zoom, s.xy, s.xyStyle, s.xyAxes, at.current, useDev.getState().theme], draw };
  }, [canvas, at, line]);
}

// A drag on the plot (or, time lines only, on the logic lanes) moves the nearest cursor line, as on the ZOYI scope;
// with the cursors off it pans a zoomed capture. X-Y: the pointer is its readout's (xy).
function usePlotPointer(mode: CursorMode, xy: (e: React.PointerEvent<HTMLCanvasElement>) => boolean = () => false) {
  const cursor = useCursorPointer(mode, get);
  const panX = useRef<number | null>(null); // a pan drag's last pointer x
  const pans = useVb((s) => s.zoom !== null || vb.deepOf(s)) && mode === 'OFF';
  const onPointer = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (xy(e)) return;
    if (mode === 'OFF') return pans && panDrag(e, panX);
    cursor.onPointerMove(e);
  };
  // The browser took the gesture for a scroll: no pointerup follows.
  const onPointerCancel = () => { cursor.onPointerCancel(); panX.current = null; };
  return { pans, handlers: { onPointerDown: onPointer, onPointerMove: onPointer, onPointerUp: onPointer, onPointerCancel } };
}

const pointerClass = (mode: CursorMode, pans: boolean) => (pans ? `cursor-grab active:cursor-grabbing ${SIDEWAYS}` : CURSOR_CLASS[mode]);

// Pans by the screen fractions the pointer moves.
function panDrag(e: React.PointerEvent<HTMLCanvasElement>, last: React.RefObject<number | null>) {
  if (e.type === 'pointerdown') { last.current = e.clientX; e.currentTarget.setPointerCapture(e.pointerId); }
  else if (e.type === 'pointerup') last.current = null;
  else if (last.current !== null) {
    vb.zoomScope({ pan: -(e.clientX - last.current) / e.currentTarget.clientWidth });
    last.current = e.clientX;
  }
}

// The wheel (and a trackpad pinch) zooms a stopped capture around the pointer, a 1-2-5 step a notch, as on the ZOYI
// scope; on the box, to catch the drag handles over the canvas too.
function useWheelZoom(ref: React.RefObject<HTMLDivElement | null>) {
  useWheelSteps(ref,
    (step, e, box) => vb.zoomScope({ step, at: (e.clientX - box.getBoundingClientRect().left - box.clientLeft) / box.clientWidth }),
    () => !(get().run && !vb.deepOf(get())) && !get().xy);
}

// Zoom of a stopped capture, or in deep memory of the record (also the wheel, a drag with the cursors off, Esc).
function ZoomButtons() {
  const deep = useVb(vb.deepOf), stopped = useVb((s) => !s.run) || deep, zoomed = useVb((s) => s.zoom !== null);
  if (!stopped) return null;
  const step = (dir: 1 | -1) => vb.zoomScope({ step: dir, at: 0.5 });
  return (
    <span className="absolute right-12 bottom-7 z-10 flex items-center gap-1">
      <ZoomIn size={13} className="text-muted" />
      <Btn onClick={() => step(1)} disabled={!zoomed && !deep} title={deep ? t('Time/div up (wheel)') : t('Zoom out (wheel)')}>−</Btn>
      <Btn onClick={() => step(-1)} title={t('Zoom in (wheel over the plot)')}>+</Btn>
      <Btn onClick={vb.resetZoom} disabled={!zoomed} title={zoomed ? (deep ? t('Back to the trigger position (Esc)') : t('The whole capture (Esc)')) : undefined}>{t('Reset')}</Btn>
    </span>
  );
}

// Frame history of a stopped scope (also , . Home End), beside the zoom buttons as on the ZOYI.
function HistoryButtons() {
  const on = useVb(vb.historyOn), back = useVb((s) => s.scopeBack);
  useVb((s) => s.frameSeq); // the history's length lives in io
  if (!on) return null;
  return <HistorySteps back={back} n={vb.scopeData.history.length} show={vb.showHistory} step={vb.stepHistory} title={t('The captures the panel kept (the last 100 at most)')} />;
}

// Esc: the held record's whole screen again; the history keys while stepping.
const otherKey = (e: KeyboardEvent) => {
  if (e.key === 'Escape') vb.resetZoom();
  if (vb.historyOn(get())) historyKey(e, get().scopeBack, vb.showHistory);
};

function Toolbar() {
  const run = useVb((s) => s.run);
  const stat = useVb((s) => s.stat);
  const sweep = useVb((s) => s.scope.sweep);
  return (
    <ScopeToolbar keys={t(VIEW_KEYS_HELP)} run={<>
      <RunButtons running={run} single={sweep === 'SING'} runStop={vb.scopeRunStop} onSingle={vb.scopeSingle} force={() => void vb.scopeForce()} canForce={stat === 'ARM'}
        auto={vb.scopeAuto} autoTitle={t('Auto setup')} />
      <StateBadge state={stat} />
    </>}>
      <VbZoomToggle />
      <VbXyControls />
      <VbMathPick />
      <YtTools />
      <SweepPick value={sweep === 'NORM' ? 'NORM' : 'AUTO'} onChange={(v) => patchScope({ sweep: v })} />
      <SetupsMenu id="vb-scope-setups" setups={vbSetups} note={t('Channels, lines, names, buses, trigger, timebase and MATH. The outputs, the multimeter and the digital I/O are not part of a setup.')} />
      <VbExport />
    </ScopeToolbar>
  );
}

// The capture as CSV (every sample of the channels and lines) or the plot as PNG, as the ZOYI's Export menu.
function VbExport() {
  const decoding = useVb((s) => busCount(s.scope.buses, s.serial) > 0);
  return (
    <ScopeExportMenu id="vb-scope-export">
      <MenuItem onClick={vb.exportScopeCsv}><ItemText Icon={FileSpreadsheet} label="CSV" hint={t('The whole capture: every sample of the channels and lines on')} /></MenuItem>
      {decoding && <MenuItem onClick={vb.exportDecoded}><ItemText Icon={FileSpreadsheet} label={t('Decoded CSV')} hint={t('The decoded messages of the capture shown, as CSV')} /></MenuItem>}
      <MenuItem onClick={saveVbPng}><ItemText Icon={ImageDown} label="PNG" hint={t('Plot image, as shown, with the settings and readouts')} /></MenuItem>
    </ScopeExportMenu>
  );
}

// Cursors, the FFT, persistence and the references: Y-T only (X-Y keeps their settings).
function YtTools() {
  return useVb((s) => s.xy) ? null : <><VbCursorPick /><VbFftToggle /><HistoryMenu /></>;
}

function VbFftToggle() {
  return <FftToggle on={useVb((s) => s.fft)} onChange={(fft) => get().set({ fft })} />;
}

// Mounted only while on: its hooks look at each frame.
function Spectrum() {
  return useVb((s) => s.fft && !s.xy) ? <VbSpectrum /> : null;
}

function VbCursorPick() {
  return <CursorPick value={useVb((s) => s.cursors)} onChange={(cursors) => get().set({ cursors })} />;
}

function PlotHeader() {
  const tdiv = useVb((s) => s.scope.tdiv);
  const timing = useVb((s) => s.timing);
  const trig = useVb((s) => s.scope.trig), units = useVb((s) => s.units);
  const zoom = useVb((s) => s.zoom), back = useVb((s) => s.scopeBack);
  return (
    <div className="pointer-events-none absolute inset-x-0 top-0 z-10 flex justify-between px-3 py-1.5 font-mono text-[11px] text-muted">
      <span><span className={clsx(zoom && 'text-accent')}>{tdivText(tdiv, zoom)}</span>{timing && ` · ${fmtSps(timing.rate)} · ${t('{n} pts', { n: timing.points.toLocaleString('en') })}`}
        {back > 0 && <span className="text-accent"> · {t('history −{n}', { n: back })}</span>}</span>
      <span>T {trigText(trig, units)}</span>
    </div>
  );
}

// Drag the trigger position (top), a channel's 0 V marker (left) or the trigger level (right), as on the ZOYI scope.
function Handles() {
  const s = useVb((st) => st.scope);
  const n = useVb((st) => st.info?.channels ?? 4);
  const zoomed = useVb((st) => st.zoom !== null);
  const math = useVb((st) => st.mathSeq >= 0 && vb.scopeData.math !== null ? st.math : null);
  const onDrag = (id: VbHandleId, from: number, dx: number, dy: number) => (id === 'math'
    ? get().set({ math: { ...get().math, offsetDiv: dragOffset(from, dy) } })
    : patchScope(vbDragPatch(get().scope, id, from, dx, dy)));
  // Zoomed: no trigger-position handle (a setting ends the zoom anyway).
  return <DragHandles grabs={vbHandles(s, n, math).filter((g) => !zoomed || g.id !== 'pos')} onDrag={onDrag} />;
}


function LogicLanes() {
  const lines = useDrawnLines();
  const buses = useVb((s) => busCount(s.scope.buses, s.serial));
  return lines.length || buses ? <Lanes lines={lines} buses={buses} /> : null;
}

// Mounted only while a line or a bus is on: the draw loop starts with its canvas there.
const LANES = 'openosc-panel-vb-lanes'; // their height's key
function Lanes({ lines, buses }: { lines: number[]; buses: number }) {
  const canvas = useRef<HTMLCanvasElement>(null), name = useLineName();
  const [set, setLane] = useLaneHeight(LANES), lane = set ?? laneHeight(lines.length);
  useChangedDraw(() => {
    const s = get();
    return { key: [s.frameSeq, s.mathSeq, s.scope, s.serial, s.cursors, s.cur, s.zoom, s.busPick, s.busNames, s.lineNames, s.lineOrder, s.lineHidden, lane, useDev.getState().theme, lines.length, buses],
      draw: () => canvas.current && drawLogic(canvas.current, s.scope, vb.scopeData, s) };
  }, [lines.length, buses, lane]);
  const cursors = useVb((s) => s.cursors), time = hasT(cursors);
  const pointer = usePlotPointer(time ? 'T' : 'OFF');
  const box = useRef<HTMLDivElement>(null);
  useWheelZoom(box);
  return (
    <div ref={box} className="relative overflow-hidden rounded-lg border border-border bg-plot">
      <canvas ref={canvas} data-vb-png="lanes" {...pointer.handlers} className={clsx('block w-full', pointerClass(time ? 'T' : 'OFF', pointer.pans))} style={{ height: lines.length * lane + buses * BUS_LANE }} />
      <LaneOrder lines={lines} lane={lane} label={name} onMove={(k, to) => get().set({ lineOrder: movedLine(get().lineOrder, lines, k, to) })} />
      {lines.length > 0 && <LaneGrip px={lane} lanes={lines.length} set={setLane} />}
    </div>
  );
}

function ChannelLabels() {
  const ch = useVb((s) => s.scope.ch), units = useVb((s) => s.units), names = useVb((s) => s.chNames);
  useVb((s) => s.frameSeq); // the edge marks follow each capture
  const math = useVb((s) => (s.mathSeq >= 0 && vb.scopeData.math ? vbMathLabel(s) : ''));
  const missing = useVb(mathMissing);
  const xy = useVb((s) => s.xy), axes = useVb((s) => s.xyAxes);
  const tag = (src: number) => { const k = xy ? xyTag(src, axes) : ''; return k && `${k} `; }; // X-Y: the axes it is on
  return (
    <div className="pointer-events-none absolute inset-x-0 bottom-0 flex gap-4 px-3 py-1.5 font-mono text-[11px]">
      {ch.map((c, i) => c.on && <span key={i} style={{ color: CH_COLOR[i] }}>{tag(i)}{chText(i, c, units[i], names[i])}<EdgeMark c={c} m={vb.scopeData.meas.get(i)} /></span>)}
      {math && <span style={{ color: MATH_COLOR }}>{tag(vb.MATH_KEY)}{math}</span>}
      {!xy && <VbRefLabels />}
      <VbPhosphorChip />
      <VbPersistChip />
      {missing && <span className="text-amber">{missing}</span>}
    </div>
  );
}

// CLIP: the ADC clipped (the levels read wrong). An arrow: the trace goes off the screen's top or bottom, still in
// the ADC's range (the device's range is the screen's or wider).
function EdgeMark({ c, m }: { c: Scope['ch'][number]; m: Meas | undefined }) {
  if (!m) return null;
  if (m.clipped) return <b className="ml-1.5 rounded bg-danger px-1 text-on-danger" title={t('The ADC clipped: levels read wrong. Raise volts/div or move the trace.')}>CLIP</b>;
  const { above, below } = offScreen(c, m), arrow = above && below ? '↕' : above ? '↑' : below ? '↓' : '';
  return arrow && <b className="ml-1.5 text-amber" title={t('Off screen: raise volts/div or move the trace.')}>{arrow}</b>;
}

// ---------------------------------------------------------------- measurements (computed here: meas.ts)
// The sources clipped in this capture: CH1–CH4, MATH.
function clippedNames() {
  const { meas, math } = vb.scopeData, names = get().scope.ch.flatMap((c, i) => (c.on && meas.get(i)?.clipped ? [`CH${i + 1}`] : []));
  return math && meas.get(vb.MATH_KEY)?.clipped ? [...names, 'M'] : names;
}

function Measurements() {
  useVb((s) => s.frameSeq + s.mathSeq);
  const fft = useVb((s) => s.fft && !s.xy), back = useVb((s) => s.scopeBack);
  return (
    <Panel title={t('Measurements')} right={<span className="flex gap-2"><VbMeasureButton />
      <ResetStatsButton onClick={vb.resetScopeStats} /></span>}>
      {clippedNames().map((name) => <ClipNote key={name} name={name} />)}
      {back > 0 && <p className="mb-1.5 text-xs text-accent">{t('History −{back}: the values of that capture; the statistics stay those of every capture', { back })}</p>}
      <VbMeasRows />
      <VbLineRows />
      <CursorReadouts />
      {fft && <div className="mt-2 font-mono text-xs"><VbFftCells /></div>}
    </Panel>
  );
}

// ΔT and 1/ΔT across the screen's time; ΔV on each analog channel on, by its V/div (as the ZOYI's cursorCells).
function CursorReadouts() {
  const mode = useVb((s) => (s.xy ? 'OFF' : s.cursors)), cur = useVb((s) => s.cur), scope = useVb((s) => s.scope), zoom = useVb((s) => s.zoom), units = useVb((s) => s.units);
  if (mode === 'OFF') return null;
  return (
    <Columns className="mt-2 border-t border-border pt-1.5 font-mono text-xs text-accent" head={<span className="font-bold" title={t('drag the lines on the plot')}>{t('CUR')}</span>}>
      {vbCursorCells(mode, cur, scope, zoom, units).map((c) => <M key={c.l} {...c} />)}
    </Columns>
  );
}

// ---------------------------------------------------------------- controls
function Sidebar() {
  const n = useVb((s) => s.info?.channels ?? 4);
  const fold = useFolds('openosc-panel-vb-folds', ['ch0', 'math', 'hor', 'trig']);
  return (
    <aside className={`space-y-3 ${SIDE}`}>
      <VbDmmFold />
      {Array.from({ length: n }, (_, i) => <ChannelFold key={i} i={i} {...fold(`ch${i}`)} />)}
      <VbMathFold {...fold('math')} />
      <DigitalFold {...fold('dig')} />
      <DecodeFold {...fold('dec')} />
      <HorizontalFold {...fold('hor')} />
      <TriggerFold {...fold('trig')} />
    </aside>
  );
}

type FoldProps = { open: boolean; onToggle: () => void };

function ChannelFold({ i, open, onToggle }: { i: number } & FoldProps) {
  const c = useVb((s) => s.scope.ch[i]), unit = useVb((s) => s.units[i]), name = useVb((s) => s.chNames[i]);
  const color = CH_COLOR[i];
  const setProbe = (probe: number) => patchVbChannel(i, { probe, vdiv: +((c.vdiv / c.probe) * probe).toPrecision(6) });
  // Volts again: the device's own ×1 or ×10.
  const setUnit = (u: Unit) => { vbMath.setUnit(i, u); if (u === 'V' && clampOf(c.probe) !== 1) setProbe(hwProbe(c.probe)); };
  return (
    <Fold title={name ? `CH${i + 1} ${name}` : `CH${i + 1}`} color={color} summary={c.on ? `${fmtVolt(c.vdiv, unit)}/div ${c.coup} ${probeText(c.probe, unit)}` : t('off')} {...{ open, onToggle }}
      lead={<input type="checkbox" aria-label={t('CH{n} on', { n: i + 1 })} checked={c.on} onChange={(e) => patchVbChannel(i, { on: e.target.checked })} style={{ accentColor: color }} />}>
      <div className="space-y-3">
        <Row label={t('Label')}><NameField label={t('CH{n} label', { n: i + 1 })} value={name} max={BUS_NAME_MAX} clean={asBusName}
          onCommit={(v) => get().set({ chNames: get().chNames.map((x, k) => (k === i ? v : x)) })} /></Row>
        <ChannelType unit={unit} onChange={setUnit} />
        <StepField label={perDivLabel(unit)} value={c.vdiv} steps={vdivs(c.probe)} unit={unit} snap onChange={(vdiv) => patchVbChannel(i, { vdiv })} color={color} />
        <Slider label={t('Position')} value={c.offsetDiv} min={OFFSET_RANGE.min} max={OFFSET_RANGE.max} step={0.05} show={`${c.offsetDiv.toFixed(2)} div`} onChange={(offsetDiv) => patchVbChannel(i, { offsetDiv })} color={color} />
        <Row label={t('Coupling')}><Seg size="xs" value={c.coup} onChange={(coup) => patchVbChannel(i, { coup })} options={[{ id: 'DC', label: 'DC' }, { id: 'AC', label: 'AC' }]} /></Row>
        <Row label={t('Probe')}>
          {unit === 'A'
            ? <Select label={t('CH{n} probe', { n: i + 1 })} value={c.probe} options={CLAMPS.map((id) => ({ id, label: probeText(id, unit) }))} onChange={setProbe} />
            : <Seg size="xs" value={c.probe} onChange={setProbe} options={[{ id: 1, label: '×1' }, { id: 10, label: '×10' }]} />}
        </Row>
        <Row label={t('Termination')}><Seg size="xs" value={c.imp} onChange={(imp) => patchVbChannel(i, { imp })} options={[{ id: 1e6, label: '1 MΩ' }, { id: 50, label: '50 Ω' }]} /></Row>
        <Row label={t('Bandwidth')}>
          <Seg size="xs" value={c.bwLimit ? 20 : 0} onChange={(v) => patchVbChannel(i, { bwLimit: v === 20 })} options={[{ id: 0, label: t('Full') }, { id: 20, label: '20 MHz' }]} />
        </Row>
      </div>
    </Fold>
  );
}

const patchDig = (p: Partial<Scope['dig']>) => patchScope({ dig: { ...get().scope.dig, ...p } });

function DigitalFold({ open, onToggle }: FoldProps) {
  const dig = useVb((s) => s.scope.dig), names = useVb((s) => s.lineNames), name = useLineName();
  const { drawn, on, hidden, away } = lineButtons(dig.on, useDrawnLines()), n = drawn.length;
  const setName = (line: number, v: string) => get().set({ lineNames: names.map((x, k) => (k === line ? v : x)) });
  return (
    <Fold title={t('Digital')} color={DIG_COLOR} summary={n || away ? t('{n} lines · {v}', { n, v: fmtVolt(dig.threshold) }) + awayText(away) + (dig.rate === null ? '' : ` · ${rateText(dig.rate)}`) : t('off')} {...{ open, onToggle }}>
      <div className="space-y-3">
        {DIG_GROUPS.map(([a, b]) => <LineGroup key={a} name={groupName(a, b)} a={a} b={b} on={on} hidden={hidden} label={name} short={(k) => (k >= 32 ? `C${k - 32}` : String(k))} onSet={showLines} />)}
        <HiddenNote n={away} />
        {n > 0 && <LaneHeight id={LANES} lines={n} />}
        {dig.on.map((on, k) => on && (
          <Row key={k} label={t('{line} label', { line: digLabel(k) })}>
            <NameField label={t('{line} label', { line: digLabel(k) })} value={names[k]} max={LINE_NAME_MAX} clean={asLineName} onCommit={(v) => setName(k, v)} />
          </Row>
        ))}
        <ThresholdControls label={t('Threshold')} value={dig.threshold} min={THRESHOLD.min} max={THRESHOLD.max} onChange={(threshold) => patchDig({ threshold })} />
        <LogicRate />
      </div>
    </Fold>
  );
}

const groupName = (a: number, b: number) => (a >= 32 ? `CLK${a - 32}–${b - 33}` : `D${a}–${b - 1}`);

function HorizontalFold({ open, onToggle }: FoldProps) {
  const tdiv = useVb((s) => s.scope.tdiv);
  const pos = useVb((s) => s.scope.pos);
  const interp = useVb((s) => s.interp);
  return (
    <Fold title={t('Horizontal')} summary={`${fmtTime(tdiv)}/div · ${pos} %${interp === 'sinc' ? '' : ` · ${interpLabel(interp)}`}`} {...{ open, onToggle }}>
      <div className="space-y-3">
        <StepField label={t('Time/div')} value={tdiv} steps={TDIVS} unit="s" snap onChange={(v) => patchScope({ tdiv: v })} />
        <Slider label={t('Trigger position')} value={pos} min={0} max={100} step={5} show={`${pos} %`} onChange={(p) => patchScope({ pos: p })} reset={50} />
        <ZoomNote />
        {/* View-only: the device sends its samples, the panel interpolates. */}
        <InterpPick value={interp} onChange={(i) => get().set({ interp: i })}
          note={t('Between samples when they are wider apart than a pixel: about 100 ns/div and faster, or zoomed in. The measurements use the samples.')} />
      </div>
    </Fold>
  );
}

// Zoom: deep memory (../deep.ts). The record fills the memory and the plot shows a window of it, zoomed live with the
// bar above. Needs the event session (over USB the fourth HID interface).
function VbZoomToggle() {
  const deep = useVb((s) => s.scope.deep), ok = useVb((s) => s.deepOk), via = useVb((s) => s.via);
  const title = !ok ? (via === 'usb' ? t('Zoom needs the VirtualBench\'s fourth USB HID interface for its event session, and it did not open.') : t('Zoom is not available: its event session did not open.'))
    : t('Zoom: a record of up to 1 M samples a channel, 16 screens up to 100 ms, viewed at the time/div, as NI\'s app (its deep memory)');
  return <ZoomToggle on={deep && ok} disabled={!ok} title={title} onChange={(on) => patchScope({ deep: on })} />;
}

// While zoomed, the record's size under the Horizontal settings.
function ZoomNote() {
  const on = useVb((s) => s.scope.deep && s.deepOk), timing = useVb((s) => s.timing);
  return on && (
    <p className="text-xs text-muted">
      {t('{n} samples a channel over {time}, shown whole in the bar above the plot; the time/div sets how much of it the plot shows (also the wheel), a drag where, also while running.', { n: (timing?.points ?? 0).toLocaleString('en'), time: fmtTime(timing ? timing.points / timing.rate : 0) })}
    </p>
  );
}

type SetTrig = (p: Partial<VbTrig>) => void;

function TriggerFold({ open, onToggle }: FoldProps) {
  const scope = useVb((s) => s.scope), trig = scope.trig;
  const set: SetTrig = (p) => patchScope({ trig: { ...trig, ...p } });
  return (
    <Fold title={t('Trigger')} summary={trigText(trig, useVb((s) => s.units))} {...{ open, onToggle }}>
      <div className="space-y-3">
        <Row label={t('Type')}>
          <Seg size="xs" value={trig.type} onChange={(type) => set(typeChange(scope, type))} options={[
            { id: 'edge', label: t('Edge') },
            { id: 'width', label: t('Pulse width'), title: t('A pulse longer or shorter than set') },
            { id: 'glitch', label: t('Glitch'), title: t('A pulse on a line shorter than one logic sample') },
            { id: 'pattern', label: t('Pattern'), title: t('Logic lines at set levels') },
          ]} />
        </Row>
        {trig.type === 'pattern' ? <PatternControls pattern={trig.pattern} set={set} />
          : trig.type === 'glitch' ? <GlitchControls scope={scope} set={set} /> : <SourceControls scope={scope} set={set} />}
      </div>
    </Fold>
  );
}

// A line to trigger on: the first one on, else D0.
const firstLine = (scope: Scope) => DIG_SRC + Math.max(0, scope.dig.on.indexOf(true));

// A new trigger type, and a source it takes: a glitch fires on a line only, the pulse width not on TRIG (−375905).
function typeChange(scope: Scope, type: VbTrig['type']): Partial<VbTrig> {
  if (type === 'glitch' && !isLineSrc(scope.trig.src)) return { type, src: firstLine(scope) };
  if (type === 'width' && scope.trig.src === EXT_SRC) return { type, src: 0 };
  return { type };
}

// Edge and pulse width: a channel or a line (lines that are off trigger too, live VB-8034), and a channel's level;
// the edge also the front panel's TRIG input.
function SourceControls({ scope, set }: { scope: Scope; set: SetTrig }) {
  const trig = scope.trig, digital = isDigSrc(trig.src), line = isLineSrc(trig.src);
  const n = useVb((s) => s.info?.channels ?? 4);
  return (
    <>
      <Row wrap label={t('Source')}>
        <Seg size="xs" value={line ? -1 : trig.src} onChange={(src) => set({ src: src < 0 ? firstLine(scope) : src })}
          options={[...Array.from({ length: n }, (_, i) => ({ id: i, label: `CH${i + 1}` })), { id: -1, label: t('Digital'), title: t('A logic line') },
            { id: EXT_SRC, label: 'TRIG', title: trig.type === 'width' ? t('The pulse width trigger does not take the TRIG input') : t('The TRIG input on the front panel'), disabled: trig.type === 'width' }]} />
      </Row>
      {line && <LineRow scope={scope} set={set} />}
      {trig.src === EXT_SRC && <p className="text-xs text-muted">{t('The TRIG input is a logic input: no level to set, and it is not drawn.')}</p>}
      {trig.type === 'width' ? <WidthControls trig={trig} set={set} /> : (
        <Row label={t('Slope')}>
          <Seg size="xs" value={trig.slope} onChange={(slope) => set({ slope })} options={SLOPES.map((x) => ({ id: x, label: ARROW[x], title: t(x) }))} />
        </Row>
      )}
      {!digital && <Level scope={scope} set={set} />}
    </>
  );
}

const LineRow = ({ scope, set }: { scope: Scope; set: SetTrig }) =>
  <TriggerLine label={t('Line')} line={scope.trig.src - DIG_SRC} on={scope.dig.on} name={useLineName()} onChange={(k) => set({ src: DIG_SRC + k })} />;

// A glitch: a pulse narrower than one logic sample, which the time/div sets (or the logic rate by hand), so the note says
// how narrow; such a pulse falls between samples and never shows in the record.
function GlitchControls({ scope, set }: { scope: Scope; set: SetTrig }) {
  const byHand = useVb((s) => s.scope.dig.rate !== null);
  const period = useVb((s) => logicPeriod(vb.scopeData.logic, s.scope.dig.rate, s.timing?.rate, s.scope.tdiv * DIVS_X));
  return (
    <>
      <LineRow scope={scope} set={set} />
      <p className="text-xs text-muted">
        {period === null ? t('Triggers on a pulse shorter than one logic sample.')
          : byHand ? t('Triggers on a pulse shorter than one logic sample: {t} at the sample rate set in Digital. The pulse falls between samples, so the record does not show it.', { t: fmtTime(period) })
          : period <= 1.5e-9 ? t('At this time/div a logic sample is {t}: no pulse is shorter, so it never triggers. Use a slower time/div.', { t: fmtTime(period) })
            : t('Triggers on a pulse shorter than one logic sample: {t} at this time/div. The pulse falls between samples, so the record does not show it.', { t: fmtTime(period) })}
      </p>
    </>
  );
}

// A high or low pulse, compared with one limit or two; it triggers at the pulse's end.
function WidthControls({ trig, set }: { trig: VbTrig; set: SetTrig }) {
  const [note, setNote] = useState<string | null>(null);
  const two = trig.cmp === 'InsideLimits' || trig.cmp === 'OutsideLimits';
  const limit = (key: 'lo' | 'hi', label: string) => (
    <NumField label={label} value={trig[key]} unit="s" lo={WIDTH.min} hi={WIDTH.max} fmt={fmtTime} onSet={(v) => set({ [key]: v })} setNote={setNote} />
  );
  return (
    <>
      <Row label={t('Pulse')}>
        <Seg size="xs" value={trig.pol} onChange={(pol) => set({ pol })} options={[
          { id: 'Positive', label: t('High'), title: t('A high pulse: it rises, then falls') },
          { id: 'Negative', label: t('Low'), title: t('A low pulse: it falls, then rises') },
        ]} />
      </Row>
      <Row label={t('Condition')}>
        <Select label={t('Width condition')} value={trig.cmp} onChange={(cmp) => set({ cmp })} options={[
          { id: 'GreaterThanUpperLimit', label: t('Longer than') }, { id: 'LessThanLowerLimit', label: t('Shorter than') },
          { id: 'InsideLimits', label: t('Between') }, { id: 'OutsideLimits', label: t('Outside') },
        ]} />
      </Row>
      {trig.cmp !== 'GreaterThanUpperLimit' && limit('lo', two ? t('Shortest') : t('Width'))}
      {trig.cmp !== 'LessThanLowerLimit' && limit('hi', two ? t('Longest') : t('Width'))}
      <Refusal text={note} className="text-xs" />
    </>
  );
}

// Each line's level: a click steps X → 1 → 0. Lines that are off count too.
function PatternControls({ pattern, set }: { pattern: string; set: SetTrig }) {
  const name = useLineName();
  return (
    <>
      <p className="text-xs text-muted">{t('Triggers as every line reaches its level: 1 high, 0 low, X either. Click a line to change it.')}</p>
      {DIG_GROUPS.map(([a, b]) => (
        <div key={a} className="flex items-center gap-2">
          <span className="w-20 shrink-0 font-mono text-[11px] text-muted">{groupName(a, b)}</span>
          <div className="flex flex-wrap gap-1">
            {Array.from({ length: b - a }, (_, i) => <PatternLine key={a + i} pattern={pattern} at={a + i} name={name(a + i)} short={a + i >= 32 ? `C${a + i - 32}` : String(a + i)} onSet={(p) => set({ pattern: p })} />)}
          </div>
        </div>
      ))}
      <Btn onClick={() => set({ pattern: PATTERN_ANY })} disabled={pattern === PATTERN_ANY}>{t('All X')}</Btn>
    </>
  );
}

function Level({ scope, set }: { scope: Scope; set: SetTrig }) {
  const range = levelRange(scope), trig = scope.trig, unit = useVb((s) => s.units[trig.src] ?? 'V');
  return <LevelField unit={unit} {...range} value={trig.level} color={CH_COLOR[trig.src]} onChange={(level) => set({ level: clamp(level, range.min, range.max) })} />;
}
