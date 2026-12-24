// The simulated Tektronix scope's A trigger (scripts/tek-fake.mts): its settings as the MDO3104 keeps them (fw 1.31,
// 2026-12-23). One source for every type; a runt and a rise time refuse a line or LINE (event 141), any type AUX (no such
// input on four channels); a level above the upper one pushes it up, an upper one below pulls the level down; the
// edge's coupling is refused while another type is on (221), and setup and hold's data on its clock's source; a source
// made the clock leaves the pattern and the data. It fires whatever is set (the signals sit at the trigger).
type Row = [RegExp, ((m: RegExpExecArray) => string) | null, ((m: RegExpExecArray, arg: string) => void) | null];
type Env = { header: (path: string) => RegExp; f: (v: number) => string; event: (code: number, text: string) => void; long: () => boolean; dig: { thr: number[] }; reach: (k: number) => number };

const WORDS: Record<string, string[]> = {
  slope: ['RISe', 'FALL', 'EITHer'], coup: ['DC', 'AC', 'HFRej', 'LFRej', 'NOISErej'], mode: ['AUTO', 'NORMal'], type: ['EDGE', 'LOGIc', 'PULSe', 'BUS', 'VIDeo'],
  pulse: ['RUNt', 'WIDth', 'TRANsition', 'TIMEOut'], logic: ['LOGIC', 'SETHold'], pol2: ['POSitive', 'NEGative'], pol3: ['POSitive', 'NEGative', 'EITher'],
  width: ['LESSthan', 'MOREthan', 'EQual', 'UNEQual', 'WIThin', 'OUTside'], stays: ['STAYSHigh', 'STAYSLow', 'EITher'], runt: ['OCCURS', 'LESSthan', 'MOREthan', 'EQual', 'UNEQual'],
  rise: ['SLOWer', 'FASTer', 'EQual', 'UNEQual'], fn: ['AND', 'NANd', 'NOR', 'OR'], pattern: ['TRUe', 'FALSe', 'LESSthan', 'MOREthan', 'EQual', 'UNEQual'], edge: ['RISe', 'FALL'],
  level: ['HIGH', 'LOW', 'X'], sync: ['ODD', 'EVEN', 'ALLFields', 'ALLLines', 'NUMERic'],
  std: ['NTSc', 'PAL', 'SECAM', 'BILevelcustom', 'TRILevelcustom', 'HD480P60', 'HD576P50', 'HD720P30', 'HD720P50', 'HD720P60', 'HD875I60', 'HD1080P24', 'HD1080SF24', 'HD1080I50', 'HD1080I60', 'HD1080P25', 'HD1080P30', 'HD1080P50', 'HD1080P60'],
};
const short = (w: string) => w.replace(/[a-z].*$/, '');
const SOURCE = /^(CH[1-4]|D(\d|1[0-5]))$/;

export class FakeTrig {
  src = 'CH1';
  levels = [1.2, 0, 0, 0];
  uppers = [1.2, 0.8, 0.8, 0.8];
  // Each word setting by its path under TRIGger:A:, in full ("LESSthan"); numbers by theirs.
  word: Record<string, [string, string]> = {
    'EDGE:SLOpe': ['slope', 'RISe'], 'EDGE:COUPling': ['coup', 'DC'], MODe: ['mode', 'AUTO'], TYPe: ['type', 'EDGE'], 'PULse:CLAss': ['pulse', 'WIDth'], 'LOGIc:CLAss': ['logic', 'LOGIC'],
    'PULSEWidth:POLarity': ['pol2', 'POSitive'], 'PULSEWidth:WHEn': ['width', 'LESSthan'], 'TIMEOut:POLarity': ['stays', 'STAYSHigh'], 'RUNT:POLarity': ['pol3', 'POSitive'], 'RUNT:WHEn': ['runt', 'OCCURS'],
    'TRANsition:POLarity': ['pol3', 'POSitive'], 'TRANsition:WHEn': ['rise', 'SLOWer'], 'LOGIc:FUNCtion': ['fn', 'AND'], 'LOGIc:PATtern:WHEn': ['pattern', 'TRUe'], 'LOGIc:INPut:CLOCk:EDGE': ['edge', 'RISe'],
    'SETHold:CLOCk:EDGE': ['edge', 'RISe'], 'VIDeo:STANdard': ['std', 'NTSc'], 'VIDeo:SYNC': ['sync', 'ALLLines'], 'VIDeo:POLarity': ['pol2', 'POSitive'],
  };
  // Seconds, each with its limits and step.
  time: Record<string, [number, number, number, number]> = {
    'HOLDoff:TIMe': [20e-9, 20e-9, 8, 0.8e-9], 'PULSEWidth:WIDth': [8e-9, 4e-9, 8, 0.8e-9], 'TIMEOut:TIMe': [8e-9, 4e-9, 8, 0.8e-9], 'RUNT:WIDth': [8e-9, 4e-9, 8, 0.8e-9], 'TRANsition:DELTatime': [8e-9, 4e-9, 8, 0.8e-9],
    'LOGIc:PATtern:DELTatime': [8e-9, 4e-9, 8, 0.8e-9], 'SETHold:SETTime': [8e-9, -0.5e-9, 1.024e-3, 0.5e-9], 'SETHold:HOLDTime': [8e-9, 1e-9, 1.024e-3, 0.5e-9],
  };
  limits = [8e-9, 12e-9];
  inputs: Record<string, string> = {};
  clock = 'NONE';
  setHold = { clock: 'CH1', data: [] as string[] };
  line = 1;
  // The words the checks look at.
  get slope() { return this.word['EDGE:SLOpe'][1].toUpperCase(); }
  get mode() { return this.word.MODe[1].toUpperCase(); }
  get type() { return this.word.TYPe[1].toUpperCase(); }

  table({ header, f, event, long, dig, reach }: Env): Row[] {
    const say = (w: string) => (long() ? w.toUpperCase() : short(w)), bad = (what: string) => event(141, `Invalid character data; Invalid enumeration; ${what}`);
    const words = Object.keys(this.word).map((path): Row => [header(`TRIGger:A:${path}`), () => say(this.word[path][1]), (_m, a) => {
      const u = a.toUpperCase(), w = WORDS[this.word[path][0]].find((x) => x.toUpperCase().startsWith(u) && u.startsWith(short(x)));
      if (!w) return bad(`${path} ${a}`);
      if (path === 'EDGE:COUPling' && this.type !== 'EDGE') return event(221, `Settings conflict; ${path}`);
      const progressive = /^(HD\d+P|BIL|TRIL)/.test(path === 'VIDeo:STANdard' ? w : this.word['VIDeo:STANdard'][1]);
      if (path === 'VIDeo:SYNC' && progressive && /^(ODD|EVEN)$/.test(w)) return event(221, `Settings conflict; TRIGger:A:${path} ${a}`);
      this.word[path][1] = w;
      if (path === 'VIDeo:STANdard' && progressive && /^(ODD|EVEN)$/.test(this.word['VIDeo:SYNC'][1])) this.word['VIDeo:SYNC'][1] = 'ALLFields';
    }]);
    const times = Object.keys(this.time).map((path): Row => [header(`TRIGger:A:${path}`), () => f(this.time[path][0]), (_m, a) => {
      const [, lo, hi, step] = this.time[path], v = Math.min(hi, Math.max(lo, +a));
      this.time[path][0] = +(Math.round(v / step) * step).toPrecision(5);
    }]);
    const source = (path: string, ok: RegExp): Row => [header(`TRIGger:A:${path}:SOUrce`), () => this.src, (_m, a) => { const u = a.toUpperCase(); if (ok.test(u)) this.src = u; else bad(`${path}:SOUrce ${a}`); }];
    const any = /^(CH[1-4]|D(\d|1[0-5])|LINE)$/, channel = /^CH[1-4]$/;
    // Within ±8 divisions as read; the level itself stays, and is back with the V/div (live).
    const shown = (k: number, v: number) => f(Math.min(reach(k), Math.max(-reach(k), v)));
    const lower = (k: number, v: number) => { this.levels[k] = v; this.uppers[k] = Math.max(this.uppers[k], v); };
    const upper = (k: number, v: number) => { this.uppers[k] = v; this.levels[k] = Math.min(this.levels[k], v); };
    return [
      ...words, ...times, source('EDGE', any), source('PULSEWidth', any), source('TIMEOut', any), source('RUNT', channel), source('TRANsition', channel), source('VIDeo', channel),
      [/^TRIG(?:GER)?:A:(?:LEV(?:EL)?|LOW(?:ERTHRESHOLD)?):CH([1-4])$/, (m) => shown(+m[1] - 1, this.levels[+m[1] - 1]), (m, a) => lower(+m[1] - 1, +a)],
      [/^TRIG(?:GER)?:A:UPP(?:ERTHRESHOLD)?:CH([1-4])$/, (m) => shown(+m[1] - 1, this.uppers[+m[1] - 1]), (m, a) => upper(+m[1] - 1, +a)],
      [/^TRIG(?:GER)?:A:LEV(?:EL)?:D(\d+)$/, (m) => f(dig.thr[+m[1] < 8 ? 0 : 1]), (m, a) => { dig.thr[+m[1] < 8 ? 0 : 1] = +a; }],
      [header('TRIGger:A:PULSEWidth:LOWLimit'), () => f(this.limits[0]), (_m, a) => { this.limits = [+a, Math.max(this.limits[1], +a)]; }],
      [header('TRIGger:A:PULSEWidth:HIGHLimit'), () => f(this.limits[1]), (_m, a) => { this.limits = [Math.min(this.limits[0], +a), +a]; }],
      [header('TRIGger:A:LOGIc:INPut:CLOCk:SOUrce'), () => say(this.clock === 'NONE' ? 'NONe' : this.clock), (_m, a) => { this.clock = a.toUpperCase(); delete this.inputs[this.clock]; }],
      [/^TRIG(?:GER)?:A:LOGI(?:C)?:INP(?:UT)?:(CH[1-4]|D\d+)$/, (m) => this.inputs[m[1]] ?? 'X', (m, a) => { this.inputs[m[1]] = a.toUpperCase(); }],
      [header('TRIGger:A:SETHold:CLOCk:SOUrce'), () => this.setHold.clock, (_m, a) => { this.setHold = { clock: a.toUpperCase(), data: this.setHold.data.filter((x) => x !== a.toUpperCase()) }; }],
      [header('TRIGger:A:SETHold:DATa:SOUrce'), () => this.setHold.data.join(',') || say('NONe'), (_m, a) => {
        const data = a.toUpperCase().split(',').filter((x) => SOURCE.test(x));
        if (data.includes(this.setHold.clock)) event(221, 'Settings conflict; Data source cannot be same as clock source'); else this.setHold.data = data;
      }],
      [header('TRIGger:A:VIDeo:LINE'), () => String(this.line), (_m, a) => { this.line = Math.min(525, Math.max(1, Math.round(+a))); }],
    ];
  }
}
