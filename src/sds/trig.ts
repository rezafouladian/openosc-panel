// The SDS1000X-E's trigger: the types its TRSE command knows, in the panel's words and as commands. From Siglent's
// programming guide RC01-E02A (2018, which names the SDS1000X-E) and what the bench SDS1204X-E took of it (2026-12-28).
// The scope keeps each type's own conditions, levels (a channel each), slope and coupling. Window, pattern and serial
// triggers have no command that selects them: they show as 'other', set on the scope.
type SdsSlope = 'POS' | 'NEG' | 'WINDOW'; // WINDOW: either edge, the edge trigger's alone
export type SdsTrigType = 'edge' | 'slew' | 'glit' | 'intv' | 'runt' | 'drop' | 'tv';
// How a time is compared: shorter, longer, between two, outside two. The scope's letters after P (pulse, runt) or I
// (rise / fall time, interval).
export type SdsLimit = 'S' | 'L' | '2' | '1';
export type SdsTrig = {
  type: SdsTrigType | 'other';
  name: string; // the scope's own word for the type
  src: number; // a channel, LINE_SRC, -1: another
  level: number; lower: number; // V at the probe's tip; lower: the second level of a rise time and a runt, `level` then the upper
  slope: SdsSlope;
  coupling: string;
  holdoff: number; // s, 0: off (the edge trigger's)
  limit: SdsLimit; t: number; t2: number; // s; t2: the longer of two
  std: string; line: number; // line 0: any
};
export const LINE_SRC = -2;
export const TRIG_DEFAULT: SdsTrig = {
  type: 'edge', name: 'EDGE', src: 0, level: 0, lower: 0, slope: 'POS', coupling: 'DC', holdoff: 0,
  limit: 'S', t: 1e-6, t2: 2e-6, std: 'NTSC', line: 0,
};
export const SDS_HOLDOFF = { lo: 80e-9, hi: 1.5 }, SDS_TRIG_TIME = { lo: 2e-9, hi: 4.2 };
// The video standards TRSE takes. The guide's others (720P/50 … 1080I/60) make the scope ignore the whole command: they
// are set on the scope.
export const VIDEO_STDS = ['NTSC', 'PAL', 'CUST'];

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
    ...(type === 'tv' && videoOf(of)),
  };
}
const videoOf = (of: (key: string) => string | undefined) => ({ std: of('STAN') ?? 'NTSC', line: of('SYNC') === 'SELECT' ? +(of('LINE') ?? 1) || 1 : 0 });

// The source's levels, slope and coupling (asked through any channel, the scope tells the source's). With a video trigger it
// answers none of these, so they are not asked for in the status line, where the answers go by their place, and SAST?
// makes sure that an answer comes. Under 48 characters, so one message over USB.
export const levelQuery = ({ type, src }: SdsTrig) =>
  ['TRLV', ...(hasLower(type) ? ['TRLV2'] : []), 'TRSL', 'TRCP'].map((q) => `C${src + 1}:${q}?;:`).join('') + 'SAST?';
export function levelsOf(answers: readonly string[]): Partial<SdsTrig> {
  const of = (key: string) => answers.find((a) => a.slice(3).startsWith(`${key} `))?.slice(4 + key.length).trim();
  const level = parseFloat(of('TRLV') ?? ''), lower = parseFloat(of('TRLV2') ?? ''), slope = of('TRSL'), coupling = of('TRCP');
  return {
    ...(Number.isFinite(level) && { level }), ...(Number.isFinite(lower) && { lower }), ...(coupling && { coupling }),
    ...(slope && { slope: slope === 'WINDOW' || slope === 'NEG' ? slope : 'POS' }),
  };
}

// ---------------------------------------------------------------- write
// A time with its unit, as the guide's examples give them.
function timeArg(s: number) {
  const [k, unit] = s < 1e-6 ? [1e9, 'nS'] : s < 1e-3 ? [1e6, 'uS'] : s < 1 ? [1e3, 'mS'] : [1, 'S'];
  return `${+(s * (k as number)).toPrecision(4)}${unit}`;
}
// A type's conditions, as TRSE's pairs, in under 48 characters with the rest (over USB a longer message hangs the scope).
// Never a video line: after the guide's own PAL example (LINE,300,FLD,2) the bench scope answered no command, on any
// interface, until it was switched off and on. It is set on the scope.
function conditions(tr: SdsTrig): string {
  if (tr.type === 'edge') return `HT,${tr.holdoff ? `TI,HV,${timeArg(tr.holdoff)}` : 'OFF'}`;
  if (tr.type === 'drop') return `HT,TI,HV,${timeArg(tr.t)}`;
  if (tr.type === 'tv') return `STAN,${tr.std},SYNC,ANY`;
  const two = tr.limit === '2' || tr.limit === '1';
  return `HT,${LETTER[tr.type]}${tr.limit},HV,${timeArg(tr.t)}${two ? `,HV2,${timeArg(tr.t2)}` : ''}`;
}
// Type and source, with the conditions only where they were changed: a type picked comes with its own. But for video, which
// without them goes to NTSC, line 1.
function selected(prev: SdsTrig, cur: SdsTrig): string[] {
  const now = conditions(cur), tv = cur.type === 'tv', edited = now !== conditions({ ...prev, type: cur.type }) || (tv && cur.line !== prev.line);
  if (cur.type === prev.type && cur.src === prev.src && !edited) return [];
  return [`TRSE ${cur.type.toUpperCase()},SR,${cur.src === LINE_SRC ? 'LINE' : `C${cur.src + 1}`}${edited || tv ? `,${now}` : ''}`];
}

// The commands from one trigger to another. source: its channel, if it is one. A level is written at the scope's input,
// not the probe's tip, though read back at the tip (live, 2026-12-19: `C1:TRLV 0.2` on a ×10 probe read back 2.00 V; a
// 2 V drag sent as 2 went to the top of the range; TRLV2 the same). Through a channel that is off nothing is sent: the
// scope then takes the power line for its edge trigger, and ignores the source of another type.
export function triggerCommands(prev: SdsTrig, cur: SdsTrig, source?: { attn: number; on: boolean }): string[] {
  if (cur.type === 'other' || cur.src === -1 || source?.on === false) return [];
  const out = selected(prev, cur);
  if (!hasLevel(cur)) return out;
  const ch = `C${cur.src + 1}`, volts = (v: number) => +(v / (source?.attn || 1)).toPrecision(6);
  const upper = cur.level !== prev.level ? [`${ch}:TRLV ${volts(cur.level)}`] : [];
  const lower = hasLower(cur.type) && cur.lower !== prev.lower ? [`${ch}:TRLV2 ${volts(cur.lower)}`] : [];
  // The scope stops one level at the other: moving down, the lower goes first.
  return [...out, ...(cur.level < prev.level ? [...lower, ...upper] : [...upper, ...lower]),
    ...(cur.slope !== prev.slope ? [`${ch}:TRSL ${cur.slope}`] : []),
    ...(cur.coupling !== prev.coupling ? [`${ch}:TRCP ${cur.coupling}`] : [])];
}

// ---------------------------------------------------------------- edits
// A new type, with a source it takes: a channel that is on (`on`: which are), or, for an edge, the power line.
export function withType(tr: SdsTrig, type: SdsTrigType, on: readonly boolean[]): Partial<SdsTrig> {
  const keep = on[tr.src] || (type === 'edge' && tr.src === LINE_SRC);
  return { type, src: keep ? tr.src : Math.max(0, on.indexOf(true)), ...(type === 'tv' && { line: 0, ...(!VIDEO_STDS.includes(tr.std) && { std: 'NTSC' }) }) };
}
// A new way to compare: two times in order.
export const withLimit = (tr: SdsTrig, limit: SdsLimit): Partial<SdsTrig> =>
  ({ limit, ...((limit === '2' || limit === '1') && tr.t2 <= tr.t ? { t: Math.min(tr.t, SDS_TRIG_TIME.hi / 2), t2: Math.min(tr.t * 2, SDS_TRIG_TIME.hi) } : {}) });
