import { probeText } from '../../device';
import { clamp, fmtTime, fmtVolt } from '../../format';
import { t } from '../../i18n';
import { CH_COLOR, Row, Seg, Select, SIDE, SiField, Slider, Stepper, Toggle } from '../../ui';
import { ChanMathFold, type ChanMathApi } from '../../views/ChanMath';
import { ChannelType, perDivLabel } from '../../views/ChannelType';
import { fmtRate } from '../../views/channelText';
import { InterpPick } from '../../views/Pickers';
import { Fold } from '../../views/ScopeCapture';
import { FIELD, StepField, typed } from '../../views/ScopeFields';
import { useFolds } from '../../views/ScopeRun';
import { ACQ_MODES, ATTENS, COUPLINGS, depthNames, depthTaken, DIVS_X, NAVGS, TDIVS, vdivs, type SdsAcqMode } from '../model';
import { patchSdsChannel, useSds } from '../store';
import { sdsDecode } from './SdsDecode';
import { trigAt } from './sdsHandles';
import { ACQ_LABEL, acqText } from './sdsText';
import { SdsTriggerFold } from './SdsTrigger';

const get = useSds.getState;
type FoldProps = { open: boolean; onToggle: () => void };

export const ZOOMS = [1, 2, 5, 10, 20, 50, 100];
export function setZoom(factor: number, center: number) {
  const half = 0.5 / factor;
  get().set({ zoom: { factor, center: clamp(center, half, 1 - half) } });
}

export function Sidebar({ api, missing }: { api: ChanMathApi; missing: string | null }) {
  const s = useSds(), fold = useFolds('openosc-panel-sds-folds', ['ch0', 'math', 'hor', 'trig']);
  return (
    <aside className={`min-w-0 space-y-3 ${SIDE}`}>
      {s.scope.ch.map((_, i) => <Channel key={i} i={i} api={api} {...fold(`ch${i}`)} />)}
      <ChanMathFold m={s.math} r={s.mathR} u={s.units} n={s.scope.ch.length} missing={missing} api={api} {...fold('math')} />
      <sdsDecode.Fold {...fold('dec')} />
      <Horizontal {...fold('hor')} />
      <SdsTriggerFold {...fold('trig')} />
      {s.scope.acq && <Acquisition {...fold('acq')} />}
    </aside>
  );
}

function Channel({ i, api, ...fold }: FoldProps & { i: number; api: ChanMathApi }) {
  const c = useSds((s) => s.scope.ch[i]), unit = useSds((s) => s.units[i]), color = CH_COLOR[i];
  const offset = (v: number) => patchSdsChannel(i, { offset: v });
  const summary = c.on ? `${fmtVolt(c.vdiv, unit)}/div ${c.coupling} ${probeText(c.attn, unit)}` : t('off');
  return (
    <Fold title={`CH${i + 1}`} color={color} summary={summary} {...fold}
      lead={<input type="checkbox" aria-label={t('CH{n} on', { n: i + 1 })} checked={c.on} onChange={(e) => patchSdsChannel(i, { on: e.target.checked })} style={{ accentColor: color }} />}>
      <div className="space-y-3">
        <ChannelType unit={unit} onChange={(u) => api.setUnit(i, u)} />
        <StepField label={perDivLabel(unit)} value={c.vdiv} steps={vdivs(c.attn)} unit={unit} color={color} onChange={(vdiv) => patchSdsChannel(i, { vdiv })} />
        <Slider label={t('Position')} value={c.offset / c.vdiv} min={-4.5} max={4.5} step={0.02} show={`${(c.offset / c.vdiv).toFixed(2)} div`} color={color} onChange={(pos) => offset(pos * c.vdiv)} />
        <Row label={t('Offset')}><SiField className={FIELD} label={t('CH{n} offset', { n: i + 1 })} value={c.offset} fmt={(v) => fmtVolt(v, unit)} onCommit={typed(unit, offset)} /></Row>
        <Row label={t('Coupling')}><Seg size="xs" value={c.coupling} options={COUPLINGS} onChange={(coupling) => patchSdsChannel(i, { coupling })} /></Row>
        <Row label={t('Probe')}><Select label={t('Probe')} value={c.attn} options={ATTENS.map((id) => ({ id, label: probeText(id, unit) }))} onChange={(attn) => patchSdsChannel(i, { attn })} /></Row>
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
        <StepField label={t('Time/div')} value={scope.tdiv} steps={TDIVS} unit="s" onChange={(tdiv) => patch({ tdiv })} />
        {scope.depth >= 0 && <Row label={t('Memory depth')}>
          <Seg size="xs" value={scope.depth} options={depthNames(scope.ch).map((label, id) => {
            const taken = depthTaken(id, scope.acq);
            return { id, label, disabled: !taken, title: taken ? t('The longest record; a shorter one is read faster') : t('Not with Average or High resolution') };
          })} onChange={(depth) => patch({ depth })} />
        </Row>}
        <Row label={t('Trigger delay')}><SiField className={FIELD} label={t('Trigger delay')} value={scope.trdl} fmt={fmtTime} onCommit={typed('s', (trdl) => patch({ trdl }))} /></Row>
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

const ACQ_HINT: Record<SdsAcqMode, string> = {
  SAMPLING: 'One sample a point.',
  PEAK_DETECT: 'The lowest and highest samples of each stretch of time, for narrow spikes at slow timebases. The panel reads up to 2,000 of the record\'s points, so a spike can fall between them: fewer do with a small memory depth.',
  AVERAGE: 'The average of several captures: less noise on a repeating, triggered signal.',
  HIGH_RES: 'Each point the average of the samples around it: less noise, less bandwidth.',
};
function Acquisition(props: FoldProps) {
  const { scope, patch } = useSds(), mode = scope.acq ?? 'SAMPLING';
  return (
    <Fold title={t('Acquisition')} summary={acqText(scope)} {...props}>
      <div className="space-y-3">
        <Row label={t('Mode')}><Select label={t('Acquisition mode')} value={mode} options={ACQ_MODES.map((id) => ({ id, label: t(ACQ_LABEL[id]) }))} onChange={(acq) => patch({ acq })} /></Row>
        <p className="text-xs text-muted">{t(ACQ_HINT[mode])}</p>
        {mode === 'AVERAGE' && <Row label={t('Captures')}><Select label={t('Captures averaged')} value={scope.navg} options={NAVGS.map((n) => ({ id: n, label: String(n) }))} onChange={(navg) => patch({ navg })} /></Row>}
      </div>
    </Fold>
  );
}
