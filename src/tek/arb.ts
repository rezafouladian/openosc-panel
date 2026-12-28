// The AFG's arbitrary waveform (option AFG, MDO3000): one period of 2–131072 points from −1 to 1, which the amplitude and
// offset scale to volts. Built with the shared editor (../wave.ts); sent to the scope's edit memory,
// which plays as the function ARBITRARY and keeps its waveform over a power cycle; ARB1–4 are its storage.
// Live on an MDO3104 (fw 1.31, 2026-12-23): values kept in steps of 2⁻¹⁵; one past ±1 refused whole (event 120), the
// waveform then as it was; as text 10 k points 0.23 s, 131072 3.2 s, read back in binary 0.02 / 0.12 s.
import { clamp } from '../format';
import { WAVE_EDIT, type WaveEdit, type WaveLevels } from '../wave';
import { afgFn, afgLimits, AFG_MIN_HZ, type TekAfg } from './model';

export const ARB_MAX = 131_072;
export const ARB_STEP = 0.1; // Hz: its frequency's steps (data sheet)
export const ARB_RATE = 250e6; // the AFG's samples a second (data sheet): faster than this, points are left out

// A storage slot: its label and when it was saved ('' while empty).
type ArbSlot = { label: string; saved: string };
// slots: ARB1–4 (null: not read). loaded: the edit memory's points as last read.
export type TekArb = WaveEdit & { slots: ArbSlot[] | null };
export const ARB_INITIAL: TekArb = { ...WAVE_EDIT, slots: null };

// A trace's levels, within what the AFG can do into its load.
export const afgMatch = (load: TekAfg['load']) => (m: WaveLevels): WaveLevels => {
  const lim = afgLimits(load), arb = afgFn('ARBITRARY');
  return { amp: clamp(m.amp, lim.minAmp, load === 'FIFTY' ? arb.amp / 2 : arb.amp), offset: clamp(m.offset, -lim.offset, lim.offset), freq: clamp(m.freq, AFG_MIN_HZ, arb.maxHz) };
};

// ---------------------------------------------------------------- the scope's commands
const EMEM = 'AFG:ARBitrary:EMEM';
// Five decimals: finer than the memory's steps (3.05e-5) needs.
export const pointsLine = (p: Float32Array) => `${EMEM}:POINTS ${Array.from(p, (x) => +x.toFixed(5)).join(',')}`;
export const POINTS_QUERY = `${EMEM}:POINTS:ENCdg BINary;:${EMEM}:POINTS?;:${EMEM}:POINTS:ENCdg ASCii`; // ASCii: the scope's default
// The binary answer: 4-byte floats, low byte first.
export function pointsOf(b: Uint8Array): Float32Array {
  const view = new DataView(b.buffer, b.byteOffset, b.byteLength);
  return Float32Array.from({ length: b.length >> 2 }, (_, i) => view.getFloat32(4 * i, true));
}
const SLOTS = [1, 2, 3, 4];
export const SLOT_QUERY = SLOTS.flatMap((k) => ['LABel', 'DATE', 'TIMe'].map((x) => `AFG:ARBitrary:ARB${k}:${x}?`)).join(';:');
export function slotsOf(u: readonly (string | Uint8Array)[]): ArbSlot[] {
  const s = (k: number) => String(u[k] ?? '').replace(/^"|"$/g, '').trim();
  return SLOTS.map((_, i) => ({ label: s(3 * i), saved: `${s(3 * i + 1)} ${s(3 * i + 2)}`.trim() }));
}
