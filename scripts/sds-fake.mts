// A simulated Siglent SDS1204X-E on its SCPI socket (TCP 5025), for the checks and for trying the panel without
// the scope. Models what the SDS1204X-E (fw 8.1.6.1.35R2) did on the bench: settings echoed back with their prefix
// ("TDIV 5.00E-04S"), several queries in one message answered joined by ';', waveforms as `Ck:WF DAT2,#9<N><bytes>`
// followed by the ending flag 0A 0A (DESC: one 0A), WFSU sparsing, the one-byte codes of vdiv/25 a division.
// Signals: CH1 the probe-compensation square (1 kHz, 0–3 V), CH2 a 10 kHz 1 Vpp sine, CH3 and CH4 nothing.
// Only the commands the panel sends are known; any other leaves an undefined-header error (SYST:ERR?).
// Standalone: node --import ./scripts/ts-resolve.mjs scripts/sds-fake.mts   (listens on 127.0.0.1:5025)
import { pathToFileURL } from 'node:url';
import { playedAt, VOLTS, type Played } from './bus-signals.mts';
import { serveLines, serveOn } from './fake-net.mts';
import { FakeUsbTmc, type TmcSession } from './fake-usbtmc.mts';

const SIGNALS: ((t: number) => number)[] = [
  (t) => (((t * 1e3) % 1) + 1) % 1 < 0.5 ? 3 : 0,
  (t) => 0.5 * Math.sin(2 * Math.PI * 1e4 * t),
  () => 0,
  () => 0,
];
type Ch = { on: boolean; vdiv: number; ofst: number; cpl: string; attn: number; bwl: boolean };
const sci = (v: number) => v.toExponential(2).toUpperCase().replace(/E([-+])(\d)$/, (_m, s: string, d: string) => `E${s}0${d}`); // 5.00E-04
const V = (v: number) => `${sci(v)}V`;

const ACQ_MS = 15;
const DEPTHS = [['14K', '140K', '1.4M', '14M'], ['7K', '70K', '700K', '7M']];

export class FakeSds {
  tdiv = 500e-6;
  trdl = -590e-6;
  // Memory depth, a step of 14K–14M (7K–7M with both of a pair on), kept when channels turn on or off; the rate
  // follows it, at most 1 GS/s (500 MS/s paired), as on the live scope.
  depth = 3;
  private get paired() { return (this.ch[0].on && this.ch[1].on) || (this.ch[2].on && this.ch[3].on); }
  get sara() {
    const points = 14e3 * 10 ** this.depth / (this.paired ? 2 : 1);
    return Math.min(this.paired ? 5e8 : 1e9, points / (14 * this.tdiv));
  }
  trmd = 'AUTO';
  src = 0;
  levels = [0.88, 0.88, 0.88, 0.88];
  slopes = ['NEG', 'NEG', 'NEG', 'NEG'];
  couplings = ['DC', 'DC', 'DC', 'DC'];
  ch: Ch[] = [
    { on: true, vdiv: 2, ofst: 0, cpl: 'D1M', attn: 10, bwl: false },
    { on: false, vdiv: 1, ofst: 0, cpl: 'D1M', attn: 1, bwl: false },
    { on: false, vdiv: 1, ofst: 0, cpl: 'D1M', attn: 1, bwl: false },
    { on: true, vdiv: 1, ofst: 0, cpl: 'D1M', attn: 1, bwl: false },
  ];
  wfsu = { sp: 1, np: 0, fp: 0 };
  bus: Played | null = null; // bus traffic in place of its own signals
  private signal(k: number, t: number) {
    const level = playedAt(this.bus, k, t);
    return level === undefined ? SIGNALS[k](t) : VOLTS * level;
  }
  errors: string[] = [];
  got: string[] = [];
  forced = 0;

  private trigWrite<T>(k: number, all: T[], v: T) {
    this.src = k;
    all.fill(v);
  }

  // Acquisitions, as INR? tells of them (bit 0 when one came since the last ask, cleared by asking; bit 13 always, as
  // the live scope's 8192): one every ACQ_MS while running, but none in Normal or Single with `untriggered`, and only
  // one for Single.
  untriggered = false;
  inrAsked = 0;
  private singleDone = false;
  private lastAcq = 0;
  private inr(): number {
    this.inrAsked++;
    const now = performance.now();
    const runs = this.trmd !== 'STOP' && (this.trmd === 'AUTO' || !this.untriggered) && !(this.trmd === 'SINGLE' && this.singleDone);
    if (!runs || now - this.lastAcq < ACQ_MS) return 8192;
    this.lastAcq = now;
    if (this.trmd === 'SINGLE') this.singleDone = true;
    return 8193;
  }

  private record(): number { return Math.max(1, Math.round(this.sara * this.tdiv * 14)); }

  // The waveform data of channel k, as WFSU asks: sparsed, at most np points.
  private wave(k: number): Buffer {
    const n = this.record(), sp = Math.max(1, this.wfsu.sp), count = this.wfsu.np > 0 ? Math.min(this.wfsu.np, Math.ceil((n - this.wfsu.fp) / sp)) : Math.ceil((n - this.wfsu.fp) / sp);
    const c = this.ch[k], t0 = this.trdl - 7 * this.tdiv, out = Buffer.alloc(count);
    for (let j = 0; j < count; j++) {
      const i = this.wfsu.fp + j * sp, v = this.signal(k, t0 + i / this.sara);
      const code = Math.round((v + c.ofst) / (c.vdiv / 25));
      // The ADC's end codes past the screen: ±124 on the live scope (bytes 124 and 131: below 0, code + 255).
      const at = Math.max(-124, Math.min(124, code));
      out[j] = at < 0 ? at + 255 : at;
    }
    return out;
  }

  private block(payload: Buffer): string {
    const len = String(payload.length).padStart(9, '0');
    return `#9${len}` + payload.toString('latin1');
  }

  // One command: its answer ('' for none).
  line(cmd: string): string {
    const c = cmd.trim(), u = c.toUpperCase();
    this.got.push(c);
    if (u === '*IDN?') return 'Siglent Technologies,SDS1204X-E,SDSMMFCD4R7254,8.1.6.1.35R2';
    if (u === 'SYST:ERR?') return this.errors.length ? this.errors.shift()! : '0,"No error"';
    if (u === 'FRTR') { this.forced++; return ''; }
    if (u === 'ASET') { this.tdiv = 500e-6; this.trdl = 0; this.trmd = 'AUTO'; return ''; }
    if (u === 'ARM') return '';
    if (u === 'TDIV?') return `TDIV ${this.tdiv.toExponential(2).toUpperCase()}S`;
    let m: RegExpExecArray | null;
    if ((m = /^TDIV ([-+\d.eE]+)$/.exec(u))) { this.tdiv = +m[1]; return ''; }
    if (u === 'TRDL?') return `TRDL ${this.trdl.toExponential(2).toUpperCase()}S`;
    if ((m = /^TRDL ([-+\d.eE]+)$/.exec(u))) { this.trdl = +m[1]; return ''; }
    if (u === 'MSIZ?') return `MSIZ ${(this.paired ? DEPTHS[1] : DEPTHS[0])[this.depth]}`;
    if ((m = /^MSIZ (\S+)$/.exec(u))) { const k = (this.paired ? DEPTHS[1] : DEPTHS[0]).indexOf(m[1]); if (k >= 0) this.depth = k; return ''; }
    if (u === 'SARA?') return `SARA ${this.sara.toExponential(2).toUpperCase()}Sa/s`;
    if (u === 'TRMD?') return `TRMD ${this.trmd}`;
    if (u === 'SAST?') return 'SAST ' + (this.trmd === 'STOP' ? 'Stop' : "Trig'd");
    if (u === 'INR?') return `INR ${this.inr()}`;
    if ((m = /^TRMD (\S+)/.exec(u))) { this.trmd = m[1] === 'NORM' ? 'NORMAL' : m[1]; this.singleDone = false; return ''; }
    if (u === 'TRSE?') return `TRSE EDGE,SR,C${this.src + 1},HT,OFF`;
    if ((m = /^TRSE EDGE,SR,C(\d)/.exec(u))) { this.src = +m[1] - 1; return ''; }
    if ((m = /^C(\d):(\w+)(\?)?(?: (.*))?$/.exec(cmd.trim()))) {
      const k = +m[1] - 1, key = m[2].toUpperCase(), q = !!m[3], arg = (m[4] ?? '').trim();
      const ch = this.ch[k];
      if (ch) {
        const v = (): string | null => {
          switch (key) {
            case 'TRA': return q ? `C${k + 1}:TRA ${ch.on ? 'ON' : 'OFF'}` : (ch.on = arg === 'ON', null);
            case 'VDIV': return q ? `C${k + 1}:VDIV ${V(ch.vdiv)}` : (ch.vdiv = +arg.replace('V', ''), null);
            case 'OFST': return q ? `C${k + 1}:OFST ${V(ch.ofst)}` : (ch.ofst = +arg.replace('V', ''), null);
            case 'CPL': return q ? `C${k + 1}:CPL ${ch.cpl}` : (ch.cpl = arg, null);
            case 'ATTN': return q ? `C${k + 1}:ATTN ${ch.attn}` : (ch.attn = +arg, null);
            case 'BWL': return q ? `C${k + 1}:BWL ${ch.bwl ? 'ON' : 'OFF'}` : (ch.bwl = arg === 'ON', null);
            // One edge trigger level, slope and coupling for every channel (the live SDS1204X-E): any channel's query
            // reads it, and a write through C<n> sets it and makes CH<n> the source.
            // Written at the input (× the channel's probe ratio), read at the tip, as the live scope does.
            case 'TRLV': return q ? `C${k + 1}:TRLV ${V(this.levels[k])}` : (this.trigWrite(k, this.levels, +arg.replace('V', '') * ch.attn), null);
            case 'TRSL': return q ? `C${k + 1}:TRSL ${this.slopes[k]}` : (this.trigWrite(k, this.slopes, arg), null);
            case 'TRCP': return q ? `C${k + 1}:TRCP ${this.couplings[k]}` : (this.trigWrite(k, this.couplings, arg), null);
          }
          return null;
        };
        const out = v();
        if (out !== null) return out;
        if (['TRA', 'VDIV', 'OFST', 'CPL', 'ATTN', 'BWL', 'TRLV', 'TRSL', 'TRCP'].includes(key)) return '';
      }
      if (key === 'WF' && q) {
        const what = (m[4] ?? '').toUpperCase();
        if (what === 'DAT2') return `C${k + 1}:WF DAT2,` + this.block(this.wave(k)) + '\n\n';
        if (what === 'DESC') return `C${k + 1}:WF DESC,` + this.block(Buffer.alloc(346)) + '\n';
      }
    }
    if (u === 'WFSU?') return `WFSU SP,${this.wfsu.sp},NP,${this.wfsu.np},FP,${this.wfsu.fp}`;
    if (/^WFSU /.test(u)) {
      const parts = c.slice(5).split(',').map((x) => x.trim());
      for (let i = 0; i + 1 < parts.length; i += 2) {
        const name = parts[i].toUpperCase(), v = +parts[i + 1];
        if (name === 'SP') this.wfsu.sp = v;
        else if (name === 'NP') this.wfsu.np = v;
        else if (name === 'FP') this.wfsu.fp = v;
      }
      return '';
    }
    this.errors.push(`-113,"Undefined header;${c}"`);
    return '';
  }

}

// A message of commands and queries (joined by ';'): the answers joined by ';' and ended by one '\n' (a waveform's
// own ending flag follows it).
function message(fake: FakeSds, msg: string): string {
  // A unit may start with ':' (absolute), the message's first too (the panel's USB link splits a line into messages).
  const parts = msg.split(';').map((p) => (p.startsWith(':') ? p.slice(1) : p)).filter((p) => p.trim() !== '');
  const answers = parts.map((p) => fake.line(p)).filter((a) => a !== '');
  return answers.length ? answers.join(';') + (answers.at(-1)!.endsWith('\n') ? '' : '\n') : '';
}

// Serves `fake` on 127.0.0.1:`port` (0: any free port).
export async function serveFakeSds(fake = new FakeSds(), port = 5025) {
  const answer = (cmd: string) => message(fake, cmd);
  return serveOn(port, (s) => serveLines(s, answer, (cmd) => (/:WF\?/.test(cmd) ? 20 : 0)));
}

// The scope over USBTMC, as the bench SDS1204X-E shows itself (PID 0xEE38): no device clear (INITIATE_CLEAR stalls), only
// the newest message's answer kept, and
// a waveform's answer whole in one message, its ending flag inside. `longest`: the longest program message received
// (the real one stops taking any after one of ~55 bytes; `wedged` plays that, past `limit`).
export class FakeUsbSds extends FakeUsbTmc {
  vendorId = 0xf4ec;
  productId = 0xee38;
  productName = 'SDS1204X-E';
  protected session: TmcSession;
  longest = 0;
  wedged = false;
  constructor(fake: FakeSds, limit = 54) {
    super();
    this.noClear = true;
    let gen = 0;
    this.session = {
      push: (line: string) => {
        this.longest = Math.max(this.longest, line.length);
        if (line.length > limit) this.wedged = true;
        if (this.wedged) return;
        // A new message drops an answer not yet read, made or still being made (live: TDIV?, SARA?, TRMD? sent
        // before any read, and only TRMD?'s came).
        gen++;
        this.outBuf = null;
        const g = gen, a = message(fake, line);
        if (a) setTimeout(() => g === gen && this.answered(Buffer.from(a, 'latin1')), /:WF\?/.test(line) ? 20 : 0);
      },
      clear: () => { gen++; },
    };
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const s = await serveFakeSds();
  console.log(`SDS scope simulator on 127.0.0.1:${s.port}`);
}
