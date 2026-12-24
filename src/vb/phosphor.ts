// Digital phosphor (LCI_MSO_ZoomReadPhosphor): the device's own graded image of a window of the record, 256 rows (the
// ADC's codes) by up to 2001 columns a channel, each cell 0–15 by how often the signal was there. Run with
// AcquireMultiple the device goes on acquiring until the next Run and merges every waveform into it, so a pass the
// panel never reads (it reads one waveform a frame) still shows. Pure: the read is io/phosphor.ts, the drawing
// views/vbPhosphor.ts. Facts from a live VB-8034 (2026-12-24).
import { ticksOf } from './deep';
import { voltsPerCode, type VbView } from './model';

const TICKS = 3e9;
export const PHOS_ROWS = 256;
const COL_BYTES = PHOS_ROWS / 2; // two rows a byte, the even one in the high half
const COLS = 1000; // about: 25–45 ms a read, at 2000 it is 56–68
export const MAX_COLS = 2001; // more: −375994

// How strongly a rare pass shows: the device's Gamma (NI's app sends 3.972).
const PHOS_GAMMA = { low: 1, normal: 3.972, high: 8 } as const;
export type PhosLevel = keyof typeof PHOS_GAMMA;
export const PHOS_LEVELS = Object.keys(PHOS_GAMMA) as PhosLevel[];

// The columns are whole numbers of samples (finer than the record's own period: −375994).
export function phosphorArgs(view: VbView, rate: number, level: PhosLevel) {
  const native = Math.max(1, Math.round(TICKS / rate)), { size, offset } = ticksOf(view);
  return {
    ZoomSamplePeriod: native * Math.max(1, Math.round(size / native / COLS)), ZoomWindowSize: size, ZoomOffset: offset,
    TestMode: false, TimeUnit: 'TriggerTicks', SupportedCompressionTypes: 'LZ4', Gamma: PHOS_GAMMA[level],
  } as const;
}

export type PhosphorRead = {
  Channels?: number[]; VerticalRanges?: number[]; VoltageOffsets?: number[]; ProbeAttenuations?: number[];
  RawSamples?: Uint8Array; CoercedSamplePeriod?: number; T0OffsetFromTrigger?: number; AggregatedWaveformCount?: number;
};
// count: the waveforms merged. Column j spans t0 + j·dt to t0 + (j + 1)·dt (s from the trigger); a channel's cells are
// column after column, row y being offset + (y − 128) · perCode volts.
export type VbPhosphor = { cols: number; t0: number; dt: number; count: number; ch: { ch: number; offset: number; perCode: number; cells: Uint8Array }[] };

// Null when it is not an image. The device's times are the columns' centres.
export function readImage(r: PhosphorRead): VbPhosphor | null {
  const chans = r.Channels ?? [], dt = (r.CoercedSamplePeriod ?? 0) / TICKS;
  const cells = r.RawSamples && chans.length ? unpack(r.RawSamples, chans.length * MAX_COLS * COL_BYTES) : null;
  const cols = cells ? cells.length / chans.length / COL_BYTES : 0;
  if (!cells || !cols || !Number.isInteger(cols) || !(dt > 0)) return null;
  return {
    cols, dt, t0: (r.T0OffsetFromTrigger ?? 0) * 1e-12 - dt / 2, count: r.AggregatedWaveformCount ?? 1,
    ch: chans.map((ch, k) => ({
      ch, offset: r.VoltageOffsets?.[k] ?? 0, perCode: voltsPerCode(r.VerticalRanges?.[k], r.ProbeAttenuations?.[k]),
      cells: cells.subarray(k * cols * COL_BYTES, (k + 1) * cols * COL_BYTES),
    })),
  };
}

export const levelAt = (cells: Uint8Array, col: number, row: number) => {
  const b = cells[col * COL_BYTES + (row >> 1)];
  return row & 1 ? b & 15 : b >> 4;
};

// The compressed form: the unpacked length (u32 LE), then one LZ4 block. Null when it is longer than `most` or broken.
function unpack(d: Uint8Array, most: number): Uint8Array | null {
  if (d.length < 5) return null;
  const n = new DataView(d.buffer, d.byteOffset, 4).getUint32(0, true);
  return n <= most ? lz4Block(d.subarray(4), n) : null;
}

// An LZ4 block of `n` bytes unpacked: runs of a token (literals' length, match length − 4; 15: more bytes follow),
// the literals, and a match's distance back (u16 LE). The last run has no match.
export function lz4Block(d: Uint8Array, n: number): Uint8Array | null {
  const out = new Uint8Array(n);
  let i = 0, o = 0;
  const length = (v: number) => {
    if (v === 15) while (d[i] === 255) { v += 255; i++; }
    return v < 15 ? v : v + (d[i++] ?? 0);
  };
  while (i < d.length) {
    const token = d[i++], lit = length(token >> 4);
    if (i + lit > d.length || o + lit > n) return null;
    out.set(d.subarray(i, i + lit), o);
    i += lit;
    o += lit;
    if (i >= d.length) break;
    const back = d[i] | (d[i + 1] << 8);
    i += 2;
    const len = length(token & 15) + 4;
    if (!back || back > o || o + len > n) return null;
    for (const end = o + len; o < end; o++) out[o] = out[o - back]; // byte by byte: a match may repeat itself
  }
  return o === n ? out : null;
}
