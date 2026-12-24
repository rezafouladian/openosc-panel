// The simulated VirtualBench's phosphor image (vb-fake.mts), laid out as the live VB-8034 answers it (src/vb/phosphor.ts).
import { ENUMS } from '../src/vb/schema.ts';
import type { Value } from '../src/vb/thrift.ts';

const ROWS = 256, SHOTS = 24, SAMPLES = 24; // waveforms drawn at most, samples a column in each
type PhosWindow = { native: number; pre: number; acq: number }; // the record: its period in ticks, s before the trigger, s long
type Refused = (code: number) => Error;

// code(ch, t): channel ch's ADC code at t s from the trigger, its noise new each time. count: the waveforms merged.
export function fakePhosphor(a: Record<string, Value>, rec: PhosWindow, chans: number[], count: number, code: (ch: number, t: number) => number, refused: Refused) {
  const asked = a.ZoomSamplePeriod as number, size = a.ZoomWindowSize as number, mid = (a.ZoomOffset as number) / 3e9;
  if (asked < rec.native) throw refused(-375994);
  const per = Math.ceil(asked / rec.native) * rec.native, dt = per / 3e9;
  const lo = Math.max(-rec.pre, mid - size / 6e9), hi = Math.min(rec.acq - rec.pre, mid + size / 6e9);
  const cols = Math.max(1, Math.floor((hi - lo) / dt));
  if (cols > 2001) throw refused(-375994);
  const cells = new Uint8Array((chans.length * cols * ROWS) / 2), hits = new Uint16Array(ROWS), gain = Math.max(1, a.Gamma as number);
  const shots = Math.min(SHOTS, Math.max(1, count));
  chans.forEach((ch, k) => {
    for (let x = 1; x < cols; x++) { // the first column is always empty
      hits.fill(0);
      for (let s = 0; s < shots; s++) {
        let last = -1;
        for (let j = 0; j < SAMPLES; j++) { // each sample, joined to the one before (an edge is drawn)
          const y = Math.max(0, Math.min(255, code(ch, lo + (x - 0.5 + j / (SAMPLES - 1)) * dt) + 128));
          for (let q = Math.min(y, last < 0 ? y : last); q <= Math.max(y, last); q++) hits[q]++;
          last = y;
        }
      }
      const most = Math.max(...hits);
      for (let y = 0; y < ROWS; y++) {
        const l = hits[y] && Math.max(1, Math.round(15 * (hits[y] / most) ** (1 / gain)));
        if (l) cells[((k * cols + x) * ROWS + y) >> 1] |= y & 1 ? l : l << 4;
      }
    }
  });
  return { CompressionType: ENUMS.LCI_CompressionType.LZ4, RawSamples: packed(cells), CoercedSamplePeriod: per, T0OffsetFromTrigger: Math.round(lo * 1e12), AggregatedWaveformCount: count };
}

// The length, then an LZ4 block whose only matches are the zero runs (each repeating the zero before it).
export function packed(d: Uint8Array): Uint8Array {
  const out: number[] = [];
  const more = (v: number) => { for (v -= 15; v >= 0; v -= 255) out.push(Math.min(v, 255)); };
  const run = (from: number, to: number, match: number) => {
    const lit = to - from, m = match - 4;
    out.push((Math.min(lit, 15) << 4) | (match ? Math.min(m, 15) : 0));
    more(lit);
    for (let i = from; i < to; i++) out.push(d[i]);
    if (match) { out.push(1, 0); more(m); }
  };
  let from = 0;
  for (let i = 0; i < d.length;) {
    let end = i;
    while (end < d.length && !d[end]) end++;
    if (end - i < 6) { i = end + 1; continue; }
    run(from, i + 1, end - i - 1);
    from = i = end;
  }
  run(from, d.length, 0);
  const n = d.length;
  return Uint8Array.from([n & 255, (n >> 8) & 255, (n >> 16) & 255, n >>> 24, ...out]);
}
