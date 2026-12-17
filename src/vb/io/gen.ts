// VirtualBench function generator (standard waveforms) and its output.
import { VB_SHAPES } from '../model';
import { ENUMS } from '../schema';
import type { VbState } from '../store';
import { configure, conns, errText, fail, handles, initArgs, remote } from './core';

type Gen = VbState['gen'];

export async function openGen() {
  const r = await conns.aux!.call<{ InstrumentHandleOut: number }>('LCI_FGEN_Initialize', initArgs());
  handles.gen = r.InstrumentHandleOut;
  await readGen();
}

export async function readGen() {
  const c = conns.aux!, h = handles.gen;
  const w = await c.call<{ WaveformFunction: number; Frequency: number; DutyCycle: number; Amplitude: number; DCOffset: number }>('LCI_FGEN_QueryStandardWaveform', { InstrumentHandle: h });
  const status = await c.call<number>('LCI_FGEN_QueryGenerationStatus', { InstrumentHandle: h });
  remote('gen', { shape: VB_SHAPES[w.WaveformFunction] ?? 'Sine', freq: w.Frequency, duty: w.DutyCycle, amp: w.Amplitude, offset: w.DCOffset, out: status === ENUMS.LCI_FGEN_GenerationStatus.Running });
}

export async function flushGen(a: Gen, b: Gen) {
  const h = handles.gen;
  if (h < 0) return;
  // Only what changed (the …IsSet flags): the device keeps the rest.
  const p: Record<string, number | string> = {};
  if (a.shape !== b.shape) p.WaveformFunction = b.shape;
  if (a.freq !== b.freq) p.Frequency = b.freq;
  if (a.duty !== b.duty) p.DutyCycle = b.duty;
  if (a.amp !== b.amp) p.Amplitude = b.amp;
  if (a.offset !== b.offset) p.DCOffset = b.offset;
  if (Object.keys(p).length) await configure(conns.aux, 'LCI_FGEN_ConfigureStandardWaveform', { InstrumentHandle: h, ...p });
  if (a.out !== b.out) await conns.aux!.call(b.out ? 'LCI_FGEN_Run' : 'LCI_FGEN_Stop', { InstrumentHandle: h }).catch((e) => fail(errText(e)));
  await readGen().catch((e) => fail(errText(e)));
}
