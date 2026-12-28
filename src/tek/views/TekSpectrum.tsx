// The Tektronix MDO's spectrum analyzer (the RF input), laid out as its scope: the toolbar over the plot, the markers
// and peaks under it, the scope's own RF settings on the side. On an MDO3000 the RF input takes the channels' place while
// this page is shown (io/index.ts switchRf). Space: Run / Stop, S: Single, ← / → the span, ↑ / ↓ the reference level.
import { clsx } from 'clsx';
import { Crosshair, FileSpreadsheet, ImageDown, RotateCcw } from 'lucide-react';
import { useRef } from 'react';
import { useShallow } from 'zustand/react/shallow';
import { download } from '../../download';
import { fmtTime } from '../../format';
import { N_, t } from '../../i18n';
import { useDev } from '../../store';
import { Btn, MenuItem, Panel, Row, Seg, Select, SIDE, SiField, SPLIT, Slider, Stepper, Toggle, useChangedDraw } from '../../ui';
import { CURSOR_CLASS } from '../../views/cursors';
import { ItemText } from '../../views/exports';
import { usePicture } from '../../views/pip';
import { plotShot, savePlotPng } from '../../views/plotPng';
import { FIELD, typed } from '../../views/ScopeFields';
import { KeyNote, RunButtons, ScopeExportMenu, ScopeToolbar, useRunKeys } from '../../views/ScopeRun';
import { useWheelSteps } from '../../views/wheelSteps';
import { colors } from '../../theme';
import { rfAutoLevel, rfData, rfReset, setRun } from '../io';
import {
  allBelow, captureSeconds, fmtRfHz, levelOf, pointNear, RF_AVERAGES, RF_REF, RF_SCALES, RF_TRACES, RF_UNITS, rbwRange, refAt, rfCsv, rfPeaks, rfShown, rfWindow, stepRef, zoomSpan, type RfTraceId, type RfUnit, type TekRf,
} from '../rf';
import { useTek } from '../store';
import { drawRf, levelAt, readTrace, TRACE_VAR, traceColor, type RfMarks } from './rfCanvas';

const get = useTek.getState;
const setRf = (p: Partial<TekRf>) => get().patch('rf', p);
const maxHz = () => get().info?.rf || 3e9;
const setMarks = (p: Partial<RfMarks>) => get().set({ rfMarks: { ...get().rfMarks, ...p } });

const TRACE_LABEL: Record<RfTraceId, string> = { NORM: N_('Normal'), AVE: N_('Average'), MAXH: N_('Max hold'), MINH: N_('Min hold') };
const KEYS = N_('Keys: Space Run/Stop · S Single · ←/→ Span · ↑/↓ Reference level');

const runStop = () => setRun(get().scope.run === 'STOP' ? 'RUN' : 'STOP');
const single = () => setRun('SINGLE');
const ARROWS: Record<string, () => void> = {
  ArrowLeft: () => setRf(zoomSpan(get().rf, -1, maxHz())), ArrowRight: () => setRf(zoomSpan(get().rf, 1, maxHz())),
  ArrowUp: () => setRf({ ref: stepRef(get().rf, 1) }), ArrowDown: () => setRf({ ref: stepRef(get().rf, -1) }),
};
const otherKey = (e: KeyboardEvent) => {
  const act = ARROWS[e.key];
  if (!act || e.shiftKey || (e.target as Element).matches('input[type="range"]')) return;
  e.preventDefault(); // no page scroll
  act();
};

export function TekSpectrumView() {
  const canvas = useRef<HTMLCanvasElement>(null), box = useRef<HTMLDivElement>(null);
  const note = useRunKeys(runStop, single, null, otherKey), markers = useTek((s) => s.rfMarks.on);
  useWheelSteps(box, (dir, e, el) => {
    const { rf } = get(), at = el.getBoundingClientRect();
    setRf(zoomSpan(rf, dir, maxHz(), rf.center + ((e.clientX - at.left) / at.width - 0.5) * rf.span));
  });
  useChangedDraw(() => {
    const s = get(), c = canvas.current, stopped = s.scope.run === 'STOP';
    return c && { key: [s.rfSeq, s.rf, s.rfMarks, stopped, c.clientWidth, c.clientHeight, useDev.getState().theme], draw: () => drawRf(c, s.rf, s.rfMarks, stopped) };
  }, [canvas]);
  usePicture(() => {
    const { rf, rfSeq, scope } = get(), stopped = scope.run === 'STOP';
    return { title: t('Spectrum'), tags: [stopped ? { text: 'STOP', tone: 'danger' } : { text: t('LIVE'), tone: 'success' }], data: rfSeq, frozen: stopped, every: captureSeconds(rf.rbw), ...spectrumShot(canvas.current!) };
  });
  return (
    <div className={`${SPLIT} @[77rem]/main:grid-cols-[1fr_340px]`}>
      <div className="min-w-0 space-y-3">
        <Toolbar canvas={canvas} />
        <div ref={box} className="relative overflow-hidden rounded-lg border border-border bg-plot" title={t('Wheel: the span, about the pointer')}>
          <PlotHeader />
          <KeyNote text={note} />
          <canvas ref={canvas} {...(markers ? markDrag : {})} className={clsx('block h-[clamp(320px,58vh,680px)] w-full', markers && CURSOR_CLASS.T)} />
        </div>
        <Notes />
        <Readouts />
      </div>
      <Sidebar />
    </div>
  );
}

// A press moves the nearer marker to the pointer, a drag goes on with it; it takes the highest point close by.
const SNAP_PX = 6;
let dragged: 'a' | 'b' = 'a';
function moveMark(e: React.PointerEvent<HTMLElement>) {
  const { rf } = get(), at = e.currentTarget.getBoundingClientRect(), tr = readTrace();
  const hz = rf.center + ((e.clientX - at.left) / at.width - 0.5) * rf.span;
  setMarks({ [dragged]: (tr && pointNear(tr, hz, (SNAP_PX / at.width) * rf.span)?.hz) ?? hz });
}
const markDrag = {
  onPointerDown(e: React.PointerEvent<HTMLElement>) {
    if (!e.isPrimary || e.button) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    const { rf, rfMarks: { a, b } } = get(), at = e.currentTarget.getBoundingClientRect(), hz = rf.center + ((e.clientX - at.left) / at.width - 0.5) * rf.span;
    dragged = Math.abs(a - hz) <= Math.abs(b - hz) ? 'a' : 'b';
    moveMark(e);
  },
  onPointerMove(e: React.PointerEvent<HTMLElement>) { if (e.currentTarget.hasPointerCapture(e.pointerId)) moveMark(e); },
};

// On: a marker outside the span comes back to it, A at the highest peak, B a quarter of the span in.
function toggleMarks() {
  const { rf, rfMarks: m } = get(), tr = readTrace(), inside = (hz: number) => Math.abs(hz - rf.center) <= rf.span / 2;
  const top = tr && rfPeaks(tr, rf.rbw, 1)[0]?.hz;
  setMarks({ on: !m.on, a: inside(m.a) ? m.a : top && inside(top) ? top : rf.center, b: inside(m.b) ? m.b : rf.center + rf.span / 4 });
}

function Toolbar({ canvas }: { canvas: React.RefObject<HTMLCanvasElement | null> }) {
  const run = useTek((s) => s.scope.run), markers = useTek((s) => s.rfMarks.on);
  return (
    <ScopeToolbar keys={t(KEYS)} run={<RunButtons running={run !== 'STOP'} single={run === 'SINGLE'} runStop={runStop} onSingle={single} />}>
      <Btn active={markers} onClick={toggleMarks} title={t('Two markers: drag them on the plot')}><Crosshair size={13} /> {t('Markers')}</Btn>
      <ScopeExportMenu id="tek-rf-export">
        <MenuItem onClick={exportCsv}><ItemText Icon={FileSpreadsheet} label="CSV" hint={t('The traces shown, as CSV')} /></MenuItem>
        <MenuItem onClick={() => canvas.current && savePlotPng(spectrumShot(canvas.current), `tektronix-spectrum-${Date.now()}.png`)}><ItemText Icon={ImageDown} label="PNG" hint={t('Plot image, as shown, with the settings and readouts')} /></MenuItem>
      </ScopeExportMenu>
    </ScopeToolbar>
  );
}

function exportCsv() {
  const csv = rfCsv(rfData.traces, get().rf.units);
  if (csv) download(`tektronix-spectrum-${Date.now()}.csv`, new Blob([csv], { type: 'text/csv' }));
}
function spectrumShot(canvas: HTMLCanvasElement) {
  const { rf, rfMarks, info } = get(), c = colors();
  return plotShot([canvas], (add) => {
    add([info?.model ?? '', ...settingsText(rf)], ' · ', c.muted);
    for (const { id } of RF_TRACES) if (rfData.traces[id]) add([t(TRACE_LABEL[id])], ' ', traceColor(id));
    if (rfMarks.on) add(markCells(rf, rfMarks).map((x) => `${x.l} ${x.hz} ${x.level}`), '   ', c.accent);
    const peaks = peakRows(rf);
    if (peaks.length) add([t('Peaks'), ...peaks.map((p) => `${fmtRfHz(p.hz)} ${p.level}`)], '   ', c.fg);
    if (rfData.clipping) add(t(CLIP).split(' '), ' ', c.amber);
  });
}

const levelText = (v: number | null, r: Pick<TekRf, 'units'>) => (v === null || !Number.isFinite(v) ? '—' : `${v.toFixed(1)} ${RF_UNITS[r.units].label}`);
const settingsText = (r: TekRf) => [
  t('Center {f}', { f: fmtRfHz(r.center) }), t('Span {f}', { f: fmtRfHz(r.span) }), `RBW ${fmtRfHz(r.rbw)}`, t('Ref {l}', { l: levelText(r.ref, r) }), `${r.scale} dB/div`,
];

function PlotHeader() {
  const rf = useTek((s) => s.rf);
  return (
    <div className="pointer-events-none absolute inset-x-0 top-0 z-10 flex flex-wrap gap-x-3 px-3 py-1.5 font-mono text-[11px] text-muted">
      <span className="mr-auto">{settingsText(rf).join(' · ')}</span>
      {RF_TRACES.filter((x) => rf.on[x.id]).map((x) => <span key={x.id} style={{ color: TRACE_VAR[x.id] }}>{t(TRACE_LABEL[x.id])}</span>)}
    </div>
  );
}

const CLIP = N_('The signal is too strong for this reference level: levels read wrong. Raise the reference level.');
const SLOW_S = 0.7; // a capture longer than this gets a note
// What the plot does not say itself: clipping, slow captures, a trace of earlier settings (a stopped scope keeps it).
function Notes() {
  const { rf, run } = useTek(useShallow((s) => ({ rf: s.rf, run: s.scope.run, seq: s.rfSeq })));
  const tr = readTrace(), s = captureSeconds(rf.rbw), old = tr && (Math.abs(tr.f0 - (rf.center - rf.span / 2)) > tr.df || Math.abs(tr.df / (rf.span / Math.max(1, tr.watts.length - 1)) - 1) > 1e-3);
  return (
    <div className="space-y-1 text-xs" role="status">
      {rfData.clipping && <p className="text-danger">{t(CLIP)}</p>}
      {tr && allBelow(tr, rf) && <p className="text-amber">{t('The whole spectrum is below the plot: lower the reference level or raise the dB/div.')}</p>}
      {old && <p className="text-amber">{run === 'STOP' ? t('Stopped: this is the capture made before the change. Press Run or Single for a new one.') : t('Waiting for the first capture with the new settings.')}</p>}
      {run !== 'STOP' && s > SLOW_S && <p className="text-muted">{t('At this resolution bandwidth a capture takes about {s}.', { s: fmtTime(+s.toPrecision(1)) })}</p>}
    </div>
  );
}

// ---------------------------------------------------------------- under the plot
function markCells(r: TekRf, m: RfMarks) {
  const a = levelAt(m.a, r), b = levelAt(m.b, r), d = a !== null && b !== null ? `${(b - a).toFixed(1)} dB` : '—';
  return [{ l: 'A', hz: fmtRfHz(m.a), level: levelText(a, r) }, { l: 'B', hz: fmtRfHz(m.b), level: levelText(b, r) }, { l: 'B−A', hz: fmtRfHz(m.b - m.a), level: d }];
}
function peakRows(r: TekRf) {
  const tr = readTrace();
  return tr ? rfPeaks(tr, r.rbw).map((p) => ({ hz: p.hz, level: levelText(levelOf(p.watts, r.units), r) })) : [];
}

function Readouts() {
  const { rf, marks } = useTek(useShallow((s) => ({ rf: s.rf, marks: s.rfMarks, seq: s.rfSeq }))), peaks = peakRows(rf);
  return (
    <Panel title={marks.on ? t('Peaks and markers') : t('Peaks')}>
      {peaks.length ? (
        <table className="font-mono text-xs tabular-nums [&_td]:py-0.5">
          <tbody>
            {peaks.map((p, i) => (
              <tr key={i}>
                <td className="pr-3 text-muted">{i + 1}</td><td className="pr-5 text-right">{fmtRfHz(p.hz)}</td><td className="pr-5 text-right">{p.level}</td>
                <td><Btn onClick={() => setRf(rfWindow(p.hz, rf.span, maxHz()))} title={t('Put this peak at the centre of the plot')}>{t('To center')}</Btn></td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : <p className="text-xs text-muted">{t('No peak stands clear of the noise.')}</p>}
      {marks.on && (
        <table className="mt-2 border-t border-border font-mono text-xs text-accent tabular-nums">
          <tbody>
            {markCells(rf, marks).map((c) => <tr key={c.l}><td className="pt-1 pr-3 font-bold">{c.l}</td><td className="pt-1 pr-5 text-right">{c.hz}</td><td className="pt-1 text-right">{c.level}</td></tr>)}
          </tbody>
        </table>
      )}
    </Panel>
  );
}

// ---------------------------------------------------------------- the settings
function Sidebar() {
  const rf = useTek((s) => s.rf);
  return (
    <aside className={`space-y-4 ${SIDE}`}>
      <Frequency rf={rf} />
      <Level rf={rf} />
      <Traces rf={rf} />
    </aside>
  );
}

function HzField({ label, value, onSet }: { label: string; value: number; onSet: (hz: number) => void }) {
  return <Row label={label}><SiField className={FIELD} label={label} value={value} fmt={fmtRfHz} onCommit={typed('Hz', onSet)} /></Row>;
}

function Frequency({ rf }: { rf: TekRf }) {
  const max = maxHz(), start = rf.center - rf.span / 2, stop = rf.center + rf.span / 2, { lo, hi } = rbwRange(rf.span);
  const to = (center: number, span: number) => setRf(rfWindow(center, span, max));
  // An end moved past the other takes the whole span with it.
  const setStart = (v: number) => (v < stop ? to((v + stop) / 2, stop - v) : to(v + rf.span / 2, rf.span));
  const setStop = (v: number) => (v > start ? to((start + v) / 2, v - start) : to(v - rf.span / 2, rf.span));
  return (
    <Panel title={t('Frequency')} right={<Btn onClick={() => to(max / 2, max)} disabled={rf.span >= max} title={t('The RF input\'s whole range')}>{t('Full span')}</Btn>}>
      <div className="space-y-2">
        <HzField label={t('Center')} value={rf.center} onSet={(v) => to(v, rf.span)} />
        <HzField label={t('Span')} value={rf.span} onSet={(v) => to(rf.center, v)} />
        <HzField label={t('Start')} value={start} onSet={setStart} />
        <HzField label={t('Stop')} value={stop} onSet={setStop} />
        <Row label={t('Resolution bandwidth')}>
          <Seg size="xs" value={rf.rbwAuto ? 'AUTO' : 'MAN'} onChange={(v) => setRf({ rbwAuto: v === 'AUTO' })}
            options={[{ id: 'AUTO', label: t('Auto'), title: t('A thousandth of the span') }, { id: 'MAN', label: t('Manual') }]} />
        </Row>
        <HzField label="RBW" value={rf.rbw} onSet={(v) => setRf({ rbwAuto: false, rbw: Math.min(hi, Math.max(lo, v)) })} />
      </div>
    </Panel>
  );
}

const REF_STEPS = (RF_REF.max - RF_REF.min) / RF_REF.step;
const UNITS = (Object.keys(RF_UNITS) as RfUnit[]).map((id) => ({ id, label: RF_UNITS[id].label as string }));
function Level({ rf }: { rf: TekRf }) {
  const unit = RF_UNITS[rf.units], at = Math.round((rf.ref - unit.add - RF_REF.min) / RF_REF.step), k = RF_SCALES.indexOf(rf.scale);
  const setRef = (v: number) => setRf({ ref: refAt(rf, v) });
  const field = <SiField className="w-24 bg-transparent py-1 text-center outline-accent" label={t('Reference level')} value={rf.ref} fmt={(v) => levelText(v, rf)} onCommit={typed(unit.label, setRef)} />;
  return (
    <Panel title={t('Level')} right={<Btn onClick={rfAutoLevel} title={t('The scope sets the reference level for the signal there is')}>{t('Auto level')}</Btn>}>
      <div className="space-y-2">
        <Stepper label={t('Reference level')} display={field} value={at} count={REF_STEPS + 1} onChange={(i) => setRef(RF_REF.min + i * RF_REF.step + unit.add)} />
        <Stepper label={t('Scale')} display={`${rf.scale} dB/div`} value={k < 0 ? 0 : k} count={RF_SCALES.length} onChange={(i) => setRf({ scale: RF_SCALES[i] })} />
        <Slider label={t('Position')} value={rf.pos} min={-10} max={10} step={0.1} show={`${+rf.pos.toFixed(2)} div`} onChange={(pos) => setRf({ pos })} />
        <Row label={t('Units')}><Select label={t('Units')} value={rf.units} options={UNITS} onChange={(units) => setRf({ units, ref: rf.ref - unit.add + RF_UNITS[units].add })} /></Row>
      </div>
    </Panel>
  );
}

function Traces({ rf }: { rf: TekRf }) {
  const averaged = useTek((s) => (s.rfSeq >= 0 ? rfData.averaged : 0));
  const pick = (id: RfTraceId, on: boolean) => { const next = { ...rf.on, [id]: on }; if (rfShown({ ...rf, on: next })) setRf({ on: next }); };
  const last = RF_TRACES.filter((x) => rf.on[x.id]).length === 1;
  return (
    <Panel title={t('Traces')} right={<Btn onClick={rfReset} title={t('Start the average and the holds again')}><RotateCcw size={12} /> {t('Reset')}</Btn>}>
      <div className="space-y-2">
        {RF_TRACES.map(({ id }) => (
          <div key={id} className="flex items-center gap-2">
            <span className="size-2.5 shrink-0 rounded-full" style={{ background: TRACE_VAR[id] }} />
            <div className="grow"><Toggle label={t(TRACE_LABEL[id])} on={rf.on[id]} disabled={last && rf.on[id]} onChange={(on) => pick(id, on)} /></div>
          </div>
        ))}
        {rf.on.AVE && (
          <Row label={t('Averages')}>
            <span className="flex items-center gap-2">
              <span className="font-mono text-xs text-muted">{averaged}/{rf.navg}</span>
              <Select label={t('Averages')} value={rf.navg} options={RF_AVERAGES.map((id) => ({ id, label: String(id) }))} onChange={(navg) => setRf({ navg })} />
            </span>
          </Row>
        )}
      </div>
    </Panel>
  );
}
