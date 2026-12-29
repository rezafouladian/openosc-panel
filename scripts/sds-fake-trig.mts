// The simulated SDS1204X-E's trigger and acquisition settings (TRSE, TRLV, TRLV2, TRSL, TRCP, ACQW), as the bench scope
// answered on 2026-12-28: each type keeps its own conditions, levels (a channel each), slope and coupling; whatever
// channel is asked, the source's are told; a level is written at the input and read at the probe's tip. What the scope
// ignores, and what the guide doesn't allow, is an error, so that a check sees it.
type Type = 'EDGE' | 'SLEW' | 'GLIT' | 'INTV' | 'RUNT' | 'DROP' | 'TV';
const HOLDS: Record<Exclude<Type, 'TV'>, string[]> = {
  EDGE: ['TI', 'OFF'], DROP: ['TI'], GLIT: ['PS', 'PL', 'P2', 'P1'], RUNT: ['PS', 'PL', 'P2', 'P1'], SLEW: ['IS', 'IL', 'I2', 'I1'], INTV: ['IS', 'IL', 'I2', 'I1'],
};
const STDS = ['NTSC', 'PAL', 'CUST']; // the guide's HD ones are ignored, with the rest of their command
const ACQ = ['SAMPLING', 'PEAK_DETECT', 'AVERAGE', 'HIGH_RES'];
export const sci = (v: number) => v.toExponential(2).toUpperCase().replace(/E([-+])(\d)$/, (_m, s: string, d: string) => `E${s}0${d}`); // 5.00E-04
const seconds = (a: string) => { const m = /^([\d.]+)([NUM]?)S$/.exec(a); return m ? +m[1] * { '': 1, N: 1e-9, U: 1e-6, M: 1e-3 }[m[2]]! : NaN; };

type Own = { levels: number[]; lowers: number[]; slope: string; coupling: string };
const own = (level: number, slope: string): Own => ({ levels: Array(4).fill(level), lowers: Array(4).fill(0), slope, coupling: 'DC' });

export class FakeSdsTrig {
  private on: (k: number) => boolean; // whether a channel is
  constructor(on: (k: number) => boolean) { this.on = on; }
  type: Type | 'PA' = 'EDGE'; // PA: a type set on the scope that TRSE can't select
  src = 0; // -1: LINE
  hold: Record<string, { ht: string; hv: number; hv2: number }> = Object.fromEntries(Object.entries(HOLDS).map(([k, h]) => [k, { ht: k === 'EDGE' ? 'OFF' : h[0], hv: 1e-6, hv2: 2e-6 }]));
  tv = { stan: 'NTSC', sync: 'ANY', line: 1, fld: 0 };
  hung = false; // by a video line: the real scope then answers nothing until it is switched off
  private each: Record<string, Own> = Object.fromEntries([...Object.keys(HOLDS), 'TV', 'PA'].map((k) => [k, own(k === 'EDGE' ? 0.88 : 0, k === 'EDGE' ? 'NEG' : 'POS')]));
  // The type's own.
  get levels() { return this.each[this.type].levels; }
  get lowers() { return this.each[this.type].lowers; }
  get slope() { return this.each[this.type].slope; }
  get coupling() { return this.each[this.type].coupling; }
  acq = 'SAMPLING';
  navg = 16;

  // One command's answer ('' for none), or null when it is not one of these.
  line(u: string): string | null {
    if (u === 'TRSE?') return `TRSE ${this.selected()}`;
    if (u.startsWith('TRSE ')) return this.select(u.slice(5).split(',')) ? '' : null;
    if (u === 'ACQW?') return `ACQW ${this.acq}${this.acq === 'AVERAGE' ? `,${this.navg}` : ''}`;
    const m = /^ACQW (\w+)(?:,(\d+))?$/.exec(u);
    if (!m || !ACQ.includes(m[1]) || (m[2] && (m[1] !== 'AVERAGE' || Math.log2(+m[2]) % 1 || +m[2] < 4 || +m[2] > 1024 || +m[2] === 8))) return null;
    this.acq = m[1];
    if (m[2]) this.navg = +m[2];
    return '';
  }

  private selected() {
    const { type, tv } = this, src = this.src < 0 ? 'LINE' : `C${this.src + 1}`;
    if (type === 'PA') return 'PA';
    if (type === 'TV') return `TV,SR,${src},STAN,${tv.stan},SYNC,${tv.sync}${tv.sync === 'SELECT' ? `,LINE,${tv.line},FLD,${tv.fld}` : ''}`;
    const { ht, hv, hv2 } = this.hold[type];
    return `${type},SR,${src},HT,${ht}${ht === 'OFF' ? '' : `,HV,${sci(hv)}s`}${/[12]$/.test(ht) ? `,HV2,${sci(hv2)}s` : ''}`;
  }

  // The pairs after the type, all checked before any is taken. An edge on a channel that is off goes to the power line.
  private select([type, ...rest]: string[]): boolean {
    const of = Object.fromEntries(Array.from({ length: rest.length / 2 }, (_, k) => [rest[2 * k], rest[2 * k + 1]])) as Record<string, string | undefined>;
    if (rest.length % 2 || !(type === 'TV' || type in HOLDS)) return false;
    const src = of.SR === 'LINE' ? -1 : /^C[1-4]$/.test(of.SR ?? '') ? +of.SR![1] - 1 : NaN, off = !this.on(src);
    if (Number.isNaN(src) || ((src < 0 || off) && type !== 'EDGE')) return false;
    if (!(type === 'TV' ? this.video(of) : this.holding(type, of))) return false;
    this.type = type as Type;
    this.src = off ? -1 : src;
    return true;
  }
  private holding(type: string, { HT, HV, HV2 }: Record<string, string | undefined>) {
    const h = this.hold[type], ht = HT ?? h.ht, hv = HV ? seconds(HV) : h.hv, hv2 = HV2 ? seconds(HV2) : h.hv2;
    if (!HOLDS[type as 'EDGE'].includes(ht) || !(hv > 0) || !(hv2 > 0) || (/[12]$/.test(ht) && hv2 < hv)) return false;
    const [lo, hi] = type === 'EDGE' ? [80e-9, 1.5] : [2e-9, 4.2], keep = (v: number) => Math.min(hi, Math.max(lo, v));
    this.hold[type] = { ht, hv: keep(hv), hv2: keep(hv2) };
    return true;
  }
  // With no pairs it goes to NTSC, line 1.
  private video({ STAN = 'NTSC', SYNC = 'SELECT', LINE, FLD }: Record<string, string | undefined>) {
    if (LINE || FLD) this.hung = true;
    if (this.hung || !STDS.includes(STAN) || !['ANY', 'SELECT'].includes(SYNC)) return false;
    this.tv = { stan: STAN, sync: SYNC, line: 1, fld: 0 };
    return true;
  }

  // C<k>:TRLV and the others: asked, the source's; written, they make that channel the source. One of two levels stops
  // at the other.
  channel(k: number, key: string, arg: string | null, attn: number): string | null {
    if (!['TRLV', 'TRLV2', 'TRSL', 'TRCP'].includes(key)) return null;
    const mine = this.each[this.type], at = Math.max(0, this.src), two = this.type === 'SLEW' || this.type === 'RUNT';
    if (arg === null && this.type === 'TV') return ''; // the real one doesn't answer
    if (arg === null) return `C${k + 1}:${key} ${{ TRLV: `${sci(mine.levels[at])}V`, TRLV2: `${sci(mine.lowers[at])}V`, TRSL: mine.slope, TRCP: mine.coupling }[key]}`;
    if (!this.on(k) || (key === 'TRSL' && !['POS', 'NEG', 'WINDOW'].includes(arg))) return null;
    this.src = k;
    const v = +arg.replace('V', '') * attn;
    if (key === 'TRLV') mine.levels[k] = two ? Math.max(v, mine.lowers[k]) : v;
    else if (key === 'TRLV2') mine.lowers[k] = Math.min(v, mine.levels[k]);
    else mine[key === 'TRSL' ? 'slope' : 'coupling'] = arg;
    return '';
  }
}
