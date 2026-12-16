// Deep memory: a record as long as the memory allows (≈ 1 M samples a channel at any
// channel count, live VB-8034), read each frame through LCI_MSO_ZoomReadScope as a window (the main view: the
// whole record or a zoom of it) and a thumbnail of the whole record (the overview bar). Only the window crosses the
// link: 2–6 ms a frame where Read moves the whole record (0.75 M samples: 42–57 ms).
// The read needs the capture's ConfigID, which only DataReady events carry (io/deep.ts). Times: seconds from the
// trigger; the device's: trigger ticks (3 GHz), windows centred on their offset, clipped to the record; T0 offsets
// in picoseconds. PeakDetect: per channel, every bucket's minimum, then every bucket's maximum.
import { MAX_POINTS, pickRate, readTraces, type ScopeRead, type VbLogic, type VbView } from './model';

const TICKS = 3e9;
export const THUMB_POINTS = 1000; // the overview bar's buckets, until the bar gives its width (io/scope.ts deepBar)

// The rate filling the memory over `acq` seconds (model.ts pickRate keeps within it).
export const deepRate = (acq: number) => pickRate(acq, MAX_POINTS);

export const ticksOf = (v: VbView) => ({ size: Math.round(v.span * TICKS), offset: Math.round((v.t0 + v.span / 2) * TICKS) });

// The thumbnail's window: about `buckets` buckets over the record, each a whole number of samples, with the trigger
// in the middle of one. The trigger falls anywhere within a sample from one capture to the next, so an edge on a
// bucket boundary lands now in one bucket, now in the next, and the bar wiggled: every capture has an edge at the
// trigger (live, 80 µs buckets from −40 ms: the edges at 0 and ±2 ms of a 1 kHz square moved by a bucket).
function thumbWindow(record: VbView, native: number, buckets: number) {
  const rec = ticksOf(record), start0 = rec.offset - rec.size / 2;
  const per = native * Math.max(1, Math.round(rec.size / buckets / native));
  const start = Math.round(-(Math.floor(-start0 / per - 0.5) + 0.5) * per), n = Math.max(1, Math.floor((start0 + rec.size - start) / per));
  return { per, size: n * per, offset: Math.round(start + (n * per) / 2) };
}

// The zoom read's arguments: `view` (a window of `record`) at about `points` samples, never finer than the record's
// own period, and the thumbnail of the whole record in about `buckets` buckets.
export function zoomScopeArgs(record: VbView, view: VbView, rate: number, points: number, buckets = THUMB_POINTS) {
  const native = Math.max(1, Math.round(TICKS / rate)), main = ticksOf(view), thumb = thumbWindow(record, native, buckets);
  return {
    ZoomThumb: true, ThumbZoomSamplePeriod: thumb.per, ThumbZoomWindowSize: thumb.size,
    ThumbZoomOffset: thumb.offset, ThumbZoomSampleMode: 'PeakDetect',
    MainZoomSamplePeriod: Math.max(native, Math.floor(main.size / points)), MainZoomWindowSize: main.size, MainZoomOffset: main.offset, MainZoomSampleMode: 'Sample',
    EnableFFT: false, FFTChannel: 0, FFTZoomDeltaFrequency: 0, FFTZoomMaxFrequency: 0, FFTZoomMinFrequency: 0, FFTWindowType: 'Hanning', TimeUnit: 'TriggerTicks',
  } as const;
}

export type ZoomScopeRead = {
  TriggerReason?: number; Channels?: number[]; VerticalRanges?: number[]; VoltageOffsets?: number[]; ProbeAttenuations?: number[]; DataID?: number;
  ThumbRawSamples?: Uint8Array; ThumbCoercedSamplePeriod?: number; ThumbT0OffsetFromTrigger?: number;
  MainRawSamples?: Uint8Array; MainCoercedSamplePeriod?: number; MainT0OffsetFromTrigger?: number; ScopeDataFormat?: number;
};

const asRead = (z: ZoomScopeRead, raw: Uint8Array | undefined, period: number | undefined, t0: number | undefined): ScopeRead => ({
  ScopeRawSamples: raw, ScopeChannels: z.Channels, ScopeSamplePeriodInTriggerTicks: period, VerticalRanges: z.VerticalRanges,
  VoltageOffsets: z.VoltageOffsets, ProbeAttenuations: z.ProbeAttenuations, ScopeT0OffsetFromTrigger: t0, ScopeDataFormat: z.ScopeDataFormat, TriggerReason: z.TriggerReason,
});
// The window, as a Read (model.ts readTraces).
export const mainRead = (z: ZoomScopeRead) => asRead(z, z.MainRawSamples, z.MainCoercedSamplePeriod, z.MainT0OffsetFromTrigger);

// The thumbnail: each channel's bucket minimums and maximums (volts), bucket j at t0 + j·dt.
export type VbThumb = { t0: number; dt: number; ch: { ch: number; lo: Float32Array; hi: Float32Array }[] };
export function readThumb(z: ZoomScopeRead): VbThumb | null {
  const tr = readTraces(asRead(z, z.ThumbRawSamples, z.ThumbCoercedSamplePeriod, z.ThumbT0OffsetFromTrigger), 0);
  if (!tr.length) return null;
  const { xinc, xorig } = tr[0].frame;
  return {
    t0: xorig, dt: xinc,
    ch: tr.map(({ ch, frame: { volts } }) => { const m = volts.length >> 1; return { ch, lo: volts.subarray(0, m), hi: volts.subarray(m, 2 * m) }; }),
  };
}

// Each bucket's minimum to maximum joined to its neighbour's: an edge on the boundary between two buckets (one all
// high, the next all low) lies in neither, and its line would be missing (a 1 kHz square in 100 µs buckets: every
// edge). A flat stretch stays as it was.
export function joinedSpans(lo: ArrayLike<number>, hi: ArrayLike<number>) {
  const n = lo.length, a = Float32Array.from(lo), b = Float32Array.from(hi);
  for (let j = 1; j < n; j++) {
    a[j] = Math.min(lo[j], hi[j - 1]);
    b[j] = Math.max(hi[j], lo[j - 1]);
  }
  return { lo: a, hi: b };
}

// A DataReady event's records (u32 LE key, u32 LE length, value): key 4 the capture (DataID), 5 its ConfigID.
export function dataReady(d: Uint8Array): { config: number; data: number } | null {
  const v = new DataView(d.buffer, d.byteOffset, d.byteLength), got: Record<number, number> = {};
  for (let i = 0; i + 8 <= d.byteLength;) {
    const k = v.getUint32(i, true), n = v.getUint32(i + 4, true);
    if (n === 4 && i + 12 <= d.byteLength) got[k] = v.getInt32(i + 8, true);
    i += 8 + n;
  }
  return got[5] !== undefined && got[4] !== undefined ? { config: got[5], data: got[4] } : null;
}

// The lines from a zoom read (live VB-8034): one sample a period, packed back to back, 2 bits a line in the order of
// LAChannels (sorted by line), the low bit the line's level at the sample's start (the high one never seen set, even
// with a change inside the sample). Turned into Read's form: an entry at each change and one past the last sample.
export type ZoomLogicRead = { LARawTimestamps?: Uint8Array; LARawData?: Uint8Array; LAChannels?: number[]; LAT0OffsetFromTrigger?: number; CoercedSamplePeriod?: number };
export function zoomLogic(z: ZoomLogicRead): VbLogic | null {
  const lines = z.LAChannels ?? [], d = z.LARawData, nl = lines.length;
  if (!nl || !d || !z.LARawTimestamps) return null;
  const n = Math.min(z.LARawTimestamps.byteLength >> 2, Math.floor((d.byteLength * 4) / nl));
  if (n < 1) return null;
  const stamps: number[] = [], lo: number[] = [], hi: number[] = [];
  for (let j = 0; j < n; j++) {
    const [wl, wh] = wordAt(d, lines, j);
    if (!j || wl !== lo[lo.length - 1] || wh !== hi[hi.length - 1]) { stamps.push(j); lo.push(wl); hi.push(wh); }
  }
  stamps.push(n); lo.push(lo[lo.length - 1]); hi.push(hi[hi.length - 1]);
  const t0 = (z.LAT0OffsetFromTrigger ?? 0) * 1e-12, dt = (z.CoercedSamplePeriod || 1) / 3e9;
  return { lines, stamps: Uint32Array.from(stamps), lo: Uint32Array.from(lo), hi: Uint32Array.from(hi), t0, dt };
}

// Sample j's levels as Read's words: bit k (lo) or k − 32 (hi) for line k.
function wordAt(d: Uint8Array, lines: number[], j: number): [number, number] {
  let wl = 0, wh = 0;
  for (let i = 0; i < lines.length; i++) {
    const p = 2 * (j * lines.length + i);
    if (!((d[p >> 3] >> (p & 7)) & 1)) continue;
    const k = lines[i];
    if (k < 32) wl |= 1 << k;
    else wh |= 1 << (k - 32);
  }
  return [wl >>> 0, wh >>> 0];
}
