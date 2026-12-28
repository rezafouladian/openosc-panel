// The editor of a generator's arbitrary waveform (../wave.ts), one code for the VirtualBench and the Tektronix: a new one
// from a preset, a scope trace, a CSV or a decoder test pattern, drawn on with the pointer, then uploaded.
import { Download, FileUp, Info, Pencil, RefreshCw, Upload } from 'lucide-react';
import { useRef, useState, type PointerEvent } from 'react';
import { download } from '../download';
import { fmtHz, fmtVolt } from '../format';
import type { Frame } from '../frame';
import { t } from '../i18n';
import type { Pattern } from '../arbPatterns';
import { Btn, Panel, Refusal, Row, Seg, SiField, Toggle } from '../ui';
import { ARB_PRESETS, fullScale, parseWave, patternWave, presetWave, sentLevels, stroke, traceWave, WAVE_MIN, waveCsv, wavePath, type ArbFrom, type WaveEdit } from '../wave';
import { PatternFields } from './PatternFields';

const W = 800, H = 200, EDGE = 6; // EDGE: room for the line at the ends
const HINT = 'flex gap-1.5 text-[11px] text-muted';

// What a panel gives the editor: its state, the traces a waveform can come from, one made of a trace, what its
// generator takes (max points, maxRate a second, step of its frequency), and its words. hint: about the points at a
// frequency, the page's when none goes with them; pattern: who reads one. onRead: reads the instrument's waveform again (none: nothing else changes it).
export type ArbDev = {
  get: () => WaveEdit; set: (p: Partial<WaveEdit>) => void; max: number; maxRate: number; step: number;
  traces: () => { id: string; label: string; frame: Frame }[]; ofTrace: (f: Frame, n: number) => ReturnType<typeof traceWave>;
  onUpload: () => void; onRead?: () => void; hint: (points: number, freq?: number) => string | null;
  words: { pattern: string; on: string; upload: string; read?: string }; file: string;
};

// The choices and the waveform they make, pending. Returns why there is none.
function build(d: ArbDev, p: Partial<Pick<WaveEdit, 'from' | 'preset' | 'trace' | 'count' | 'pattern'>>): string | null {
  const a = { ...d.get(), ...p };
  if (a.from === 'preset') { d.set({ ...p, pending: presetWave(a.preset, a.count), match: null }); return null; }
  if (a.from === 'csv') { d.set(p); return null; }
  if (a.from === 'pattern') {
    const r = patternWave(a.pattern, d), bad = 'error' in r;
    d.set({ ...p, pending: bad ? null : r.points, match: bad ? null : { freq: r.freq, own: true } }); // Upload never sends what the fields don't say
    return bad ? t('{problem}.', { problem: r.error }) : null;
  }
  const src = d.traces(), tr = src.find((x) => x.id === a.trace) ?? src[0], w = tr && d.ofTrace(tr.frame, a.count);
  d.set({ ...p, ...(tr ? { trace: tr.id } : {}), ...(w ? { pending: w.points, match: w.match } : {}) });
  return tr && !w ? t('That trace is flat on screen: nothing to scale.') : null;
}

export function ArbEditor({ a, dev }: { a: WaveEdit; dev: ArbDev }) {
  const [note, setNote] = useState<string | null>(null);
  const make = (p: Parameters<typeof build>[1]) => setNote(build(dev, p));
  const n = (a.pending ?? a.loaded)?.length ?? 0, hint = n ? dev.hint(n, sentLevels(a).freq) : null;
  return (
    <Panel title={t('Arbitrary waveform')} right={<span className="font-mono text-[11px] text-muted">{status(a, dev)}</span>}>
      <div className="space-y-3">
        <DrawPlot a={a} dev={dev} />
        <Seg size="xs" value={a.from} onChange={(from: ArbFrom) => make({ from })} options={[{ id: 'preset', label: t('Preset') }, { id: 'trace', label: t('Scope trace') }, { id: 'csv', label: t('CSV file') }, { id: 'pattern', label: t('Decoder test') }]} />
        <Source a={a} dev={dev} make={make} setNote={setNote} />
        {(a.from === 'preset' || a.from === 'trace') && <Points count={a.count} max={dev.max} onCount={(count) => make({ count })} setNote={setNote} />}
        <Refusal text={note} />
        {hint && <p className={HINT}><Info size={13} className="shrink-0" /> {hint}</p>}
        <Actions a={a} dev={dev} setNote={setNote} />
      </div>
    </Panel>
  );
}

const status = (a: WaveEdit, dev: ArbDev) => (a.pending ? t('{n} points, not uploaded', { n: a.pending.length }) : a.loaded ? `${dev.words.on}, ${t('{n} points', { n: a.loaded.length })}` : t('reading…'));

function Source({ a, dev, make, setNote }: { a: WaveEdit; dev: ArbDev; make: (p: { preset?: string; trace?: string; pattern?: Pattern }) => void; setNote: (n: string | null) => void }) {
  if (a.from === 'csv') return <CsvFile dev={dev} setNote={setNote} />;
  if (a.from === 'pattern') {
    return (
      <>
        <PatternFields p={a.pattern} onChange={(c) => make({ pattern: { ...a.pattern, ...c } })} />
        <p className="text-[11px] text-muted">{dev.words.pattern}</p>
        {a.match?.own && <p className={HINT}><Info size={13} className="shrink-0" /> {t('Upload sets the frequency to {f}, so the bits have their own speed. The levels stay as they are: 3.3 Vpp with an offset of 1.65 V is 3.3 V logic.', { f: fmtHz(a.match.freq ?? 0) })}</p>}
      </>
    );
  }
  if (a.from === 'preset') {
    const p = ARB_PRESETS.find((x) => x.id === a.preset);
    return (
      <>
        <div className="flex flex-wrap gap-1.5">{ARB_PRESETS.map((x) => <Btn key={x.id} active={!!a.pending && x.id === a.preset} onClick={() => make({ preset: x.id })}>{t(x.label)}</Btn>)}</div>
        {p?.filled && <p className={HINT}><Info size={13} className="shrink-0" /> {t('A filled picture: every other point is its lower edge. Show about one period on a scope.')}</p>}
      </>
    );
  }
  const src = dev.traces();
  if (!src.length) return <p className="text-[11px] text-muted">{t('No trace yet: capture one on the Oscilloscope page, or freeze a reference.')}</p>;
  return (
    <>
      <div><Seg size="xs" value={src.some((x) => x.id === a.trace) ? a.trace : src[0].id} options={src} onChange={(trace) => make({ trace })} /></div>
      <p className={HINT}>{t('The part on the scope page\'s screen becomes one period: zoom to a whole number of periods for a clean repeat.')}</p>
      {a.match && !a.match.own && <Toggle label={t('Match its volts and speed ({amp}pp, {f})', { amp: fmtVolt(a.match.amp ?? 0), f: fmtHz(a.match.freq ?? 0) })} on={a.matching} onChange={(matching) => dev.set({ matching })} />}
    </>
  );
}

function CsvFile({ dev, setNote }: { dev: ArbDev; setNote: (n: string | null) => void }) {
  const file = useRef<HTMLInputElement>(null);
  const load = async (f: File) => {
    const r = parseWave(await f.text(), dev.max);
    setNote('error' in r ? t('{file}: {error}.', { file: f.name, error: r.error }) : null);
    if ('points' in r) dev.set({ pending: r.points, match: null });
  };
  return (
    <div className="flex items-center gap-3">
      <Btn onClick={() => file.current?.click()}><FileUp size={13} /> {t('Load CSV…')}</Btn>
      <span className="text-[11px] text-muted">{t('One value a line, or a time and a value. Within ±1 used as they are, else scaled to fill it.')}</span>
      <input ref={file} type="file" accept=".csv,text/csv,text/plain" hidden onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) void load(f); }} />
    </div>
  );
}

function Points({ count, max, onCount, setNote }: { count: number; max: number; onCount: (n: number) => void; setNote: (n: string | null) => void }) {
  const commit = (text: string) => {
    const n = Number(text.trim());
    if (Number.isInteger(n) && n >= WAVE_MIN && n <= max) onCount(n);
    else setNote(t('A whole number of points from {min} to {max}.', { min: WAVE_MIN, max }));
  };
  return <Row label={t('Points')}><SiField label={t('Points')} value={count} fmt={String} onCommit={commit} className="w-24 rounded border border-border bg-canvas px-2 py-1 text-right font-mono text-xs" /></Row>;
}

function Actions({ a, dev, setNote }: { a: WaveEdit; dev: ArbDev; setNote: (n: string | null) => void }) {
  const shown = a.pending ?? a.loaded;
  const fill = () => {
    const p = shown && fullScale(shown);
    setNote(p ? null : t('A flat waveform: nothing to scale.'));
    if (p) dev.set({ pending: p });
  };
  return (
    <>
      <div className="flex flex-wrap gap-1.5">
        <Btn tone="accent" disabled={!a.pending || a.busy} onClick={dev.onUpload}><Upload size={13} /> {a.busy ? t('Busy…') : t('Upload')}</Btn>
        <Btn disabled={!a.pending || a.busy} onClick={() => dev.set({ pending: null, match: null })}>{t('Discard')}</Btn>
        <Btn disabled={!shown} onClick={fill} title={t('Stretch it to use the whole amplitude')}>{t('Full scale')}</Btn>
        <Btn disabled={!shown} onClick={() => shown && download(`${dev.file}-arb-${Date.now()}.csv`, new Blob([waveCsv(shown)], { type: 'text/csv' }))}><Download size={13} /> CSV</Btn>
        {dev.onRead && <Btn disabled={a.busy} onClick={dev.onRead} title={dev.words.read}><RefreshCw size={13} /> {t('Read')}</Btn>}
      </div>
      <p className="text-[11px] text-muted">{dev.words.upload}</p>
    </>
  );
}

// The waveform, one period: the pending one over the instrument's, dimmed. Dragging draws on the pending one, or a copy of
// the instrument's.
function DrawPlot({ a, dev }: { a: WaveEdit; dev: ArbDev }) {
  const last = useRef<{ x: number; y: number } | null>(null);
  const at = (e: PointerEvent<SVGSVGElement>) => { const r = e.currentTarget.getBoundingClientRect(); return { x: (e.clientX - r.left) / r.width, y: 1 - (2 * (((e.clientY - r.top) / r.height) * (H + 2 * EDGE) - EDGE)) / H }; };
  const draw = (e: PointerEvent<SVGSVGElement>, from: { x: number; y: number }) => {
    const s = dev.get(), base = s.pending ?? s.loaded ?? new Float32Array(s.count), to = at(e);
    last.current = to;
    dev.set({ pending: stroke(base, from, to) });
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
