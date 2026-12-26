// A simulated Siglent SDM3055 on its SCPI socket (TCP 5025), for the checks and for trying the panel without the
// meter. Models what the SDM3055 (fw 1.02.01.29) did on the bench: CONF:<function> sets the function and resets
// range (auto on), NPLC (10) and NULL (off); CONF? answers "VOLT <range>" (VOLT:AC for AC), "RES <range>", "FREQ
// <vrange>,<aper>", "TEMP", ...; CONT:THR:VAL sets the continuity threshold (0–2000 Ω, kept over
// CONF); READ? takes a measurement (blocking ~20 ms) and answers it; 9.9E+37 is an overload.
// Live, 2026-12-24: NULL's STAT ON takes the next reading as its value (VAL:AUTO 1 until then), VAL after it a given one, and the value
// outlives CONF, as the DC filter does; CONF:TEMP alone means type B; while the trigger is external a READ? blocks every connection.
// Only the commands the panel sends are known; any other leaves an undefined-header error in the queue (SYST:ERR?).
// Standalone: node --import ./scripts/ts-resolve.mjs scripts/sdm-fake.mts   (listens on 127.0.0.1:5025)
import { pathToFileURL } from 'node:url';
import { serveLines, serveOn } from './fake-net.mts';
import { FakeUsbTmc, type TmcSession } from './fake-usbtmc.mts';

// The functions as the meter names them in CONF? and the default range of each.
const FUNCS: Record<string, { name: string; range: number }> = {
  'VOLT:DC': { name: 'VOLT', range: 0.2 }, 'VOLT:AC': { name: 'VOLT:AC', range: 0.2 },
  'CURR:DC': { name: 'CURR', range: 2e-4 }, 'CURR:AC': { name: 'CURR:AC', range: 0.02 },
  RES: { name: 'RES', range: 200 }, FRES: { name: 'FRES', range: 200 },
  FREQ: { name: 'FREQ', range: 20 }, PER: { name: 'PER', range: 20 },
  CAP: { name: 'CAP', range: 2e-7 }, CONT: { name: 'CONT', range: 0 }, DIODe: { name: 'DIOD', range: 0 }, TEMP: { name: 'TEMP', range: 0 },
};
const key = (f: string) => (f.toUpperCase().startsWith('DIO') ? 'DIODe' : f.toUpperCase());

export class FakeSdm {
  func = 'VOLT:DC';
  range = 0.2;
  auto = true;
  nplc = 10;
  nul = false;
  nulAt: Record<string, number> = {}; // by function
  nulNext = false; // the next reading becomes it
  filter = { VOLT: false, CURR: false };
  sensor = 'MANU DEFINE,THER,KITS90';
  trig = { src: 'IMM', count: 1, samples: 1, auto: true, delay: 0 };
  begun = 'IMM'; // the trigger source as the message came: a reading under way is not held by a change
  stuck = false; // a READ? waits for a trigger that never comes: nothing is answered any more
  press: (() => void) | null = null; // the meter's keys, during the next READ?: a trigger set between two would block the next
  // A message begins: how long until its answer (ms).
  begin(cmd: string) {
    this.begun = this.trig.src;
    if (!cmd.toUpperCase().includes('READ?')) return 0;
    this.press?.();
    this.press = null;
    return 20;
  }
  impedance = '10M';
  unit = 'C';
  cont = 50; // the continuity threshold, Ω
  noThreshold = false; // a meter without CONT:THR:VAL (an undefined header)
  batch = 1;
  readings = 0;
  errors: string[] = [];
  got: string[] = []; // the commands received, for the checks

  // The value a function measures: a ramp for voltage, fixed for the rest.
  private value(): string {
    const n = this.readings++;
    if (this.func.startsWith('VOLT:DC')) return (1 + n * 0.1).toFixed(8);
    if (this.func.startsWith('VOLT:AC')) return '0.70700000';
    if (this.func.startsWith('CURR')) return '0.00012345';
    if (this.func === 'RES' || this.func === 'FRES') return '1234.50000000';
    if (this.func === 'FREQ') return '1000.00000000';
    if (this.func === 'PER') return '0.00100000000';
    if (this.func === 'CAP') return '1.00000000E-09';
    if (this.func === 'CONT') return '0.50000000';
    if (this.func === 'DIODe') return '0.60000000';
    if (this.func === 'TEMP') return '25.00000000';
    return '0.0';
  }

  private nulled(v: string): string {
    if (!this.nul) return v;
    if (this.nulNext) { this.nulAt[this.func] = +v; this.nulNext = false; }
    return (+v - (this.nulAt[this.func] ?? 0)).toExponential(8);
  }

  private trigger(u: string): string | null {
    const g = this.trig;
    switch (u) {
      case 'TRIG:SOUR?': return g.src;
      case 'TRIG:COUN?': return String(g.count);
      case 'SAMP:COUN?': return `+${g.samples}`;
      case 'TRIG:DEL:AUTO?': return g.auto ? '1' : '0';
      case 'TRIG:DEL?': return `+${g.delay.toExponential(8).toUpperCase()}`;
      case 'TRIG:SOUR IMM': g.src = 'IMM'; return '';
      case 'TRIG:COUN 1': g.count = 1; return '';
      case 'SAMP:COUN 1': g.samples = 1; return '';
      case 'TRIG:DEL:AUTO ON': g.auto = true; return '';
    }
    return null;
  }

  // NULL's value, the filter and the temperature sensor.
  private sense(u: string): string | null {
    let m: RegExpExecArray | null;
    if ((m = /^([A-Z:]+):NULL:VAL\?$/.exec(u))) { const v = this.nulAt[key(m[1])] ?? 0; return `${v < 0 ? '' : '+'}${v.toExponential(8).toUpperCase()}`; }
    if (/^[A-Z:]+:NULL:VAL:AUTO\?$/.test(u)) return this.nulNext ? '1' : '0';
    if ((m = /^([A-Z:]+):NULL:VAL (\S+)$/.exec(u))) { this.nulAt[key(m[1])] = +m[2]; this.nulNext = false; return ''; }
    if ((m = /^(VOLT|CURR):DC:FILT(\?| ON| OFF)$/.exec(u))) {
      const k = m[1] as 'VOLT' | 'CURR';
      if (m[2] === '?') return this.filter[k] ? '1' : '0';
      this.filter[k] = m[2] === ' ON';
      return '';
    }
    if (u === 'TEMP:TRAN?') return this.sensor;
    if ((m = /^TEMP:MDEF:(THER|RTD):TRAN (\w+)$/.exec(u))) { this.sensor = `MANU DEFINE,${m[1]},${m[2]}`; return ''; }
    if (u === 'FUNC "TEMP"') { this.func = 'TEMP'; return ''; }
    return null;
  }

  private conf(): string {
    const f = FUNCS[this.func];
    if (this.func === 'FREQ' || this.func === 'PER') return `${f.name} +${f.range.toExponential(8).toUpperCase()},+3.00000000E-05`;
    if (!f.range) return f.name;
    return `${f.name} +${this.range.toExponential(8).toUpperCase()}`;
  }

  // One command line: its answer ('' for none, null while the measurement runs).
  line(cmd: string): string | null {
    const c = cmd.trim(), u = c.toUpperCase();
    this.got.push(c);
    if (u === '*IDN?') return 'Siglent Technologies,SDM3055,SDM35GBD4R0953,1.02.01.29R1';
    if (u === 'CONF?') return `"${this.conf()}"`;
    if (u === 'READ?') {
      if (this.begun !== 'IMM') { this.stuck = true; return ''; }
      return Array.from({ length: this.batch * this.trig.count * this.trig.samples }, () => this.nulled(this.value())).join(',');
    }
    const more = this.trigger(u) ?? this.sense(u);
    if (more !== null) return more;
    if (u === 'VOLT:DC:IMP?') return this.impedance;
    if (u.startsWith('VOLT:DC:IMP ')) { this.impedance = u.split(' ')[1]; return ''; }
    if (u === 'UNIT:TEMP?') return this.unit;
    if (u.startsWith('UNIT:TEMP ')) { this.unit = u.split(' ')[1]; return ''; }
    if (u.startsWith('CONT:THR:VAL') && this.noThreshold) { this.errors.push(`-113,"Undefined header;${c}"`); return ''; }
    if (u === 'CONT:THR:VAL?') return `+${this.cont.toExponential(8).toUpperCase()}`;
    if (u.startsWith('CONT:THR:VAL ')) {
      const v = +u.split(' ')[1];
      if (!(v >= 0 && v <= 2000)) { this.errors.push(`-222,"Data out of range;${c}"`); return ''; }
      this.cont = v;
      return '';
    }
    if (u === 'FREQ:VOLT:RANG?' || u === 'PER:VOLT:RANG?') return String(this.range);
    if (u === 'SYST:ERR?') return this.errors.length ? this.errors.shift()! : '0,"No error"';
    const conf = /^CONF(?:IGURE)?:([A-Z:]+)(?: (THER|RTD),(\w+))?$/.exec(u);
    if (conf) {
      const f = key(conf[1]);
      if (!(f in FUNCS)) { this.errors.push(`-113,"Undefined header;${c}"`); return ''; }
      this.func = f;
      if (f === 'TEMP') this.sensor = `MANU DEFINE,${conf[2] ?? 'THER'},${conf[3] ?? 'BITS90'}`;
      this.auto = true;
      this.nplc = 10;
      this.nul = false;
      this.trig = { ...this.trig, src: 'IMM', count: 1, samples: 1, auto: true };
      this.range = FUNCS[f].range;
      return '';
    }
    let m: RegExpExecArray | null;
    if ((m = /^(VOLT:DC|VOLT:AC|CURR:DC|CURR:AC|RES|FRES|CAP|FREQ:VOLT|PER:VOLT):RANG:AUTO (\S+)$/.exec(u))) { this.auto = m[2] === 'ON'; return ''; }
    if ((m = /^(VOLT:DC|VOLT:AC|CURR:DC|CURR:AC|RES|FRES|CAP|FREQ:VOLT|PER:VOLT):RANG (\S+)$/.exec(u))) { this.range = +m[2]; this.auto = false; return ''; }
    if ((m = /^(VOLT:DC|CURR:DC|RES|FRES):NPLC (\S+)$/.exec(u))) { this.nplc = +m[2]; return ''; }
    if ((m = /^([A-Z:]+):NULL:STAT (\S+)$/.exec(u))) { this.nul = this.nulNext = m[2] === 'ON'; return ''; }
    if ((m = /^(VOLT:DC|VOLT:AC|CURR:DC|CURR:AC|RES|FRES|CAP|FREQ:VOLT|PER:VOLT):RANG:AUTO\?$/.exec(u))) return this.auto ? '1' : '0';
    if ((m = /^(VOLT:DC|CURR:DC|RES|FRES):NPLC\?$/.exec(u))) return `+${this.nplc.toExponential(8).toUpperCase()}`;
    if ((m = /^([A-Z:]+):NULL:STAT\?$/.exec(u))) {
      if (!['VOLT:DC', 'VOLT:AC', 'CURR:DC', 'CURR:AC', 'RES', 'FRES', 'CAP', 'FREQ', 'PER', 'TEMP'].includes(m[1])) { this.errors.push(`-113,"Undefined header;${c}"`); return ''; }
      return this.nul ? '1' : '0';
    }
    this.errors.push(`-113,"Undefined header;${c}"`);
    return '';
  }

}

// A message of commands and queries (joined by ';'): the queries' answers joined by ';' and ended by one '\n'.
function message(fake: FakeSdm, msg: string): string {
  if (fake.stuck) return '';
  const parts = msg.split(';').map((p) => (p.startsWith(':') ? p.slice(1) : p)).filter((p) => p.trim() !== '');
  const answers = parts.map((p) => fake.line(p)).filter((a) => a !== '');
  if (fake.stuck) return ''; // not even what came before READ?
  return answers.length ? answers.join(';') + '\n' : '';
}

// Serves `fake` on 127.0.0.1:5025 (0: any free port).
export async function serveFakeSdm(fake = new FakeSdm(), port = 5025) {
  const answer = (cmd: string) => message(fake, cmd);
  return serveOn(port, (s) => serveLines(s, answer, (cmd) => fake.begin(cmd)));
}

// The meter over USB, as WebUSB shows it (scripts/fake-usbtmc.mts): Siglent's vendor ID; the product ID and name are
// made up (the SDM3055's are not known yet). Each message is answered as on the socket, READ? after ~20 ms.
export class FakeUsbSdm extends FakeUsbTmc {
  vendorId = 0xf4ec;
  productId = 0xee3a;
  productName = 'SDM3055';
  protected session: TmcSession;
  longest = 0; // the longest program message received (the SDS1204X-E's USB stops after one of ~55 bytes)
  messages = 0;
  constructor(fake: FakeSdm) {
    super();
    let gen = 0;
    this.session = {
      push: (line: string) => {
        this.longest = Math.max(this.longest, line.length);
        this.messages++;
        const g = gen, wait = fake.begin(line), a = message(fake, line);
        if (a) setTimeout(() => g === gen && this.answered(Buffer.from(a)), wait);
      },
      clear: () => { gen++; },
    };
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const s = await serveFakeSdm();
  console.log(`SDM3055 simulator on 127.0.0.1:${s.port}`);
}
