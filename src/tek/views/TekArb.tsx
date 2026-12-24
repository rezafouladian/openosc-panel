// The Tektronix Generator page's arbitrary waveform (arb.ts, io/arb.ts), with the function Arbitrary: a new one from a
// preset, a scope trace or a CSV, drawn on with the pointer, uploaded to the scope's edit memory; and its four slots.
import { Download, FileUp, Info, Pencil, RefreshCw, Upload } from 'lucide-react';
import { useEffect, useRef, useState, type PointerEvent } from 'react';
import { useShallow } from 'zustand/react/shallow';
import { download } from '../../download';
import { fmtHz, fmtVolt } from '../../format';
import type { Frame } from '../../frame';
import { t } from '../../i18n';
import { Btn, Panel, Refusal, Row, Seg, SiField, Toggle } from '../../ui';
import { ARB_MAX, ARB_MIN, ARB_PRESETS, ARB_RATE, fullScale, parseWave, presetWave, stroke, traceWave, waveCsv, wavePath, type ArbFrom, type TekArb } from '../arb';
import * as tek from '../io';
import { viewWindow } from '../model';
import { useTek } from '../store';

const W = 800, H = 200, EDGE = 6; // EDGE: room for the line at the ends
const HINT = 'flex gap-1.5 text-[11px] text-muted';
// The traces a waveform can come from: each channel's last capture, the references.
const traces = () => [
  ...tek.scopeData.traces.map(({ ch, frame }) => ({ id: `c${ch}`, label: `CH${ch + 1}`, frame })),
  ...tek.scopeData.refs.flatMap((frame, i) => (frame ? [{ id: `r${i}`, label: `R${i + 1}`, frame }] : [])),
];

// The choices and the waveform they make, pending. Returns why there is none.
function build(p: Partial<Pick<TekArb, 'from' | 'preset' | 'trace' | 'count'>>): string | null {
  const a = { ...useTek.getState().arb, ...p };
  if (a.from === 'preset') { tek.setArb({ ...p, pending: presetWave(a.preset, a.count), match: null }); return null; }
  if (a.from === 'csv') { tek.setArb(p); return null; }
  const src = traces(), tr = src.find((x) => x.id === a.trace) ?? src[0], w = tr && fromFrame(tr.frame, a.count);
  tek.setArb({ ...p, ...(tr ? { trace: tr.id } : {}), ...(w ? { pending: w.points, match: w.match } : {}) });
  return tr && !w ? t('That trace is flat on screen: nothing to scale.') : null;
}
const fromFrame = (f: Frame, n: number) => { const s = useTek.getState(); return traceWave(f, viewWindow(s.scope, tek.scopeData.record), n, s.afg.load); };

export function ArbEditor() {
  const a = useTek((s) => s.arb), freq = useTek((s) => s.afg.freq);
  const [note, setNote] = useState<string | null>(null);
  // The scope's own waveform first: opening the page replaces nothing.
  useEffect(() => { if (!useTek.getState().arb.loaded) void tek.loadArb(); }, []);
  const make = (p: Parameters<typeof build>[0]) => setNote(build(p));
  const n = (a.pending ?? a.loaded)?.length ?? 0;
  return (
    <Panel title={t('Arbitrary waveform')} right={<span className="font-mono text-[11px] text-muted">{status(a)}</span>}>
      <div className="space-y-3">
        <DrawPlot a={a} />
        <Seg size="xs" value={a.from} onChange={(from: ArbFrom) => make({ from })} options={[{ id: 'preset', label: t('Preset') }, { id: 'trace', label: t('Scope trace') }, { id: 'csv', label: t('CSV file') }]} />
        <Source a={a} make={make} setNote={setNote} />
        {a.from !== 'csv' && <Points count={a.count} onCount={(count) => make({ count })} setNote={setNote} />}
        <Refusal text={note} />
        {n * freq > ARB_RATE && <p className={HINT}><Info size={13} className="shrink-0" /> {t('Above {f} the generator leaves points out: it plays {rate} a second.', { f: fmtHz(ARB_RATE / n), rate: fmtHz(ARB_RATE).replace('Hz', 'S') })}</p>}
        <Actions a={a} setNote={setNote} />
      </div>
    </Panel>
  );
}

const status = (a: TekArb) => (a.pending ? t('{n} points, not uploaded', { n: a.pending.length }) : a.loaded ? t('on the scope, {n} points', { n: a.loaded.length }) : t('reading…'));

function Source({ a, make, setNote }: { a: TekArb; make: (p: { preset?: string; trace?: string }) => void; setNote: (n: string | null) => void }) {
  if (a.from === 'csv') return <CsvFile setNote={setNote} />;
  if (a.from === 'preset') {
    const p = ARB_PRESETS.find((x) => x.id === a.preset);
    return (
      <>
        <div className="flex flex-wrap gap-1.5">{ARB_PRESETS.map((x) => <Btn key={x.id} active={!!a.pending && x.id === a.preset} onClick={() => make({ preset: x.id })}>{t(x.label)}</Btn>)}</div>
        {p?.filled && <p className={HINT}><Info size={13} className="shrink-0" /> {t('A filled picture: every other point is its lower edge. Show about one period on a scope.')}</p>}
      </>
    );
  }
  const src = traces();
  if (!src.length) return <p className="text-[11px] text-muted">{t('No trace yet: capture one on the Oscilloscope page, or freeze a reference.')}</p>;
  return (
    <>
      <div><Seg size="xs" value={src.some((x) => x.id === a.trace) ? a.trace : src[0].id} options={src} onChange={(trace) => make({ trace })} /></div>
      <p className={HINT}>{t('The part on the scope page\'s screen becomes one period: zoom to a whole number of periods for a clean repeat.')}</p>
      {a.match && <Toggle label={t('Match its volts and speed ({amp}pp, {f})', { amp: fmtVolt(a.match.amp ?? 0), f: fmtHz(a.match.freq ?? 0) })} on={a.matching} onChange={(matching) => tek.setArb({ matching })} />}
    </>
  );
}

function CsvFile({ setNote }: { setNote: (n: string | null) => void }) {
  const file = useRef<HTMLInputElement>(null);
  const load = async (f: File) => {
    const r = parseWave(await f.text());
    setNote('error' in r ? t('{file}: {error}.', { file: f.name, error: r.error }) : null);
    if ('points' in r) tek.setArb({ pending: r.points, match: null });
  };
  return (
    <div className="flex items-center gap-3">
      <Btn onClick={() => file.current?.click()}><FileUp size={13} /> {t('Load CSV…')}</Btn>
      <span className="text-[11px] text-muted">{t('One value a line, or a time and a value. Within ±1 used as they are, else scaled to fill it.')}</span>
      <input ref={file} type="file" accept=".csv,text/csv,text/plain" hidden onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) void load(f); }} />
    </div>
  );
}

function Points({ count, onCount, setNote }: { count: number; onCount: (n: number) => void; setNote: (n: string | null) => void }) {
  const commit = (text: string) => {
    const n = Number(text.trim());
    if (Number.isInteger(n) && n >= ARB_MIN && n <= ARB_MAX) onCount(n);
    else setNote(t('A whole number of points from {min} to {max}.', { min: ARB_MIN, max: ARB_MAX }));
  };
  return <Row label={t('Points')}><SiField label={t('Points')} value={count} fmt={String} onCommit={commit} className="w-24 rounded border border-border bg-canvas px-2 py-1 text-right font-mono text-xs" /></Row>;
}

function Actions({ a, setNote }: { a: TekArb; setNote: (n: string | null) => void }) {
  const shown = a.pending ?? a.loaded;
  const fill = () => {
    const p = shown && fullScale(shown);
    setNote(p ? null : t('A flat waveform: nothing to scale.'));
    if (p) tek.setArb({ pending: p });
  };
  return (
    <>
      <div className="flex flex-wrap gap-1.5">
        <Btn tone="accent" disabled={!a.pending || a.busy} onClick={() => void tek.uploadArb()}><Upload size={13} /> {a.busy ? t('Busy…') : t('Upload')}</Btn>
        <Btn disabled={!a.pending || a.busy} onClick={() => tek.setArb({ pending: null, match: null })}>{t('Discard')}</Btn>
        <Btn disabled={!shown} onClick={fill} title={t('Stretch it to use the whole amplitude')}>{t('Full scale')}</Btn>
        <Btn disabled={!shown} onClick={() => shown && download(`tektronix-arb-${Date.now()}.csv`, new Blob([waveCsv(shown)], { type: 'text/csv' }))}><Download size={13} /> CSV</Btn>
        <Btn disabled={a.busy} onClick={() => void tek.loadArb()} title={t('Read the scope\'s waveform again, after a change made there')}><RefreshCw size={13} /> {t('Read')}</Btn>
      </div>
      <p className="text-[11px] text-muted">{t('Upload replaces the waveform in the scope\'s edit memory, which it keeps when switched off. If the output is on, it plays at once.')}</p>
    </>
  );
}

// The waveform, one period: the pending one over the scope's, dimmed. Dragging draws on the pending one, or a copy of
// the scope's.
function DrawPlot({ a }: { a: TekArb }) {
  const last = useRef<{ x: number; y: number } | null>(null);
  const at = (e: PointerEvent<SVGSVGElement>) => { const r = e.currentTarget.getBoundingClientRect(); return { x: (e.clientX - r.left) / r.width, y: 1 - (2 * (((e.clientY - r.top) / r.height) * (H + 2 * EDGE) - EDGE)) / H }; };
  const draw = (e: PointerEvent<SVGSVGElement>, from: { x: number; y: number }) => {
    const s = useTek.getState().arb, base = s.pending ?? s.loaded ?? new Float32Array(s.count), to = at(e);
    last.current = to;
    tek.setArb({ pending: stroke(base, from, to) });
  };
  return (
    <div>
      <svg viewBox={`0 ${-EDGE} ${W} ${H + 2 * EDGE}`} preserveAspectRatio="none" className="h-48 w-full cursor-crosshair touch-none rounded-md border border-border bg-plot" role="img" aria-label={t('One period of the waveform: drag to draw')}
        onPointerDown={(e) => { if (e.button) return; e.currentTarget.setPointerCapture(e.pointerId); draw(e, at(e)); }}
        onPointerMove={(e) => { if (last.current) draw(e, last.current); }}
        onPointerUp={() => { last.current = null; }} onPointerCancel={() => { last.current = null; }}>
        {[1, 2, 3].map((i) => <line key={i} x1={(i * W) / 4} x2={(i * W) / 4} y1={-EDGE} y2={H + EDGE} className="stroke-chart-grid" strokeDasharray="3 5" />)}
        <line x1="0" x2={W} y1={H / 2} y2={H / 2} className="stroke-chart-grid" />
        {a.loaded && <path d={wavePath(a.loaded, W, H)} fill="none" className="stroke-muted" strokeOpacity={a.pending ? 0.4 : 1} strokeWidth="1.5" vectorEffect="non-scaling-stroke" />}
        {a.pending && <path d={wavePath(a.pending, W, H)} fill="none" className="stroke-accent" strokeWidth="2" vectorEffect="non-scaling-stroke" />}
      </svg>
      <p className="mt-1 flex items-center gap-1.5 text-[11px] text-muted"><Pencil size={12} /> {t('Drag on the plot to draw. Top and bottom are the amplitude\'s ends.')}</p>
    </div>
  );
}

export function ArbSlots() {
  const { slots, busy, pending } = useTek(useShallow((s) => ({ slots: s.arb.slots, busy: s.arb.busy, pending: !!s.arb.pending })));
  const [name, setName] = useState(''), [sure, setSure] = useState<number | null>(null);
  const save = (k: number, taken: boolean) => {
    if (taken && sure !== k) return setSure(k);
    setSure(null);
    void tek.saveSlot(k, name.trim() || `Arb ${k}`);
  };
  return (
    <Panel title={t('Slots on the scope')}>
      <div className="space-y-2">
        <Row label={t('Name to save as')}>
          <input aria-label={t('Name to save as')} value={name} maxLength={24} placeholder="Arb" onChange={(e) => setName(e.target.value)} className="w-32 rounded border border-border bg-canvas px-2 py-1 text-xs" />
        </Row>
        {(slots ?? []).map((s, i) => {
          const k = i + 1, taken = !!s.saved;
          return (
            <div key={k} className="flex items-center gap-1.5 text-xs">
              <span className="min-w-0 flex-1 truncate" title={s.saved}>{k}. {taken ? s.label || t('Unnamed') : <span className="text-muted">{t('Empty')}</span>}</span>
              <Btn disabled={!taken || busy} onClick={() => void tek.recallSlot(k)} title={t('Into the edit memory, and play it')}>{t('Recall')}</Btn>
              <Btn disabled={busy || pending} tone={sure === k ? 'danger' : 'neutral'} onClick={() => save(k, taken)}>{sure === k ? t('Replace?') : t('Save')}</Btn>
            </div>
          );
        })}
        <p className="text-[11px] text-muted">{pending ? t('Upload the waveform first: a slot takes what is in the edit memory.') : t('A slot takes what is in the edit memory. The scope keeps it when switched off.')}</p>
      </div>
    </Panel>
  );
}
