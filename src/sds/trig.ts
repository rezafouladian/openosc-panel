// The SDS1000X-E's trigger: the types its TRSE command knows, in the panel's words and as commands. From Siglent's
// programming guide RC01-E02A (2018, which names the SDS1000X-E) and the SDS1000X-E user manual; of these only the edge
// trigger has been tried on the bench scope. Window, pattern and serial triggers have no command that selects them: they
// show as 'other', set on the scope.
type SdsSlope = 'POS' | 'NEG' | 'WINDOW'; // WINDOW: either edge, the edge trigger's alone
export type SdsTrigType = 'edge' | 'slew' | 'glit' | 'intv' | 'runt' | 'drop' | 'tv';
// How a time is compared: shorter, longer, between two, outside two. The scope's letters after P (pulse, runt) or I
// (rise / fall time, interval).
export type SdsLimit = 'S' | 'L' | '2' | '1';
export type SdsStd = keyof typeof VIDEO_STDS;
export type SdsTrig = {
  type: SdsTrigType | 'other';
  name: string; // the scope's own word for the type
  src: number; // a channel, LINE_SRC, -1: another
  level: number; lower: number; // V at the probe's tip; lower: the second level of a rise time and a runt, `level` then the upper
  slope: SdsSlope;
  coupling: string;
  holdoff: number; // s, 0: off (the edge trigger's)
  limit: SdsLimit; t: number; t2: number; // s; t2: the longer of two
  std: SdsStd; line: number; field: number; // line 0: any
};
export const LINE_SRC = -2;
export const TRIG_DEFAULT: SdsTrig = {
  type: 'edge', name: 'EDGE', src: 0, level: 0, lower: 0, slope: 'POS', coupling: 'DC', holdoff: 0,
  limit: 'S', t: 1e-6, t2: 2e-6, std: 'NTSC', line: 0, field: 1,
};
export const SDS_HOLDOFF = { lo: 80e-9, hi: 1.5 }, SDS_TRIG_TIME = { lo: 2e-9, hi: 4.2 };
// The lines each field may be asked for (the guide's table; a custom standard's are set on the scope: its longest).
export const VIDEO_STDS = {
  NTSC: [263, 262], PAL: [313, 312], '720P/50': [750], '720P/60': [750], '1080P/50': [1125], '1080P/60': [1125],
  '1080I/50': [563, 562], '1080I/60': [563, 562], CUST: Array<number>(8).fill(2000),
};
export const linesOf = ({ std, field }: Pick<SdsTrig, 'std' | 'field'>) => VIDEO_STDS[std][field - 1] ?? VIDEO_STDS[std][0];

const LETTER: Partial<Record<SdsTrig['type'], 'P' | 'I'>> = { glit: 'P', runt: 'P', slew: 'I', intv: 'I' };
export const hasLimit = (type: SdsTrig['type']) => type in LETTER;
export const hasLower = (type: SdsTrig['type']) => type === 'slew' || type === 'runt';
// Whether the level counts: not for video (the scope finds the sync), the power line, or a type the panel doesn't know.
export const hasLevel = ({ type, src }: Pick<SdsTrig, 'type' | 'src'>) => src >= 0 && type !== 'tv' && type !== 'other';

// ---------------------------------------------------------------- read
// "1.43E-06S", "2.00E-09s", "2.8mS": seconds.
const SCALE: Record<string, number> = { '': 1, N: 1e-9, U: 1e-6, M: 1e-3 };
function secondsOf(a = ''): number {
  const m = /^([\d.]+(?:E[-+]?\d+)?)\s*([NUM]?)S?$/i.exec(a);
  return m ? +(+m[1] * SCALE[m[2].toUpperCase()]).toPrecision(6) : NaN;
}
const srcOf = (a = '') => (a === 'LINE' ? LINE_SRC : /^C[1-4]$/.test(a) ? +a.slice(1) - 1 : -1);
const isType = (a: string): a is SdsTrigType => ['edge', 'slew', 'glit', 'intv', 'runt', 'drop', 'tv'].includes(a);

// What a TRSE? answer says ("TRSE GLIT,SR,C1,HT,P2,HV,2.00E-09s,HV2,3.00E-09s"): the type, and what goes with it. The
// rest is not in it, and stays as the panel last had it.
export function triggerOf(answer: string): Partial<SdsTrig> & Pick<SdsTrig, 'type' | 'name' | 'src'> {
  const [name = '', ...rest] = answer.replace(/^\S+\s+/, '').split(',').map((x) => x.trim().toUpperCase());
  const of = (key: string) => { const k = rest.findIndex((x, i) => i % 2 === 0 && x === key); return k < 0 ? undefined : rest[k + 1]; };
  const id = name.toLowerCase(), type = isType(id) ? id : 'other', t = secondsOf(of('HV')), t2 = secondsOf(of('HV2')), hold = of('HT') ?? '';
  return {
    type, name, src: srcOf(of('SR')),
    ...(type === 'edge' ? { holdoff: hold === 'TI' && t > 0 ? t : 0 } : t > 0 && { t }),
    ...(t2 > 0 && { t2 }),
    ...(hasLimit(type) && 'SL21'.includes(hold.slice(1)) && hold[1] ? { limit: hold[1] as SdsLimit } : {}),
    ...(type === 'tv' ? videoOf(of) : {}),
  };
}
function videoOf(of: (key: string) => string | undefined): Partial<SdsTrig> {
  const std = of('STAN') ?? '';
  return {
    ...(std in VIDEO_STDS && { std: std as SdsStd }),
    line: of('SYNC') === 'SELECT' ? +(of('LINE') ?? 1) || 1 : 0,
    field: +(of('FLD') ?? 1) || 1,
  };
}

// ---------------------------------------------------------------- write
// A time with its unit, as the guide's examples give them.
function timeArg(s: number) {
  const [k, unit] = s < 1e-6 ? [1e9, 'nS'] : s < 1e-3 ? [1e6, 'uS'] : s < 1 ? [1e3, 'mS'] : [1, 'S'];
  return `${+(s * (k as number)).toPrecision(4)}${unit}`;
}
// Type, source and conditions, as TRSE's pairs. Every command is under 48 characters (over USB a longer message hangs the scope), so
// a video line goes on its own: the guide lets a command name only the pairs to change.
function selected(tr: SdsTrig): string[] {
  const head = `TRSE ${tr.type.toUpperCase()},SR,${tr.src === LINE_SRC ? 'LINE' : `C${tr.src + 1}`}`;
  if (tr.type === 'edge') return [`${head},HT,${tr.holdoff ? `TI,HV,${timeArg(tr.holdoff)}` : 'OFF'}`];
  if (tr.type === 'drop') return [`${head},HT,TI,HV,${timeArg(tr.t)}`];
  if (tr.type === 'tv') {
    if (!tr.line) return [`${head},STAN,${tr.std},SYNC,ANY`];
    const line = `${head},LINE,${tr.line}`, field = `FLD,${tr.field}`;
    // A custom standard may have one field, as set on the scope: its field goes apart, so that the line is taken anyway.
    const where = tr.std === 'CUST' ? [line, `${head},${field}`] : [VIDEO_STDS[tr.std].length > 1 ? `${line},${field}` : line];
    return [`${head},STAN,${tr.std},SYNC,SELECT`, ...where];
  }
  const two = tr.limit === '2' || tr.limit === '1';
  return [`${head},HT,${LETTER[tr.type]}${tr.limit},HV,${timeArg(tr.t)}${two ? `,HV2,${timeArg(tr.t2)}` : ''}`];
}

// The commands from one trigger to another. attn: the source's probe ratio: a level is written at the scope's input,
// not the probe's tip, though read back at the tip (live, 2026-12-19: `C1:TRLV 0.2` on a ×10 probe read back 2.00 V; a
// 2 V drag sent as 2 went to the top of the range). TRLV2 is taken to be the same.
export function triggerCommands(prev: SdsTrig, cur: SdsTrig, attn: number): string[] {
  if (cur.type === 'other' || cur.src === -1) return [];
  const pick = selected(cur), was = prev.type === 'other' || prev.src === -1 ? '' : selected(prev).join();
  const out = pick.join() === was ? [] : pick;
  if (!hasLevel(cur)) return out;
  const ch = `C${cur.src + 1}`, volts = (v: number) => +(v / attn).toPrecision(6);
  const upper = cur.level !== prev.level ? [`${ch}:TRLV ${volts(cur.level)}`] : [];
  const lower = hasLower(cur.type) && cur.lower !== prev.lower ? [`${ch}:TRLV2 ${volts(cur.lower)}`] : [];
  // The scope keeps the lower under the upper: moving down, the lower goes first.
  return [...out, ...(cur.level < prev.level ? [...lower, ...upper] : [...upper, ...lower]),
    ...(cur.slope !== prev.slope ? [`${ch}:TRSL ${cur.slope}`] : []),
    ...(cur.coupling !== prev.coupling ? [`${ch}:TRCP ${cur.coupling}`] : [])];
}

// ---------------------------------------------------------------- edits
// A new type, with a source and slope it takes: the power line and either edge are the edge trigger's alone.
export function withType(tr: SdsTrig, type: SdsTrigType, on: number): Partial<SdsTrig> {
  const src = tr.src >= 0 || (type === 'edge' && tr.src === LINE_SRC) ? tr.src : Math.max(0, on);
  return { type, src, ...(type !== 'edge' && tr.slope === 'WINDOW' ? { slope: 'POS' } : {}), ...(hasLower(type) && tr.lower > tr.level ? { lower: tr.level } : {}) };
}
// A new way to compare: two times in order.
export const withLimit = (tr: SdsTrig, limit: SdsLimit): Partial<SdsTrig> =>
  ({ limit, ...((limit === '2' || limit === '1') && tr.t2 <= tr.t ? { t: Math.min(tr.t, SDS_TRIG_TIME.hi / 2), t2: Math.min(tr.t * 2, SDS_TRIG_TIME.hi) } : {}) });
// A new video standard: a field and line it has.
export function withStd(tr: SdsTrig, std: SdsStd): Partial<SdsTrig> {
  const field = Math.min(tr.field, VIDEO_STDS[std].length);
  return { std, field, line: Math.min(tr.line, linesOf({ std, field })) };
}
