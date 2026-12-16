// A link benchmark (a temporary diagnostic): the same tests over whichever link is connected, so a run over Ethernet
// and one over USB compare directly. With the panel's scope loop held off and the meter paused: small calls' round
// trip; reading CH1 records of fixed sizes once they are complete (the transfer alone); and the panel's own capture
// loop (Run → held Read) at 5 k and 20 k points. The scope's settings are put back afterwards (scope.ts withScopeHeld).
import { CHANNEL_NAMES, DIG_MASK_QUERY, type ScopeRead } from '../model';
import type { Method } from '../schema';
import type { Value } from '../thrift';
import { get, set, sleep } from './core';
import { withScopeHeld } from './scope';

type BenchRead = { points: number; bytes: number; ms: number };
type BenchResult = {
  link: string; at: number;
  rtt: { med: number; p90: number };
  reads: BenchRead[];
  loops: { points: number; fps: number }[];
};

const ACQ = 2e-3; // s: 200 µs/div, the same record time at every size
const AUTO = 0.01; // s: Auto fires this soon without a trigger, so a missing signal costs little
const READ_SIZES = [1_000, 5_000, 20_000, 100_000];
const LOOP_SIZES = [5_000, 20_000];
const RTT_CALLS = 40, READS = 5, LOOP_MS = 2000;

// Every run since the page loaded, newest last: Ethernet and USB side by side.
export const benchResults: BenchResult[] = [];

const median = (xs: number[]) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)];
const p90 = (xs: number[]) => [...xs].sort((a, b) => a - b)[Math.min(xs.length - 1, Math.floor(xs.length * 0.9))];
const bytesOf = (r: ScopeRead) => (r.ScopeRawSamples?.byteLength ?? 0) + (r.LARawTimestamps?.byteLength ?? 0) + (r.LARawData?.byteLength ?? 0);

// The scope connection's calls with its handle, and the steps every test shares.
type Call = <T = Value>(m: Method, a?: Record<string, Value>) => Promise<T>;
const timing = async (call: Call, points: number) => {
  await call('LCI_MSO_Stop');
  await call('LCI_MSO_ConfigureTiming', { SampleRate: points / ACQ, AcquisitionTime: ACQ, PretriggerTime: ACQ / 2 });
};
const run = (call: Call) => call('LCI_MSO_Run', { AutoTrigger: true, HostTimestamp: 0, AcquireMultiple: false });

async function roundTrip(call: Call) {
  const rtt: number[] = [];
  for (let i = 0; i < RTT_CALLS; i++) {
    const t0 = performance.now();
    await call('LCI_MSO_QueryTriggerType', { TriggerInstance: 'A' });
    rtt.push(performance.now() - t0);
  }
  return { med: median(rtt), p90: p90(rtt) };
}

// CH1 alone, so both links move the same bytes.
async function ch1Only(call: Call, channels: number) {
  await call('LCI_MSO_Stop');
  for (let i = 0; i < channels; i++) await call('LCI_MSO_ConfigureAnalogChannel', { Channel: CHANNEL_NAMES[i], EnableChannel: i === 0 });
  await call('LCI_MSO_EnableDigitalChannels', { Channel: DIG_MASK_QUERY, EnableChannel: false });
  await call('LCI_MSO_ConfigureAutoTriggerTimeout', { AutoTriggerTimeout: AUTO });
}

// A complete record's Read: the acquisition is left to finish first, so only the transfer is timed.
async function readCost(call: Call, points: number): Promise<BenchRead> {
  await timing(call, points);
  const ms: number[] = [];
  let bytes = 0;
  for (let i = 0; i < READS; i++) {
    await run(call);
    await sleep((ACQ + AUTO) * 1000 + 40);
    const t0 = performance.now();
    const r = await call<ScopeRead>('LCI_MSO_Read');
    if (r.TimedOut) continue;
    ms.push(performance.now() - t0);
    bytes = bytesOf(r);
  }
  return { points, bytes, ms: ms.length ? median(ms) : NaN };
}

// The panel's capture loop: Run, then a Read the daemon holds until the record is complete.
async function loopRate(call: Call, points: number) {
  await timing(call, points);
  let frames = 0;
  const t0 = performance.now();
  while (performance.now() - t0 < LOOP_MS) {
    await run(call);
    for (let k = 0; k < 20; k++) if (!(await call<ScopeRead>('LCI_MSO_Read')).TimedOut) { frames++; break; }
  }
  return { points, fps: (frames * 1000) / (performance.now() - t0) };
}

export async function runBench(progress: (step: string) => void): Promise<BenchResult> {
  const paused = get().dmmPaused, info = get().info;
  const result: BenchResult = { link: info?.iface ?? get().via, at: Date.now(), rtt: { med: NaN, p90: NaN }, reads: [], loops: [] };
  set({ dmmPaused: true });
  try {
    await withScopeHeld(async (c, h) => {
      const call: Call = (m, a = {}) => c.call(m, { InstrumentHandle: h, ...a });
      progress('Round trip');
      result.rtt = await roundTrip(call);
      await ch1Only(call, info?.channels ?? 4);
      for (const points of READ_SIZES) {
        progress(`Read ${points.toLocaleString('en')} points`);
        result.reads.push(await readCost(call, points));
      }
      for (const points of LOOP_SIZES) {
        progress(`Capture loop, ${points.toLocaleString('en')} points`);
        result.loops.push(await loopRate(call, points));
      }
    });
  } finally {
    set({ dmmPaused: paused });
  }
  benchResults.push(result);
  return result;
}

const fmtMs = (ms: number) => (Number.isFinite(ms) ? `${ms.toFixed(1)} ms` : '–');
// Transfer rate of a Read: its bytes over its time (the round trip included).
const mbps = (r: BenchRead) => (Number.isFinite(r.ms) && r.ms > 0 ? r.bytes / r.ms / 1000 : NaN);

// The runs as rows of label, then one cell per run: the dialog's table and the copied text.
export function benchRows(runs: BenchResult[]): string[][] {
  const head = ['', ...runs.map((r) => `${r.link} ${new Date(r.at).toLocaleTimeString()}`)];
  const rows = [
    ['Round trip, median', ...runs.map((r) => fmtMs(r.rtt.med))],
    ['Round trip, 90 %', ...runs.map((r) => fmtMs(r.rtt.p90))],
    ...READ_SIZES.map((p, i) => [`Read ${p.toLocaleString('en')} pts`, ...runs.map((r) => {
      const x = r.reads[i];
      return x ? `${fmtMs(x.ms)} · ${mbps(x).toFixed(2)} MB/s` : '–';
    })]),
    ...LOOP_SIZES.map((p, i) => [`Capture ${p.toLocaleString('en')} pts`, ...runs.map((r) => (r.loops[i] ? `${r.loops[i].fps.toFixed(1)} frames/s` : '–'))]),
  ];
  return [head, ...rows];
}

export const benchText = (runs: BenchResult[]) =>
  ['VirtualBench link benchmark (CH1, 200 µs/div)', ...benchRows(runs).map((row) => row.join(' | '))].join('\n');
