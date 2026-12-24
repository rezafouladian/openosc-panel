// The generator's arbitrary waveform on the VirtualBench: 1–1,048,576 points of 16 bits, played at 100 S/s up to the
// model's rate (a period is all the points), scaled by a gain and an offset to at most ±12 V. The device holds one, in
// its memory only while it is the shape chosen: a standard shape drops it, so the panel keeps it (store `arb.loaded`).
// Live on a VB-8034 (2026-12-24): signed, low byte first, 32767 the UserMaximumValue; a new one plays at once while the
// output is on, which stays on; 1 M points in 0.45 s over the network.
import { clamp } from '../format';
import type { WaveLevels } from '../wave';
import { arbMaxRate, genLevels, type VbModel } from './model';

export const ARB_MAX = 1_048_576;
const MIN_RATE = 100; // S/s
const FULL = 32767;

export const arbMinHz = (points: number) => MIN_RATE / points;
export const arbRate = (freq: number, points: number, model: VbModel | undefined) => clamp(freq * points, MIN_RATE, arbMaxRate(model));
// Levels and a frequency within what the generator can do with that many points.
export const arbFit = (points: number, model: VbModel | undefined) => <T extends WaveLevels>(m: T): T =>
  ({ ...m, ...genLevels('Arbitrary', m.amp, m.offset), freq: arbRate(m.freq, points, model) / points });

export function arbBytes(p: Float32Array): Uint8Array {
  const out = new Uint8Array(2 * p.length), view = new DataView(out.buffer);
  p.forEach((x, i) => view.setInt16(2 * i, Math.round(clamp(x, -1, 1) * FULL), true));
  return out;
}
// The device's waveform as −1 to 1 of its maximum (another program's may be negative: upside down).
export function arbPoints(b: Uint8Array, max: number): Float32Array {
  const view = new DataView(b.buffer, b.byteOffset, b.byteLength), full = max < 0 ? -FULL : FULL;
  return Float32Array.from({ length: b.length >> 1 }, (_, i) => clamp(view.getInt16(2 * i, true) / full, -1, 1));
}
