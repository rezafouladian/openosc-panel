// The Tektronix scope's spectrum (views/ChanFft.tsx) on one of four channels: the panel's own from the trace read (the
// whole record; zoomed into one over 200 k points, the part read: io readParts), or the scope's MATH FFT (src/tek/math.ts).
import { t } from '../../i18n';
import { Seg, Select } from '../../ui';
import { chanSpectrum } from '../../views/ChanFft';
import { PanelWindows, type ExtSpectrum } from '../../views/ScopeFft';
import { scopeData } from '../io';
import type { OwnSpectrum } from '../io/math';
import { fftOn, FFT_POINTS, opOf, SCOPE_WINDOW_LABEL, SCOPE_WINDOWS, waveOn } from '../math';
import { useTek, type TekState } from '../store';
import { mathToPanel, patchTekMath } from './TekMath';

// While there is none.
const waitText = ({ scope: { math, recLen } }: TekState) => (math.src < 0 ? t('The scope\'s FFT is of {src}: pick a channel for one here.', { src: math.of })
  : recLen > FFT_POINTS ? t('The scope\'s FFT takes seconds past 100 k points: pick a shorter record length, or the panel\'s FFT.') : t('Waiting for the scope\'s spectrum…'));

// The scope's spectrum of channel `ch` as the view takes it: one object per spectrum read (or reason to wait).
let shown: { d: OwnSpectrum | null; why: string; ext: ExtSpectrum } | null = null;
function ext(s: TekState, ch: number): ExtSpectrum | undefined {
  const m = s.scope.math;
  if (!fftOn(m)) return undefined;
  const d = scopeData.ownFft?.src === ch ? scopeData.ownFft : null;
  const why = waitText(s);
  if (shown?.d !== d || shown.why !== why) {
    shown = { d, why, ext: { sp: d?.sp ?? null, samples: d?.samples ?? 0, window: d ? SCOPE_WINDOW_LABEL[d.win] : '', rect: d?.win === 'RECTANGULAR', coarse: false,
      tag: d ? t('scope\'s FFT, {ms} ms', { ms: Math.round(d.ms) }) : t('scope\'s FFT'), wait: why } };
  }
  return shown.ext;
}

// In place of the panel's window choice: the panel's FFT or the scope's, and its window.
function Windows() {
  const m = useTek((s) => s.scope.math), long = useTek((s) => s.scope.recLen > FFT_POINTS), fftWin = useTek((s) => s.fftWin), wave = useTek((s) => waveOn(s.scope.math)), keeps = useTek((s) => !!opOf(s.scope.math.expr)), own = fftOn(m);
  const choose = (x: string) => {
    if (x !== 'SCOPE') return patchTekMath({ on: false });
    if (wave) mathToPanel(); // the scope has one MATH: the panel goes on with its trace
    patchTekMath({ on: true, fft: true, src: tekFft.shownCh(useTek.getState()) });
  };
  const title = long ? t('Records of 100 k points at most: a longer one takes the scope seconds')
    : `${t('The scope computes it, as on its own screen')}${wave ? `. ${keeps ? t('It has one MATH: its trace is then worked out here.') : t('It has one MATH: its trace then ends.')}` : ''}`;
  return (
    <>
      <Seg size="xs" value={own ? 'SCOPE' : 'PANEL'} onChange={choose} options={[
        { id: 'PANEL', label: t('Panel'), title: t('The panel computes it from the samples read') },
        { id: 'SCOPE', label: t('Scope'), disabled: long && !own, title },
      ]} />
      {own ? <Select label={t('Window')} value={m.win} options={SCOPE_WINDOWS.map((id) => ({ id, label: SCOPE_WINDOW_LABEL[id] }))} onChange={(win) => patchTekMath({ win })} />
        : <PanelWindows value={fftWin} set={useTek.getState().set} />}
    </>
  );
}

export const tekFft = chanSpectrum({
  use: useTek, get: useTek.getState, set: (p) => useTek.getState().set(p),
  channels: (s) => s.info?.channels ?? 4, on: (s, i) => !!s.scope.ch[i]?.on || (fftOn(s.scope.math) && s.scope.math.src === i), vdiv: (s, i) => s.scope.ch[i]?.scale ?? 1,
  frame: (ch) => scopeData.traces.find((tr) => tr.ch === ch)?.frame ?? null,
  about: () => (fftOn(useTek.getState().scope.math) ? t('One channel, computed by the scope from the whole record. DC stays in: the points within its window\'s main lobe of it are left out.')
    : t('One channel, the record read (zoomed into a long record: the part read), a few times a second.')),
  ext, Windows,
});
