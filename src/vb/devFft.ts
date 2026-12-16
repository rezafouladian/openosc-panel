// The device's own FFT: LCI_MSO_ZoomReadScope with EnableFFT (live VB-8034, 2026-12-16). It transforms one channel
// over the read's main window at the record's own rate, whatever the main window's sample period: the window's
// samples (FFTSize) zero-padded to a power of two P, so a bin is rate ÷ P. The answer is buckets of a whole number of
// bins from FFTStartFrequency up to the frequency asked, each the bin of largest magnitude in it, as f32 real and
// imaginary parts (the start: the frequency asked, rounded down to a whole step, so with buckets of many bins the
// first one is from 0 Hz): the DFT of the ADC codes divided by the window's mean (every window reads a sine alike), not by the
// length, with the mean (DC, the offset included) left in. It costs the device ~0.5 µs a sample (62.5 k: 30 ms,
// 1 M: 0.52 s), paid again for any change of the arguments (only the same call again answers at once, ~1 ms).
// The setting stays: from then on the device computes the FFT after every capture, and whatever comes next (the next
// Run, a read) waits for it (1 M: a capture 99 → 606 ms), until a zoom read with EnableFFT false (devFftOffArgs).
import type { Spectrum } from '../fft';
import { ticksOf, type ZoomScopeRead } from './deep';
import { voltsPerCode, type VbView } from './model';

// NI's app's order and names.
export const DEV_WINDOWS = ['Rectangle', 'Hanning', 'FlatTop', 'Hamming', 'Blackman', 'BlackmanHarris', 'BlackmanHarris4Term',
  'BlackmanHarris7Term', 'BlackmanNuttall', 'ExactBlackman', 'LowSidelobe'] as const;
export type DevWindow = (typeof DEV_WINDOWS)[number];
export const DEV_WINDOW_LABEL: Record<DevWindow, string> = {
  Rectangle: 'Rectangle', Hanning: 'Hanning', FlatTop: 'Flat Top', Hamming: 'Hamming', Blackman: 'Blackman',
  BlackmanHarris: 'Blackman-Harris', BlackmanHarris4Term: 'Blackman-Harris 4 Term', BlackmanHarris7Term: 'Blackman-Harris 7 Term',
  BlackmanNuttall: 'Blackman-Nuttall', ExactBlackman: 'Exact Blackman', LowSidelobe: 'Low Sidelobe',
};
// How far the DC the device leaves in spreads, in resolutions (rate ÷ samples): its window's main lobe, to where it
// falls 20 dB below the DC (measured on the probe signal, an 80 ms record). The bins below are left out.
const DC_LOBE: Record<DevWindow, number> = {
  Rectangle: 1, Hanning: 2, Hamming: 2, Blackman: 3, ExactBlackman: 3, BlackmanHarris: 3, BlackmanHarris4Term: 4,
  BlackmanNuttall: 4, LowSidelobe: 4, FlatTop: 5, BlackmanHarris7Term: 5,
};

export const DEV_FFT_POINTS = 4096; // buckets at most in an answer (32 KB)
const TICKS = 3e9;
const pow2 = (n: number) => 2 ** Math.ceil(Math.log2(Math.max(2, n)));
// The bins the DC's lobe covers past bin 0, for `n` samples.
const lobeBins = (n: number, window: DevWindow) => Math.ceil((DC_LOBE[window] * pow2(n)) / Math.max(1, n));

// The read of channel `idx` (its place among the channels on) over `win`, a part of a record at `rate`: from past the
// DC's lobe (in buckets of many bins the first one holds it whatever is asked: devSpectrum leaves it out) up to the
// view's span (Auto: 1000 resolutions; `full`: half the rate), in buckets of as few bins as fit DEV_FFT_POINTS.
export function devFftArgs(win: VbView, rate: number, idx: number, full: boolean, window: DevWindow) {
  const n = Math.round(win.span * rate), bin = rate / pow2(n), top = rate / 2, lobe = lobeBins(n, window);
  const spanHz = full ? top : Math.min(top, (1000 * rate) / Math.max(1, n));
  const per = Math.max(1, Math.ceil(spanHz / bin / DEV_FFT_POINTS)), t = ticksOf(win), native = Math.max(1, Math.round(TICKS / rate));
  return {
    ZoomThumb: false, ThumbZoomSamplePeriod: native, ThumbZoomWindowSize: 0, ThumbZoomOffset: 0, ThumbZoomSampleMode: 'Sample',
    // A few hundred samples of the window: the FFT takes every one whatever this period.
    MainZoomSamplePeriod: Math.max(native, Math.floor(t.size / 256)), MainZoomWindowSize: t.size, MainZoomOffset: t.offset, MainZoomSampleMode: 'Sample',
    // A hair over `per` bins: the device takes whole bins.
    // Half a bin past the lobe's last: the device starts at a whole bin.
    EnableFFT: true, FFTChannel: idx, FFTZoomDeltaFrequency: per * bin * (1 + 1e-6), FFTZoomMaxFrequency: spanHz, FFTZoomMinFrequency: (lobe + 0.5) * bin,
    FFTWindowType: window, TimeUnit: 'TriggerTicks',
  } as const;
}

// The zoom read that turns the device's FFT off: a few samples at the trigger, no thumbnail (~1 ms).
export function devFftOffArgs(rate: number) {
  const native = Math.max(1, Math.round(TICKS / rate));
  return { ...devFftArgs({ t0: -8 / rate, span: 16 / rate }, rate, 0, false, 'Hanning'), MainZoomSamplePeriod: native, EnableFFT: false } as const;
}

export type DevFftRead = ZoomScopeRead & {
  FFTRealSamples?: Uint8Array; FFTImaginarySamples?: Uint8Array; FFTDeltaFrequency?: number; FFTStartFrequency?: number; FFTSize?: number;
};

// The answer as the panel's Spectrum (peak volts a bucket, bucket k at FFTStartFrequency + k × step, the middle of a
// bucket of many bins: where in it the largest one lies is not said; `from` the first past the DC's lobe). samples:
// those transformed; per: bins a bucket.
export type DevSpectrum = { sp: Spectrum; samples: number; per: number; window: DevWindow };
export function devSpectrum(z: DevFftRead, idx: number, rate: number, window: DevWindow): DevSpectrum | null {
  const re = f32(z.FFTRealSamples), im = f32(z.FFTImaginarySamples), n = z.FFTSize ?? 0, step = z.FFTDeltaFrequency ?? 0;
  if (n < 2 || !(step > 0)) return null;
  const k = (2 * voltsPerCode(z.VerticalRanges?.[idx], z.ProbeAttenuations?.[idx])) / n;
  const amp = new Float32Array(Math.min(re.length, im.length));
  for (let j = 0; j < amp.length; j++) amp[j] = k * Math.sqrt(re[j] * re[j] + im[j] * im[j]);
  const resHz = rate / n, per = Math.max(1, Math.round((step * pow2(n)) / rate));
  const start = z.FFTStartFrequency ?? 0, bin = rate / pow2(n), x0 = start + (per > 1 ? step / 2 : 0);
  const from = Math.max(0, Math.ceil((lobeBins(n, window) * bin - start) / step - 1e-9));
  return { sp: { amp, binHz: step, resHz, topHz: rate / 2, from, x0 }, samples: n, per, window };
}

// Little-endian f32s.
function f32(b: Uint8Array | undefined) {
  const n = (b?.byteLength ?? 0) >> 2, out = new Float32Array(n);
  if (!b) return out;
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
  for (let i = 0; i < n; i++) out[i] = v.getFloat32(4 * i, true);
  return out;
}
