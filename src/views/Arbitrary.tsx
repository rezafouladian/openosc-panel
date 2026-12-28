import { clsx } from 'clsx';
import { FileUp, Info, Power, Upload } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { CODE_MAX, fromTrace, parseArbCsv, pointsError, PRESETS, presetTable, rateError, type ArbLimits } from '../arb';
import { GEN_PROGRAM_LABEL, genLabel, HALVED_NOTE, PROGRAM_ARB_NOTE } from '../device';
import { IR_LABEL, IR_MAX, patternNote, patternTable, UART_BAUDS, type Pattern } from '../arbPatterns';
import { arbLimits, arbNote, genHalved, irFormats, useDevice } from './screens';
import { clamp, fmtHz, parseHz } from '../format';
import * as io from '../io';
import { useDev, type State } from '../store';
import { Btn, Panel, Row, Seg, Select, SiField, Slider, SIDE, SPLIT } from '../ui';
import { N_, t } from '../i18n';

type Arb = State['arb'];
type From = Arb['from'];
const SOURCE_TEXT = () => ({ NONE: t('No table loaded'), FILE: t('CSV loaded on the meter'), REM: t('Uploaded') }) as const;
// Scope traces a table can come from: the references, or the last record fetched before leaving the Scope.
const TRACES = [
  { id: 'r0', label: 'REF1', frame: () => io.scopeData.refs[0] },
  { id: 'r1', label: 'REF2', frame: () => io.scopeData.refs[1] },
  { id: 'c0', label: N_('Last CH1'), frame: () => io.scopeData.frames.find((f) => f.ch === 0) },
  { id: 'c1', label: N_('Last CH2'), frame: () => io.scopeData.frames.find((f) => f.ch === 1) },
];
const fmtRate = (sps: number) => fmtHz(sps).replace(/Hz$/, 'S/s');
const parseRate = (text: string) => parseHz(text.replace(/s\/s|sps/i, ''));
const setArb = (p: Partial<Arb>) => useDev.setState((s) => ({ arb: { ...s.arb, ...p } }));
const NUM = 'w-20 rounded border border-border bg-canvas px-2 py-1 text-right font-mono text-xs';
const FIELD = 'w-32 rounded border border-border bg-canvas px-2 py-1 text-right font-mono text-xs disabled:opacity-40';
const Note = ({ text }: { text: string | null }) => text && <p className="flex items-center gap-1.5 text-xs text-amber"><Info size={13} /> {text}</p>;

export function Arbitrary() {
  const arb = useDev((s) => s.arb);
  const lim = arbLimits(useDevice())!; // the workspace opens only where AWG exists (workspaceOff)
  useEffect(() => { void io.readArb(); }, []);
  return (
    <div className={`${SPLIT} @[77rem]/main:grid-cols-[1fr_320px]`}>
      <div className="min-w-0 space-y-4">
        <NewTable arb={arb} lim={lim} />
        <Preview arb={arb} />
      </div>
      <aside className={`space-y-4 ${SIDE}`}>
        <MeterPanel arb={arb} />
        <RatePanel lim={lim} points={arb.pendingRate ? arb.pending!.length : arb.points || arb.pending?.length || 0} pendingRate={arb.pendingRate} />
        <OutputPanel loaded={arb.points > 0} />
      </aside>
    </div>
  );
}

type Build = { from: From; preset: string; trace: string; count: number; low: number; high: number; pattern: Pattern };
// The choices and, from a preset, a trace or a pattern, the pending table (a CSV is taken as it is). Only a
// pattern brings its own rate. Returns why there is no table; a refused pattern leaves none (Upload can't send
// a table the fields no longer describe).
function built(o: Build, lim: ArbLimits): string | null {
  if (o.from === 'csv') { setArb(o); return null; }
  if (o.from === 'pattern') {
    const r = patternTable(o.pattern, lim, o.low, o.high);
    if ('error' in r) { setArb({ ...o, pending: null, pendingRate: null }); return t('{problem}.', { problem: r.error }); }
    setArb({ ...o, pending: r.codes, pendingRate: r.rate });
    return null;
  }
  const fr = TRACES.find((tr) => tr.id === o.trace)?.frame();
  const codes = o.from === 'preset' ? presetTable(o.preset, o.count, o.low, o.high) : fr ? fromTrace(fr.volts, o.count, o.low, o.high) : null;
  setArb({ ...o, pending: codes, pendingRate: null });
  return codes || o.from === 'preset' ? null : t('That trace is flat: nothing to scale.');
}

function NewTable({ arb, lim }: { arb: Arb; lim: ArbLimits }) {
  const { from, preset, trace, pattern } = arb;
  const [note, setNote] = useState<string | null>(null);
  const file = useRef<HTMLInputElement>(null);
  const count = clamp(arb.count, lim.minPts, lim.maxPts);
  const traces = TRACES.filter((tr) => tr.frame()).map((tr) => ({ ...tr, label: t(tr.label) }));
  const build = (p: Partial<Build>) => setNote(built({ from, preset, trace, count, low: arb.low, high: arb.high, pattern, ...p }, lim));
  // On a meter with no table, the highlighted preset is what Upload sends. A table already there (uploaded, or a
  // CSV loaded on the meter) or one pending stays as it is: opening the workspace never replaces it.
  useEffect(() => { const a = useDev.getState().arb; if (!a.pending && !a.loaded && !a.points) build({}); }, []);
  const loadCsv = async (f: File) => {
    const r = parseArbCsv(await f.text(), lim);
    setNote('error' in r ? t('{file}: {error}.', { file: f.name, error: r.error }) : null);
    if ('codes' in r) setArb({ pending: r.codes, pendingRate: null });
  };
  const commitCount = (text: string) => {
    const n = Number(text.trim());
    const bad = Number.isInteger(n) ? pointsError(n, lim) : t('"{text}" is not a whole number of points', { text: text.trim() });
    if (bad) setNote(t('{problem}.', { problem: bad }));
    else build({ count: n });
  };
  return (
    <Panel title={t('New table')}>
      <div className="space-y-3">
        <Seg size="xs" value={from} options={[{ id: 'preset', label: t('Preset') }, { id: 'csv', label: t('CSV file') }, { id: 'trace', label: t('Scope trace') }, { id: 'pattern', label: t('Decoder test') }]} onChange={(f) => build({ from: f })} />
        {from === 'csv' && (
          <div className="flex items-center gap-3">
            <Btn onClick={() => file.current?.click()}><FileUp size={13} /> {t('Load CSV…')}</Btn>
            <span className="text-[11px] text-muted">{t("The meter's format: one code 0–{max} a line, codes used as they are.", { max: CODE_MAX })}</span>
            <input ref={file} type="file" accept=".csv,text/csv,text/plain" hidden onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) void loadCsv(f); }} />
          </div>
        )}
        {from === 'preset' && (
          <div className="flex flex-wrap gap-1.5">
            {PRESETS.map((p) => <Btn key={p.id} active={p.id === preset} onClick={() => build({ preset: p.id })}>{t(p.label)}</Btn>)}
          </div>
        )}
        {from === 'preset' && <PresetNotes preset={preset} maxPts={lim.maxPts} />}
        {from === 'trace' && (traces.length ? (
          <Seg size="xs" value={traces.some((tr) => tr.id === trace) ? trace : traces[0].id} options={traces} onChange={(tr) => build({ trace: tr })} />
        ) : (
          <p className="text-[11px] text-muted">{t('No trace yet: freeze a reference or capture a record on the Scope first.')}</p>
        ))}
        {from === 'pattern' && <PatternFields p={pattern} onChange={(c) => build({ pattern: { ...pattern, ...c } })} />}
        {from !== 'csv' && (
          <>
            {from !== 'pattern' && (
              <Row label={t('Points')}>
                <SiField label={t('Points')} value={count} fmt={String} onCommit={commitCount} className={NUM} />
              </Row>
            )}
            <Slider label={t('Low code')} value={arb.low} min={0} max={CODE_MAX} step={1} show={arb.low} reset={null} onChange={(c) => build({ low: Math.min(c, arb.high - 1) })} />
            <Slider label={t('High code')} value={arb.high} min={0} max={CODE_MAX} step={1} show={arb.high} reset={null} onChange={(c) => build({ high: Math.max(c, arb.low + 1) })} />
          </>
        )}
        <Note text={note} />
      </div>
    </Panel>
  );
}

function PresetNotes({ preset, maxPts }: { preset: string; maxPts: number }) {
  const p = PRESETS.find((x) => x.id === preset);
  return (
    <>
      {p?.fine && <p className="flex gap-1.5 text-[11px] text-muted"><Info size={13} className="shrink-0" /> {t('Several cycles a period: use 200 points or more.')}</p>}
      {p?.filled && (
        <p className="flex gap-1.5 text-[11px] text-muted">
          <Info size={13} className="shrink-0" />
          {t("A filled picture: the output swings top to bottom on every point. Use {points} points and about 100 kS/s (faster, the output can't follow and only the outline's middle shows), then about one period on the scope (2 ms/div).", { points: maxPts })}
        </p>
      )}
    </>
  );
}

const hex = (v: number) => `0x${v.toString(16).toUpperCase().padStart(2, '0')}`;
function PatternFields({ p, onChange }: { p: Pattern; onChange: (c: Partial<Pattern>) => void }) {
  const formats = irFormats(useDevice());
  const code = (key: 'addr' | 'cmd', label: string) => (
    <Row label={`${label}, 0–${IR_MAX[p.ir][key]}`}>
      <SiField label={label} value={p[key]} fmt={hex} onCommit={(text) => { const v = Number(text); if (Number.isInteger(v)) onChange({ [key]: clamp(v, 0, IR_MAX[p.ir][key]) }); }} className={NUM} />
    </Row>
  );
  return (
    <div className="space-y-2">
      <Seg size="xs" value={p.kind} options={[{ id: 'uart', label: 'UART' }, { id: 'sbus', label: 'SBUS' }, { id: 'ir', label: 'IR' }]} onChange={(kind) => onChange({ kind })} />
      {p.kind === 'uart' && (
        <>
          <Row label={t('Text (\\xNN for any byte)')}>
            <input aria-label={t('Text')} value={p.text} onChange={(e) => onChange({ text: e.target.value })} className="w-48 rounded border border-border bg-canvas px-2 py-1 font-mono text-xs" />
          </Row>
          <Row label={t('Baud')}><Select label={t('Baud')} value={p.baud} options={UART_BAUDS.map((b) => ({ id: b, label: String(b) }))} onChange={(baud) => onChange({ baud })} /></Row>
          <Row label={t('Parity')}><Seg size="xs" value={p.par} options={[{ id: 'NONE', label: t('None') }, { id: 'EVEN', label: t('Even') }, { id: 'ODD', label: t('Odd') }]} onChange={(par) => onChange({ par })} /></Row>
          <Row label={t('Stop bits')}><Seg size="xs" value={p.stop} options={[{ id: 1, label: '1' }, { id: 2, label: '2' }]} onChange={(stop) => onChange({ stop })} /></Row>
          <Row label={t('Line')}><Seg size="xs" value={p.idleLow ? 'low' : 'high'} options={[{ id: 'high', label: t('Idle high') }, { id: 'low', label: t('Idle low') }]} onChange={(v) => onChange({ idleLow: v === 'low' })} /></Row>
        </>
      )}
      {p.kind === 'ir' && (
        <>
          <Row label={t('Format')}><Seg size="xs" value={p.ir} options={formats.map((f) => ({ id: f, label: IR_LABEL[f] }))} onChange={(ir) => onChange({ ir, addr: Math.min(p.addr, IR_MAX[ir].addr), cmd: Math.min(p.cmd, IR_MAX[ir].cmd) })} /></Row>
          {code('addr', t('Address'))}
          {code('cmd', t('Command'))}
        </>
      )}
      <p className="flex gap-1.5 text-[11px] text-muted"><Info size={13} className="shrink-0" /> {patternNote(p)}</p>
    </div>
  );
}

function MeterPanel({ arb }: { arb: Arb }) {
  const [busy, setBusy] = useState(false);
  const upload = async (codes: Uint16Array) => {
    setBusy(true);
    const err = await io.uploadArb(codes, arb.pendingRate ?? undefined);
    setBusy(false);
    if (!err) setArb({ pending: null, pendingRate: null });
  };
  return (
    <Panel title={t('On the meter')}>
      <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-xs">
        <dt className="text-muted">{t('Table')}</dt><dd>{SOURCE_TEXT()[arb.source]}</dd>
        <dt className="text-muted">{t('Points')}</dt><dd className="font-mono">{arb.points || '—'}</dd>
      </dl>
      <Btn tone="accent" className="mt-3 w-full" disabled={!arb.pending || busy} onClick={() => arb.pending && void upload(arb.pending)}>
        <Upload size={13} /> {busy ? t('Uploading…') : arb.pending ? t('Upload {n} points', { n: arb.pending.length }) : t('Build a table to upload')}
      </Btn>
      <p className="mt-2 text-[11px] text-muted">{t('Upload turns the output off and selects AWG. The meter keeps the table until it restarts.')}</p>
    </Panel>
  );
}

// `points`: the table the rate applies to, the one playing, else the one about to be uploaded.
// A pending pattern shows its own rate, sent with its upload: no entry until then.
function RatePanel({ lim, points, pendingRate }: { lim: ArbLimits; points: number; pendingRate: number | null }) {
  const meterRate = useDev((s) => s.gen.arbRate), rate = pendingRate ?? meterRate, held = pendingRate !== null;
  const [note, setNote] = useState<string | null>(null);
  const setRate = (sps: number | null, typed: string) => {
    const bad = sps === null ? t('"{text}" is not a number: try 48k or 1.5M', { text: typed.trim() }) : rateError(sps, lim);
    setNote(bad && t('{problem}.', { problem: bad }));
    if (!bad) useDev.getState().patch('gen', { arbRate: sps! });
  };
  const commitFreq = (text: string) => { const f = parseHz(text); setRate(f === null ? null : Math.round(f * points), text); };
  return (
    <Panel title={t('Rate')}>
      <div className="space-y-2">
        <Row label={t('Sample rate')}>
          <SiField label={t('Sample rate')} value={rate} fmt={fmtRate} disabled={held} onCommit={(text) => setRate(parseRate(text), text)} className={FIELD} />
        </Row>
        <Row label={t('Frequency')}>
          <SiField label={t('Frequency')} value={points ? rate / points : 0} fmt={(f) => (points ? fmtHz(f) : '—')} disabled={!points || held} onCommit={commitFreq} className={FIELD} />
        </Row>
        {held && <p className="text-[11px] text-muted">{t("The pattern's own rate: Upload sends it.")}</p>}
        <p className="text-[11px] text-muted">{t("Frequency = rate ÷ points, up to {max}. The meter's screen shows the rate its timer applies.", { max: fmtRate(lim.maxRate) })}</p>
        <Note text={note} />
      </div>
    </Panel>
  );
}

// Switching on here selects AWG first (genDiff sends SOUR:FUNC before OUTP).
function OutputPanel({ loaded }: { loaded: boolean }) {
  const g = useDev((s) => s.gen), dev = useDevice(), note = arbNote(dev);
  const playing = g.shape === 'ARB' && g.out;
  const label = playing ? t('ON') : g.out ? t('ON ({shape})', { shape: genLabel(g.shape) }) : t('OFF');
  return (
    <Panel title={t('Output')}>
      <button
        onClick={() => useDev.getState().patch('gen', g.out ? { out: false } : { shape: 'ARB', out: true })}
        disabled={!loaded && !g.out}
        title={!loaded && !g.out ? t('Upload a table first') : undefined}
        className={clsx(
          'flex w-full items-center justify-center gap-2 rounded-lg border py-4 text-base font-bold transition-all disabled:opacity-40',
          playing ? 'border-success bg-success/15 text-success' : 'border-border bg-canvas text-muted hover:text-fg',
        )}
      >
        <Power size={18} /> {label}
      </button>
      {playing && genHalved(dev, g) && <p className="mt-2 flex gap-1.5 text-[11px] text-amber"><Info size={13} className="shrink-0" /> {t(HALVED_NOTE)}</p>}
      {g.program !== 'CONT' && <p className="mt-2 flex gap-1.5 text-[11px] text-amber"><Info size={13} className="shrink-0" /> {t(PROGRAM_ARB_NOTE, { program: t(GEN_PROGRAM_LABEL[g.program]) })}</p>}
      {note && <p className="mt-2 text-[11px] text-muted">{note}</p>}
    </Panel>
  );
}

// One period, each code held until the next (the DAC's steps). The pending table solid, the meter's dimmed.
function Preview({ arb }: { arb: Arb }) {
  const steps = (codes: Uint16Array) => {
    const w = 800 / codes.length, y = (c: number) => (170 - (c / CODE_MAX) * 160).toFixed(1);
    return Array.from(codes, (c, i) => `${i ? 'L' : 'M'}${(i * w).toFixed(1)},${y(c)}H${((i + 1) * w).toFixed(1)}`).join('');
  };
  const label = arb.pending ? t('pending, {n} points (not uploaded)', { n: arb.pending.length }) : arb.loaded ? t('on the meter, {n} points', { n: arb.loaded.length }) : t('no table');
  return (
    <Panel title={t('Preview')} right={<span className="font-mono text-[11px] text-muted">{label}</span>}>
      <svg viewBox="0 0 800 180" className="h-44 w-full" preserveAspectRatio="none">
        {[0, 1, 2, 3].map((i) => <line key={i} x1={i * 200} x2={i * 200} y1="0" y2="180" className="stroke-chart-grid" strokeDasharray="3 5" />)}
        {arb.loaded && <path d={steps(arb.loaded)} fill="none" className="stroke-muted" strokeOpacity={arb.pending ? 0.4 : 1} strokeWidth="2" vectorEffect="non-scaling-stroke" />}
        {arb.pending && <path d={steps(arb.pending)} fill="none" className="stroke-accent" strokeWidth="2.5" vectorEffect="non-scaling-stroke" />}
      </svg>
    </Panel>
  );
}
