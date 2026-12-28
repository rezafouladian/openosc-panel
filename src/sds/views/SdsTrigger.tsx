// The SDS scope's Trigger fold: the type, then its source, conditions and levels (../trig.ts).
import { useState } from 'react';
import { fmtTime } from '../../format';
import { t } from '../../i18n';
import { CH_COLOR, Refusal, Row, Seg, Select } from '../../ui';
import { NumField } from '../../views/NumField';
import { Fold } from '../../views/ScopeCapture';
import { LevelField } from '../../views/ScopeFields';
import type { SdsScope } from '../model';
import { patchSdsTrig, useSds } from '../store';
import { hasLevel, hasLimit, hasLower, LINE_SRC, linesOf, SDS_HOLDOFF, SDS_TRIG_TIME, VIDEO_STDS, withLimit, withStd, withType, type SdsLimit, type SdsStd, type SdsTrig, type SdsTrigType } from '../trig';
import { levelPatch, levelRange } from './sdsHandles';
import { triggerText } from './sdsText';

const TYPES: Record<SdsTrigType, string> = {
  edge: 'Edge', glit: 'Pulse width', slew: 'Rise / fall time', intv: 'Interval', runt: 'Runt', drop: 'Dropout', tv: 'Video',
};
const HINT: Partial<Record<SdsTrig['type'], string>> = {
  glit: 'A pulse longer or shorter than set, as it ends.',
  slew: 'An edge that takes more or less than the time set from one level to the other.',
  intv: 'Two neighbouring edges of the same direction, closer or further apart than set.',
  runt: 'A pulse that crosses one level but not the other.',
  drop: 'No next edge within the time set: a clock that stops. Whether the next edge is the same or the opposite one is set on the scope.',
  other: 'This type is set on the scope: it has no command for it.',
};
const LIMITS: Record<SdsLimit, string> = { S: 'Shorter than', L: 'Longer than', 2: 'Between', 1: 'Outside' };
const PULSES = new Set<SdsTrig['type']>(['glit', 'runt']); // their slope is the pulse's: high or low
type Note = (n: string | null) => void;
type P = { tr: SdsTrig; setNote: Note };

export function SdsTriggerFold({ open, onToggle }: { open: boolean; onToggle: () => void }) {
  const scope = useSds((s) => s.scope), tr = scope.trig, [note, setNote] = useState<string | null>(null), hint = HINT[tr.type];
  const types = [...(Object.keys(TYPES) as SdsTrigType[]).map((id) => ({ id: id as SdsTrig['type'], label: t(TYPES[id]) })), ...(tr.type === 'other' ? [{ id: 'other' as const, label: tr.name || t('Other') }] : [])];
  const pick = (type: SdsTrig['type']) => { setNote(null); if (type !== 'other') patchSdsTrig(withType(tr, type, scope.ch.findIndex((c) => c.on))); };
  return (
    <Fold title={t('Trigger')} summary={triggerText(tr)} {...{ open, onToggle }}>
      <div className="space-y-3">
        <Row label={t('Type')}><Select label={t('Trigger type')} value={tr.type} options={types} onChange={pick} /></Row>
        {hint && <p className="text-xs text-muted">{t(hint)}</p>}
        {tr.type !== 'other' && <Source scope={scope} />}
        {tr.type === 'tv' && <Video {...{ tr, setNote }} />}
        {hasLevel(tr) && <Slope tr={tr} />}
        {hasLimit(tr.type) && <Limit {...{ tr, setNote }} />}
        {tr.type === 'drop' && <Time label={t('Time')} value={tr.t} onSet={(v) => patchSdsTrig({ t: v })} setNote={setNote} />}
        {hasLevel(tr) && <Levels scope={scope} />}
        {tr.type === 'edge' && tr.src !== -1 && <Holdoff {...{ tr, setNote }} />}
        <Refusal text={note} className="text-xs" />
      </div>
    </Fold>
  );
}

// A source the panel does not set (chosen on the scope: EXT) shows as Other, as on the Tektronix panel.
function Source({ scope: { ch, trig } }: { scope: SdsScope }) {
  const sources = [...ch.map((_, id) => ({ id, label: `CH${id + 1}` })),
    ...(trig.type === 'edge' ? [{ id: LINE_SRC, label: t('Line'), title: t('The AC power line') }] : []),
    ...(trig.src === -1 ? [{ id: -1, label: t('Other'), title: t('Set on the scope'), disabled: true }] : [])];
  return <Row wrap label={t('Source')}><Seg size="xs" value={trig.src} options={sources} onChange={(src) => patchSdsTrig({ src })} /></Row>;
}

function Slope({ tr }: { tr: SdsTrig }) {
  const pulse = PULSES.has(tr.type);
  const options = pulse
    ? [{ id: 'POS' as const, label: t('High'), title: t('A high pulse: it rises, then falls') }, { id: 'NEG' as const, label: t('Low'), title: t('A low pulse: it falls, then rises') }]
    : [{ id: 'POS' as const, label: '↑', title: t('Rising') }, { id: 'NEG' as const, label: '↓', title: t('Falling') }, ...(tr.type === 'edge' ? [{ id: 'WINDOW' as const, label: '↕', title: t('Either') }] : [])];
  return <Row label={pulse ? t('Pulse') : t('Slope')}><Seg<SdsTrig['slope']> size="xs" value={tr.slope} options={options} onChange={(slope) => patchSdsTrig({ slope })} /></Row>;
}

const Time = ({ label, value, range = SDS_TRIG_TIME, onSet, setNote }: { label: string; value: number; range?: { lo: number; hi: number }; onSet: (v: number) => void; setNote: Note }) =>
  <NumField label={label} value={value} unit="s" {...range} fmt={fmtTime} onSet={onSet} setNote={setNote} />;

function Limit({ tr, setNote }: P) {
  const two = tr.limit === '2' || tr.limit === '1', { lo, hi } = SDS_TRIG_TIME;
  return <>
    <Row label={t('Condition')}><Select label={t('Trigger condition')} value={tr.limit} options={(['S', 'L', '2', '1'] as const).map((id) => ({ id, label: t(LIMITS[id]) }))} onChange={(v) => patchSdsTrig(withLimit(tr, v))} /></Row>
    <Time label={two ? t('Shortest') : t('Time')} value={tr.t} range={{ lo, hi: two ? tr.t2 : hi }} onSet={(v) => patchSdsTrig({ t: v })} setNote={setNote} />
    {two && <Time label={t('Longest')} value={tr.t2} range={{ lo: tr.t, hi }} onSet={(v) => patchSdsTrig({ t2: v })} setNote={setNote} />}
  </>;
}

function Levels({ scope }: { scope: SdsScope }) {
  const tr = scope.trig, range = levelRange(scope), two = hasLower(tr.type);
  const field = (id: 'level' | 'lower', label?: string) =>
    <LevelField key={id} label={label} {...range} step={range.step / 2} value={tr[id]} color={CH_COLOR[tr.src]} onChange={(v) => patchSdsTrig(levelPatch(scope, id, v))} />;
  return <>
    {two ? [field('level', t('Upper level')), field('lower', t('Lower level'))] : field('level')}
    <Row label={t('Coupling')}><Seg size="xs" value={tr.coupling} options={['DC', 'AC', 'HFREJ', 'LFREJ'].map((id) => ({ id, label: id }))} onChange={(coupling) => patchSdsTrig({ coupling })} /></Row>
  </>;
}

// The edge trigger's: 0 turns it off.
function Holdoff({ tr, setNote }: P) {
  const set = (v: number) => {
    if (v > 0 && v < SDS_HOLDOFF.lo) setNote(t('{label} is limited to {lo} … {hi}.', { label: t('Holdoff'), lo: fmtTime(SDS_HOLDOFF.lo), hi: fmtTime(SDS_HOLDOFF.hi) }));
    patchSdsTrig({ holdoff: v > 0 ? Math.max(v, SDS_HOLDOFF.lo) : 0 });
  };
  return <NumField label={t('Holdoff (0: off)')} value={tr.holdoff} unit="s" lo={0} hi={SDS_HOLDOFF.hi} fmt={(v) => (v ? fmtTime(v) : t('off'))} onSet={set} setNote={setNote} />;
}

function Video({ tr, setNote }: P) {
  const fields = VIDEO_STDS[tr.std].length, lines = linesOf(tr);
  return <>
    <Row label={t('Standard')}><Select label={t('Video standard')} value={tr.std} options={(Object.keys(VIDEO_STDS) as SdsStd[]).map((id) => ({ id, label: id === 'CUST' ? t('Custom') : id }))} onChange={(std) => patchSdsTrig(withStd(tr, std))} /></Row>
    <Row label={t('Trigger on')}><Seg size="xs" value={tr.line ? 'one' : 'any'} options={[{ id: 'any', label: t('Any line') }, { id: 'one', label: t('Line number') }]} onChange={(v) => patchSdsTrig({ line: v === 'one' ? 1 : 0 })} /></Row>
    {tr.line > 0 && <NumField label={t('Line')} value={tr.line} unit="" lo={1} hi={lines} fmt={String} onSet={(v) => patchSdsTrig({ line: Math.round(v) })} setNote={setNote} />}
    {tr.line > 0 && fields > 1 && <Row label={t('Field')}><Select label={t('Video field')} value={tr.field} options={Array.from({ length: fields }, (_, k) => ({ id: k + 1, label: String(k + 1) }))} onChange={(field) => patchSdsTrig({ field, line: Math.min(tr.line, linesOf({ std: tr.std, field })) })} /></Row>}
    {tr.std === 'CUST' && <p className="text-xs text-muted">{t('A custom standard\'s lines, fields and frame rate are set on the scope.')}</p>}
  </>;
}
