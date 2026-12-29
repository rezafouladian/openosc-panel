// The scope's spectrum panel (controls, limits, canvas, markers, help), its row in the
// measurements panel and its part of the PNG export. All of them show the same `model()`.
// The VirtualBench scope (vb/views/VbFft.tsx) shows its own channels through the same parts: fftModel,
// SpectrumBody, FftCells, FftViewControls.
import { memo, useEffect, useLayoutEffect, useMemo, useRef, useSyncExternalStore } from 'react';
import uPlot from 'uplot';
import { LINK_LABEL, type Unit, vdiv } from '../device';
import { ch2Off, useDevice } from './screens';
import { clamp, fmtHz, fmtStable, fmtTime, fmtVolt } from '../format';
import { extent, type Frame } from '../frame';
import { FFT_WINDOWS, fftNotes, fftSpanHz, findPeak, harmonics, MIN_FFT_SAMPLES, peakNear, spectrumOf, THD_FLOOR_PCT, THD_MAX_H, THD_MIN_PP_CODES, type FftNote, type FftWindow, type Spectrum, type Thd } from '../fft';
import * as io from '../io';
import { useDev, type FftScale, type State } from '../store';
import { colors } from '../theme';
import { N_, t } from '../i18n';
import { Columns, M, Seg } from '../ui';
import { axis, bindPair, drawMarks, Plot, type Pair } from '../Plot';

const SNAP_PX = 6; // a placed marker takes the highest point this close to the pointer
const WINDOW_LABEL: Record<FftWindow, string> = { RECT: 'Rect', HANN: 'Hann', HAMM: 'Hamming', BLACK: 'Blackman' };
const SCALES: { id: FftScale; label: string }[] = [{ id: 'DBV', label: 'dBV' }, { id: 'DBU', label: 'dBu' }, { id: 'DBFS', label: 'dBFS' }, { id: 'LIN', label: N_('Linear') }];
const DBU_REF = Math.sqrt(0.6); // 0 dBu: 1 mW into 600 Ω

// Per level scale: a bin's peak volts → the shown value, the plot's range and its gridlines.
// fs: full scale in the channel's unit (±4 div).
type Level = {
  name: string; lines: number; range: (fs: number) => [top: number, bottom: number]; tick: (v: number) => string;
  value: (amp: number, fs: number) => number; text: (v: number) => string; delta: (d: number) => string;
};
const db = (ratio: number) => 20 * Math.log10(ratio + 1e-12);
const dbText = (unit: string, digits = 1) => (v: number) => `${v.toFixed(digits)} ${unit}`;
function linear(unit: Unit, name: string): Level {
  const text = (v: number) => fmtVolt(v, unit);
  return { name, lines: 4, range: (fs) => [fs, 0], tick: text, value: (a) => a, text, delta: text };
}
const LEVEL: Record<FftScale, Level> = {
  DBV: { name: N_('dBV rms'), lines: 5, range: () => [20, -80], tick: dbText('dBV', 0), value: (a) => db(a / Math.SQRT2), text: dbText('dBV'), delta: dbText('dB') },
  DBU: { name: N_('dBu rms'), lines: 5, range: () => [20, -80], tick: dbText('dBu', 0), value: (a) => db(a / Math.SQRT2 / DBU_REF), text: dbText('dBu'), delta: dbText('dB') },
  DBFS: { name: N_('dBFS (0 = ±4 div)'), lines: 5, range: () => [0, -100], tick: dbText('dBFS', 0), value: (a, fs) => db(a / fs), text: dbText('dBFS'), delta: dbText('dB') },
  LIN: linear('V', N_('V peak')),
};
const LIN_AMPS = linear('A', N_('A peak'));
// dBV and dBu name volts: a current channel shows dBFS instead, as on the meter. The saved choice stays.
function levelOf(scale: FftScale, unit: Unit) {
  if (unit === 'V') return LEVEL[scale];
  return scale === 'LIN' ? LIN_AMPS : LEVEL.DBFS;
}

const count = (n: number) => n.toLocaleString('en-US');
const NOTE: Record<FftNote, string> = {
  partial: N_('Analysing the middle {n} % of the screen. For all of it: Analyze → Acquisition → Deep memory → "Longer record" on the device.'),
  partialLink: `Analysing the middle {a} of the {s} on screen (${count(io.WIRELESS_FFT_MAX)} samples over {link} while running; stopped or over USB up to ${count(io.FFT_MAX)}).`,
  clipped: N_('Signal clipped: some peaks are false. Raise volts/div or move the trace.'),
  small: N_('Signal small: weak peaks may be false. Lower volts/div.'),
  few: N_('Too few samples: use a slower timebase.'),
  low: N_('Strongest signal too low to measure: use a slower timebase.'),
  limit: N_('Strongest signal at the frequency limit: use a faster timebase.'),
  periods: N_('≈ Fewer than 5 periods in the analysed part: the level is rough. A slower timebase helps.'),
  rect: N_('≈ Rect window: values are rough. Use Hann for most signals.'),
  beyond: N_('Strongest peak is outside the view: choose Full.'),
  thdSmall: `THD needs a larger trace (${THD_MIN_PP_CODES} ADC codes peak-to-peak, about 3 divisions): lower volts/div.`,
  thdLimit: 'THD: the 2nd harmonic is above the frequency limit. Use a faster timebase.',
};

const HELP: [head: string, text: string][] = [
  ['', N_('One channel, the samples across the screen, about twice a second.')],
  [N_('Highest frequency'), N_('is half the sample rate; anything above shows at a false frequency. A real peak stays put when time/div changes.')],
  [N_('Detail'), N_('is 1 ÷ the time on screen: closer peaks merge.')],
  [N_('Levels'), N_('can differ a few percent between channels; ≈ marks a rough value.')],
  [N_('Weak peaks'), N_('far below the strongest may be the scope\'s own (8-bit ADC).')],
  [N_('Window:'), N_('Hann suits most signals; DC is removed.')],
  ['THD', `is the RMS of harmonics 2–${THD_MAX_H} over the fundamental, fitted to the samples (2 periods are enough). Under ${THD_FLOOR_PCT} % it is the scope's own (8-bit ADC), and so may be a single harmonic under ~0.3 %.`],
];

// Marker frequencies in Hz, NaN until first shown. Replaced, never mutated: a new object = a move.
let marks = { a: NaN, b: NaN };

// The swing once per data frame; the spectrum once per data frame and window, when the panel makes it (`own`).
let cache: { f: Frame; win: FftWindow; sp: Spectrum | null | undefined; swing: number } | null = null;
function analyse(f: Frame, win: FftWindow, own: boolean) {
  if (cache?.f !== f) {
    const { mn, mx } = extent(f.volts);
    cache = { f, win, sp: undefined, swing: mx - mn };
  }
  if (own && (cache.sp === undefined || cache.win !== win)) Object.assign(cache, { win, sp: f.volts.length >= MIN_FFT_SAMPLES ? spectrumOf(f, win) : null });
  return { sp: own ? cache.sp ?? null : null, swing: cache.swing };
}

// Harmonics once per data frame and fundamental (up to ~20 ms on 65 536 samples).
let thdCache: { f: Frame; hz: number; thd: Thd } | null = null;
function thdOf(f: Frame, hz: number) {
  if (thdCache?.f !== f || thdCache.hz !== hz) thdCache = { f, hz, thd: harmonics(f, hz) };
  return thdCache.thd;
}

// A spectrum made elsewhere in place of the panel's (the VirtualBench's device FFT): sp null while it is awaited
// (`wait` says why); samples: those transformed; window: its name (rect: a rectangle, levels rough); coarse: a point
// holds many bins (frequencies rough to a point, no THD); tag: where and at what cost it was made, for the caption.
export type ExtSpectrum = { sp: Spectrum | null; samples: number; window: string; rect: boolean; coarse: boolean; tag: string; wait: string };

// The view's settings, and what it analyses: channel `ch` (0-based), its latest frame, its V (or A)/div and unit.
export type FftView = Pick<State, 'fftWin' | 'fftScale' | 'fftSpan' | 'fftMarkers' | 'fftHarm'>;
type FftInput = FftView & { ch: number; f: Frame | null; vd: number; unit?: Unit; ext?: ExtSpectrum | null };

export function fftModel({ ch, f, vd, unit = 'V', fftWin, fftScale, fftSpan, fftMarkers, fftHarm, ext = null }: FftInput) {
  const own = f ? analyse(f, fftWin, !ext) : { sp: null, swing: 0 }, sp = ext ? ext.sp : own.sp, swing = own.swing;
  const win: FftWindow = ext ? (ext.rect ? 'RECT' : 'HANN') : fftWin; // what the readouts' roughness goes by
  const read = (hz: number) => (sp && fftMarkers ? peakNear(sp, hz, sp.resHz) : null);
  const peak = sp ? findPeak(sp, vd, win) : null;
  if (peak && ext?.coarse) Object.assign(peak, { approxHz: true, approxLevel: true }); // a bucket's largest bin: not refined between bins
  return {
    ch, f, sp, swing, vd, unit, win, ext, level: levelOf(fftScale, unit), markers: fftMarkers, harm: fftHarm,
    spanHz: sp ? fftSpanHz(sp, fftSpan) : NaN, peak,
    thd: f && peak?.withheld === null && !ext?.coarse ? thdOf(f, peak.hz) : null,
    a: read(marks.a), b: read(marks.b),
  };
}
export type FftModel = ReturnType<typeof fftModel>;
type Model = FftModel;

// What the ZOYI panel shows right now: the settings, and the latest data if it is the shown channel's.
function model() {
  const st = useDev.getState(), { fftSrc, scope } = st;
  const ch = scope.ch[fftSrc].on ? fftSrc : ((1 - fftSrc) as 0 | 1); // as io reads: the enabled channel
  return fftModel({ ...st, ch, f: io.scopeData.fft?.ch === ch ? io.scopeData.fft : null, vd: vdiv(scope.ch[ch]), unit: scope.ch[ch].unit });
}

// New data and marker moves arrive outside React: look once a frame, re-render on a change.
// `data`: the frame shown; the marks move outside React too (a drag on the chart).
export const fftMarks = () => marks;
let snap = { data: null as Frame | null, marks };
function snapshot() {
  if (snap.data !== io.scopeData.fft || snap.marks !== marks) snap = { data: io.scopeData.fft, marks };
  return snap;
}
export function everyFrame(changed: () => void) {
  let raf = requestAnimationFrame(function tick() { changed(); raf = requestAnimationFrame(tick); });
  return () => cancelAnimationFrame(raf);
}
function useSpectrum() {
  useSyncExternalStore(everyFrame, snapshot);
  // The settings the model reads, as one value that changes only when one of them does.
  useDev((s) => [s.theme, s.fftSrc, s.fftWin, s.fftScale, s.fftSpan, s.fftMarkers, s.fftHarm,
    ...s.scope.ch.map((c) => `${c.on} ${c.vdivMv} ${c.probe} ${c.unit}`)].join());
  return model();
}


// The notes that apply. link: the ZOYI's link, whose reads may be cut short (partial notes); null analyses
// the whole frame (the VirtualBench's).
export function fftNoteTexts({ f, swing, vd, peak, spanHz, thd, ext }: Model, link: State['via'] | null): string[] {
  if (!f) return [];
  const samples = f.volts.length, screen = (link && f.screen) || samples;
  const ids = fftNotes({ samples, screen, clipped: f.clipped === true, swing, vdiv: vd, peak, spanHz, wireless: link !== null && link !== 'usb' && samples <= io.WIRELESS_FFT_MAX, thd, coarse: ext?.coarse });
  return ids.map((id) => t(NOTE[id]).replace('{n}', String(Math.round((100 * samples) / screen)))
    .replace('{a}', fmtTime(samples * f.xinc)).replace('{s}', fmtTime(screen * f.xinc)).replace('{link}', link ? LINK_LABEL[link] : ''));
}
const notes = (m: Model) => fftNoteTexts(m, useDev.getState().via);

// --- readouts (measurements panel and PNG) --------------------------------------------------

type Cell = { l: string; v: string; hint?: string };
const approx = (rough: boolean, text: string) => (rough ? `≈ ${text}` : text);
const exps = new Map<string, number>(); // sticky SI prefix per readout (fmtStable)
function hzText(key: string, v: number) {
  const r = fmtStable(v, 'Hz', 5, exps.get(key));
  exps.set(key, r.exp);
  return r.text;
}
const WITHHELD = { none: '—', low: 'too low', limit: 'at limit' };

function peakCells({ peak, sp, spanHz, level, vd }: Model): Cell[] {
  const shown = peak?.withheld === null ? peak : null;
  const why = peak?.withheld ? t(WITHHELD[peak.withheld]) : '—';
  const beyond = shown !== null && shown.hz > spanHz;
  return [
    {
      l: beyond ? t('Off view') : t('Peak'), v: shown ? approx(shown.approxHz, hzText('peak', shown.hz)) : why,
      hint: beyond ? t('strongest component, above the displayed span') : t('strongest component above DC'),
    },
    { l: t('Level'), v: shown ? approx(shown.approxLevel, level.text(level.value(shown.amp, 4 * vd))) : why },
    { l: t('Resolution'), v: hzText('res', sp?.resHz ?? NaN), hint: t('1 / the time analysed: closer peaks merge') },
  ];
}

function markerCells({ a, b, win, level, vd }: Model): Cell[] {
  const rough = win === 'RECT';
  const value = (p: Model['a']) => (p ? level.value(p.amp, 4 * vd) : NaN);
  const freq = (key: string, p: Model['a']) => (p ? approx(rough, hzText(key, p.hz)) : '—');
  const lvl = (p: Model['a']) => (p ? approx(rough, level.text(value(p))) : '—');
  const both = a && b;
  return [
    { l: 'A', v: freq('a', a) },
    { l: 'B', v: freq('b', b) },
    { l: 'ΔF', v: both ? approx(rough, hzText('df', b.hz - a.hz)) : '—', hint: 'B − A' },
    { l: t('A level'), v: lvl(a) },
    { l: t('B level'), v: lvl(b) },
    { l: 'ΔL', v: both ? approx(rough, level.delta(value(b) - value(a))) : '—', hint: 'B − A' },
  ];
}

const THD_WHY: Record<NonNullable<Thd['why']>, string> = { periods: N_('too low'), limit: N_('at limit'), clipped: N_('clipped'), small: N_('too small'), aperiodic: N_('not periodic') };
const pctText = (p: number) => `${p.toFixed(p < 10 ? 2 : 1)} %`;
function thdText(thd: Thd | null) {
  if (!thd) return '—';
  if (thd.why) return t(THD_WHY[thd.why]);
  return thd.pct < THD_FLOOR_PCT ? `< ${THD_FLOOR_PCT} %` : pctText(thd.pct);
}
function thdCell({ thd }: Model): Cell {
  const top = thd && thd.top >= 2 ? thd.top : THD_MAX_H;
  return { l: `THD H2–H${top}`, v: thdText(thd), hint: t("RMS of harmonics 2–{top} over the fundamental; under {floor} % the scope's own", { top, floor: THD_FLOOR_PCT }) };
}

const cells = (m: Model) => [...peakCells(m), thdCell(m), ...(m.markers ? markerCells(m) : [])];

// The spectrum's row of readouts (peak, level, resolution, THD, markers).
export function FftCells({ m, note }: { m: Model; note?: string | false }) {
  return (
    <Columns className="border-t border-border pt-1.5" head={<span className="font-bold text-fft">FFT{note && ` (${note})`}</span>}>
      {cells(m).map((c) => <M key={c.l} {...c} />)}
    </Columns>
  );
}

export const SpectrumReadout = memo(function SpectrumReadout() {
  const m = useSpectrum(), onHistory = useDev(io.onHistory); // a history frame shown: still the held record's
  return <FftCells m={m} note={onHistory && t('held record')} />;
});

// --- chart --------------------------------------------------------------------------------

// ponytail: the highest bin per bucket at a fixed 2048 buckets (an iPad plot in device pixels), so a
// narrow peak survives uPlot's per-pixel min/max; bucket per plot pixel if a wider screen shows steps.
const BUCKETS = 2048;
function curve({ sp, spanHz, level, vd }: Model): uPlot.AlignedData {
  if (!sp) return [[], []];
  const { amp, binHz } = sp, x0 = sp.x0 ?? 0, last = Math.min(amp.length - 1, Math.floor((spanHz - x0) / binHz)), per = Math.max(1, last / BUCKETS);
  const xs: number[] = [], ys: number[] = [];
  for (let k = sp.from ?? 1; k <= last;) { // bin 0, the DC leftover, is left out
    let best = k;
    const end = Math.min(last, Math.floor(k + per - 1));
    for (let j = k + 1; j <= end; j++) if (amp[j] > amp[best]) best = j;
    xs.push(x0 + best * binHz);
    ys.push(level.value(amp[best], 4 * vd));
    k = end + 1;
  }
  return [xs, ys];
}

// Beside the peak, on the left near the right edge.
function drawPeakTag(u: uPlot, { peak, spanHz, level, vd }: Model) {
  if (peak?.withheld !== null || peak.hz > spanHz) return;
  const { ctx: g, bbox } = u, px = uPlot.pxRatio;
  const x = u.valToPos(peak.hz, 'x', true), y = clamp(u.valToPos(level.value(peak.amp, 4 * vd), 'y', true) - 3 * px, bbox.top + 14 * px, bbox.top + bbox.height);
  g.save();
  g.font = `${11 * px}px "Geist Mono Variable", monospace`;
  g.textAlign = 'left';
  g.textBaseline = 'alphabetic';
  g.fillStyle = colors().fft;
  g.beginPath();
  g.moveTo(x, y); g.lineTo(x - 4 * px, y - 6 * px); g.lineTo(x + 4 * px, y - 6 * px);
  g.fill();
  const text = fmtHz(peak.hz), w = g.measureText(text).width;
  const left = x + 8 * px + w > bbox.left + bbox.width ? x - 8 * px - w : x + 8 * px;
  g.fillStyle = `${colors().plot}cc`;
  g.fillRect(left - 2 * px, y - 12 * px, w + 4 * px, 13 * px);
  g.fillStyle = colors().fft;
  g.fillText(text, left, y - 1 * px);
  g.restore();
}

function caption({ ch, f, sp, win, level, ext }: Pick<Model, 'ch' | 'f' | 'sp' | 'win' | 'level' | 'ext'>) {
  const head = ext ? [`CH${ch + 1}`, ext.tag] : [`CH${ch + 1}`];
  if (!f || !sp) return head;
  return [...head, t('{n} samples', { n: count(ext ? ext.samples : f.volts.length) }), t('resolution {res}', { res: fmtHz(sp.resHz, true) }), ext ? ext.window : WINDOW_LABEL[win], t(level.name)];
}

// The spectrum's part of the PNG text: its caption, readouts and the notes that apply (the ZOYI's: fftPngText).
export const fftPngParts = (m: Model, notes: string[]) => ({ caption: caption(m), cells: cells(m).map((c) => `${c.l} ${c.v}`), notes });
export function fftPngText() {
  const m = model();
  return fftPngParts(m, notes(m));
}

// --- panel ----------------------------------------------------------------------------------

// The control row: the channel pick (`source`), then the view's settings `v`, changed through `set`.
// windows: in place of the panel's window choice (the VirtualBench's: the panel's or the device's FFT).
export function FftViewControls({ source, v, set, windows }: { source: React.ReactNode; v: FftView; set: (p: Partial<FftView>) => void; windows?: React.ReactNode }) {
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-border bg-panel px-2 py-1">
      <span className="font-mono text-[11px] font-semibold text-fft">FFT</span>
      {source}
      {windows ?? <PanelWindows value={v.fftWin} set={set} />}
      <Seg size="xs" value={v.fftScale} options={SCALES.map((o) => ({ ...o, label: t(o.label) }))} onChange={(fftScale) => set({ fftScale })} />
      <Seg size="xs" value={v.fftSpan} options={[{ id: 'AUTO', label: t('Auto span') }, { id: 'FULL', label: t('Full') }]} onChange={(fftSpan) => set({ fftSpan })} />
      <Seg size="xs" value={v.fftMarkers ? 'ON' : 'OFF'} options={[{ id: 'OFF', label: t('No markers') }, { id: 'ON', label: t('Markers A B') }]} onChange={(x) => set({ fftMarkers: x === 'ON' })} />
      <Seg size="xs" value={v.fftHarm ? 'ON' : 'OFF'} options={[{ id: 'OFF', label: t('No table') }, { id: 'ON', label: t('Harmonics') }]} onChange={(x) => set({ fftHarm: x === 'ON' })} />
    </div>
  );
}

export const PanelWindows = ({ value, set }: { value: FftWindow; set: (p: Partial<FftView>) => void }) =>
  <Seg size="xs" value={value} options={FFT_WINDOWS.map((id) => ({ id, label: WINDOW_LABEL[id] }))} onChange={(fftWin) => set({ fftWin })} />;

function Controls({ shown }: { shown: 0 | 1 }) {
  const v: FftView = {
    fftWin: useDev((st) => st.fftWin), fftScale: useDev((st) => st.fftScale), fftSpan: useDev((st) => st.fftSpan),
    fftMarkers: useDev((st) => st.fftMarkers), fftHarm: useDev((st) => st.fftHarm),
  };
  const ch = useDev((st) => st.scope.ch);
  const ch2 = ch2Off(useDevice());
  const setView = useDev((st) => st.set);
  const source = <Seg size="xs" value={shown} options={([0, 1] as const).map((i) => ({ id: i, label: `CH${i + 1}`, disabled: !ch[i].on, title: i ? ch2 : undefined }))} onChange={(fftSrc) => setView({ fftSrc })} />;
  return <FftViewControls source={source} v={v} set={setView} />;
}

// Each counted harmonic over the fundamental; "—" past the frequency limit. Muted while THD is withheld.
function HarmonicsTable({ thd, unit }: { thd: Thd | null; unit: Unit }) {
  const rows = Array.from({ length: THD_MAX_H - 1 }, (_, i) => i + 2);
  const rel = (h: number) => thd?.rel[h] ?? NaN;
  return (
    <div className={`flex flex-wrap gap-x-4 gap-y-0.5 border-t border-border px-3 py-1.5 font-mono text-[11px] ${thd && !thd.why ? 'text-fg' : 'text-muted'}`}>
      <span><b className="text-fft">H1</b> {thd ? `${hzText('h1', thd.hz)} · ${fmtVolt(thd.rms, unit)} rms` : '—'}</span>
      {rows.map((h) => (
        <span key={h}><b className="text-fft">H{h}</b> {Number.isNaN(rel(h)) ? '—' : `${pctText(100 * rel(h))} · ${db(rel(h)).toFixed(1)} dBc`}</span>
      ))}
    </div>
  );
}

// The uPlot chart; its canvas goes to `canvas` for the PNG. Markers: a drag moves the nearer one, which
// jumps to the highest point close to the pointer.
function SpectrumChart({ m, canvas }: { m: Model; canvas: React.RefObject<HTMLCanvasElement | null> }) {
  const theme = useDev((s) => s.theme);
  const latest = useRef(m); // read by uPlot's hooks; a layout effect, so it is set before Plot's setData
  useLayoutEffect(() => { latest.current = m; });
  useEffect(() => { if (m.markers && m.sp && Number.isNaN(marks.a)) marks = { a: 0.25 * m.spanHz, b: 0.5 * m.spanHz }; });
  const data = useMemo(() => curve(m), [m.sp, m.spanHz, m.level, m.vd]);
  const { level, markers } = m;
  const opts = useMemo<Omit<uPlot.Options, 'width' | 'height'>>(() => ({
    legend: { show: false },
    cursor: { show: false },
    scales: {
      x: { time: false, auto: false },
      y: { range: () => { const { level, vd } = latest.current, [hi, lo] = level.range(4 * vd); return [lo, hi]; } },
    },
    axes: [
      { ...axis(), values: (_u, ticks) => ticks.map((v) => fmtHz(v, true)) },
      { ...axis(), size: 64, splits: (u) => Array.from({ length: level.lines + 1 }, (_, i) => u.scales.y.min! + (i * (u.scales.y.max! - u.scales.y.min!)) / level.lines), values: (_u, ticks) => ticks.map(level.tick) },
    ],
    series: [{}, { stroke: colors().fft, width: 1.2, points: { show: false } }],
    hooks: {
      ready: [(u) => {
        canvas.current = u.ctx.canvas;
        if (!markers) return;
        const snap = (k: 'a' | 'b', x: number) => {
          const sp = latest.current.sp, found = sp && peakNear(sp, u.posToVal(x, 'x'), (SNAP_PX / u.bbox.width) * uPlot.pxRatio * latest.current.spanHz);
          if (found) marks = { ...marks, [k]: found.hz };
        };
        bindPair(u, cur, (k) => u.valToPos(marks[k], 'x'), snap, () => {});
      }],
      draw: [(u) => {
        drawPeakTag(u, latest.current);
        if (markers) drawMarks(u, [{ x: marks.a, label: 'A', solid: true }, { x: marks.b, label: 'B', solid: true }]);
      }],
      destroy: [() => { canvas.current = null; }],
    },
  }), [theme, level, markers, canvas]);
  return (
    <div className="relative">
      <Plot opts={opts} data={data} x={m.sp ? [0, m.spanHz] : undefined} className={`h-[clamp(200px,30vh,340px)] w-full ${markers ? 'cursor-ew-resize' : ''}`} />
      {!m.sp && <p className="absolute inset-0 grid place-items-center text-[11px] text-muted">{m.ext ? m.ext.wait : m.f ? t(NOTE.few) : t('Waiting for spectrum data…')}</p>}
    </div>
  );
}
const cur: Pair = { drag: null };

// memo (also on the readout): the scope view re-renders on status polls and cursor drags, which would
// redraw and rescan an unchanged spectrum. Everything shown here arrives through useSpectrum.
const HELD_NOTE = N_('FFT and THD of the held record: a history frame has too few points for a spectrum.');
export const SpectrumPanel = memo(function SpectrumPanel({ canvas }: { canvas: React.RefObject<HTMLCanvasElement | null> }) {
  const m = useSpectrum();
  const onHistory = useDev(io.onHistory), shown = onHistory ? [t(HELD_NOTE), ...notes(m)] : notes(m);
  return <SpectrumBody m={m} controls={<Controls shown={m.ch as 0 | 1} />} notes={shown} about={t(HELP[0][1])} canvas={canvas} />;
});

// The panel: controls, the notes that apply, caption, chart, harmonics, help (`about`: its first line, how the
// data arrives).
export function SpectrumBody({ m, controls, notes: shown, about, canvas }: { m: Model; controls: React.ReactNode; notes: string[]; about: string; canvas: React.RefObject<HTMLCanvasElement | null> }) {
  return (
    <div className="overflow-hidden rounded-lg border border-border bg-plot">
      {controls}
      {shown.length > 0 && (
        <div className="space-y-0.5 px-3 py-1.5 text-[11px]">
          {shown.map((n) => <p key={n} className="text-amber">{n}</p>)}
        </div>
      )}
      <p className="px-3 pt-1 font-mono text-[11px] text-fft">{caption(m).join(' · ')}</p>
      <SpectrumChart m={m} canvas={canvas} />
      {m.harm && <HarmonicsTable thd={m.thd} unit={m.unit} />}
      <details className="border-t border-border px-3 py-1.5 text-[11px] text-muted">
        <summary className="cursor-pointer select-none">{t('About this FFT')}</summary>
        <ul className="mt-1 list-disc space-y-1 pl-4">
          <li>{about}</li>
          {HELP.slice(1).map(([head, text]) => <li key={text}>{head && <b className="text-fg">{t(head)} </b>}{t(text)}</li>)}
        </ul>
      </details>
    </div>
  );
}
