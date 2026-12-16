// The VirtualBench scope's spectrum (views/ChanFft.tsx) on one of four channels: the panel's FFT of the capture read,
// or the device's own (io/fft.ts), of every sample of the record (or the deep memory view) at the record's rate.
import { useShallow } from 'zustand/react/shallow';
import { fmtHz } from '../../format';
import { t } from '../../i18n';
import { Seg, Select } from '../../ui';
import { chanSpectrum } from '../../views/ChanFft';
import { PanelWindows, type ExtSpectrum, type FftModel } from '../../views/ScopeFft';
import { DEV_FFT_POINTS, DEV_WINDOW_LABEL, DEV_WINDOWS } from '../devFft';
import * as vb from '../io';
import { useVb, type VbState } from '../store';

const devOn = (s: VbState) => s.fftDev && s.deepOk;

// The device's spectrum of channel `ch` as the view takes it: one object per spectrum read (or reason to wait).
let shown: { d: vb.DevFft | null; error: string | null; ext: ExtSpectrum } | null = null;
function ext(s: VbState, ch: number): ExtSpectrum | undefined {
  if (!devOn(s)) return undefined;
  const d = vb.devFft.last?.ch === ch ? vb.devFft.last : null, error = vb.devFft.error;
  if (shown?.d !== d || shown.error !== error) shown = { d, error, ext: d ? extOf(d) : waiting(error) };
  return shown.ext;
}
const extOf = (d: vb.DevFft): ExtSpectrum => ({
  sp: d.sp, samples: d.samples, window: DEV_WINDOW_LABEL[d.window], rect: d.window === 'Rectangle', coarse: d.per > 1, wait: '',
  tag: t('device FFT, {ms} ms', { ms: Math.round(d.ms) }) + (d.record ? ` ${t('(whole record)')}` : ''),
});
const waiting = (error: string | null): ExtSpectrum => ({
  sp: null, samples: 0, window: '', rect: false, coarse: false, tag: t('device FFT'),
  wait: error ? t('Device FFT: {error}', { error }) : t('Waiting for the device\'s spectrum…'),
});

function notes(m: FftModel) {
  const s = useVb.getState(), d = m.ext && m.sp ? vb.devFft.last : null, out: string[] = [];
  if (s.fftDev && !s.deepOk) out.push(t('The device\'s FFT needs zoom\'s event session, which did not open: the panel\'s is shown.'));
  if (d && d.per > 1) out.push(t('≈ Each point is the highest of {n} bins (the device sends at most {max}): frequencies to {step}, none below {step} (that point holds the DC), no THD. Auto span shows every bin.', { n: d.per, max: DEV_FFT_POINTS, step: fmtHz(d.sp.binHz, true) }));
  if (d?.window === 'Rectangle') out.push(t('Rectangle: the device leaves DC in, and its side lobes cover the low frequencies. Another window keeps them low.'));
  return out;
}

// In place of the panel's window choice: the panel's FFT or the device's, and the device's window and part.
function Windows() {
  const s = useVb(useShallow((x) => ({ dev: x.fftDev, ok: x.deepOk, win: x.fftDevWin, rec: x.fftRecord, deep: x.scope.deep, fftWin: x.fftWin })));
  const set = useVb.getState().set;
  const engine = (
    <Seg size="xs" value={s.dev && s.ok ? 'DEV' : 'PANEL'} onChange={(x) => set({ fftDev: x === 'DEV' })} options={[
      { id: 'PANEL', label: t('Panel'), title: t('The panel computes it from the samples read') },
      { id: 'DEV', label: t('Device'), disabled: !s.ok, title: s.ok ? t('The VirtualBench computes it from every sample at the record\'s rate') : t('Needs zoom\'s event session, which did not open') },
    ]} />
  );
  if (!(s.dev && s.ok)) return <>{engine}<PanelWindows value={s.fftWin} set={set} /></>;
  return (
    <>
      {engine}
      <Select label={t('Window')} value={s.win} options={DEV_WINDOWS.map((id) => ({ id, label: DEV_WINDOW_LABEL[id] }))} onChange={(fftDevWin) => set({ fftDevWin })} />
      {s.deep && (
        <Seg size="xs" value={s.rec ? 'REC' : 'VIEW'} onChange={(x) => set({ fftRecord: x === 'REC' })} options={[
          { id: 'VIEW', label: t('Screen'), title: t('The part of the record on screen') },
          { id: 'REC', label: t('Record'), title: t('The whole record: finer detail, ~0.5 µs a sample on the device; the scope waits for it') },
        ]} />
      )}
    </>
  );
}

function about() {
  const s = useVb.getState();
  if (!devOn(s)) return t('One channel, the whole capture, a few times a second.');
  return t('One channel, computed by the VirtualBench from every sample of the {part} at the record\'s rate, as often as its cost allows (the scope waits for each). DC stays in: the bins within the window\'s main lobe of 0 Hz are left out.',
    { part: s.fftRecord && s.scope.deep ? t('record') : t('screen') });
}

const spectrum = chanSpectrum({
  use: useVb, get: useVb.getState, set: (p) => useVb.getState().set(p),
  channels: (s) => s.info?.channels ?? 4, on: (s, i) => !!s.scope.ch[i]?.on, vdiv: (s, i) => s.scope.ch[i]?.vdiv ?? 1,
  frame: (ch) => vb.scopeData.traces.find((tr) => tr.ch === ch)?.frame ?? null,
  about, ext, Windows, notes,
});

export const { Spectrum: VbSpectrum, Cells: VbFftCells, canvas: vbFftCanvas, model: vbFftModel, notes: vbFftNotes } = spectrum;
