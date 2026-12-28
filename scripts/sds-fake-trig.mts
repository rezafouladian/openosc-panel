// The simulated SDS1204X-E's trigger and acquisition settings (TRSE, TRLV, TRLV2, TRSL, TRCP, ACQW), by Siglent's
// programming guide RC01-E02A, not measured, but for what the bench scope showed of the edge trigger: one level, slope and
// coupling for every channel, a level written at the input and read at the probe's tip. A command the guide doesn't allow is an error.
type Type = 'EDGE' | 'SLEW' | 'GLIT' | 'INTV' | 'RUNT' | 'DROP' | 'TV';
const HOLDS: Record<Exclude<Type, 'TV'>, string[]> = {
  EDGE: ['TI', 'OFF'], DROP: ['TI'], GLIT: ['PS', 'PL', 'P2', 'P1'], RUNT: ['PS', 'PL', 'P2', 'P1'], SLEW: ['IS', 'IL', 'I2', 'I1'], INTV: ['IS', 'IL', 'I2', 'I1'],
};
const LINES: Record<string, number[]> = { NTSC: [263, 262], PAL: [313, 312], '720P/50': [750], '720P/60': [750], '1080P/50': [1125], '1080P/60': [1125], '1080I/50': [563, 562], '1080I/60': [563, 562], CUST: [800] };
const ACQ = ['SAMPLING', 'PEAK_DETECT', 'AVERAGE', 'HIGH_RES'];
export const sci = (v: number) => v.toExponential(2).toUpperCase().replace(/E([-+])(\d)$/, (_m, s: string, d: string) => `E${s}0${d}`); // 5.00E-04
const seconds = (a: string) => { const m = /^([\d.]+)([NUM]?)S$/.exec(a); return m ? +m[1] * { '': 1, N: 1e-9, U: 1e-6, M: 1e-3 }[m[2]]! : NaN; };

export class FakeSdsTrig {
  type: Type | 'PA' = 'EDGE'; // PA: a type set on the scope that TRSE can't select
  src = 0; // -1: LINE
  hold: Record<string, { ht: string; hv: number; hv2: number }> = Object.fromEntries(Object.entries(HOLDS).map(([k, h]) => [k, { ht: k === 'EDGE' ? 'OFF' : h[0], hv: 1e-6, hv2: 2e-6 }]));
  tv = { stan: 'NTSC', sync: 'ANY', line: 1, fld: 1 };
  levels = [0.88, 0.88, 0.88, 0.88];
  lowers = [0, 0, 0, 0];
  slopes = ['NEG', 'NEG', 'NEG', 'NEG'];
  couplings = ['DC', 'DC', 'DC', 'DC'];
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
    if (type === 'TV') return `TV,SR,${src},STAN,${tv.stan},SYNC,${tv.sync}${tv.sync === 'SELECT' ? `,LINE,${tv.line}${LINES[tv.stan].length > 1 ? `,FLD,${tv.fld}` : ''}` : ''}`;
    const { ht, hv, hv2 } = this.hold[type];
    return `${type},SR,${src},HT,${ht}${ht === 'OFF' ? '' : `,HV,${sci(hv)}s`}${/[12]$/.test(ht) ? `,HV2,${sci(hv2)}s` : ''}`;
  }

  // The pairs after the type, all checked before any is taken.
  private select([type, ...rest]: string[]): boolean {
    const of = Object.fromEntries(Array.from({ length: rest.length / 2 }, (_, k) => [rest[2 * k], rest[2 * k + 1]])) as Record<string, string | undefined>;
    if (rest.length % 2 || !(type === 'TV' || type in HOLDS)) return false;
    const src = of.SR === 'LINE' ? -1 : /^C[1-4]$/.test(of.SR ?? '') ? +of.SR![1] - 1 : NaN;
    if (Number.isNaN(src) || (src < 0 && type !== 'EDGE')) return false;
    if (!(type === 'TV' ? this.video(of) : this.holding(type, of))) return false;
    this.type = type as Type;
    this.src = src;
    if (type !== 'EDGE') this.slopes = this.slopes.map((s) => (s === 'WINDOW' ? 'POS' : s));
    return true;
  }
  private holding(type: string, { HT, HV, HV2 }: Record<string, string | undefined>) {
    const h = this.hold[type], ht = HT ?? h.ht, hv = HV ? seconds(HV) : h.hv, hv2 = HV2 ? seconds(HV2) : h.hv2;
    if (!HOLDS[type as 'EDGE'].includes(ht) || !(hv > 0) || !(hv2 > 0) || (/[12]$/.test(ht) && hv2 < hv)) return false;
    const [lo, hi] = type === 'EDGE' ? [80e-9, 1.5] : [2e-9, 4.2], keep = (v: number) => Math.min(hi, Math.max(lo, v));
    this.hold[type] = { ht, hv: keep(hv), hv2: keep(hv2) };
    return true;
  }
  private video({ STAN, SYNC, LINE, FLD }: Record<string, string | undefined>) {
    const v = { stan: STAN ?? this.tv.stan, sync: SYNC ?? this.tv.sync, line: +(LINE ?? this.tv.line), fld: +(FLD ?? this.tv.fld) }, lines = LINES[v.stan];
    if (!lines || !['ANY', 'SELECT'].includes(v.sync) || (LINE && v.sync !== 'SELECT') || (FLD && lines.length < 2)) return false;
    v.fld = Math.min(v.fld, lines.length);
    v.line = Math.min(v.line, lines[v.fld - 1]);
    this.tv = v;
    return true;
  }

  // C<k>:TRLV and the others: one for every channel, whose write makes that channel the source.
  channel(k: number, key: string, arg: string | null, attn: number): string | null {
    const all: Record<string, (number | string)[]> = { TRLV: this.levels, TRLV2: this.lowers, TRSL: this.slopes, TRCP: this.couplings };
    const list = all[key];
    if (!list) return null;
    if (arg === null) return `C${k + 1}:${key} ${typeof list[k] === 'number' ? `${sci(list[k])}V` : list[k]}`;
    if (key === 'TRSL' && !(arg === 'POS' || arg === 'NEG' || (arg === 'WINDOW' && this.type === 'EDGE'))) return null;
    const v = key === 'TRSL' || key === 'TRCP' ? arg : +arg.replace('V', '') * attn;
    this.src = k;
    list.fill(key === 'TRLV2' ? Math.min(+v, this.levels[k]) : v);
    if (key === 'TRLV') this.lowers.fill(Math.min(this.lowers[k], +v));
    return '';
  }
}
