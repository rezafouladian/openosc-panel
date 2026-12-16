// The Tektronix scope, laid out as the VirtualBench's (src/vb/views/VbScope.tsx): the toolbar over the plot, the
// traces of the channels that are on, the readouts under it, and the scope's own settings in folds on the side (the
// same ones its front panel shows: a change on either side shows on the other within a second). Space: Run/Stop,
// S: Single.
import { clsx } from 'clsx';
import { FileSpreadsheet } from 'lucide-react';
import { useRef } from 'react';
import { useShallow } from 'zustand/react/shallow';
import { fmtTime, fmtVolt, parseSI } from '../../format';
import { t } from '../../i18n';
import { useDev, type CursorMode } from '../../store';
import { CH_COLOR, Columns, ItemText, M, MenuItem, Panel, Row, Seg, Select, SIDE, SiField, Slider, SPLIT, Stepper, Toggle, useChangedDraw } from '../../ui';
import { CURSOR_CLASS, cursorDrag, hasT, type CurLine } from '../../views/cursors';
import { CursorPick } from '../../views/Pickers';
import { ExportMenu, FftToggle, RunButtons, StateBadge, SweepPick, useFolds, useRunKeys, ZoomToggle } from '../../views/ScopeRun';
import { Fold } from '../../views/ScopeCapture';
import { autoset, exportCsv, force, resetStats, scopeData, setRun } from '../io';
import { ClipNote, ResetStatsButton } from '../../views/MeasPanel';
import { TekMeasPicker, TekMeasRows, TekMeasureButton } from './TekMeas';
import { TekFftCells, TekSpectrum } from './TekFft';
import { TekMathFold, tekMathLabel, tekMathMissing, TekMathPick } from './TekMath';
import { MATH_COLOR } from '../../views/ScopeMath';
import { offsetDrag } from '../../views/grab';
import { bandwidths, DIG_SRC, digLabel, DIVS_Y, isDigSrc, RECORD_LENGTHS, recordWindow, TDIVS, THRESHOLD, thrGroup, vdivs, viewWindow, zoomScales, type TekChannel, type TekCoupling, type TekScope } from '../model';
import { patchTekChannel, patchTekDig, patchTekTrig, useTek } from '../store';
import { drawTekLogic } from './tekLogic';
import { DIG_COLOR, LineGroup, ThresholdControls } from '../../views/DigLines';
import { LaneGrip, laneHeight, useLaneHeight } from '../../views/LaneGrip';
import { DragHandles } from '../../views/DragHandles';
import { useWheelSteps } from '../../views/wheelSteps';
import { drawTek } from './tekCanvas';
import { TekZoomBar } from './TekZoomBar';
import { chLabel, cursorCells, edgeMark, fmtPoints, runState, timeText, trigText } from './tekText';
import { levelRange, POS_RANGE, tekDragPatch, tekHandles, tekWheel, type TekHandleId } from './tekHandles';

const field = 'w-28 rounded-md border border-border bg-canvas px-2 py-1 text-right font-mono text-xs text-fg outline-none focus:border-accent';
const setScope = (p: Partial<TekScope>) => useTek.getState().patch('scope', p);
// A typed value in `unit`, applied when it reads as a number.
const typed = (unit: string, apply: (v: number) => void) => (text: string) => {
  const v = parseSI(text, unit);
  if (v !== null) apply(v);
};

export function TekScopeView() {
  const canvas = useRef<HTMLCanvasElement>(null), box = useRef<HTMLDivElement>(null);
  useWheel(box);
  useRunKeys(runStop, single);
  useChangedDraw(() => {
    const s = useTek.getState(), c = canvas.current;
    return c && { key: [s.frameSeq, s.mathSeq, s.math, s.scope, s.cursors, s.cur, c.clientWidth, c.clientHeight, useDev.getState().theme], draw: () => drawTek(c, s.scope, scopeData.traces, scopeData.math, viewOf(s.scope), s) };
  }, []);
  const cursors = useTek((s) => s.cursors), pointer = useCursorPointer(cursors);
  return (
    <div className={`${SPLIT} @[77rem]/main:grid-cols-[1fr_340px]`}>
      <div className="min-w-0 space-y-3">
        <Toolbar />
        <TekZoomBar />
        <div ref={box} className="relative overflow-hidden rounded-lg border border-border bg-plot"
          title={t('Wheel: time/div (zoomed: the zoom\'s); over a channel\'s marker, its V/div. Drag a marker: position, trigger level, trigger point')}>
          <PlotHeader />
          <canvas ref={canvas} {...pointer} className={clsx('block h-[clamp(320px,58vh,680px)] w-full', CURSOR_CLASS[cursors])} />
          <Handles />
          <ChannelLabels />
          <TekMeasPicker />
        </div>
        <LogicLanes />
        <Spectrum />
        <Measurements />
      </div>
      <Sidebar />
    </div>
  );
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
    <div className="flex flex-wrap items-center gap-2">
      <RunButtons running={running} single={run === 'SINGLE'} runStop={runStop} onSingle={single} force={() => void force()} canForce={running && shown !== 'TRIG'}
        auto={autoset} autoTitle={t('The scope\'s Autoset: it changes the vertical, timebase and trigger settings')} />
      {shown && <StateBadge state={shown} />}
      <div className="ml-auto flex flex-wrap items-center justify-end gap-2">
        <TekMathPick />
        <TekZoomToggle />
        <CursorPick value={useTek((s) => s.cursors)} onChange={(cursors) => useTek.getState().set({ cursors })} />
        <FftToggle on={useTek((s) => s.fft)} onChange={(fft) => useTek.getState().set({ fft })} />
        <SweepPick value={mode} onChange={(m) => patchTekTrig({ mode: m })} />
        <TekExport />
      </div>
    </div>
  );
}

function TekExport() {
  return (
    <ExportMenu id="tek-scope-export">
      <MenuItem onClick={exportCsv}><ItemText Icon={FileSpreadsheet} label="CSV" hint={t('The traces and lines shown, as CSV')} /></MenuItem>
    </ExportMenu>
  );
}

// The wheel over the plot steps the time/div (zoomed: the zoom's), over a channel's marker its V/div (tekWheel), a
// notch a step as on the other scopes; on the box, to catch the markers' grab areas over the canvas too.
function useWheel(ref: React.RefObject<HTMLDivElement | null>) {
  useWheelSteps(ref, (dir, e) => {
    const over = (e.target as Element).closest<HTMLElement>('[data-handle]')?.dataset.handle ?? null;
    const p = tekWheel(useTek.getState().scope, over, dir, scopeData.record);
    if (p) setScope(p);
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

// The digital lines that are on, a lane each under the plot (tekLogic.ts), on its time axis: the wheel steps the
// time/div there too, a drag moves the time cursors. The grip under them sets a lane's height (kept).
function LogicLanes() {
  const lines = useTek((s) => s.scope.dig.on.filter(Boolean).length);
  return lines ? <Lanes lines={lines} /> : null;
}

// Mounted only while a line is on: the draw loop starts with its canvas there.
function Lanes({ lines }: { lines: number }) {
  const canvas = useRef<HTMLCanvasElement>(null), box = useRef<HTMLDivElement>(null);
  useWheel(box);
  useChangedDraw(() => {
    const s = useTek.getState(), c = canvas.current;
    return c && { key: [s.frameSeq, s.scope, s.cursors, s.cur, c.clientWidth, c.clientHeight, useDev.getState().theme], draw: () => drawTekLogic(c, s.scope, scopeData.logic, viewOf(s.scope), s) };
  }, [lines]);
  const time = hasT(useTek((s) => s.cursors)), pointer = useCursorPointer(time ? 'T' : 'OFF');
  const [chosen, setLane] = useLaneHeight('openosc-panel-tek-lanes'), lane = chosen ?? laneHeight(lines);
  return (
    <div ref={box} className="overflow-hidden rounded-lg border border-border bg-plot">
      <canvas ref={canvas} {...pointer} className={clsx('block w-full', time && CURSOR_CLASS.T)} style={{ height: lines * lane }} />
      <LaneGrip px={lane} lanes={lines} set={setLane} />
    </div>
  );
}

// Mounted only while on: its hooks look at each frame.
function Spectrum() {
  return useTek((s) => s.fft) ? <TekSpectrum /> : null;
}

// Over the plot's top: the timebase on the left, the trigger on the right (the run state: the toolbar's badge).
function PlotHeader() {
  const scope = useTek(useShallow((s) => ({ scope: s.scope, seq: s.frameSeq }))).scope;
  return (
    <div className="pointer-events-none absolute inset-x-0 top-0 z-10 flex justify-between gap-3 px-3 py-1.5 font-mono text-[11px] text-muted">
      <span className={clsx(scope.zoom.on && 'text-accent')}>{timeText(scope, scopeData.traces[0]?.frame.xinc, scopeData.record)}</span>
      <span>T {trigText(scope.trig, scope.dig)}</span>
    </div>
  );
}

// Along the plot's bottom: each channel on, in its colour, with CLIP or an arrow when its trace leaves the screen.
function ChannelLabels() {
  const { scope, full } = useTek(useShallow((s) => ({ scope: s.scope, full: s.info?.bandwidth ?? 1e9, seq: s.frameSeq })));
  const math = useTek((s) => (s.mathSeq >= 0 && scopeData.math ? tekMathLabel(s) : '')), missing = useTek(tekMathMissing);
  return (
    <div className="pointer-events-none absolute inset-x-0 bottom-0 flex flex-wrap gap-x-4 px-3 py-1.5 font-mono text-[11px]">
      {scope.ch.map((c, i) => c.on && (
        <span key={i} style={{ color: CH_COLOR[i] }}>{chLabel(i, c, full)}<EdgeMark mark={markOf(i, scope)} /></span>
      ))}
      {math && <span style={{ color: MATH_COLOR }}>{math}{scopeData.math?.clipped && <EdgeMark mark="clip" />}</span>}
      {missing && <span className="text-amber">{missing}</span>}
    </div>
  );
}

const markOf = (i: number, s: TekScope) => {
  const f = scopeData.traces.find((x) => x.ch === i)?.frame;
  return f ? edgeMark(f, s.ch[i], viewOf(s)) : '';
};

const CLIP_NOTE = 'The ADC clipped: levels read wrong. Raise volts/div or move the trace.';
function EdgeMark({ mark }: { mark: string }) {
  if (mark === 'clip') return <b className="ml-1.5 rounded bg-danger px-1 text-on-danger" title={t(CLIP_NOTE)}>CLIP</b>;
  return mark && <b className="ml-1.5 text-amber" title={t('Off screen: raise volts/div or move the trace.')}>{mark}</b>;
}

// A drag on the plot moves the nearest cursor line (the markers' grab areas over it keep theirs), as on the other scopes.
function useCursorPointer(mode: CursorMode) {
  const drag = useRef<CurLine | null>(null);
  const on = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (mode === 'OFF') return;
    const c = { ...useTek.getState().cur, drag: drag.current };
    const moved = cursorDrag(e, c, mode);
    drag.current = c.drag;
    if (moved) useTek.getState().set({ cur: { a: c.a, b: c.b, ya: c.ya, yb: c.yb } });
  };
  // The browser took the gesture for a scroll: no pointerup follows.
  return { onPointerDown: on, onPointerMove: on, onPointerUp: on, onPointerCancel: () => { drag.current = null; } };
}

// Under the plot, as the VirtualBench's Measurements panel: the clipped channels, the readouts and the cursors' (shown
// only when there are some).
function Measurements() {
  const { cursors, cur, scope, fft } = useTek(useShallow((s) => ({ cursors: s.cursors, cur: s.cur, scope: s.scope, fft: s.fft, seq: s.frameSeq + s.mathSeq })));
  const chans = scope.ch.flatMap((c, i) => (c.on && markOf(i, scope) === 'clip' ? [`CH${i + 1}`] : []));
  const clipped = scopeData.math?.clipped ? [...chans, 'M'] : chans;
  return (
    <Panel title={t('Measurements')} right={<span className="flex gap-2"><TekMeasureButton /><ResetStatsButton onClick={resetStats} /></span>}>
      {clipped.map((name) => <ClipNote key={name} name={name} />)}
      <TekMeasRows />
      {cursors !== 'OFF' && (
        <Columns className="mt-2 border-t border-border pt-1.5 font-mono text-xs text-accent" head={<span className="font-bold" title={t('drag the lines on the plot')}>{t('CUR')}</span>}>
          {cursorCells(cursors, cur, scope, viewOf(scope)).map((c) => <M key={c.l} {...c} />)}
        </Columns>
      )}
      {fft && <div className="mt-2 font-mono text-xs"><TekFftCells /></div>}
    </Panel>
  );
}

// ---------------------------------------------------------------- controls
type FoldProps = { open: boolean; onToggle: () => void };

function Sidebar() {
  const ch = useTek((s) => s.scope.ch), lines = useTek((s) => s.info?.lines ?? 0), fold = useFolds(['ch0', 'math', 'hor', 'trig']);
  return (
    <aside className={`space-y-3 ${SIDE}`}>
      {ch.map((_, i) => <ChannelFold key={i} i={i} {...fold(`ch${i}`)} />)}
      {lines > 0 && <DigitalFold {...fold('dig')} />}
      <TekMathFold {...fold('math')} />
      <HorizontalFold {...fold('hor')} />
      <TriggerFold {...fold('trig')} />
    </aside>
  );
}

const COUPLINGS: { id: TekCoupling; label: string }[] = [{ id: 'DC', label: 'DC' }, { id: 'AC', label: 'AC' }];

// A channel's settings, also while it is off (the scope takes them then too).
function ChannelFold({ i, open, onToggle }: { i: number } & FoldProps) {
  const c: TekChannel = useTek((s) => s.scope.ch[i]);
  const color = CH_COLOR[i], probe = +(1 / c.probeGain).toPrecision(3);
  const steps = vdivs(c.probeGain);
  const at = steps.findIndex((v) => v >= c.scale * (1 - 1e-6));
  const bws = bandwidths(useTek((s) => s.info?.bandwidth ?? 1e9)), full = bws[bws.length - 1];
  return (
    <Fold title={`CH${i + 1}`} color={color} summary={c.on ? `${fmtVolt(c.scale)}/div ${c.coupling} ×${probe}` : t('off')} {...{ open, onToggle }}
      lead={<input type="checkbox" aria-label={t('CH{n} on', { n: i + 1 })} checked={c.on} onChange={(e) => patchTekChannel(i, { on: e.target.checked })} style={{ accentColor: color }} />}>
      <div className="space-y-3">
        <Stepper label={t('Scale')} value={at < 0 ? steps.length - 1 : at} count={steps.length} display={`${fmtVolt(c.scale)}/div`} color={color} onChange={(k) => patchTekChannel(i, { scale: steps[k] })} />
        <Slider label={t('Position')} value={c.pos} min={POS_RANGE.min} max={POS_RANGE.max} step={0.02} show={`${c.pos.toFixed(2)} div`} color={color} onChange={(pos) => patchTekChannel(i, { pos })} />
        <Row label={t('Offset')}><SiField className={field} label={t('CH{n} offset', { n: i + 1 })} value={c.offset} fmt={fmtVolt} onCommit={typed('V', (offset) => patchTekChannel(i, { offset }))} /></Row>
        <Row label={t('Coupling')}><Seg size="xs" value={c.coupling === 'AC' ? 'AC' : 'DC'} options={COUPLINGS} onChange={(coupling) => patchTekChannel(i, { coupling })} /></Row>
        <Row label={t('Termination')}><Seg size="xs" value={c.term < 1000 ? 50 : 1e6} options={[{ id: 1e6, label: '1 MΩ' }, { id: 50, label: '50 Ω' }]} onChange={(term) => patchTekChannel(i, { term })} /></Row>
        <Row label={t('Bandwidth')}>
          <Select label={t('CH{n} bandwidth', { n: i + 1 })} value={bws.find((b) => b >= c.bw * 0.999) ?? full} options={bws.map((b) => ({ id: b, label: b === full ? t('Full') : `${b / 1e6} MHz` }))} onChange={(bw) => patchTekChannel(i, { bw })} />
        </Row>
        <Row label={t('Probe')}><span className="font-mono text-xs" title={t('Read from the probe on the scope')}>×{probe}</span></Row>
      </div>
    </Fold>
  );
}

// D0–D15 in the scope's two groups, each with its threshold (the MDO3000 has one a group; it is also the trigger
// level of the group's lines).
function DigitalFold({ open, onToggle }: FoldProps) {
  const dig = useTek((s) => s.scope.dig), n = dig.on.filter(Boolean).length;
  const setLines = (ks: number[], v: boolean) => patchTekDig({ on: useTek.getState().scope.dig.on.map((x, k) => (ks.includes(k) ? v : x)) });
  const setThr = (i: number, v: number) => patchTekDig({ thr: useTek.getState().scope.dig.thr.map((x, j) => (j === i ? v : x)) as [number, number] });
  const thr = dig.thr[0] === dig.thr[1] ? fmtVolt(dig.thr[0]) : `${fmtVolt(dig.thr[0])} / ${fmtVolt(dig.thr[1])}`;
  return (
    <Fold title={t('Digital')} color={DIG_COLOR} summary={n ? t('{n} lines · {v}', { n, v: thr }) : t('off')} {...{ open, onToggle }}>
      <div className="space-y-4">
        {[0, 8].map((a, i) => (
          <div key={a} className="space-y-3">
            <LineGroup name={`D${a}–${a + 7}`} a={a} b={a + 8} on={dig.on} label={digLabel} short={String} onSet={setLines} />
            <ThresholdControls label={t('Threshold D{a}–D{b}', { a, b: a + 7 })} value={dig.thr[i]} min={THRESHOLD.min} max={THRESHOLD.max} onChange={(v) => setThr(i, v)} />
          </div>
        ))}
      </div>
    </Fold>
  );
}

function HorizontalFold({ open, onToggle }: FoldProps) {
  const s = useTek((x) => x.scope);
  const at = TDIVS.findIndex((v) => v >= s.tdiv * (1 - 1e-6));
  const where = s.delayOn ? t('delay {t}', { t: fmtTime(s.delay) }) : `${s.pos.toFixed(0)} %`;
  const summary = [`${fmtTime(s.tdiv)}/div`, t('{n} pts', { n: fmtPoints(s.recLen) }), where, s.zoom.on && t('zoom {t}/div', { t: fmtTime(s.zoom.scale) })].filter(Boolean).join(' · ');
  return (
    <Fold title={t('Horizontal')} summary={summary} {...{ open, onToggle }}>
      <div className="space-y-3">
        <Stepper label={t('Time/div')} value={at < 0 ? TDIVS.length - 1 : at} count={TDIVS.length} display={fmtTime(s.tdiv)} onChange={(k) => setScope({ tdiv: TDIVS[k] })} />
        <Row label={t('Record length')}>
          <Select label={t('Record length')} value={s.recLen} options={RECORD_LENGTHS.map((n) => ({ id: n, label: fmtPoints(n) }))} onChange={(recLen) => setScope({ recLen })} />
        </Row>
        <Toggle label={t('Delay mode')} on={s.delayOn} onChange={(delayOn) => setScope({ delayOn })} />
        {s.delayOn ? (
          <Row label={t('Centre after trigger')}><SiField className={field} label={t('Delay time')} value={s.delay} fmt={fmtTime} onCommit={typed('s', (delay) => setScope({ delay }))} /></Row>
        ) : (
          <Slider label={t('Trigger position')} value={s.pos} min={0} max={100} step={1} show={`${s.pos.toFixed(0)} %`} reset={50} onChange={(pos) => setScope({ pos })} />
        )}
        <ZoomControls />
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

const SLOPE_OPTS = [{ id: 'RIS', label: '↑', title: 'Rising' }, { id: 'FALL', label: '↓', title: 'Falling' }, { id: 'EITH', label: '↕', title: 'Either' }] as const;

function TriggerFold({ open, onToggle }: FoldProps) {
  const scope = useTek((s) => s.scope), tr = scope.trig, n = scope.ch.length, lines = useTek((s) => s.info?.lines ?? 0);
  const digital = isDigSrc(tr.src);
  // A source the panel does not set (chosen on the scope: AUX, AC line) shows as Other; a line as Digital, then which.
  const sources = [...Array.from({ length: n }, (_, k) => ({ id: k, label: `CH${k + 1}` })),
    ...(lines ? [{ id: DIG_SRC, label: t('Digital'), title: t('A logic line') }] : []),
    ...(tr.src < 0 ? [{ id: -1, label: t('Other'), title: t('Set on the scope'), disabled: true }] : [])];
  const firstLine = DIG_SRC + Math.max(0, scope.dig.on.indexOf(true));
  return (
    <Fold title={t('Trigger')} summary={trigText(tr, scope.dig)} {...{ open, onToggle }}>
      <div className="space-y-3">
        <Row label={t('Source')}>
          <Seg size="xs" value={digital ? DIG_SRC : tr.src} options={sources} onChange={(src) => patchTekTrig({ src: src === DIG_SRC ? (digital ? tr.src : firstLine) : src })} />
        </Row>
        {digital && (
          <Row label={t('Line')}>
            <Select label={t('Trigger line')} value={tr.src - DIG_SRC} onChange={(k) => patchTekTrig({ src: DIG_SRC + k })}
              options={Array.from({ length: lines }, (_, k) => ({ id: k, label: scope.dig.on[k] ? digLabel(k) : t('{line} (off)', { line: digLabel(k) }) }))} />
          </Row>
        )}
        <Row label={t('Slope')}>
          <Seg size="xs" value={tr.slope} options={SLOPE_OPTS.map((o) => ({ ...o, title: t(o.title) }))} onChange={(slope) => patchTekTrig({ slope })} />
        </Row>
        {digital ? <LineLevel scope={scope} /> : tr.src >= 0 && <LevelControls scope={scope} />}
      </div>
    </Fold>
  );
}

// A line's level is its group's threshold (the MDO3000's): set here, it moves the group's, as in the Digital fold.
function LineLevel({ scope }: { scope: TekScope }) {
  const k = scope.trig.src - DIG_SRC, i = thrGroup(k), a = 8 * i;
  return (
    <div className="space-y-1">
      <Slider label={t('Level')} value={scope.dig.thr[i]} min={THRESHOLD.min} max={THRESHOLD.max} step={0.05} show={fmtVolt(scope.dig.thr[i])} color={DIG_COLOR}
        onChange={(v) => patchTekDig({ thr: scope.dig.thr.map((x, j) => (j === i ? v : x)) as [number, number] })} />
      <p className="text-xs text-muted">{t('The threshold of D{a}–D{b}: the scope has one a group.', { a, b: a + 7 })}</p>
    </div>
  );
}

// The level typed, or slid across its source's screen (25 steps a division, as a drag of its marker).
function LevelControls({ scope }: { scope: TekScope }) {
  const tr = scope.trig, { min, max, step } = levelRange(scope), color = CH_COLOR[tr.src];
  return (
    <div className="space-y-1">
      <Row label={t('Level')}><SiField className={field} label={t('Trigger level')} value={tr.level} fmt={fmtVolt} onCommit={typed('V', (level) => patchTekTrig({ level }))} /></Row>
      <input type="range" aria-label={t('Trigger level')} min={min} max={max} step={step} value={Math.min(max, Math.max(min, tr.level))}
        onChange={(e) => patchTekTrig({ level: +e.target.value })} className="w-full" style={{ accentColor: color }} />
    </div>
  );
}
