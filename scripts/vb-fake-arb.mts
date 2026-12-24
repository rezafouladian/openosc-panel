// The simulated VirtualBench's arbitrary waveforms (scripts/vb-fake.mts), as a live VB-8034 takes them (2026-12-24):
// 16-bit points low byte first, 1–1,048,576 of them at 100 S/s–125 MS/s, at most ±12 V with the gain and offset, and
// the waveform gone once a standard shape is chosen. Also the generator's output filter.
import type { Value } from '../src/vb/thrift.ts';

type Req = Record<string, Value>;
export class ArbError extends Error {
  code: number;
  constructor(code: number) { super(String(code)); this.code = code; }
}
const need = (ok: boolean, code = -375902) => { if (!ok) throw new ArbError(code); };

export class FakeArb {
  on = false; // the waveform mode
  filter = true;
  rate = 100e6;
  gain = 1;
  offset = 0;
  max = 0;
  mod = 0;
  codes = new Int16Array(0);
  id = -1;
  maxRate = 125e6;
  private last = 0;

  get period() { return this.codes.length / this.rate; }
  volts(t: number) {
    const n = this.codes.length, i = ((Math.floor(t * this.rate) % n) + n) % n;
    return ((this.codes[i] / 32767) * this.max + this.mod) * this.gain + this.offset;
  }
  // A standard shape was configured: the waveform is dropped, the rate, gain and offset stay.
  standard() { Object.assign(this, { on: false, max: 0, mod: 0, codes: new Int16Array(0), id: -1 }); }

  private fits(max: number, mod: number, gain: number, offset: number) {
    need([max, -max].every((v) => Math.abs((v + mod) * gain + offset) <= 12 + 1e-9), -375992);
  }
  private setRate(r: number) { need(r >= 100 - 1e-9 && r <= this.maxRate * (1 + 1e-9)); this.rate = r; }

  // undefined: not one of these calls; null: no return value.
  answer(method: string, a: Req): Value | null | undefined {
    switch (method) {
      case 'FGEN_QueryWaveformMode': return this.on ? 1 : 0;
      case 'FGEN_EnableFilter': this.filter = a.EnableFilter as boolean; return null;
      case 'FGEN_QueryFilter': return this.filter;
      case 'FGEN_ConfigureArbitraryWaveform': return this.load(a);
      case 'FGEN_ConfigureArbitraryWaveformSampleRate': this.setRate(a.SampleRate as number); return null;
      case 'FGEN_ConfigureArbitraryWaveformGainandOffset': {
        const gain = a.GainIsSet ? (a.Gain as number) : this.gain, offset = a.DCOffsetIsSet ? (a.DCOffset as number) : this.offset;
        need(gain >= 0);
        this.fits(this.max, this.mod, gain, offset);
        Object.assign(this, { gain, offset });
        return { code: 0, json: '' };
      }
      case 'FGEN_QueryArbitraryWaveform': return this.rate * (1 - 5.5e-13); // a hair off, as live
      case 'FGEN_QueryArbitraryWaveformGainandOffset': return { Gain: this.gain, Offset: this.offset };
      case 'FGEN_QueryArbitraryWaveformBufferInformation': return { Minimum: this.mod - this.max, Maximum: this.mod + this.max, WaveformSize: this.codes.length, DataID: this.id };
      case 'FGEN_QueryArbitraryWaveformBuffer':
        return { Waveform: new Uint8Array(this.codes.buffer.slice(0)), CompressionType: 0, WaveformSize: this.codes.length, SampleRate: this.rate, UserMaximumValue: this.max, OffsetModifier: this.mod, DataID: this.id };
      default: return undefined;
    }
  }
  private load(a: Req): Value {
    const b = a.Waveform as Uint8Array, view = new DataView(b.buffer, b.byteOffset, b.byteLength), n = a.WaveformSize as number;
    need(b.length % 2 === 0, -375900);
    need(n >= 1 && n <= 1_048_576 && (a.SamplePeriod as number) > 0);
    this.fits(a.UserMaximumValue as number, a.OffsetModifier as number, this.gain, this.offset);
    this.setRate(1 / (a.SamplePeriod as number));
    Object.assign(this, { on: true, max: a.UserMaximumValue, mod: a.OffsetModifier, id: ++this.last, codes: Int16Array.from({ length: b.length / 2 }, (_, i) => view.getInt16(2 * i, true)) });
    return { code: 0, json: '' };
  }
}
