// Self-check for the device capability record (src/caps/). Run: `npm run check`.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, sep } from 'node:path';
import { assert, passed } from './assert.mts';
import { nums, parseCaps, text, words } from '../src/caps/fields.ts';
import { FW, openoscCaps, openoscProfile } from '../src/caps/openosc.ts';
import { ampLimit, bodeMaxHz, MEM_DEPTHS } from '../src/device.ts';
import { msgText, type Caps } from '../src/caps/index.ts';
import { derivedOff, modeOff } from '../src/caps/derive.ts';

// --- SYST:CAP? parser: the OpenOSC 0.23 line and hantek2xx2-fw's (its docs/scpi.md "Capabilities")
{
  const openosc = parseCaps('MODEL=ZT703S,FW=0.23.31,CHAN=2,REC=524288,GEN=DAC,DMM=25000,INTL=SEL,PAR=1,UPL=1,INST=1,DATA=WAVE;ENV;VIEW;MEAS;SPEC;BODE;DEC;CONT;MENU;LOOKS;BODECTL;TONE,CAL=ZERO;GAIN;INT');
  assert.equal(text(openosc, 'MODEL'), 'ZT703S');
  assert.deepEqual(nums(openosc, 'CHAN'), [2]);
  assert.deepEqual(words(openosc, 'DATA', ['TONE', 'FRAM', 'DEC'] as const), ['DEC', 'TONE'], 'DATA: the known kinds, in reply order');
  assert.deepEqual(words(openosc, 'CAL', ['ZERO', 'GAIN'] as const), ['ZERO', 'GAIN'], 'an unknown value (INT) dropped');
  assert.equal(openosc.TIMEBASE, undefined, 'absent field');

  const hantek = parseCaps('MODEL=2C72,FW=v0.1.0-12-g4a513f1,CHAN=2,GEN=PIN,DATA=WAVE;ENV;FRAM;MEAS,CODES=25,TIMEBASE=5e-9..500,VDIV=0.01;0.02;0.05;0.1;0.2;0.5;1;2;5;10,PROBE=1;10;100;1000,COUP=DC;AC;GND,BWL=20M,SLOPE=POS;NEG;RFAL,ROLL=MODE;0.1,REM=1,TRIGREC=FIXED');
  assert.equal(text(hantek, 'FW'), 'v0.1.0-12-g4a513f1');
  const tb = nums(hantek, 'TIMEBASE');
  assert.deepEqual([tb[0], tb[1], tb[2], tb.at(-2), tb.at(-1), tb.length], [5e-9, 1e-8, 2e-8, 200, 500, 34], `TIMEBASE 5 ns..500 s in 1-2-5 steps: ${tb}`);
  assert.deepEqual(nums(hantek, 'VDIV'), [0.01, 0.02, 0.05, 0.1, 0.2, 0.5, 1, 2, 5, 10]);
  assert.deepEqual(nums(hantek, 'PROBE'), [1, 10, 100, 1000]);
  assert.deepEqual(words(hantek, 'SLOPE', ['POS', 'NEG'] as const), ['POS', 'NEG'], 'RFAL dropped: not a slope this panel knows');
  assert.deepEqual([words(hantek, 'ROLL', ['MODE'] as const), nums(hantek, 'ROLL')], [['MODE'], [0.1]], 'ROLL: own mode, from 0.1 s/div');
  assert.deepEqual(text(hantek, 'TRIGREC'), 'FIXED');
  assert.deepEqual(nums(hantek, 'BWL'), [], '20M is no number');

  assert.deepEqual(parseCaps(''), {}, 'empty reply');
  assert.deepEqual(parseCaps('NAN'), {}, 'no fields');
  assert.deepEqual(parseCaps('MODEL=X,FUTURE=1;2,=3,CHAN=,VDIV=1;;2'), { MODEL: ['X'], VDIV: ['1', '2'] }, 'unknown key, no key, empty value, empty item dropped');
  assert.deepEqual(nums(parseCaps('TIMEBASE=2e-3..1e-3'), 'TIMEBASE'), [], 'a range backwards gives nothing');
  assert.deepEqual(nums(parseCaps('TIMEBASE=1e-3..1e-3'), 'TIMEBASE'), [1e-3], 'one step');
  assert.deepEqual(nums(parseCaps('VDIV=5;1;x;1'), 'VDIV'), [1, 5], 'sorted, unique, non-numbers dropped');
}

// --- OpenOSC adapter: each board on the 0.21, 0.22 and 0.23 level. Values written out (from MODELS and the firmware
// gates as of 0.52.0), never read from device.ts: a fact moved wrong must fail here.
{
  const CAP = 'DATA=WAVE;ENV;VIEW;MEAS;SPEC;BODE;DEC;CONT;MENU;LOOKS;BODECTL;TONE';
  const z702 = openoscCaps('ZT702S', '0.23.31', `MODEL=ZT702S,CHAN=1,GEN=PIN,DMM=9999,INTL=NONE`);
  assert.deepEqual([z702.board, z702.firmware, z702.channels], ['ZT702S', 'OpenOSC 0.23.31', 1]);
  assert.deepEqual(z702.scope.depths, [4096, 8192, 16384, 32768]);
  assert.deepEqual([z702.scope.interleave, z702.scope.swap, z702.tone], [false, false, false], '702: no interleave, no swap, no TONE in its CAP');
  assert.deepEqual(Object.entries(z702.gen.maxHz).filter(([, v]) => v), [['SQU', 5_000_000]], '702: square only, to 5 MHz');
  assert.deepEqual([z702.gen.level, z702.gen.minHz, z702.gen.duty.step, z702.gen.arb, z702.dmm.counts], ['fixed', 0.1, 0.5, null, 9999]);
  assert.deepEqual([z702.session.oneSession, z702.gen.ack, z702.gen.halvesScope], [true, false, false]);
  assert.deepEqual(Object.keys(z702.why).sort(), ['amp', 'arb', 'bode', 'ch2', 'holdoff', 'shapes']);
  assert.equal(msgText(z702.why.ch2), 'The ZT702S has one input');
  assert.equal(msgText(z702.scope.interleaveNote), 'The ZT702S has one input: no interleave.');

  const z703 = openoscCaps('ZT703S', '0.23.31', `MODEL=ZT703S,CHAN=2,${CAP}`);
  assert.deepEqual([z703.channels, z703.scope.swap, z703.tone, z703.gen.level, z703.gen.halvesScope, z703.dmm.counts], [2, true, true, 'dac', true, 25000]);
  assert.deepEqual([z703.gen.maxHz.SIN, z703.gen.maxHz.POS, z703.gen.maxHz.SQU], [223_214, 223_214, 1_000_000], '703 on 0.21.8+: DAC shapes capped by the slow profile');
  assert.deepEqual(z703.scope.probes, [1, 10, 20, 50, 100, 200, 500, 1000, 10000]);
  assert.deepEqual(z703.scope.trigTypes, ['EDGE', 'PULS', 'RUNT', 'SLOP']);
  assert.deepEqual([z703.why, openoscCaps('ZT703S', '0.24.6').why].map(Object.keys), [['holdoff', 'amp'], []], '703: only current channels and the holdoff off on 0.23.31, nothing on 0.24.6');
  assert.deepEqual([z703.decoder.crsfBaud, z703.gen.program], [false, false], '0.23.31: no CRSF baud, no generator program');
  const gd32 = (rec: string) => openoscCaps('ZT703S', '0.24.3', `MODEL=ZT703S,FW=0.24.3,CHAN=2${rec},GEN=DAC`).scope.depths;
  assert.deepEqual([gd32(',REC=262144'), gd32(',REC=524288'), gd32('')], [[65536, 131072, 262144], MEM_DEPTHS, MEM_DEPTHS], 'depths up to SYST:CAP? REC, the board list without it');
  const fw = (v: string, m: 'ZT703S' | 'ZT706S' = 'ZT703S') => openoscCaps(m, v);
  assert.deepEqual([fw('0.23.32').gen.program, fw('0.24.0').gen.program, fw('0.24.0', 'ZT706S').gen.program], [false, true, false], 'SOUR:FUNC:MODE? on a ZT703S from 0.24.0 only');
  assert.deepEqual([fw('0.24.3').decoder.crsfBaud, fw(FW.crsfBaud).decoder.crsfBaud], [false, true], 'CRSF baud from FW.crsfBaud');
  assert.match(msgText(z703.scope.interleaveNote)!, /experimental on the ZT703S/);
  const tone = (cap: string) => openoscCaps('ZT703S', '0.23.31', cap).tone;
  assert.deepEqual([tone(`MODEL=ZT703S,${CAP}`), tone('DATA=WAVE;TON'), tone(CAP.replace(';TONE', '')), tone('')], [true, false, false, false], 'TONE: only that word in DATA');

  // Profile (bve#551): SYST:PROF? when DATA has PROF, else the *IDN? model field; usb.legacy_identity OFF puts the board there.
  const asked: string[] = [];
  const link = (replies: Record<string, string>) => ({ q: async (c: string) => (asked.push(c), replies[c] ?? ''), texts: async () => [], identify: async () => null });
  const prof = openoscCaps('ZT703S', '0.23.31', `MODEL=ZT703S,${CAP};PROF`), noProf = openoscCaps('ZT703S', '0.23.31', `MODEL=ZT703S,${CAP}`);
  const boardIdn = 'OpenOSC,ZT703S,T,0.24.2';
  assert.deepEqual([prof.session.prof, noProf.session.prof], [true, false], 'PROF: only that word in DATA');
  assert.deepEqual(await openoscProfile(link({ 'SYST:PROF?': 'XDM1041\n', '*IDN?': boardIdn }), prof, boardIdn), 'XDM1041', 'PROF: SYST:PROF?, not the board in *IDN?');
  assert.deepEqual(await openoscProfile(link({ 'SYST:PROF?': 'XDM1041' }), noProf, 'OpenOSC,XDM1041,T,0.23.31'), 'XDM1041', 'no PROF: the *IDN? in hand');
  asked.length = 0;
  assert.deepEqual([await openoscProfile(link({ '*IDN?': 'OpenOSC,DS1052,T,0.23.31' }), noProf), asked], ['DS1052', ['*IDN?']], 'no PROF, nothing in hand: asks *IDN?');
  assert.equal(await openoscProfile(link({ '*IDN?': boardIdn }), noProf), null, 'a board name is no profile');
  // SYST:PROF? failing (timeout: '') at connect: the *IDN? in hand still names a meter in DMM (legacy identity).
  assert.equal(await openoscProfile(link({}), prof, 'OpenOSC,XDM1041,T,0.24.2'), 'XDM1041', 'PROF failed: the *IDN? in hand');
  assert.equal(await openoscProfile(link({}), prof, boardIdn), null, 'PROF failed, a board in *IDN?: unknown');
  assert.equal(await openoscProfile(link({}), prof), null, 'PROF failed while polling: no follow');

  const z706 = openoscCaps('ZT706S', '0.23.31', `MODEL=ZT706S,CHAN=2,${CAP}`);
  assert.deepEqual([z706.gen.level, z706.gen.ack, z706.gen.settleS, z706.gen.halvesScope, z706.gen.dacTopV], ['amp', true, 0.6, false, null]);
  // The module's amplitude bands (each up to, not at, its Hz) and its sine top by amplitude (up to and at its V), at every edge.
  const amp = (sh: string, hz: number) => ampLimit(z706.gen, sh as never, hz);
  assert.deepEqual([amp('SIN', 999_999), amp('SIN', 1e6), amp('SIN', 7e6), amp('SIN', 10e6), amp('TRI', 999_999), amp('TRI', 1e6), amp('POS', 2e6), amp('RAMP', 1), amp('SQU', 2e6)],
    [5, 4, 3.5, 3, 5, 4, 4, 4, 5]);
  assert.deepEqual([3, 3.01, 3.5, 4, 4.1].map((v) => bodeMaxHz(z706.gen, v)), [10e6, 9.52e6, 9.52e6, 6.9e6, 995e3]);
  const z703g = openoscCaps('ZT703S', '0.23.31').gen;
  assert.deepEqual([z703g.sineByAmp, z703g.ampMax, z703g.dacTopV, bodeMaxHz(z703g, 9)], [null, null, 2.6, 223_214], 'ZT703S: DAC levels, sine by its stream limit');
  assert.deepEqual([z706.gen.maxHz.SIN, z706.gen.minHz, z706.gen.duty.min, z706.gen.arb?.maxPts, z706.dmm.counts], [10_000_000, 1, 1, 255, 66000]);
  assert.match(msgText(z706.gen.arbNote)!, /ZT706S: AWG/);

  const old = openoscCaps('ZT703S', '0.21.9');
  assert.deepEqual(old.scope.probes, [1, 10, 50, 100, 500, 1000, 10000], '0.21: no 20 and 200');
  assert.deepEqual(old.scope.trigTypes, ['EDGE'], '0.21.9: Edge only (qualified from 0.21.19)');
  assert.deepEqual([old.scope.frames, old.scope.grouped, old.scope.mean, old.scope.view, old.dmm.prefix, old.decoder.setup, old.signal, old.tone],
    [true, false, false, false, false, false, false, false]);
  assert.deepEqual(Object.keys(old.why).sort(), ['amp', 'arb', 'cal', 'decoderSetup', 'holdoff', 'qualTrig']);
  const h = (v: string) => { const c = openoscCaps('ZT703S', v); return [c.scope.holdoff, msgText(c.why.holdoff)]; };
  assert.deepEqual([h('0.24.5'), h('0.24.6')], [[false, 'Needs OpenOSC 0.24.6 or newer'], [true, undefined]], 'holdoff from 0.24.6');
  const a = (v: string) => { const c = openoscCaps('ZT703S', v); return [c.scope.ampProbes, msgText(c.why.amp)]; };
  assert.deepEqual([a('0.24.5'), a('0.24.6')], [[[], 'Needs OpenOSC 0.24.6 or newer'], [[10, 100, 1000], undefined]], 'current channels from 0.24.6: 100, 10 and 1 mV/A');
  assert.equal(msgText(old.why.qualTrig), 'Needs OpenOSC 0.21.19 or newer');
  assert.equal(msgText(old.why.arb), 'The arbitrary waveform needs OpenOSC 0.22.12 or newer');

  assert.deepEqual([openoscCaps('ZT703S', '0.22.12').dmm.valueText, openoscCaps('ZT703S', '0.22.11').dmm.valueText, openoscCaps('ZT703S', undefined).dmm.valueText], [true, false, false], 'R/C per value from 0.22.12');
  const mid = openoscCaps('ZT706S', '0.22.12');
  assert.deepEqual([mid.scope.grouped, mid.scope.view, mid.dmm.nativeTc, mid.dmm.warn, mid.dmm.loop, mid.decoder.setup, mid.decoder.irRc], [true, false, true, false, false, true, false]);
  assert.deepEqual(Object.keys(mid.why).sort(), ['amp', 'cal', 'holdoff'], '0.22.12: only current channels, calibration and holdoff off');

  const ancient = openoscCaps('ZT703S', '0.20.9');
  assert.deepEqual([ancient.scope.frames, ancient.scope.trigTypes], [false, ['EDGE']]);
}

// --- Derived features (src/caps/derive.ts): today's results on the OpenOSC boards, then a part missing at a time
{
  const off = (c: Caps) => Object.fromEntries(Object.entries(derivedOff(c)).map(([k, m]) => [k, msgText(m ?? undefined) ?? null]));
  const ONE = 'The ZT702S has one input';
  assert.deepEqual(off(openoscCaps('ZT702S', '0.23.31')), { xy: ONE, math: ONE, bode: 'Bode needs a sine generator and CH2: the ZT702S has neither' }, '702: one input outranks the rest');
  assert.deepEqual(off(openoscCaps('ZT702S', '0.20.9')).xy, ONE, 'one input outranks the firmware level');
  assert.deepEqual(off(openoscCaps('ZT703S', '0.23.31')), { xy: null, math: null, bode: null });
  assert.deepEqual(off(openoscCaps('ZT706S', '0.21.4')), {
    xy: 'X-Y needs firmware 0.21.9 or newer (both channels from one acquisition)',
    math: 'MATH needs firmware 0.21.9 or newer (both channels from one acquisition)', bode: null,
  }, '0.21.4: no frames, Bode still on (single-channel reads)');

  // A device that reports parts only (no adapter texts): each missing part named.
  const base = openoscCaps('ZT703S', '0.23.31');
  const bare = (p: (c: Caps) => void) => { const c = structuredClone(base); c.why = {}; p(c); return off(c); };
  assert.deepEqual(bare((c) => (c.channels = 1)), { xy: 'Needs two inputs', math: 'Needs two inputs', bode: 'Bode needs two inputs' });
  assert.deepEqual(bare((c) => (c.scope.frames = false)), { xy: 'Needs both channels from one capture (WAV:FRAM?)', math: 'Needs both channels from one capture (WAV:FRAM?)', bode: null });
  assert.deepEqual(bare((c) => (c.gen.maxHz.SIN = 0)).bode, 'Bode needs a sine generator');
  assert.deepEqual(bare((c) => (c.gen = null)).bode, 'Bode needs a sine generator', 'no generator: no Bode');
  // A missing part: its instrument is off, the others stay.
  const tabs = (c: Caps) => (['dmm', 'scope', 'gen', 'bode'] as const).map((m) => msgText(modeOff(c, m) ?? undefined) ?? null);
  assert.deepEqual(tabs(base), [null, null, null, null]);
  assert.deepEqual(tabs({ ...base, gen: null }), [null, null, 'This device has no signal generator', 'Bode needs a sine generator']);
  assert.deepEqual(tabs({ ...base, dmm: null }), ['This device has no multimeter', null, null, null]);
  assert.deepEqual(tabs(openoscCaps('ZT702S', '0.23.31')), [null, null, null, 'Bode needs a sine generator and CH2: the ZT702S has neither']);
}

// --- Guard (design D6.1): no device knowledge in code outside src/caps/. Comments are stripped first, so
// measurement notes ("measured on a ZT703S") may stay; idn.model (the SCPI profile) is not the board.
// Code without its comments, line breaks kept. Strings, templates (with ${} nesting) and regex literals are copied.
function stripComments(src: string) {
  let out = '', i = 0;
  const stack: number[] = []; // brace depth at each open ${
  let depth = 0;
  const copyUntil = (end: string) => { const s = i; i++; while (i < src.length && src[i] !== end) { if (src[i] === '\\') i++; if (src[i] === '\n' && end !== '`') break; i++; } i++; out += src.slice(s, i); };
  const regexOk = () => { const m = /(\S*)\s*$/.exec(out)![1]; return m === '' || /[(,=:[!&|?{};+\-*%<>~^]$/.test(m) || /\b(return|typeof|case|in|of)$/.test(m); };
  const template = () => { // from after ` or after the } closing a ${
    while (i < src.length) {
      const c = src[i];
      if (c === '\\') { out += src.slice(i, i + 2); i += 2; continue; }
      if (c === '`') { out += c; i++; return; }
      if (c === '$' && src[i + 1] === '{') { out += '${'; i += 2; stack.push(depth); return; }
      out += c; i++;
    }
  };
  while (i < src.length) {
    const c = src[i], n = src[i + 1];
    if (c === '/' && n === '/') { while (i < src.length && src[i] !== '\n') i++; continue; }
    if (c === '/' && n === '*') { const e = src.indexOf('*/', i + 2), end = e < 0 ? src.length : e + 2; out += src.slice(i, end).replace(/[^\n]/g, ''); i = end; continue; }
    if (c === '"' || c === "'") { copyUntil(c); continue; }
    if (c === '`') { out += c; i++; template(); continue; }
    if (c === '/' && regexOk()) { // a regex literal, with its [...] classes
      let cls = false; out += c; i++;
      while (i < src.length && src[i] !== '\n') { const d = src[i]; out += d; i++; if (d === '\\') { out += src[i]; i++; } else if (d === '[') cls = true; else if (d === ']') cls = false; else if (d === '/' && !cls) break; }
      continue;
    }
    if (c === '{') depth++;
    if (c === '}') { if (stack.length && stack.at(-1) === depth) { stack.pop(); out += c; i++; template(); continue; } depth--; }
    out += c; i++;
  }
  return out;
}
const walk = (d: string): string[] => readdirSync(d).flatMap((f) => {
  const p = join(d, f);
  return statSync(p).isDirectory() ? walk(p) : /\.tsx?$/.test(p) ? [p] : [];
});
const GUARD: [string, RegExp][] = [
  ['fwHas(', /\bfwHas\(/], ['FW.', /\bFW\./], ['idn.fw', /\bidn\??\.fw\b/], ['model', /(?<!\bidn\??)\.model\b|\{[^}]*\bmodel\b[^}]*\}\s*=/],
  ['MODELS', /\bMODELS\b/], ['board name', /ZT70\d|XE-70/],
  ['board/firmware test', /\.(board|firmware)\s*(?:[=!]==?|\.\s*(?:startsWith|endsWith|includes|match|indexOf|split|slice|localeCompare)\b)/],
  ['adapter import', /from\s+['"][./]*caps\/(openosc|fields)['"]/],
];
const findings = (file: string, src: string) => {
  const code = stripComments(src).split('\n');
  assert.equal(code.length, src.split('\n').length, `${file}: the comment stripper keeps line numbers`);
  return code.flatMap((l, k) => GUARD.filter(([, r]) => r.test(l)).map(([n]) => `${file}:${k + 1} ${n}`));
};
{
  const sample = [
    "const a = 'http://x'; // ZT703S comment", "/* MODELS */ const r = /'[/]/g, b = `${`ZT703S ${1}`}`;",
    'const c = x / 2 / y; if (s.model) fwHas(fw, FW.min);', "const d = { model: idn.model }; get().model; idn?.fw; 'XE-70x';",
    "useDev((x) => x.model); const { model } = st; c.board === 'X'; dev.firmware.startsWith('1'); boardLabel(c.board);",
    "import { fwHas } from '../caps/openosc'; import { msgText } from '../caps';",
  ].join('\n');
  assert.deepEqual(findings('sample', sample),
    ['sample:2 board name', 'sample:3 fwHas(', 'sample:3 FW.', 'sample:3 model', 'sample:4 idn.fw', 'sample:4 model', 'sample:4 board name',
     'sample:5 model', 'sample:5 board/firmware test', 'sample:6 adapter import'],
    'the guard sees code, skips comments, and reads past strings, templates and regex literals');
  // The other instruments' panels (and their shared app frame) have models of their own, not the ZOYI's boards.
  const other = [...['vb', 'tek', 'sdm', 'sds', 'spd'].map((d) => join('src', d) + sep), join('src', 'views', 'InstrumentApp.tsx')];
  const files = walk('src').filter((f) => !f.startsWith(join('src', 'caps')) && !f.includes(join('i18n', 'lang')) && !other.some((o) => f.startsWith(o)));
  assert.ok(files.length > 50, 'the guard scans src/');
  assert.deepEqual(files.flatMap((f) => findings(f, readFileSync(f, 'utf8'))), [], 'no firmware, board or model check outside src/caps/');
}

passed('check-caps');
