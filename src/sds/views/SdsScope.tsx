// The SDS screen and the panel's own analysis. Zoom only changes the view of the downloaded samples.
import { clsx } from 'clsx';
import { FileSpreadsheet, Image } from 'lucide-react';
import { useRef } from 'react';
import { probeText } from '../../device';
import { clamp, fmtHz, fmtTime, fmtVolt, stepIn } from '../../format';
import { t } from '../../i18n';
import { useDev } from '../../store';
import { colors } from '../../theme';
import { CH_COLOR, Columns, fitCanvas, M, MenuItem, Panel, SPLIT, useChangedDraw } from '../../ui';
import { ItemText } from '../../views/exports';
import { chanSpectrum } from '../../views/ChanFft';
import { chanMathApi, chanMathLabel, chanMathMissing, ChanMathPick } from '../../views/ChanMath';
import { MATH_KEY, measMarkOf, shownRefs, xyTag } from '../../scopeAnalysis';
import { drawChannels } from '../../views/channelCanvas';
import { channelReadouts } from '../../views/ChannelReadouts';
import { cursorCells, edgeMark, fmtRate } from '../../views/channelText';
import { ChanXyControls, drawChanXy } from '../../views/ChanXy';
import { useXyPointer, xyReadout } from '../../views/ScopeXy';
import { RefLabels } from '../../views/refMenu';
import { CURSOR_CLASS, useCursorPointer } from '../../views/cursors';
import { DragHandles } from '../../views/DragHandles';
import { offsetDrag, type OnDrag } from '../../views/grab';
import { ClipNote, ResetStatsButton } from '../../views/MeasPanel';
import { CursorPick } from '../../views/Pickers';
import { usePicture } from '../../views/pip';
import { plotShot, savePlotPng } from '../../views/plotPng';
import { barWindow, drawTrace } from '../../views/scopeCanvas';
import { fftPngParts } from '../../views/ScopeFft';
import { MATH_COLOR } from '../../views/ScopeMath';
import { PersistBadge } from '../../views/ScopePersist';
import { ScopeExportMenu, FftToggle, KeyNote, RunButtons, ScopeToolbar, scopePicture, StateBadge, SweepPick, useRunKeys, VIEW_KEYS_HELP, ZoomToggle, type RunState, type StepKeys } from '../../views/ScopeRun';
import { useWheelSteps } from '../../views/wheelSteps';
import { autoset, clearPersist, exportCsv, exportDecoded, force, resetStats, sdsData, setRun } from '../io';
import { DIVS_X, DIVS_Y, viewWindow, type SdsChannel, type SdsScope } from '../model';
import { useSds, type SdsState } from '../store';
import { markerLeft, plotLevels, sdsDragPatch, sdsHandles, sdsWheel, trigAt, type SdsHandleId } from './sdsHandles';
import { sdsDecode } from './SdsDecode';
import { HistoryMenu, HistoryButtons, otherKey, persistCount } from './SdsHistory';
import { Sidebar, ZOOMS, setZoom } from './SdsSettings';
import { acqText, triggerText } from './sdsText';

const get = useSds.getState;
const mathApi = chanMathApi(get, (s) => s.scope);
const readouts = channelReadouts(useSds, get, sdsData, mathApi);
const fft = chanSpectrum({
  use: useSds, get, set: (p) => get().set(p),
  channels: (s) => s.scope.ch.length, on: (s, i) => s.scope.ch[i].on, vdiv: (s, i) => s.scope.ch[i].vdiv,
  frame: (ch) => sdsData.traces.find((tr) => tr.ch === ch)?.frame ?? null,
  about: () => t('Spectrum of the downloaded samples across the full screen. Zoom only changes the time plot.'),
});
const runStop = () => setRun(get().scope.trigMode === 'STOPPED' ? get().sweep : 'STOPPED');
const single = () => setRun('SINGLE');
const vertical = (c: SdsChannel) => ({ on: c.on, scale: c.vdiv, offset: -c.offset, pos: 0 });
const plotSetup = (s: SdsScope) => ({ ch: s.ch.map(vertical), trig: plotLevels(s.trig) });
// X-Y has no time axis: the cursors, the spectrum, the references and persistence wait in Y-T.
const cursorsOf = (s: SdsState) => (s.xy ? 'OFF' : s.cursors);
// The axes a source is on in X-Y ("X "), else "".
const tagOf = (s: SdsState, src: number) => { const k = s.xy && xyTag(src, s.xyAxes); return k ? `${k} ` : ''; };
const fftOn = (s: SdsState) => s.fft && !s.xy;
const cells = (s: SdsState) => cursorCells(cursorsOf(s), s.cur, plotSetup(s.scope), viewWindow(s.scope, s.zoom), s.units);

export function SdsScopeView() {
  const canvas = useRef<HTMLCanvasElement>(null), box = useRef<HTMLDivElement>(null);
  const s = useSds(), cursors = cursorsOf(s), pointer = useCursorPointer(cursors, get), xyp = useXyPointer(s.xy);
  const note = useRunKeys(runStop, single, stepKeys, otherKey);
  useWheelSteps(box, wheel);
  usePlotDraw(canvas, xyp);
  usePicture(() => scopePicture(runStateOf(get()), get().frameSeq, DIVS_X * get().scope.tdiv, sdsShot(canvas.current!, false)));
  const grabs = sdsHandles(s.scope, sdsData.math ? s.math.offsetDiv : undefined).filter((g) => s.zoom.factor === 1 || g.id !== 'trig');
  const missing = chanMathMissing(s.math, (i) => s.scope.ch[i].on, s.units);
  return (
    <div className={`${SPLIT} @[77rem]/main:grid-cols-[1fr_340px]`}>
      <div className="min-w-0 space-y-3">
        <Toolbar save={() => canvas.current && savePlotPng(sdsShot(canvas.current, true), `siglent-sds-${Date.now()}.png`)} />
        {s.zoom.factor > 1 && <Overview />}
        <div ref={box} className="relative overflow-hidden rounded-lg border border-border bg-plot"
          title={t("Wheel: time/div (zoomed: the zoom's); over a channel's marker, its V/div. Drag a marker: position, trigger level, trigger point")}>
          <canvas ref={canvas} {...(s.xy ? { onPointerDown: xyp.handle, onPointerMove: xyp.handle, onPointerUp: xyp.handle } : pointer)} onPointerLeave={xyp.leave}
            className={clsx('block h-[clamp(320px,58vh,680px)]', s.xy ? 'mx-auto aspect-5/4 max-w-full' : 'w-full', CURSOR_CLASS[cursors])} />
          <div className="pointer-events-none absolute inset-x-0 top-0 flex justify-between gap-3 px-3 py-1.5 font-mono text-[11px] text-muted">
            <span className={clsx(s.zoom.factor > 1 && 'text-accent')}>{timeText(s)}</span>
            <span className="shrink-0">T {triggerText(s.scope.trig, s.units)}</span>
          </div>
          <PlotLabels missing={missing} />
          <KeyNote text={note} />
          {!s.xy && <DragHandles grabs={grabs} onDrag={drag} />}
          <HistoryButtons />
          <readouts.Picker />
        </div>
        {s.xy && <p ref={xyp.line} className="min-h-4 font-mono text-[11px] text-muted" aria-live="off" />}
        <sdsDecode.Lanes />
        <sdsDecode.Messages />
        {fftOn(s) && <fft.Spectrum />}
        <Panel title={t('Measurements')} right={<span className="flex gap-2"><readouts.Button /><ResetStatsButton onClick={resetStats} /></span>}>
          {sdsData.traces.map(({ ch, frame }) => frame.clipped && s.scope.ch[ch].on && <ClipNote key={ch} name={`CH${ch + 1}`} />)}
          {sdsData.math?.clipped && <ClipNote name="M" />}
          {s.back > 0 && <p className="mb-1.5 text-xs text-accent">{t('History −{back}: the values of that capture; the statistics stay those of every capture', { back: s.back })}</p>}
          <readouts.Rows />
          {cursors !== 'OFF' && <Columns className="mt-2 border-t border-border pt-1.5 font-mono text-xs text-accent" head={<b>{t('CUR')}</b>}>
            {cells(s).map((cell) => <M key={cell.l} {...cell} />)}
          </Columns>}
          {fftOn(s) && <div className="mt-2 font-mono text-xs"><fft.Cells /></div>}
        </Panel>
      </div>
      <Sidebar api={mathApi} missing={missing} />
    </div>
  );
}

// The plot drawn only when something it shows changed: Y-T, or X-Y (its readout line too).
function usePlotDraw(canvas: React.RefObject<HTMLCanvasElement | null>, { at, line }: ReturnType<typeof useXyPointer>) {
  useChangedDraw(() => {
    const state = get(), c = canvas.current;
    return c && { key: [state, at.current, c.clientWidth, c.clientHeight, useDev.getState().theme], draw: () => {
      const win = viewWindow(state.scope, state.zoom), ch = plotSetup(state.scope);
      if (state.xy) {
        const shown = drawChanXy(c, ch.ch, sdsData, state, at.current, win);
        if (line.current) line.current.textContent = shown ? xyReadout() : '';
      } else drawChannels(c, ch, sdsData.traces, sdsData.math, win, state, {
        divisions: DIVS_X, interp: state.interp, left: markerLeft(state.scope, sdsData.math ? state.math.offsetDiv : undefined),
        mark: measMarkOf(sdsData, state.measMark), refs: shownRefs(sdsData.refs, state.units), persist: state.persist && state.zoom.factor === 1 ? sdsData.persist : undefined,
      });
    } };
  }, [canvas, at, line]);
}

// Along the plot's bottom: each channel on, MATH, the references and persistence.
function PlotLabels({ missing }: { missing: string | null }) {
  const s = useSds();
  return (
    <div className="pointer-events-none absolute inset-x-0 bottom-0 flex flex-wrap gap-x-4 px-3 py-1.5 font-mono text-[11px]">
      {s.scope.ch.map((ch, i) => ch.on && <span key={i} style={{ color: CH_COLOR[i] }}>{tagOf(s, i)}{channelText(s, i)}<EdgeMark mark={markOf(s, i)} /></span>)}
      {sdsData.math && <span style={{ color: MATH_COLOR }}>{tagOf(s, MATH_KEY)}{chanMathLabel(s.math, s.mathR, s.units)}</span>}
      {!s.xy && <RefLabels refs={shownRefs(sdsData.refs, s.units)} />}
      {missing && <span className="text-amber">{missing}</span>}
      <PersistBadge v={s.xy ? 0 : s.persist} zoomed={s.zoom.factor > 1} count={persistCount} clear={clearPersist} />
    </div>
  );
}

const runStateOf = ({ scope: { trigMode }, triggered }: SdsState): RunState => (trigMode === 'STOPPED' ? 'STOP' : triggered ? 'TRIG' : trigMode === 'AUTO' ? 'AUTO' : 'ARM');

function Toolbar({ save }: { save: () => void }) {
  const s = useSds(), mode = s.scope.trigMode, running = mode !== 'STOPPED', zoom = s.zoom.factor > 1;
  const ready = sdsData.traces.some(({ ch }) => s.scope.ch[ch].on);
  return (
    <ScopeToolbar keys={t(VIEW_KEYS_HELP)} run={<>
      <RunButtons running={running} single={mode === 'SINGLE'} runStop={runStop} onSingle={single} force={force} canForce={running && !s.triggered}
        auto={autoset} autoTitle={t("The scope's Autoset: it changes the vertical, timebase and trigger settings")} />
      <StateBadge state={runStateOf(s)} />
    </>}>
      <ChanMathPick m={s.math} r={s.mathR} u={s.units} api={mathApi} apart />
      <ZoomToggle on={zoom} onChange={(on) => setZoom(on ? 2 : 1, 0.5)} title={t('Magnify the downloaded samples. Drag the window above the plot to pan.')} />
      <ChanXyControls s={s} set={s.set} ch={s.scope.ch} mathOn={s.math.op !== 'OFF'} apart />
      {!s.xy && <>
        <CursorPick value={s.cursors} onChange={(cursors) => s.set({ cursors })} />
        <FftToggle on={s.fft} onChange={(on) => s.set({ fft: on })} />
        <HistoryMenu />
      </>}
      <SweepPick value={s.sweep === 'NORMAL' ? 'NORM' : 'AUTO'} onChange={(m) => {
        const sweep = m === 'NORM' ? 'NORMAL' : 'AUTO';
        s.set({ sweep });
        if (mode === 'AUTO' || mode === 'NORMAL') setRun(sweep);
      }} />
      <ScopeExportMenu id="sds-export">
        <MenuItem onClick={exportCsv} disabled={!ready}><ItemText Icon={FileSpreadsheet} label="CSV" hint={t('Full screen samples in seconds and volts (or amperes)')} /></MenuItem>
        {s.buses.some(Boolean) && <MenuItem onClick={exportDecoded}><ItemText Icon={FileSpreadsheet} label={t('Decoded CSV')} hint={t('The decoded messages of the capture shown, as CSV')} /></MenuItem>}
        <MenuItem onClick={save} disabled={!ready}><ItemText Icon={Image} label="PNG" hint={t('Plot, settings and measurements')} /></MenuItem>
      </ScopeExportMenu>
    </ScopeToolbar>
  );
}

const drag: OnDrag<SdsHandleId | 'math'> = (id, from, dx, dy) => {
  const { math, scope, set, patch } = get();
  if (id === 'math') set({ math: { ...math, offsetDiv: offsetDrag(from, dy, DIVS_Y) } });
  else patch(sdsDragPatch(scope, id, from, dx, dy));
};

const wheel = (dir: 1 | -1, e: WheelEvent) => step((e.target as Element).closest<HTMLElement>('[data-handle]')?.dataset.handle ?? null, dir);
const stepKeys: StepKeys = { channels: () => get().scope.ch, tdiv: (dir) => step(null, dir), vdiv: (i, dir) => step(`ch${i}`, dir) };
// A step of what is under the pointer or of an arrow key: `over` a channel's V/div, else the time/div (zoomed: the zoom's).
function step(over: string | null, dir: 1 | -1) {
  const { scope, zoom, patch } = get();
  if (zoom.factor > 1 && !over?.startsWith('ch')) return setZoom(stepIn(ZOOMS, zoom.factor, dir === 1 ? -1 : 1), zoom.center);
  const change = sdsWheel(scope, over, dir);
  if (change) patch(change);
}

function timeText({ scope, zoom }: SdsState) {
  const f = sdsData.traces[0]?.frame;
  return [`${fmtTime(scope.tdiv / zoom.factor)}/div`, zoom.factor > 1 && `×${zoom.factor}`,
    f && fmtRate(1 / f.xinc), f && t('{n} pts', { n: f.volts.length }), scope.acq && scope.acq !== 'SAMPLING' && acqText(scope), scope.trdl && t('delay {t}', { t: fmtTime(scope.trdl) })].filter(Boolean).join(' · ');
}
function channelText({ scope, units }: SdsState, i: number) {
  const c = scope.ch[i], unit = units[i];
  return [`CH${i + 1} ${fmtVolt(c.vdiv, unit)}/div ${c.coupling} ${probeText(c.attn, unit)}`, c.bwLimit && 'BW 20 MHz',
    c.offset && t('offset {v}', { v: fmtVolt(c.offset, unit) })].filter(Boolean).join(' · ');
}
// CLIP, or an arrow when the trace leaves the screen's top or bottom (edgeMark), in the shown window.
function markOf({ scope, zoom }: SdsState, i: number) {
  const frame = sdsData.traces.find((x) => x.ch === i)?.frame;
  return frame ? edgeMark(frame, vertical(scope.ch[i]), viewWindow(scope, zoom)) : '';
}
// As the VirtualBench's and Tektronix's labels: CLIP a red badge, an arrow in amber, each with why.
function EdgeMark({ mark }: { mark: string }) {
  if (mark === 'clip') return <b className="ml-1.5 rounded bg-danger px-1 text-on-danger" title={t('The ADC clipped: levels read wrong. Raise volts/div or move the trace.')}>CLIP</b>;
  return mark && <b className="ml-1.5 text-amber" title={t('Off screen: raise volts/div or move the trace.')}>{mark}</b>;
}

// words: with the spectrum's readouts; the picture-in-picture window has room for the plot's only.
function sdsShot(canvas: HTMLCanvasElement, words: boolean) {
  const s = get(), c = colors(), spectrum = fftOn(s) && fft.canvas.current;
  return plotShot([canvas, sdsDecode.canvas.current, spectrum].filter((x) => !!x), (add) => {
    add([s.info?.model ?? 'SDS', timeText(s), triggerText(s.scope.trig, s.units)], ' · ', c.muted);
    s.scope.ch.forEach((ch, i) => {
      if (!ch.on) return;
      const m = sdsData.meas.get(i), mark = markOf(s, i);
      add([tagOf(s, i) + channelText(s, i), ...(mark ? [mark === 'clip' ? 'CLIP' : mark] : []), ...(m ? [...(Number.isFinite(m.freq) ? [fmtHz(m.freq)] : []), `${s.units[i] === 'A' ? t('Ipp') : t('Vpp')} ${fmtVolt(m.vpp, s.units[i])}`] : [])], '   ', c.ch[i]);
    });
    shownRefs(sdsData.refs, s.units).forEach((f, i) => { if (f && !s.xy) add([t("R{n} (dashed): reference on CH{n}'s scale", { n: i + 1 })], '', c.ch[i]); });
    if (s.back) add([t('history −{n}', { n: s.back })], '', c.accent);
    if (sdsData.math) add([tagOf(s, MATH_KEY) + chanMathLabel(s.math, s.mathR, s.units)], ' ', c.math);
    add(cells(s).map(({ l, v }) => `${l} ${v}`), '   ', c.accent);
    if (words && spectrum) {
      const model = fft.model(), parts = fftPngParts(model, fft.notes(model));
      add(parts.caption, ' · ', c.fft);
      add(parts.cells, '   ', c.fft);
      add(parts.notes, ' ', c.amber);
    }
  });
}

function Overview() {
  const canvas = useRef<HTMLCanvasElement>(null), delta = useRef(0);
  useWheelSteps(canvas, wheel);
  useChangedDraw(() => {
    const c = canvas.current, s = get();
    return c && { key: [s, c.clientWidth, useDev.getState().theme], draw: () => {
      const { g, W, H, dpr } = fitCanvas(c), { factor, center } = s.zoom;
      const { t0, span } = viewWindow(s.scope, { factor: 1, center: 0.5 });
      for (const { ch, frame } of sdsData.traces) {
        const v = s.scope.ch[ch];
        if (v.on) drawTrace(g, W, H, frame, (x) => H * (0.5 - (x + v.offset) / (v.vdiv * DIVS_Y)), colors().ch[ch], 'live', t0, span, s.interp, dpr);
      }
      barWindow(g, W, H, trigAt(s.scope) * W, (center - 0.5 / factor) * W, (center + 0.5 / factor) * W, dpr);
    } };
  }, []);
  const move = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const box = e.currentTarget.getBoundingClientRect(), x = clamp((e.clientX - box.left) / box.width, 0, 1);
    const { factor, center } = get().zoom;
    if (e.type === 'pointerdown') {
      e.currentTarget.setPointerCapture(e.pointerId);
      delta.current = Math.abs(x - center) <= 0.5 / factor ? center - x : 0;
    }
    if (e.currentTarget.hasPointerCapture(e.pointerId)) setZoom(factor, x + delta.current);
  };
  return <canvas ref={canvas} className="block h-10 w-full cursor-pointer touch-none rounded-lg border border-border bg-plot"
    title={t('The whole record: drag the lit window, click to move it, wheel to zoom')} onPointerDown={move} onPointerMove={move} />;
}
