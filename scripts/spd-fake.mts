// A simulated Siglent SPD3303X-E on its SCPI socket (TCP 5025), for the checks and for trying the panel without the supply.
// Models what the SPD3303X-E (fw 1.01.01.02.07R2) did on the bench: one query a message (joined ones answer
// "12.002.10"; without the ':' only the first); values to 10 mV / 10 mA; one past the limit is ignored without an error, one
// below 0 taken; OUTP:TRACK 1 / 2 gives CH2 CH1's settings, which stay, and CH2's own are ignored meanwhile; a timer step
// with any value past its limit is ignored whole, its time cut to whole seconds; nothing can be asked about CH3. TIME ON turns
// the output on, writes each step into the channel's settings and turns the output off at the end, as TIME OFF does; in series and parallel
// OUTP CH1 switches both, CH2's own is refused (−108), and in parallel CH2 reports CC; readings are old ones for a while after an
// output comes on. A resistor on each output, and CC, follow Siglent's quick guide.
// Standalone: node --import ./scripts/ts-resolve.mjs scripts/spd-fake.mts   (listens on 127.0.0.1:5025)
import { pathToFileURL } from 'node:url';
import { serveLines, serveOn } from './fake-net.mts';

const two = (x: number) => Math.round(x * 100) / 100;
export class FakeSpd {
  idn = 'Siglent Technologies,SPD3303X-E,SPD3XIDX5R2568,1.01.01.02.07R2,V3.0';
  mode = 0; // OUTP:TRACK's
  out = [{ v: 12, i: 2.1, on: false }, { v: 7.5, i: 1.5, on: false }];
  ch3 = false;
  timer = [0, 1].map(() => ({ on: false, steps: Array.from({ length: 5 }, () => ({ v: 0, i: 0, t: 0 })) }));
  ohms = [10, 1000]; // the loads
  staleMs = 800; // old readings after an output comes on
  private litAt = [0, 0];
  private running: (NodeJS.Timeout | undefined)[] = [];
  errors: string[] = [];
  got: string[] = [];

  // A channel's output into its load: at the set voltage, or held at the current limit.
  load(k: number) {
    const { v, i, on } = this.out[k], cc = on && v / this.ohms[k] > i;
    return { cc, v: !on ? 0 : cc ? i * this.ohms[k] : v, i: !on ? 0 : cc ? i : v / this.ohms[k] };
  }

  status() {
    const bit = (on: boolean, n: number) => (on ? 1 << n : 0);
    return bit(this.load(0).cc, 0) | bit(this.load(1).cc || (this.mode === 2 && this.out[1].on), 1) | ([1, 3, 2][this.mode] << 2) | bit(this.out[0].on, 4) | bit(this.out[1].on, 5) | bit(this.timer[0].on, 6) | bit(this.timer[1].on, 7);
  }

  private query(u: string): string | null {
    if (u === '*IDN?') return this.idn;
    if (u === 'SYST:STAT?') return `0x${this.status().toString(16)}`;
    if (u === 'SYST:ERR?') return this.errors.shift() ?? '+0, No error';
    let m = /^CH([12]):(VOLT|CURR)\?$/.exec(u);
    if (m) return this.out[+m[1] - 1][m[2] === 'VOLT' ? 'v' : 'i'].toFixed(2);
    if ((m = /^MEAS:(VOLT|CURR)\? CH([12])$/.exec(u))) return this.out[+m[2] - 1].on && Date.now() - this.litAt[+m[2] - 1] < this.staleMs ? (m[1] === 'VOLT' ? '12.00' : '0.00') : this.load(+m[2] - 1)[m[1] === 'VOLT' ? 'v' : 'i'].toFixed(2);
    if ((m = /^TIME:SET\? CH([12]),([1-5])$/.exec(u))) { const s = this.timer[+m[1] - 1].steps[+m[2] - 1]; return `${s.v.toFixed(2)},${s.i.toFixed(2)},${s.t},`; }
    return null;
  }

  private command(u: string): boolean {
    let m = /^CH([12]):(VOLT|CURR) (-?[\d.]+)$/.exec(u);
    if (m) { this.level(+m[1] - 1, m[2] === 'VOLT' ? 'v' : 'i', +m[3]); return true; }
    if ((m = /^OUTP CH([123]),(ON|OFF)$/.exec(u))) {
      if (m[1] === '3') this.ch3 = m[2] === 'ON';
      else if (this.mode && m[1] === '2') this.errors.push('-108,Parameter not allowed,');
      else for (const k of this.mode ? [0, 1] : [+m[1] - 1]) this.turn(k, m[2] === 'ON');
      return true;
    }
    if ((m = /^OUTP:TRACK ([012])$/.exec(u))) { this.mode = +m[1]; if (this.mode) this.follow(); return true; }
    if ((m = /^TIME CH([12]),(ON|OFF)$/.exec(u))) { this.time(+m[1] - 1, m[2] === 'ON' && this.mode === 0); return true; }
    if ((m = /^TIME:SET CH([12]),([1-5]),([\d.]+),([\d.]+),([\d.]+)$/.exec(u))) {
      const [v, i, t] = [+m[3], +m[4], +m[5]];
      if (v <= 32 && i <= 3.2 && t <= 10000) this.timer[+m[1] - 1].steps[+m[2] - 1] = { v: two(v), i: two(i), t: Math.floor(t) };
      return true;
    }
    return false;
  }
  turn(k: number, on: boolean) {
    if (on && !this.out[k].on) this.litAt[k] = Date.now();
    this.out[k].on = on;
  }
  private time(k: number, on: boolean) {
    clearTimeout(this.running[k]);
    if (on && this.timer[k].steps.some((s) => s.t)) { this.timer[k].on = true; this.turn(k, true); this.step(k, 0); }
    else { if (this.timer[k].on) this.turn(k, false); this.timer[k].on = false; }
  }
  private step(k: number, n: number) {
    const { steps } = this.timer[k], at = steps.findIndex((s, j) => j >= n && s.t > 0);
    if (at < 0) { this.timer[k].on = false; this.turn(k, false); return; }
    Object.assign(this.out[k], { v: steps[at].v, i: steps[at].i });
    this.running[k] = setTimeout(() => this.step(k, at + 1), steps[at].t * 1000);
    this.running[k]?.unref();
  }
  private follow() { const [a, b] = this.out; b.v = a.v; b.i = a.i; }
  private level(k: number, what: 'v' | 'i', x: number) {
    if (x > (what === 'v' ? 32 : 3.2) || (this.mode && k)) return;
    this.out[k][what] = two(x);
    if (this.mode) this.follow();
  }

  // A line: its answer, or '' (a command, or an unknown one: an error in the queue and no answer).
  answer(line: string): string {
    const [first, ...rest] = line.trim().split(';'), units = [first, ...rest.filter((u) => u.startsWith(':')).map((u) => u.slice(1))];
    let out = '';
    for (const u of units) {
      this.got.push(u);
      const a = this.query(u);
      if (a !== null) out += a;
      else if (!this.command(u)) this.errors.push(`-113,Undefined header,${u}`);
    }
    return out && `${out}\n`;
  }
}

export const serveFakeSpd = (fake = new FakeSpd(), port = 5025) => serveOn(port, (s) => serveLines(s, (cmd) => fake.answer(cmd)));

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const s = await serveFakeSpd();
  console.log(`SPD3303X-E simulator on 127.0.0.1:${s.port}`);
}
