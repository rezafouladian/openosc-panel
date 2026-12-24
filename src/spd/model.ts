// The Siglent SPD3303X / SPD3303X-E power supply: its limits, modes and status word, and the commands an edit makes.
// Facts checked on an SPD3303X-E (fw 1.01.01.02.07R2) unless said otherwise; the commands: Siglent's Quick Start QS0503X-E01B.

// CH1 and CH2. Past them a value is ignored without an error, and below 0 it is taken (−1.00): the panel keeps to them itself.
export const SPD_MAX = { v: 32, i: 3.2, t: 10_000 };
export const STEPS = 5; // timer steps a channel

export type SpdMode = 'ind' | 'ser' | 'par';
const MODES: SpdMode[] = ['ind', 'ser', 'par']; // OUTPut:TRACK's 0, 1, 2
type SpdOut = { v: number; i: number; on: boolean };
export type SpdStep = { v: number; i: number; t: number }; // t: whole seconds
type SpdTimer = { on: boolean; steps: SpdStep[] };
// In series and parallel CH2 follows CH1: it takes its settings as the mode starts, and keeps them after.
export type SpdSetup = { mode: SpdMode; out: SpdOut[]; timer: SpdTimer[] };
export type SpdRead = { v: number; i: number; cc: boolean };

// Decimals the supply keeps: 10 mV / 10 mA on the X-E; 1 mV / 1 mA on the X (its data sheet, not tried).
export const decimals = (model: string | undefined) => (/X-E/i.test(model ?? '') ? 2 : 3);

// SYSTem:STATus?, in hex ("0x4"). Bits 2 and 3: 1 independent, 2 parallel, 3 series. CH3 has none: nothing says whether it is on.
export function statusOf(reply: string) {
  const s = /^0x[0-9a-f]+$/i.test(reply) ? parseInt(reply, 16) : NaN, mode = [undefined, 'ind', 'par', 'ser'][(s >> 2) & 3] as SpdMode | undefined;
  if (!mode) throw new Error(`Unknown SPD status ${reply}`);
  return { mode, cc: [!!(s & 1), !!(s & 2)], on: [!!(s & 0x10), !!(s & 0x20)], timer: [!!(s & 0x40), !!(s & 0x80)] };
}

// TIMEr:SET?'s answer ("3.46,0.13,2,").
export function stepOf(reply: string): SpdStep {
  const [v, i, t] = reply.split(',').map(Number);
  if (![v, i, t].every(Number.isFinite)) throw new Error(`Unknown SPD timer step ${reply}`);
  return { v, i, t };
}

const CH = [0, 1];
const onOff = (on: boolean) => (on ? 'ON' : 'OFF');
const outCommands = (a: SpdOut, b: SpdOut, k: number, dp: number) => [
  ...(a.v !== b.v ? [`CH${k + 1}:VOLT ${b.v.toFixed(dp)}`] : []), ...(a.i !== b.i ? [`CH${k + 1}:CURR ${b.i.toFixed(dp)}`] : []),
];
const sameStep = (a: SpdStep, b: SpdStep) => a.v === b.v && a.i === b.i && a.t === b.t;
const stepCommands = (a: SpdTimer, b: SpdTimer, k: number, dp: number) => b.steps.flatMap((s, n) => (sameStep(a.steps[n], s) ? []
  : [`TIME:SET CH${k + 1},${n + 1},${s.v.toFixed(dp)},${s.i.toFixed(dp)},${s.t}`]));

// What turns `a` into `b`: whatever goes off first, then the settings, whatever comes on last, so an output never comes on
// with the levels before. CH2's are left out while it follows CH1.
export function setupCommands(a: SpdSetup, b: SpdSetup, dp: number): string[] {
  // In series and parallel CH1's switches both, and CH2's own is refused.
  const outs = (on: boolean) => CH.filter((k) => (k === 0 || (on ? b : a).mode === 'ind') && a.out[k].on !== b.out[k].on && b.out[k].on === on).map((k) => `OUTP CH${k + 1},${onOff(on)}`);
  const timers = (on: boolean) => CH.filter((k) => a.timer[k].on !== b.timer[k].on && b.timer[k].on === on).map((k) => `TIME CH${k + 1},${onOff(on)}`);
  return [
    ...timers(false), ...outs(false),
    ...(a.mode !== b.mode ? [`OUTP:TRACK ${MODES.indexOf(b.mode)}`] : []),
    ...CH.filter((k) => k === 0 || b.mode === 'ind').flatMap((k) => outCommands(a.out[k], b.out[k], k, dp)),
    ...CH.flatMap((k) => stepCommands(a.timer[k], b.timer[k], k, dp)),
    ...outs(true), ...timers(true),
  ];
}
// Every output off, whatever the panel believes is on.
export const ALL_OFF = ['OUTP CH1,OFF', 'OUTP CH2,OFF', 'OUTP CH3,OFF'];

// What the two channels give together: series between CH2's + and CH1's −, parallel at CH1's terminals.
export function together(mode: SpdMode, x: { v: number; i: number }) {
  return mode === 'ser' ? { v: 2 * x.v, i: x.i } : mode === 'par' ? { v: x.v, i: 2 * x.i } : null;
}
