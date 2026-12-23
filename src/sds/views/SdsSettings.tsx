import { clamp, fmtTime, fmtVolt, parseSI, stepIn } from '../../format';
import { t } from '../../i18n';
import { CH_COLOR, Row, Seg, Select, SIDE, SiField, Slider, Stepper, Toggle } from '../../ui';
import { ChanMathFold, type chanMathApi } from '../../views/ChanMath';
import { fmtRate } from '../../views/channelText';
import { InterpPick } from '../../views/Pickers';
import { Fold } from '../../views/ScopeCapture';
import { useFolds } from '../../views/ScopeRun';
import { ATTENS, COUPLINGS, depthNames, DIVS_X, TDIVS, vdivs, type SdsScope } from '../model';
import { patchSdsChannel, patchSdsTrig, useSds } from '../store';
import { levelRange, trigAt } from './sdsHandles';

const get = useSds.getState;
type FoldProps = { open: boolean; onToggle: () => void };
const field = 'w-28 rounded-md border border-border bg-canvas px-2 py-1 text-right font-mono text-xs text-fg outline-none focus:border-accent';
const typed = (unit: string, apply: (v: number) => void) => (text: string) => {
  const v = parseSI(text, unit);
  if (v !== null && Number.isFinite(v)) apply(v);
};

export const ZOOMS = [1, 2, 5, 10, 20, 50, 100];
export function setZoom(factor: number, center: number) {
  const half = 0.5 / factor;
  get().set({ zoom: { factor, center: clamp(center, half, 1 - half) } });
}

export function Sidebar({ api, missing }: { api: ReturnType<typeof chanMathApi>; missing: string | null }) {
  const s = useSds(), fold = useFolds(['ch0', 'math', 'hor', 'trig']);
  return (
    <aside className={`min-w-0 space-y-3 ${SIDE}`}>
      {s.scope.ch.map((_, i) => <Channel key={i} i={i} {...fold(`ch${i}`)} />)}
      <ChanMathFold m={s.math} r={s.mathR} n={s.scope.ch.length} missing={missing} api={api} {...fold('math')} />
      <Horizontal {...fold('hor')} />
      <Trigger {...fold('trig')} />
    </aside>
  );
}

// Retain direct SI entry between the same step buttons as the other scopes.
function Scale({ label, value, steps, color, change }: {
  label: string; value: number; steps: number[]; color?: string; change: (v: number) => void;
}) {
  const seconds = steps === TDIVS, lo = steps[0], hi = steps.at(-1)!;
  const input = <SiField className="w-21 bg-transparent py-1 text-center outline-accent" label={label} value={value}
    fmt={seconds ? fmtTime : fmtVolt} onCommit={typed(seconds ? 's' : 'V', (v) => change(clamp(v, lo, hi)))} />;
  const index = steps.filter((step) => step < value).length;
  return <Stepper label={label} count={steps.length + (steps.includes(value) ? 0 : 1)} color={color} display={input} value={index}
    onChange={(k) => change(stepIn(steps, value, k < index ? -1 : 1))} />;
}

function Channel({ i, ...fold }: FoldProps & { i: number }) {
  const c = useSds((s) => s.scope.ch[i]), color = CH_COLOR[i];
  const offset = (v: number) => patchSdsChannel(i, { offset: v });
  const summary = c.on ? `${fmtVolt(c.vdiv)}/div ${c.coupling} ×${c.attn}` : t('off');
  return (
    <Fold title={`CH${i + 1}`} color={color} summary={summary} {...fold}
      lead={<input type="checkbox" aria-label={t('CH{n} on', { n: i + 1 })} checked={c.on} onChange={(e) => patchSdsChannel(i, { on: e.target.checked })} style={{ accentColor: color }} />}>
      <div className="space-y-3">
        <Scale label={t('V/div')} value={c.vdiv} steps={vdivs(c.attn)} color={color} change={(vdiv) => patchSdsChannel(i, { vdiv })} />
        <Slider label={t('Position')} value={c.offset / c.vdiv} min={-4.5} max={4.5} step={0.02} show={`${(c.offset / c.vdiv).toFixed(2)} div`} color={color} onChange={(pos) => offset(pos * c.vdiv)} />
        <Row label={t('Offset')}><SiField className={field} label={t('CH{n} offset', { n: i + 1 })} value={c.offset} fmt={fmtVolt} onCommit={typed('V', offset)} /></Row>
        <Row label={t('Coupling')}><Seg size="xs" value={c.coupling} options={COUPLINGS} onChange={(coupling) => patchSdsChannel(i, { coupling })} /></Row>
        <Row label={t('Probe')}><Select label={t('Probe')} value={c.attn} options={ATTENS.map((id) => ({ id, label: `×${id}` }))} onChange={(attn) => patchSdsChannel(i, { attn })} /></Row>
        <Toggle label={t('Bandwidth limit (20 MHz)')} on={c.bwLimit} onChange={(bwLimit) => patchSdsChannel(i, { bwLimit })} />
      </div>
    </Fold>
  );
}

function Horizontal(props: FoldProps) {
  const { scope, zoom, interp, set, patch, sara } = useSds();
  const pos = trigAt(scope) * 100;
  return (
    <Fold title={t('Horizontal')} summary={`${fmtTime(scope.tdiv)}/div · ${fmtRate(sara)}${scope.depth >= 0 ? ` · ${depthNames(scope.ch)[scope.depth]}` : ''}`} {...props}>
      <div className="space-y-3">
        <Scale label={t('Time/div')} value={scope.tdiv} steps={TDIVS} change={(tdiv) => patch({ tdiv })} />
        {scope.depth >= 0 && <Row label={t('Memory depth')}>
          <Seg size="xs" value={scope.depth} options={depthNames(scope.ch).map((label, id) => ({ id, label, title: t('The longest record; a shorter one is read faster') }))} onChange={(depth) => patch({ depth })} />
        </Row>}
        <Row label={t('Trigger delay')}><SiField className={field} label={t('Trigger delay')} value={scope.trdl} fmt={fmtTime} onCommit={typed('s', (trdl) => patch({ trdl }))} /></Row>
        <Slider label={t('Trigger position')} min={0} max={100} step={0.5} value={pos} show={`${pos.toFixed(1)} %`} reset={50} onChange={(p) => patch({ trdl: (0.5 - p / 100) * DIVS_X * scope.tdiv })} />
        {zoom.factor > 1 && <>
          <Stepper label={t('Zoom time/div')} value={ZOOMS.length - 1 - ZOOMS.indexOf(zoom.factor)} count={ZOOMS.length - 1}
            display={fmtTime(scope.tdiv / zoom.factor)} onChange={(k) => setZoom(ZOOMS[ZOOMS.length - 1 - k], zoom.center)} />
          <Slider label={t('Zoom position')} value={zoom.center * 100} min={50 / zoom.factor} max={100 - 50 / zoom.factor} step={0.1}
            show={`${(zoom.center * 100).toFixed(1)} %`} reset={50} onChange={(pos) => setZoom(zoom.factor, pos / 100)} />
        </>}
        <InterpPick value={interp} onChange={(v) => set({ interp: v })} note={t('Scope sample rate {rate}. The plot and measurements use the samples transferred to the browser.', { rate: fmtRate(sara) })} />
      </div>
    </Fold>
  );
}

const SLOPE_MARK = { POS: '↑', NEG: '↓', WINDOW: '↕' } as const;
export const triggerText = (tr: SdsScope['trig']) => tr.src < 0 ? t('other source') : `CH${tr.src + 1} ${SLOPE_MARK[tr.slope]} ${fmtVolt(tr.level)} ${tr.coupling}`;

function Trigger(props: FoldProps) {
  const scope = useSds((s) => s.scope), tr = scope.trig;
  const range = tr.src >= 0 ? levelRange(scope) : null;
  const level = (v: number) => range && patchSdsTrig({ level: clamp(v, range.min, range.max) });
  // A source the panel does not set (chosen on the scope: EXT, AC line) shows as Other, as on the Tektronix panel.
  const sources = [...scope.ch.map((_, id) => ({ id, label: `CH${id + 1}` })),
    ...(tr.src < 0 ? [{ id: -1, label: t('Other'), title: t('Set on the scope'), disabled: true }] : [])];
  return (
    <Fold title={t('Trigger')} summary={triggerText(tr)} {...props}>
      <div className="space-y-3">
        <Row label={t('Source')}>
          <Seg size="xs" value={tr.src} options={sources} onChange={(src) => patchSdsTrig({ src })} />
        </Row>
        {range ? <>
          <Row label={t('Slope')}><Seg size="xs" value={tr.slope} options={[{ id: 'POS', title: t('Rising'), label: '↑' }, { id: 'NEG', title: t('Falling'), label: '↓' }, { id: 'WINDOW', title: t('Either'), label: '↕' }]} onChange={(slope) => patchSdsTrig({ slope })} /></Row>
          <Row label={t('Coupling')}><Seg size="xs" value={tr.coupling} options={['DC', 'AC', 'HFREJ', 'LFREJ'].map((id) => ({ id, label: id }))} onChange={(coupling) => patchSdsTrig({ coupling })} /></Row>
          <div className="space-y-1">
            <Row label={t('Level')}><SiField className={field} label={t('Trigger level')} value={tr.level} fmt={fmtVolt} onCommit={typed('V', level)} /></Row>
            <input type="range" aria-label={t('Trigger level')} {...range} step={range.step / 2} value={tr.level} onDoubleClick={() => level(0)} onChange={(e) => level(+e.target.value)} className="w-full" style={{ accentColor: CH_COLOR[tr.src] }} />
          </div>
        </> : <p className="text-xs text-muted">{t('Set on the scope')}</p>}
      </div>
    </Fold>
  );
}
