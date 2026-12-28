// VirtualBench function generator: standard and arbitrary waveforms (../arb.ts), its output filter and its output.
import { presetWave, sentLevels, type WaveEdit } from '../../wave';
import { arbBytes, arbFit, arbPoints, arbRate } from '../arb';
import { VB_SHAPES } from '../model';
import { ENUMS } from '../schema';
import type { VbState } from '../store';
import { configure, conns, errText, fail, get, handles, initArgs, remote, set } from './core';

type Gen = VbState['gen'];
type Levels = Pick<Gen, 'shape' | 'freq' | 'amp' | 'offset'>;

const ARBITRARY = ENUMS.LCI_FGEN_WaveformMode.Arbitrary;
const WAVE_MS = 30_000; // a million points over USB (~0.5 MB/s) take seconds
// The arbitrary waveform the device holds: its ID there, and the volts its full scale spans at a gain of 1 (another
// program's: any), about their middle.
const NONE = { id: -1, span: 0, mid: 0 };
let held = NONE;

const ask = <T>(method: Parameters<NonNullable<typeof conns.aux>['call']>[0], args = {}, ms?: number) => conns.aux!.call<T>(method, { InstrumentHandle: handles.gen, ...args }, ms);
export const setArb = (p: Partial<WaveEdit>) => set({ arb: { ...get().arb, ...p } });

export async function openGen() {
  const r = await conns.aux!.call<{ InstrumentHandleOut: number }>('LCI_FGEN_Initialize', initArgs());
  handles.gen = r.InstrumentHandleOut;
  held = NONE;
  await readGen();
}

export async function readGen() {
  const arb = (await ask<number>('LCI_FGEN_QueryWaveformMode')) === ARBITRARY;
  const levels = arb ? await readArb() : await readStandard();
  const filter = await ask<boolean>('LCI_FGEN_QueryFilter'), status = await ask<number>('LCI_FGEN_QueryGenerationStatus');
  remote('gen', { ...levels, filter, out: status === ENUMS.LCI_FGEN_GenerationStatus.Running });
}

async function readStandard(): Promise<Levels & { duty: number }> {
  held = NONE; // a standard shape drops the arbitrary waveform from the device
  const w = await ask<{ WaveformFunction: number; Frequency: number; DutyCycle: number; Amplitude: number; DCOffset: number }>('LCI_FGEN_QueryStandardWaveform');
  return { shape: VB_SHAPES[w.WaveformFunction] ?? 'Sine', freq: w.Frequency, duty: w.DutyCycle, amp: w.Amplitude, offset: w.DCOffset };
}

type Buffer = { Minimum: number; Maximum: number; WaveformSize: number; DataID: number };
const readHeld = async () => {
  const b = await ask<Buffer>('LCI_FGEN_QueryArbitraryWaveformBufferInformation');
  return { points: b.WaveformSize, now: { id: b.DataID, span: Math.abs(b.Maximum - b.Minimum), mid: (b.Maximum + b.Minimum) / 2 } };
};

// The device's arbitrary waveform, its points only when they are not the ones the panel has.
async function readArb(): Promise<Levels & { points: number }> {
  const { points, now } = await readHeld();
  const rate = await ask<number>('LCI_FGEN_QueryArbitraryWaveform'), g = await ask<{ Gain: number; Offset: number }>('LCI_FGEN_QueryArbitraryWaveformGainandOffset');
  if (now.id !== held.id) {
    const b = await ask<{ Waveform: Uint8Array; UserMaximumValue: number }>('LCI_FGEN_QueryArbitraryWaveformBuffer', { SupportedCompressionTypes: 'None' }, WAVE_MS);
    setArb({ loaded: arbPoints(b.Waveform, b.UserMaximumValue) });
  }
  held = now;
  // The rate comes back a hair off (999999.9999994457 for 1 MS/s).
  return { shape: 'Arbitrary', points, freq: +(rate / Math.max(1, points)).toPrecision(9), amp: g.Gain * now.span, offset: g.Offset + g.Gain * now.mid };
}

export async function flushGen(a: Gen, b: Gen) {
  if (handles.gen < 0) return;
  try {
    await sendGen(a, b);
  } catch (e) {
    held = NONE; // what plays now is read back; the waveform that did not go is still there to be sent
    if (get().arb.busy) setArb({ pending: get().arb.loaded });
    fail(errText(e));
  }
  await readGen().catch((e) => fail(errText(e)));
  if (get().arb.busy) setArb({ busy: false });
}

// The generator from a (null: not known) to b: only what changed, the device keeps the rest.
export async function sendGen(a: Gen | null, b: Gen) {
  if (a?.filter !== b.filter) await ask('LCI_FGEN_EnableFilter', { EnableFilter: b.filter });
  await (b.shape === 'Arbitrary' ? sendArb(a, b) : sendStandard(a, b));
  if (a?.out !== b.out) await ask(b.out ? 'LCI_FGEN_Run' : 'LCI_FGEN_Stop');
}

// After an arbitrary waveform everything: the device would go back to the standard levels it had before.
async function sendStandard(a: Gen | null, b: Gen) {
  const from = a?.shape === 'Arbitrary' ? null : a, p: Record<string, number | string> = {};
  if (from?.shape !== b.shape) p.WaveformFunction = b.shape;
  if (from?.freq !== b.freq) p.Frequency = b.freq;
  if (from?.duty !== b.duty) p.DutyCycle = b.duty;
  if (from?.amp !== b.amp) p.Amplitude = b.amp;
  if (from?.offset !== b.offset) p.DCOffset = b.offset;
  if (Object.keys(p).length) await configure(conns.aux, 'LCI_FGEN_ConfigureStandardWaveform', { InstrumentHandle: handles.gen, ...p });
}

async function sendArb(a: Gen | null, b: Gen) {
  const from = a?.shape === 'Arbitrary' && held.span > 0 ? a : null, points = get().arb.loaded ?? presetWave('sine', b.points);
  const model = get().info?.model, { amp, offset } = arbFit(points.length, model)(b), rate = arbRate(b.freq, points.length, model);
  // On the volts of the waveform it replaces, so the gain fits both; the levels go first, so a new one starts with its own.
  const { span, mid } = from ? held : { span: 2, mid: 0 };
  if (from?.amp !== amp || from.offset !== offset) await ask('LCI_FGEN_ConfigureArbitraryWaveformGainandOffset', { Gain: amp / span, DCOffset: offset - (amp / span) * mid });
  if (from?.wave !== b.wave) {
    await ask('LCI_FGEN_ConfigureArbitraryWaveform', {
      Waveform: arbBytes(points), SamplePeriod: 1 / rate, UserMaximumValue: span / 2, OffsetModifier: mid, CompressionType: 'None', WaveformSize: points.length,
    }, WAVE_MS);
    held = (await readHeld()).now; // the panel's own: not read back
  } else if (from.freq !== b.freq) {
    await ask('LCI_FGEN_ConfigureArbitraryWaveformSampleRate', { SampleRate: rate });
  }
}

// Plays the arbitrary waveform the panel has (a sine until there is one), with the page's levels as far as they go.
export function playArb() {
  const points = get().arb.loaded ?? presetWave('sine', get().arb.count);
  setArb({ loaded: points });
  play(points.length, get().gen);
}
// The waveform being made, in its place, with its trace's levels when asked, or its pattern's frequency.
export function uploadArb() {
  const { pending, busy } = get().arb, levels = sentLevels(get().arb);
  if (!pending || busy) return;
  setArb({ loaded: pending, pending: null, match: null, busy: get().link === 'connected' });
  play(pending.length, { ...get().gen, ...levels });
}
function play(points: number, g: Gen) {
  get().patch('gen', { ...arbFit(points, get().info?.model)(g), shape: 'Arbitrary', points, wave: g.wave + 1 });
}
