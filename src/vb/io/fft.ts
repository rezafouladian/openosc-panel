// The device's own FFT (../devFft.ts), read after a capture while the spectrum shows and asks for it, with zoom's
// event session open (the zoom read needs the capture's ConfigID, ./deep.ts). It is of the record the device holds, which the
// next capture replaces, so the capture loop waits for it. Right after it a read with EnableFFT false turns the
// device's FFT off: left on, the device computes it after every capture and the next Run waits for that (live
// VB-8034, 1 M samples: 99 → 606 ms a capture). A spectrum is asked at most once per its own cost after the last one
// (never sooner than REFRESH_MS): the scope keeps at least half its frame rate (1 M samples: 0.52 s a spectrum).
// Stopped, a change of its settings (or of the view it covers) reads the record the device holds again, one read at a
// time.
import { devFftArgs, devFftOffArgs, devSpectrum, type DevFftRead, type DevSpectrum } from '../devFft';
import { deepWindow, screenWindow } from '../model';
import { useVb, type VbState } from '../store';
import { errText, get } from './core';
import { zoomReadScope } from './deep';

const REFRESH_MS = 120;

// The last spectrum (`ch` the channel, `ms` the read's time, `record`: of the whole record), the last error, when the
// last read ended and what it cost; stale: the settings changed since (the next capture reads at once).
export type DevFft = DevSpectrum & { ch: number; ms: number; record: boolean };
export const devFft = { last: null as DevFft | null, error: null as string | null, end: 0, cost: 0, stale: true, busy: false };

// The device's FFT can run: asked for, the spectrum shown, zoom's event session open.
const devFftOn = (s: VbState) => s.fft && !s.xy && s.fftDev && s.deepOk && s.link === 'connected';
// The channel shown (the chosen one, or the first on) and its place among those on (the read's FFTChannel).
function source(s: VbState) {
  const on = s.scope.ch.flatMap((c, i) => (c.on ? [i] : []));
  const ch = on.includes(s.fftSrc) ? s.fftSrc : on[0];
  return ch === undefined ? null : { ch, idx: on.indexOf(ch) };
}
// What it covers: in deep memory the view (the screen or the zoom) or the whole record; else the record (the screen).
function covered(s: VbState) {
  const deep = s.scope.deep && s.deepOk, record = s.fftRecord && deep;
  return { win: !deep || record ? (deep ? deepWindow(s.scope) : screenWindow(s.scope)) : (s.zoom ?? screenWindow(s.scope)), record };
}

// After a capture: a spectrum unless the last one is too recent (`force`: anyway). Never throws.
export async function readDevFft(force = false) {
  const s = get(), src = source(s), rate = s.timing?.rate;
  if (!devFftOn(s) || !src || !rate || devFft.busy) return;
  if (!force && !devFft.stale && performance.now() - devFft.end < Math.max(REFRESH_MS, devFft.cost)) return;
  const { win, record } = covered(s), t = performance.now();
  devFft.busy = true;
  devFft.stale = false;
  try {
    const z = await zoomReadScope(devFftArgs(win, rate, src.idx, s.fftSpan === 'FULL', s.fftDevWin)) as DevFftRead;
    const d = devSpectrum(z, src.idx, rate, s.fftDevWin);
    devFft.last = d && { ...d, ch: src.ch, ms: performance.now() - t, record };
    devFft.error = d ? null : 'The device sent no spectrum.';
  } catch (e) {
    devFft.last = null;
    devFft.error = errText(e);
  } finally {
    await zoomReadScope(devFftOffArgs(rate)).catch(() => {});
    devFft.busy = false;
    devFft.end = performance.now();
    devFft.cost = devFft.end - t;
  }
}

const fftSettings = (s: VbState) => [s.fft, s.xy, s.fftDev, s.fftDevWin, s.fftRecord, s.fftSpan, s.fftSrc, s.deepOk, s.link, s.scope.ch.map((c) => c.on).join()].join();
const viewOf = (s: VbState) => (covered(s).record ? '' : `${JSON.stringify(s.zoom)} ${s.scope.tdiv} ${s.scope.pos}`);
useVb.subscribe((s, prev) => {
  const settings = fftSettings(s) !== fftSettings(prev);
  if (!settings && viewOf(s) === viewOf(prev)) return;
  devFft.stale = true;
  if (settings && (!s.fftDev || s.link !== 'connected')) Object.assign(devFft, { last: null, error: null });
  if (!s.run && s.stat === 'STOP' && !s.scopeBack && devFftOn(s)) void again();
});
// Stopped: the latest settings' spectrum of the held record.
async function again() {
  while (devFft.busy) await new Promise((r) => setTimeout(r, 20));
  if (devFft.stale) await readDevFft(true);
}
