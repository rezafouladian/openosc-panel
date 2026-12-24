// VirtualBench Bode sweep: the function generator's sine into the circuit, one scope channel on its input and one on
// its output. Per frequency: the generator's frequency, a record of six periods once the circuit has settled, both
// channels from that one acquisition (no trigger needed for the phase), gain and phase by bodeTone (bodeMath.ts),
// each channel's V/div fitted on the record. Runs on the Bode page, where the scope's live loop is off
// (index.ts scopeFollowsTab), inside withScopeHeld, which puts the panel's scope settings back after; the generator's
// own settings and output state go back too. The last sweep and the references R1/R2 are kept in the browser (bodeKept).
import { bodeRange, bodeSettle, chanSweeper, peakOf, type BodeRecorder, type ChanBode } from '../../bodeSweep';
import { bodePoints, bodeRecord, bodeSteps, CHANNEL_NAMES, genMaxHz, pickRate, rangeFor, readTraces, type ScopeRead } from '../model';
import { useVb } from '../store';
import type { VbConn } from './conn';
import { conns, fail, get, handles } from './core';
import { readGen } from './gen';
import { withScopeHeld } from './scope';

const READ_MS = 30_000; // a 1 Hz point's six-second record over USB

const sweeper = chanSweeper({ store: useVb, storage: 'openosc-panel-vb-bode', fail, sineMax: () => genMaxHz(get().info?.model, 'Sine') });
export const { kept: bodeKept, stop: vbBodeStop } = sweeper;

// The sweep's channel: on, its V/div, the user's probe, the coupling chosen, centred.
type BodeChan = { i: number; vdiv: number; probe: number };
const chanArgs = (c: BodeChan, coup: 'AC' | 'DC') => ({
  InstrumentHandle: handles.scope, Channel: CHANNEL_NAMES[c.i], EnableChannel: true, VerticalRange: rangeFor(c.vdiv), VerticalOffset: 0,
  ProbeAttenuation: c.probe === 10 ? 'k10x' : 'k1x', VerticalCoupling: coup,
});

export async function vbBodeSweep() {
  if (handles.scope < 0 || handles.gen < 0 || !conns.aux) return fail('Bode needs both the oscilloscope and the function generator');
  const g0 = get().gen;
  await sweeper.run({
    during: (points, plan, b) => withScopeHeld(async (c, h) => {
      const chans = await setUp(c, h, plan[0], b);
      await points((f) => recorder(c, h, f, chans, b.coup));
    }),
    after: () => restoreGen(g0),
  });
}

// The sweep's two channels on alone, and the generator's sine running.
async function setUp(c: VbConn, h: number, f: number, b: ChanBode): Promise<BodeChan[]> {
  const ch = get().scope.ch, n = get().info?.channels ?? 4;
  // Both start at 1 V/div at the tip (× probe), as the ZOYI's sweep: on the same signal they range alike.
  const chans: BodeChan[] = [b.inp, b.out].map((i) => ({ i, probe: ch[i].probe, vdiv: ch[i].probe }));
  // Every other channel off: the record is the two channels' alone (the panel's settings come back afterwards).
  for (let i = 0; i < n; i++) if (!chans.some((x) => x.i === i) && ch[i].on) await c.call('LCI_MSO_ConfigureAnalogChannel', { InstrumentHandle: h, Channel: CHANNEL_NAMES[i], EnableChannel: false });
  for (const x of chans) await c.call('LCI_MSO_ConfigureAnalogChannel', chanArgs(x, b.coup));
  await c.call('LCI_MSO_ConfigureAutoTriggerTimeout', { InstrumentHandle: h, AutoTriggerTimeout: 0.04 }); // acquire without waiting for a trigger
  // The generator: a sine at the amplitude and offset the Generator page has, output on.
  await conns.aux!.call('LCI_FGEN_ConfigureStandardWaveform', { InstrumentHandle: handles.gen, WaveformFunction: 'Sine', Frequency: f });
  await conns.aux!.call('LCI_FGEN_Run', { InstrumentHandle: handles.gen });
  return chans;
}

// One frequency: the generator there, a record that fits it, the settle; then its records and their ranging.
async function recorder(c: VbConn, h: number, f: number, chans: BodeChan[], coup: 'AC' | 'DC'): Promise<BodeRecorder> {
  await conns.aux!.call('LCI_FGEN_ConfigureStandardWaveform', { InstrumentHandle: handles.gen, Frequency: f });
  const acq = bodeRecord(f);
  await c.call('LCI_MSO_Stop', { InstrumentHandle: h }); // ConfigureTiming after a capture needs it (−375907)
  await c.call('LCI_MSO_ConfigureTiming', { InstrumentHandle: h, SampleRate: pickRate(acq, bodePoints(get().via)), AcquisitionTime: acq, PretriggerTime: acq / 2 }); // the trigger mid-record: the device refuses a pretrigger under one tick (0 included)
  await sweeper.wait(bodeSettle(f));
  return {
    async record() {
      const r = await record(c, h);
      const traces = r ? readTraces(r, 0) : [], [a, b] = chans.map((x) => traces.find((t) => t.ch === x.i)?.frame);
      return a && b ? [a, b] : null;
    },
    // Each channel's next V/div from its record; a change is sent.
    async rerange(frames) {
      let moved = false;
      for (const [k, x] of chans.entries()) {
        const next = bodeRange(bodeSteps(x.probe), x.vdiv, peakOf(frames[k].volts), !!frames[k].clipped);
        if (next === null) continue;
        x.vdiv = next;
        moved = true;
        await c.call('LCI_MSO_ConfigureAnalogChannel', chanArgs(x, coup));
      }
      return moved;
    },
  };
}

// One acquisition of the record: Run, then Read until it completes (the daemon holds a Read ~250 ms, then answers
// TimedOut and stays armed), then Stop; null when the sweep stopped meanwhile.
async function record(c: VbConn, h: number): Promise<ScopeRead | null> {
  await c.call('LCI_MSO_Run', { InstrumentHandle: h, AutoTrigger: true, HostTimestamp: Date.now(), AcquireMultiple: false });
  try {
    for (;;) {
      const r = await c.call<ScopeRead>('LCI_MSO_Read', { InstrumentHandle: h }, READ_MS);
      if (!r.TimedOut) return r;
      if (!sweeper.sweeping()) return null;
    }
  } finally {
    await c.call('LCI_MSO_Stop', { InstrumentHandle: h }).catch(() => {});
  }
}

// The generator as the panel had it: its waveform, then its output on or off; the store reads it back.
async function restoreGen(g: ReturnType<typeof get>['gen']) {
  if (handles.gen < 0 || !conns.aux || conns.aux.closed) return;
  await conns.aux.call('LCI_FGEN_ConfigureStandardWaveform', { InstrumentHandle: handles.gen, WaveformFunction: g.shape, Frequency: g.freq, DutyCycle: g.duty, Amplitude: g.amp, DCOffset: g.offset });
  await conns.aux.call(g.out ? 'LCI_FGEN_Run' : 'LCI_FGEN_Stop', { InstrumentHandle: handles.gen });
  await readGen();
}
