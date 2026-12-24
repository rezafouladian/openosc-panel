// VirtualBench Bode sweep: the function generator's sine into the circuit, one scope channel on its input and one on
// its output. Per frequency: the generator's frequency, a record of six periods once the circuit has settled, both
// channels from that one acquisition (no trigger needed for the phase), gain and phase by bodeTone (bodeMath.ts),
// each channel's V/div fitted on the record. Runs on the Bode page, where the scope's live loop is off
// (index.ts scopeFollowsTab), inside withScopeHeld, which puts the panel's scope settings back after; the generator's
// own settings and output state go back too. The last sweep and the references R1/R2 are kept in the browser (bodeKept).
import { bodeKeep } from '../../bodeKeep';
import { bodeTone, type BodePt } from '../../bodeMath';
import { bodeSweepPlan } from '../../device';
import type { Frame } from '../../frame';
import { bodePoints, bodeRange, bodeRecord, bodeSettle, CHANNEL_NAMES, GEN_SINE_MAX, pickRate, rangeFor, readTraces, type ScopeRead } from '../model';
import { useVb, type VbBode } from '../store';
import type { VbConn } from './conn';
import { conns, errText, fail, get, handles, set, sleep } from './core';
import { readGen } from './gen';
import { withScopeHeld } from './scope';

const READ_MS = 30_000; // a 1 Hz point's six-second record over USB
const TRIES = 8; // records a point may take to range both channels; still clipped after them: skipped

const patchBode = (p: Partial<VbBode>) => set({ bode: { ...get().bode, ...p } });

export const bodeKept = bodeKeep({
  store: useVb,
  storage: 'openosc-panel-vb-bode',
  swept: () => 'points',
  live: (s) => ({ running: s.bode.running, pts: s.bode.points, ran: s.bode.ran }),
  show: (_key, last) => patchBode({ points: last.pts, ran: last.ran ?? null }),
  fail,
});

const sweeping = () => get().bode.running && !get().bode.stopping && get().link === 'connected';

// The sweep's channel: on, its V/div, the user's probe, the coupling chosen, centred.
type BodeChan = { i: number; vdiv: number; probe: number };
const chanArgs = (c: BodeChan, coup: 'AC' | 'DC') => ({
  InstrumentHandle: handles.scope, Channel: CHANNEL_NAMES[c.i], EnableChannel: true, VerticalRange: rangeFor(c.vdiv), VerticalOffset: 0,
  ProbeAttenuation: c.probe === 10 ? 'k10x' : 'k1x', VerticalCoupling: coup,
});

export async function vbBodeSweep() {
  const b = get().bode;
  if (b.running) return;
  if (handles.scope < 0 || handles.gen < 0 || !conns.aux) return fail('Bode needs both the oscilloscope and the function generator');
  if (b.inp === b.out) return fail('Bode: the input and output must be different channels');
  const plan = bodeSweepPlan(b, GEN_SINE_MAX), g0 = get().gen;
  const ran: VbBode['ran'] = { start: plan[0], stop: plan[plan.length - 1], n: plan.length, ppd: b.custom ? null : b.ppd, chans: [b.inp, b.out] };
  patchBode({ running: true, stopping: false, progress: 0, at: null, points: [], ran });
  let skipped = 0;
  try {
    await withScopeHeld(async (c, h) => {
      skipped = await sweep(c, h, plan, b);
    });
  } catch (e) {
    if (get().link === 'connected') fail(`Bode sweep stopped: ${errText(e)}`);
  } finally {
    await restoreGen(g0).catch((e) => { if (get().link === 'connected') fail(`Bode: the generator's settings were not put back: ${errText(e)}`); });
    patchBode({ running: false, stopping: false, at: null });
  }
  if (skipped && get().link === 'connected') fail(`Bode: ${skipped} point(s) skipped: a channel still clipped at its largest V/div, or no record of both.`);
}

export const vbBodeStop = () => { if (get().bode.running) patchBode({ stopping: true }); };

// The points, in order; the number skipped.
async function sweep(c: VbConn, h: number, plan: number[], b: VbBode): Promise<number> {
  const ch = get().scope.ch, n = get().info?.channels ?? 4;
  // Both start at 1 V/div at the tip (× probe), as the ZOYI's sweep: on the same signal they range alike.
  const chans: BodeChan[] = [b.inp, b.out].map((i) => ({ i, probe: ch[i].probe, vdiv: ch[i].probe }));
  // Every other channel off: the record is the two channels' alone (the panel's settings come back afterwards).
  for (let i = 0; i < n; i++) if (!chans.some((x) => x.i === i) && ch[i].on) await c.call('LCI_MSO_ConfigureAnalogChannel', { InstrumentHandle: h, Channel: CHANNEL_NAMES[i], EnableChannel: false });
  for (const x of chans) await c.call('LCI_MSO_ConfigureAnalogChannel', chanArgs(x, b.coup));
  await c.call('LCI_MSO_ConfigureAutoTriggerTimeout', { InstrumentHandle: h, AutoTriggerTimeout: 0.04 }); // acquire without waiting for a trigger
  // The generator: a sine at the amplitude and offset the Generator page has, output on.
  await conns.aux!.call('LCI_FGEN_ConfigureStandardWaveform', { InstrumentHandle: handles.gen, WaveformFunction: 'Sine', Frequency: plan[0] });
  await conns.aux!.call('LCI_FGEN_Run', { InstrumentHandle: handles.gen });
  let skipped = 0;
  for (let k = 0; k < plan.length && sweeping(); k++) {
    const f = plan[k];
    patchBode({ at: f });
    const p = await point(c, h, f, chans, b.coup);
    if (p) patchBode({ points: [...get().bode.points, p] });
    else if (sweeping()) skipped++;
    patchBode({ progress: (k + 1) / plan.length });
  }
  return skipped;
}

// One frequency: the generator there, a record that fits it, the settle, then records until both channels are
// ranged; null when they never are (or the sweep stopped).
async function point(c: VbConn, h: number, f: number, chans: BodeChan[], coup: 'AC' | 'DC'): Promise<BodePt | null> {
  await conns.aux!.call('LCI_FGEN_ConfigureStandardWaveform', { InstrumentHandle: handles.gen, Frequency: f });
  const acq = bodeRecord(f);
  await c.call('LCI_MSO_Stop', { InstrumentHandle: h }); // ConfigureTiming after a capture needs it (−375907)
  await c.call('LCI_MSO_ConfigureTiming', { InstrumentHandle: h, SampleRate: pickRate(acq, bodePoints(get().via)), AcquisitionTime: acq, PretriggerTime: acq / 2 }); // the trigger mid-record: the device refuses a pretrigger under one tick (0 included)
  await sleep(bodeSettle(f) * 1000);
  for (let tries = 0; tries < TRIES && sweeping(); tries++) {
    const r = await record(c, h);
    const traces = r ? readTraces(r, 0) : [], [a, b] = chans.map((x) => traces.find((t) => t.ch === x.i)?.frame);
    if (!a || !b) return null;
    if (await rerange(c, [a, b], chans, coup)) continue;
    if (a.clipped || b.clipped) return null; // at the largest V/div and still clipped
    const p = bodeTone(a, b, f);
    return Number.isFinite(p.db) && Number.isFinite(p.ph) ? p : null;
  }
  return null;
}

// Each channel's next V/div from its record (bodeRange); a change is sent. Whether any moved (then record again).
async function rerange(c: VbConn, frames: Frame[], chans: BodeChan[], coup: 'AC' | 'DC') {
  let moved = false;
  for (const [k, x] of chans.entries()) {
    const next = bodeRange(x.vdiv, x.probe, peakOf(frames[k].volts), !!frames[k].clipped);
    if (next === null) continue;
    x.vdiv = next;
    moved = true;
    await c.call('LCI_MSO_ConfigureAnalogChannel', chanArgs(x, coup));
  }
  return moved;
}

const peakOf = (v: Float32Array) => { let p = 0; for (let j = 0; j < v.length; j++) p = Math.max(p, Math.abs(v[j])); return p; };

// One acquisition of the record: Run, then Read until it completes (the daemon holds a Read ~250 ms, then answers
// TimedOut and stays armed), then Stop; null when the sweep stopped meanwhile.
async function record(c: VbConn, h: number): Promise<ScopeRead | null> {
  await c.call('LCI_MSO_Run', { InstrumentHandle: h, AutoTrigger: true, HostTimestamp: Date.now(), AcquireMultiple: false });
  try {
    for (;;) {
      const r = await c.call<ScopeRead>('LCI_MSO_Read', { InstrumentHandle: h }, READ_MS);
      if (!r.TimedOut) return r;
      if (!sweeping()) return null;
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
