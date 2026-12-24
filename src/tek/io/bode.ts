// The Tektronix Bode sweep (option AFG): the AFG's sine into the circuit, one channel on its input and one on its
// output. Per frequency: the AFG's frequency and a timebase of 4 periods or more, the settle, then one single
// acquisition in High resolution, read from both channels at 2 bytes a point, and each channel's V/div fitted on it.
// The trigger is the AC power line, in Normal: it comes at once and the phase needs none, being between two channels
// of one acquisition (in Auto an untriggered single took over a second); without one, a forced trigger.
// Measured on an MDO3104 (fw 1.31, 2026-12-23): ~0.2 s an acquisition plus 1.2 times its record, ~0.14 s the two
// waveforms, whatever the length up to 10 k. No preamble is read (~36 ms a channel): a sample is 1 ÷ HORizontal:SAMPLERate
// apart and a code 1 ÷ 25 of a division, checked against WFMOutpre? at seven timebases.
import { bodeRange, bodeSettle, chanSweeper, peakOf, type BodeRecorder, type ChanBode } from '../../bodeSweep';
import type { Frame } from '../../frame';
import { errorToast } from '../../io/errors';
import { afgFn, bodeTdiv, curveFrame, DIVS_X, settingCommands, vdivs, type TekAfg, type TekScope } from '../model';
import { useTek } from '../store';
import { LINE_SRC } from '../trig';
import type { TekConn } from './conn';

const get = useTek.getState;
const fail = errorToast('tektronix', (error) => get().set({ error }));

const sweeper = chanSweeper({ store: useTek, storage: 'openosc-panel-tek-bode', fail, sineMax: () => afgFn('SINE').maxHz });
export const { kept: bodeKept, stop: tekBodeStop } = sweeper;

const POINTS = 10_000, BYTES = 2, CODES = 25 * 256; // codes a division at 2 bytes
const EDGE = 4.9; // divisions from the centre: past it the ADC's end (±5.08) is near, taken as clipped

// `held`: the scope and the AFG the sweep's alone meanwhile, and put back after (index.ts).
export const sweepWith = (held: (run: (c: TekConn) => Promise<void>) => Promise<void>) =>
  sweeper.run({
    during: (points, plan, b) => held(async (c) => {
      const { scope, afg, dvm, info } = get();
      const chans = [b.inp, b.out].map((i) => ({ i, steps: vdivs(scope.ch[i].probeGain), scale: 1 / scope.ch[i].probeGain }));
      await c.write([
        ...(dvm.auto && dvm.mode !== 'OFF' ? ['DVM:AUTORange OFF'] : []), // it moves its channel's V/div
        ...settingCommands(scope, sweepScope(scope, b, info?.bandwidth ?? 1e9, chans)), 'ACQuire:STOPAfter SEQuence', ...sine(afg, plan[0]),
      ]);
      await points((f) => recorder(c, f, chans));
    }),
  });

// The generator: a sine at the Generator page's amplitude and offset, output on.
const sine = (afg: TekAfg, f: number) => [...(afg.noise ? ['AFG:NOISEAdd:STATE OFF'] : []), 'AFG:FUNCtion SINE', `AFG:FREQuency ${hz(f)}`, 'AFG:OUTPut:STATE ON'];
const hz = (f: number) => +f.toPrecision(8);

type BodeChan = { i: number; steps: number[]; scale: number };
// The panel's settings with the sweep's: its two channels alone, centred, at full bandwidth (a limit on one would show as
// the circuit's) and 1 V/div at the BNC to begin with, as the VirtualBench's.
function sweepScope(s: TekScope, b: ChanBode, bw: number, chans: BodeChan[]): TekScope {
  const ch = s.ch.map((c, k) => { const x = chans.find((y) => y.i === k); return x ? { ...c, on: true, scale: x.scale, pos: 0, offset: 0, coupling: b.coup, bw } : { ...c, on: false }; });
  return { ...s, ch, math: { ...s.math, on: false }, recLen: POINTS, delayOn: true, delay: 0, acqMode: 'HIR', fast: false, run: 'STOP', trig: { ...s.trig, type: 'edge', src: LINE_SRC, mode: 'NORM', coup: 'DC', holdoff: 20e-9 } };
}

async function recorder(c: TekConn, f: number, chans: BodeChan[]): Promise<BodeRecorder> {
  const tdiv = bodeTdiv(f);
  await c.write([`AFG:FREQuency ${hz(f)}`, `HORizontal:SCAle ${tdiv}`]);
  await sweeper.wait(bodeSettle(f));
  return {
    async record() {
      if (!(await acquire(c, DIVS_X * tdiv))) return null;
      const a = await curve(c, chans[0]);
      const b = a && (await curve(c, chans[1]));
      return a && b ? [a, b] : null;
    },
    async rerange(frames) {
      const cmds = chans.flatMap((x, k) => {
        const next = bodeRange(x.steps, x.scale, peakOf(frames[k].volts), !!frames[k].clipped);
        if (next === null) return [];
        x.scale = next;
        return [`CH${x.i + 1}:SCAle ${next}`];
      });
      await c.write(cmds);
      return cmds.length > 0;
    },
  };
}

// One single acquisition of `span` s, to its end; false: the sweep stopped. No line trigger in a second past the
// record: forced.
async function acquire(c: TekConn, span: number) {
  await c.write('ACQuire:STATE ON');
  const t0 = performance.now(), due = 1000 + 1500 * span;
  for (let forced = false; String((await c.query('ACQuire:STATE?'))[0]) !== '0';) {
    const ms = performance.now() - t0;
    if (!sweeper.sweeping()) { await c.write('ACQuire:STATE OFF'); return false; }
    if (ms > 3 * due + 5000) throw new Error('the scope took no record');
    if (ms > due && !forced) { forced = true; await c.write('TRIGger FORCe'); }
    await new Promise((r) => setTimeout(r, 5));
  }
  return true;
}

// A channel's record, at the V/div it has on the scope.
async function curve(c: TekConn, x: BodeChan): Promise<Frame | null> {
  const n = `CH${x.i + 1}`;
  const [rate, scale, block] = await c.query(`HORizontal:SAMPLERate?;:${n}:SCAle?;:DATa:SOUrce ${n};:DATa:WIDth ${BYTES};:CURVe?`);
  if (!(block instanceof Uint8Array) || block.length !== POINTS * BYTES) return null;
  const f = curveFrame(block, { bytes: BYTES, signed: true, msbFirst: true, id: '', points: POINTS, xincr: 1 / +rate, xzero: 0, ptOff: 0, yunit: 'V', ymult: +scale / CODES, yoff: 0, yzero: 0 }, 0);
  return { ...f, clipped: f.clipped || peakOf(f.volts) > EDGE * +scale };
}
