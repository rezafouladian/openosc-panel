// The Tektronix scope's Trigger fold: the type, then its source, levels and conditions (../trig.ts). Every type shares
// the source and each channel's levels, as on the scope.
import { useState } from 'react';
import { fmtTime, fmtVolt } from '../../format';
import { t } from '../../i18n';
import { CH_COLOR, Refusal, Row, Seg, Select, Slider } from '../../ui';
import { DIG_COLOR, TriggerLine } from '../../views/DigLines';
import { NumField } from '../../views/NumField';
import { PatternLine } from '../../views/PatternLine';
import { Fold } from '../../views/ScopeCapture';
import { LevelField } from '../../views/ScopeFields';
import { serialSources } from '../../serialBus';
import { startBusTrigger } from '../io/buses';
import { lineName, THRESHOLD, thrGroup, type TekScope } from '../model';
import { patchTekDig, patchTekLevel, patchTekTrig, useTek } from '../store';
import { COUPLINGS, DIG_SRC, hasFields, hasUpper, HOLD, HOLDOFF, isDigSrc, LINE_SRC, LOGIC_FNS, NO_INPUTS, SETUP, srcName, TEK_TRIG_TIME, VIDEO_STDS, type TekTrig, type TekTrigType } from '../trig';
import { BusTriggerControls, LevelsHalfway } from './TekBusTrigger';
import { levelRange } from './tekHandles';
import { trigText } from './tekText';

type Opt<T> = { id: T; label: string; title?: string };
const TYPES: Opt<TekTrigType>[] = [
  { id: 'edge', label: 'Edge' }, { id: 'width', label: 'Pulse width' }, { id: 'timeout', label: 'Timeout' }, { id: 'runt', label: 'Runt' }, { id: 'rise', label: 'Rise / fall time' },
  { id: 'logic', label: 'Logic pattern' }, { id: 'sethold', label: 'Setup and hold' }, { id: 'video', label: 'Video' },
];
const HINT: Partial<Record<TekTrigType, string>> = {
  width: 'A pulse longer or shorter than set, as it ends.',
  timeout: 'The signal stays on one side of the level for the time set: a clock that stops, a line that hangs.',
  runt: 'A pulse that crosses one level but not the other.',
  rise: 'An edge that takes more or less than the time set from one level to the other.',
  logic: 'Channels and lines at set levels. Click one to change it: 1 high, 0 low, X either.',
  sethold: 'Data that changes too close to the clock\'s edge.',
  bus: 'A message, or what is in it, found by the scope itself.',
};
const tr = <T,>(opts: readonly Opt<T>[]) => opts.map((o) => ({ ...o, label: t(o.label), title: o.title && t(o.title) }));
const EDGE_OPTS: Opt<'RIS' | 'FALL'>[] = [{ id: 'RIS', label: '↑', title: 'Rising' }, { id: 'FALL', label: '↓', title: 'Falling' }];
const SLOPE_OPTS: Opt<TekTrig['slope']>[] = [...EDGE_OPTS, { id: 'EITH', label: '↕', title: 'Either' }];
const TWO_POLS: Opt<'POS' | 'NEG'>[] = [{ id: 'POS', label: 'High', title: 'A high pulse: it rises, then falls' }, { id: 'NEG', label: 'Low', title: 'A low pulse: it falls, then rises' }];
const COMPARE: Opt<'LESS' | 'MORE' | 'EQ' | 'UNEQ'>[] = [{ id: 'LESS', label: 'Shorter than' }, { id: 'MORE', label: 'Longer than' }, { id: 'EQ', label: 'Equal to (±5 %)' }, { id: 'UNEQ', label: 'Not equal to (±5 %)' }];

const setGroup = <K extends 'width' | 'timeout' | 'runt' | 'rise' | 'logic' | 'sethold' | 'video'>(k: K, p: Partial<TekTrig[K]>) =>
  patchTekTrig({ [k]: { ...useTek.getState().scope.trig[k], ...p } });

export function TekTriggerFold({ open, onToggle }: { open: boolean; onToggle: () => void }) {
  const scope = useTek((s) => s.scope), hasBus = useTek((s) => !!s.info?.busTrig.length), tr0 = scope.trig, [note, setNote] = useState<string | null>(null);
  const types = [...tr(TYPES), ...(tr0.type === 'bus' || hasBus ? [{ id: 'bus' as const, label: t('Bus') }] : [])];
  const Controls = CONTROLS[tr0.type], hint = HINT[tr0.type];
  return (
    <Fold title={t('Trigger')} summary={trigText(tr0, scope.dig, scope.busTrig, useTek((s) => s.units))} {...{ open, onToggle }}>
      <div className="space-y-3">
        <Row label={t('Type')}><Select label={t('Trigger type')} value={tr0.type} options={types} onChange={(type) => { setNote(null); if (type === 'bus') startBusTrigger(); else patchTekTrig(typeChange(scope, type)); }} /></Row>
        {hint && <p className="text-xs text-muted">{t(hint)}</p>}
        {Controls && <Controls scope={scope} setNote={setNote} />}
        <NumField label={t('Holdoff')} value={tr0.holdoff} unit="s" {...HOLDOFF} fmt={fmtTime} onSet={(holdoff) => patchTekTrig({ holdoff })} setNote={setNote} />
        <Refusal text={note} className="text-xs" />
      </div>
    </Fold>
  );
}

// A new type, with a source it takes: a runt, a rise time and video are a channel's (live: refused on a line or LINE).
function typeChange(s: TekScope, type: TekTrigType): Partial<TekTrig> {
  const { src } = s.trig, channel = src >= 0 && !isDigSrc(src);
  if (channel || !(hasUpper(type) || type === 'video')) return { type };
  return { type, src: Math.max(0, s.ch.findIndex((c) => c.on)) };
}

type P = { scope: TekScope; setNote: (n: string | null) => void };
const CONTROLS: Partial<Record<TekTrigType, (p: P) => React.ReactNode>> = { edge: EdgeControls, width: WidthControls, timeout: TimeoutControls, runt: RuntControls, rise: RiseControls, logic: LogicControls, sethold: SetHoldControls, video: VideoControls, bus: BusControls };

const Time = ({ label, value, range = TEK_TRIG_TIME, onSet, setNote }: { label: string; value: number; range?: { lo: number; hi: number }; onSet: (v: number) => void; setNote: P['setNote'] }) =>
  <NumField label={label} value={value} unit="s" {...range} fmt={fmtTime} onSet={onSet} setNote={setNote} />;
// A condition and the time it compares with.
const Condition = <T extends string>({ value, options, onSet }: { value: T; options: readonly Opt<T>[]; onSet: (v: T) => void }) =>
  <Row label={t('Condition')}><Select label={t('Trigger condition')} value={value} options={tr(options)} onChange={onSet} /></Row>;

function EdgeControls({ scope }: P) {
  const { slope, coup } = scope.trig;
  return <>
    <Source scope={scope} />
    <Row label={t('Slope')}><Seg size="xs" value={slope} options={tr(SLOPE_OPTS)} onChange={(v) => patchTekTrig({ slope: v })} /></Row>
    <Level scope={scope} />
    <Row label={t('Coupling')}><Select label={t('Trigger coupling')} value={coup} options={COUPLINGS.map((id) => ({ id, label: t(COUP_LABEL[id]) }))} onChange={(v) => patchTekTrig({ coup: v })} /></Row>
  </>;
}
const COUP_LABEL = { DC: 'DC', AC: 'AC', HFR: 'HF reject (above 50 kHz)', LFR: 'LF reject (below 50 kHz)', NOISE: 'Noise reject' };

function WidthControls({ scope, setNote }: P) {
  const w = scope.trig.width, two = w.when === 'WIT' || w.when === 'OUT', set = (p: Partial<TekTrig['width']>) => setGroup('width', p);
  return <>
    <Source scope={scope} />
    <Row label={t('Pulse')}><Seg size="xs" value={w.pol} options={tr(TWO_POLS)} onChange={(pol) => set({ pol })} /></Row>
    <Condition value={w.when} options={[...COMPARE, { id: 'WIT', label: 'Between' }, { id: 'OUT', label: 'Outside' }]} onSet={(when) => set({ when })} />
    {two ? <><Time label={t('Shortest')} value={w.lo} onSet={(lo) => set({ lo })} setNote={setNote} /><Time label={t('Longest')} value={w.hi} onSet={(hi) => set({ hi })} setNote={setNote} /></>
      : <Time label={t('Width')} value={w.t} onSet={(v) => set({ t: v })} setNote={setNote} />}
    <Level scope={scope} />
  </>;
}

function TimeoutControls({ scope, setNote }: P) {
  const { pol, t: time } = scope.trig.timeout;
  return <>
    <Source scope={scope} />
    <Row label={t('Stays')}><Seg size="xs" value={pol} options={tr([{ id: 'STAYSH', label: 'High' }, { id: 'STAYSL', label: 'Low' }, { id: 'EIT', label: 'Either' }] as const)} onChange={(v) => setGroup('timeout', { pol: v })} /></Row>
    <Time label={t('For')} value={time} onSet={(v) => setGroup('timeout', { t: v })} setNote={setNote} />
    <Level scope={scope} />
  </>;
}

function RuntControls({ scope, setNote }: P) {
  const { pol, when, t: time } = scope.trig.runt;
  return <>
    <Source scope={scope} analog />
    <Row label={t('Pulse')}><Seg size="xs" value={pol} options={tr([...TWO_POLS, { id: 'EIT', label: 'Either' }] as const)} onChange={(v) => setGroup('runt', { pol: v })} /></Row>
    <Condition value={when} options={[{ id: 'OCC', label: 'Any width' }, ...COMPARE]} onSet={(v) => setGroup('runt', { when: v })} />
    {when !== 'OCC' && <Time label={t('Width')} value={time} onSet={(v) => setGroup('runt', { t: v })} setNote={setNote} />}
    <Level scope={scope} />
  </>;
}

function RiseControls({ scope, setNote }: P) {
  const { pol, when, t: time } = scope.trig.rise;
  return <>
    <Source scope={scope} analog />
    <Row label={t('Edge')}><Seg size="xs" value={pol} options={tr([{ id: 'POS', label: '↑', title: 'Rising' }, { id: 'NEG', label: '↓', title: 'Falling' }, { id: 'EIT', label: '↕', title: 'Either' }] as const)} onChange={(v) => setGroup('rise', { pol: v })} /></Row>
    <Condition value={when} options={[{ id: 'SLOW', label: 'Slower than' }, { id: 'FAST', label: 'Faster than' }, { id: 'EQ', label: 'Equal to (±5 %)' }, { id: 'UNEQ', label: 'Not equal to (±5 %)' }]} onSet={(v) => setGroup('rise', { when: v })} />
    <Time label={t('Time')} value={time} onSet={(v) => setGroup('rise', { t: v })} setNote={setNote} />
    <Level scope={scope} />
  </>;
}

const FN_LABEL = { AND: 'All (AND)', OR: 'Any (OR)', NAN: 'Not all (NAND)', NOR: 'None (NOR)' };
function LogicControls({ scope, setNote }: P) {
  const l = scope.trig.logic, set = (p: Partial<TekTrig['logic']>) => setGroup('logic', p), clocked = l.clk >= 0;
  const used = [...l.inputs].flatMap((v, i) => (v !== 'X' ? [i] : []));
  return <>
    <Inputs scope={scope} button={(i) => <PatternLine key={i} pattern={l.inputs} at={i} name={srcName(i)} short={shortName(i)} color={isDigSrc(i) ? DIG_COLOR : CH_COLOR[i]} onSet={(inputs) => set({ inputs })} />} />
    {l.inputs === NO_INPUTS && <p className="text-xs text-amber">{t('Set at least one channel or line to 1 or 0.')}</p>}
    <Row label={t('Combine')}><Select label={t('Combine the inputs')} value={l.fn} options={LOGIC_FNS.map((id) => ({ id, label: t(FN_LABEL[id]) }))} onChange={(fn) => set({ fn })} /></Row>
    {/* The scope takes the clock out of the pattern itself (live). */}
    <Clock scope={scope} value={l.clk} edge={l.edge} none={t('None')} onSet={set} />
    {!clocked && <Condition value={l.when} options={[{ id: 'TRU', label: 'Becomes true' }, { id: 'FALS', label: 'Becomes false' }, { id: 'LESS', label: 'True for less than' }, { id: 'MORE', label: 'True for more than' }, { id: 'EQ', label: 'True for (±5 %)' }, { id: 'UNEQ', label: 'True for other than (±5 %)' }]} onSet={(when) => set({ when })} />}
    {!clocked && l.when !== 'TRU' && l.when !== 'FALS' && <Time label={t('Time')} value={l.t} onSet={(v) => set({ t: v })} setNote={setNote} />}
    <Thresholds scope={scope} of={clocked ? [...used, l.clk] : used} />
  </>;
}

function SetHoldControls({ scope, setNote }: P) {
  const h = scope.trig.sethold, set = (p: Partial<TekTrig['sethold']>) => setGroup('sethold', p), data = h.data ? h.data.split(',') : [];
  const flip = (name: string) => set({ data: (data.includes(name) ? data.filter((x) => x !== name) : [...data, name]).join(',') });
  return <>
    <Clock scope={scope} value={h.clk} edge={h.edge} onSet={set} />
    <p className="text-sm">{t('Data')}</p>
    <Inputs scope={scope} button={(i) => {
      const name = srcName(i), on = data.includes(name);
      return <button key={i} disabled={i === h.clk} aria-pressed={on} title={i === h.clk ? t('The clock') : name} onClick={() => flip(name)}
        className={`h-6 min-w-6 rounded border px-1 font-mono text-[10px] disabled:opacity-40 ${on ? 'border-transparent text-on-channel' : 'border-border text-muted hover:text-fg'}`}
        style={on ? { background: isDigSrc(i) ? DIG_COLOR : CH_COLOR[i] } : undefined}>{shortName(i)}</button>;
    }} />
    {!data.length && <p className="text-xs text-amber">{t('Choose at least one data channel or line.')}</p>}
    <Time label={t('Setup time')} value={h.setup} range={SETUP} onSet={(setup) => set({ setup })} setNote={setNote} />
    <Time label={t('Hold time')} value={h.hold} range={HOLD} onSet={(hold) => set({ hold })} setNote={setNote} />
    <Thresholds scope={scope} of={[h.clk, ...inputsOn(scope).filter((i) => data.includes(srcName(i)))]} />
  </>;
}

const STD_LABEL: Partial<Record<TekTrig['video']['std'], string>> = { NTS: 'NTSC', BIL: 'Bilevel custom', TRIL: 'Trilevel custom' };
function VideoControls({ scope, setNote }: P) {
  const v = scope.trig.video, set = (p: Partial<TekTrig['video']>) => setGroup('video', p);
  return <>
    <Source scope={scope} analog />
    <Row label={t('Standard')}><Select label={t('Video standard')} value={v.std} options={VIDEO_STDS.map((id) => ({ id, label: STD_LABEL[id] ?? id.replace('HD', '') }))} onChange={(std) => set({ std })} /></Row>
    <Row label={t('Trigger on')}><Select label={t('Video sync')} value={v.sync} options={tr<TekTrig['video']['sync']>([{ id: 'ALLL', label: 'All lines' }, { id: 'NUM', label: 'Line number' }, { id: 'ALLF', label: 'All fields' }, ...(hasFields(v.std) ? [{ id: 'ODD', label: 'Odd fields' }, { id: 'EVEN', label: 'Even fields' }] as const : [])])} onChange={(sync) => set({ sync })} /></Row>
    {v.sync === 'NUM' && <NumField label={t('Line')} value={v.line} unit="" lo={1} hi={3000} fmt={String} onSet={(line) => set({ line: Math.round(line) })} setNote={setNote} />}
    <Row label={t('Sync pulse')}><Seg size="xs" value={v.pol} options={tr([{ id: 'POS', label: 'Positive' }, { id: 'NEG', label: 'Negative' }] as const)} onChange={(pol) => set({ pol })} /></Row>
  </>;
}

function BusControls({ scope, setNote }: P) {
  const { bus } = scope.busTrig;
  return <>
    <BusTriggerControls setNote={setNote} />
    {bus && <><Thresholds scope={scope} of={serialSources(bus)} /><LevelsHalfway bus={bus} /></>}
  </>;
}

// ---- shared parts
const inputsOn = (s: TekScope) => [...s.ch.map((_, k) => k), ...Array.from({ length: useTek.getState().info?.lines ?? 0 }, (_, k) => DIG_SRC + k)];
const shortName = (i: number) => (isDigSrc(i) ? String(i - DIG_SRC) : srcName(i));

// The channels, then the lines in their groups, a button each.
function Inputs({ scope, button }: { scope: TekScope; button: (i: number) => React.ReactNode }) {
  const lines = useTek((s) => s.info?.lines ?? 0), groups = [0, 8].filter((a) => a < lines);
  return (
    <div className="space-y-1.5">
      <div className="flex flex-wrap gap-1">{scope.ch.map((_, i) => button(i))}</div>
      {groups.map((a) => (
        <div key={a} className="flex items-center gap-2">
          <span className="w-14 shrink-0 font-mono text-[11px] text-muted">D{a}–{a + 7}</span>
          <div className="flex flex-wrap gap-1">{Array.from({ length: 8 }, (_, k) => button(DIG_SRC + a + k))}</div>
        </div>
      ))}
    </div>
  );
}

// The clock and its edge; `none`: what no clock is called, where there may be none.
function Clock({ scope, value, edge, none, onSet }: { scope: TekScope; value: number; edge: 'RIS' | 'FALL'; none?: string; onSet: (p: { clk?: number; edge?: 'RIS' | 'FALL' }) => void }) {
  return <>
    <Row label={t('Clock')}><Select label={t('Trigger clock')} value={value} options={[...(none || value < 0 ? [{ id: -1, label: none ?? t('Other') }] : []), ...inputsOn(scope).map((id) => ({ id, label: srcName(id) }))]} onChange={(clk) => onSet({ clk })} /></Row>
    {value >= 0 && <Row label={t('Clock edge')}><Seg size="xs" value={edge} options={tr(EDGE_OPTS)} onChange={(v) => onSet({ edge: v })} /></Row>}
  </>;
}

// The source every type shares. analog: a channel only. A source the panel does not set (chosen on the scope) shows as
// Other; a line as Digital, then which.
function Source({ scope, analog = false }: { scope: TekScope; analog?: boolean }) {
  const { src } = scope.trig, lines = useTek((s) => s.info?.lines ?? 0), digital = isDigSrc(src), first = DIG_SRC + Math.max(0, scope.dig.on.indexOf(true));
  const sources = [...scope.ch.map((_, k) => ({ id: k, label: `CH${k + 1}` })),
    ...(lines && !analog ? [{ id: DIG_SRC, label: t('Digital'), title: t('A logic line') }] : []),
    ...(!analog ? [{ id: LINE_SRC, label: t('Line'), title: t('The AC power line') }] : []),
    ...(src === -1 ? [{ id: -1, label: t('Other'), title: t('Set on the scope'), disabled: true }] : [])];
  return <>
    <Row wrap label={t('Source')}><Seg size="xs" value={digital ? DIG_SRC : src} options={sources} onChange={(v) => patchTekTrig({ src: v !== DIG_SRC ? v : digital ? src : first })} /></Row>
    {digital && !analog && <TriggerLine label={t('Digital line')} line={src - DIG_SRC} on={scope.dig.on.slice(0, lines)} name={(k) => lineName(scope.dig, k)} onChange={(k) => patchTekTrig({ src: DIG_SRC + k })} />}
  </>;
}

// The source's level, or two (a runt's, a rise time's).
function Level({ scope }: { scope: TekScope }) {
  const { src, type } = scope.trig;
  if (isDigSrc(src)) return <GroupLevel scope={scope} group={thrGroup(src - DIG_SRC)} />;
  if (src < 0) return null; // the AC line has none
  return hasUpper(type) ? <><ChannelLevel scope={scope} ch={src} upper label={t('Upper level')} /><ChannelLevel scope={scope} ch={src} label={t('Lower level')} /></> : <ChannelLevel scope={scope} ch={src} />;
}
const ChannelLevel = ({ scope, ch, upper = false, label }: { scope: TekScope; ch: number; upper?: boolean; label?: string }) => {
  const key = upper ? 'uppers' : 'levels', unit = useTek((s) => s.units[ch]);
  return <LevelField unit={unit} {...levelRange(scope, ch)} label={label} value={scope.trig[key][ch]} color={CH_COLOR[ch]} onChange={(v) => patchTekLevel(key, ch, v)} />;
};

// A line's level is its group's threshold (the MDO3000's): set here, it moves the group's, as in the Digital fold.
function GroupLevel({ scope, group, label = t('Level') }: { scope: TekScope; group: number; label?: string }) {
  const a = 8 * group, v = scope.dig.thr[group];
  return (
    <div className="space-y-1">
      <Slider label={label} value={v} min={THRESHOLD.min} max={THRESHOLD.max} step={0.05} show={fmtVolt(v)} color={DIG_COLOR}
        onChange={(x) => patchTekDig({ thr: scope.dig.thr.map((y, j) => (j === group ? x : y)) as [number, number] })} />
      <p className="text-xs text-muted">{t('The threshold of D{a}–D{b}: the scope has one a group.', { a, b: a + 7 })}</p>
    </div>
  );
}

// What counts as high on each channel and group of lines used.
function Thresholds({ scope, of }: { scope: TekScope; of: number[] }) {
  const chans = scope.ch.map((_, k) => k).filter((k) => of.includes(k)), groups = [0, 1].filter((g) => of.some((i) => isDigSrc(i) && thrGroup(i - DIG_SRC) === g));
  return <>
    {chans.map((k) => <ChannelLevel key={k} scope={scope} ch={k} label={t('{ch} level', { ch: srcName(k) })} />)}
    {groups.map((g) => <GroupLevel key={g} scope={scope} group={g} label={t('{ch} level', { ch: `D${8 * g}–D${8 * g + 7}` })} />)}
  </>;
}
