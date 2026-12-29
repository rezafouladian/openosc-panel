// The VirtualBench MSO's logic analyzer and trigger: which digital lines are on, their threshold, the trigger (an
// edge or a pulse width on a channel or a line, a glitch on a line, or a pattern over the lines), and the bus decoders. The lines come in the same acquisition
// as the analog channels (io/scope.ts reads both); this module only configures them and reads them back.
import { BUS_SLOTS, BUS_TYPE, busArgs, busName, busOf, decodedOf, sameOnDevice, withPanelSide, withParallel, zoomWindow, type I2cQuery, type ParQuery, type SpiQuery, type VbBuses, type VbDecoded, type ZoomRead } from '../bus';
import { clampOf, CMPS, DIG_LINES, EXT_SRC, logicRateOk, TARGET_POINTS, DIG_MASK_QUERY, digName, isDigSrc, isLineSrc, patternOf, POLARITIES, SLOPES, trigSourceName, trigSourceOf, widthLimits, type VbLogic, type VbView } from '../model';
import { VbError } from '../thrift';
import { zoomLogic, type ZoomLogicRead } from '../deep';
import { ENUMS, type Method } from '../schema';
import { useVb, type VbScope } from '../store';
import { remember, remembered } from '../../viewPrefs';
import { configure, conns, get, handles } from './core';

const TYPE = ENUMS.LCI_MSO_TriggerType, MANUAL = ENUMS.LCI_MSO_DigitalSampleRateControl.Manual;

// The lines' on/off as one mask (bit k = line k, live VB-8034), the threshold and the sample rate.
export async function readDigital(): Promise<VbScope['dig']> {
  const c = conns.scope!, h = handles.scope;
  const mask = await c.call<number>('LCI_MSO_QueryEnabledChannelMask', { InstrumentHandle: h, Channels: DIG_MASK_QUERY });
  const threshold = await c.call<number>('LCI_MSO_QueryDigitalThreshold', { InstrumentHandle: h });
  const timing = await c.call<{ DigitalSampleRateControl: number; DigitalSampleRate: number }>('LCI_MSO_QueryAdvancedDigitalTiming', { InstrumentHandle: h });
  const rate = timing.DigitalSampleRateControl === MANUAL ? timing.DigitalSampleRate : null;
  // The mask is an i64 read as a number: the 34 bits fit; a plain `>>` would cut it to 32.
  return { on: Array.from({ length: DIG_LINES }, (_, k) => Math.floor(mask / 2 ** k) % 2 === 1), threshold, rate };
}

type Trig = VbScope['trig'];
// The level is at the device's probe: through its source's clamp, the panel's is that many times larger (model.ts clampOf).
type Chans = VbScope['ch'];
const clampAt = (src: number, ch: Chans) => clampOf(ch[src]?.probe ?? 1);
const shownLevel = (level: number, src: number, ch: Chans) => (clampAt(src, ch) === 1 ? level : +(level * clampAt(src, ch)).toPrecision(9));
export const deviceTrig = ({ trig, ch }: VbScope): Trig => ({ ...trig, level: trig.level / clampAt(trig.src, ch) });
type Width = { TriggerSource: string; TriggerPolarity: number; ComparisonMode: number; LowerLimit: number; UpperLimit: number; TriggerLevel?: number };
const query = <T>(method: Method) => conns.scope!.call<T>(method, { InstrumentHandle: handles.scope, TriggerInstance: 'A' });

// Each type's readback onto the panel's trigger (the other types' settings stay); null when it is not one the panel
// shows (a source that is not a channel or a line).
const READERS: Partial<Record<number, (prev: Trig, ch: Chans) => Promise<Trig | null>>> = {
  [TYPE.AnalogEdge]: async (prev, ch) => {
    const t = await query<{ TriggerSource: string; TriggerLevel: number; TriggerSlope: number }>('LCI_MSO_QueryAnalogEdgeTrigger');
    const src = trigSourceOf(t.TriggerSource) ?? 0;
    return { ...prev, type: 'edge', src, level: shownLevel(t.TriggerLevel, src, ch), slope: SLOPES[t.TriggerSlope] ?? 'Rising' };
  },
  [TYPE.DigitalEdge]: async (prev) => {
    const t = await query<{ TriggerSource: string; TriggerSlope: number }>('LCI_MSO_QueryDigitalEdgeTrigger');
    const src = trigSourceOf(t.TriggerSource);
    return src === null ? null : { ...prev, type: 'edge', src, slope: SLOPES[t.TriggerSlope] ?? 'Rising' };
  },
  [TYPE.AnalogPulseWidth]: async (prev, ch) => widthOf(prev, await query<Width>('LCI_MSO_QueryAnalogPulseWidthTrigger'), ch),
  [TYPE.DigitalPulseWidth]: async (prev, ch) => widthOf(prev, await query<Width>('LCI_MSO_QueryDigitalPulseWidthTrigger'), ch),
  [TYPE.DigitalGlitch]: async (prev) => {
    const src = trigSourceOf(await query<string>('LCI_MSO_QueryDigitalGlitchTrigger'));
    return src === null || !isLineSrc(src) ? null : { ...prev, type: 'glitch', src };
  },
  [TYPE.DigitalPattern]: async (prev) => {
    const t = await query<{ TriggerSource: string; TriggerPattern: string }>('LCI_MSO_QueryDigitalPatternTrigger');
    const pattern = patternOf(t.TriggerSource, t.TriggerPattern);
    return pattern === null ? null : { ...prev, type: 'pattern', pattern };
  },
};

function widthOf(prev: Trig, t: Width, ch: Chans): Trig | null {
  const src = trigSourceOf(t.TriggerSource);
  if (src === null || src === EXT_SRC) return null;
  return { ...prev, type: 'width', src, level: t.TriggerLevel === undefined ? prev.level : shownLevel(t.TriggerLevel, src, ch), pol: POLARITIES[t.TriggerPolarity] ?? 'Positive',
    cmp: CMPS[t.ComparisonMode] ?? 'GreaterThanUpperLimit', lo: t.LowerLimit, hi: t.UpperLimit };
}

// The trigger the device has; the analog level and the other types' settings stay as they were.
export async function readTrigger(prev: Trig, ch: Chans): Promise<Trig | null> {
  const type = await query<number>('LCI_MSO_QueryTriggerType');
  return READERS[type]?.(prev, ch) ?? null;
}

// Each Configure*Trigger also selects its trigger type (live VB-8034). A digital source takes no level; a glitch takes
// a line only (the view moves a channel source to one).
export function configureTrigger(trig: Trig) {
  const base = { InstrumentHandle: handles.scope, TriggerInstance: 'A' };
  if (trig.type === 'pattern') return configure(conns.scope, 'LCI_MSO_ConfigureDigitalPatternTrigger', { ...base, TriggerSource: DIG_MASK_QUERY, TriggerPattern: trig.pattern });
  if (trig.type === 'glitch') return configure(conns.scope, 'LCI_MSO_ConfigureDigitalGlitchTrigger', { ...base, TriggerSource: trigSourceName(trig.src) });
  const dig = isDigSrc(trig.src), src = { ...base, TriggerSource: trigSourceName(trig.src) }, level: Record<string, number> = dig ? {} : { TriggerLevel: trig.level };
  if (trig.type === 'width') {
    const width = { ...src, ...level, TriggerPolarity: trig.pol, ComparisonMode: trig.cmp, ...widthLimits(trig.cmp, trig.lo, trig.hi) };
    return configure(conns.scope, dig ? 'LCI_MSO_ConfigureDigitalPulseWidthTrigger' : 'LCI_MSO_ConfigureAnalogPulseWidthTrigger', width);
  }
  return configure(conns.scope, dig ? 'LCI_MSO_ConfigureDigitalEdgeTrigger' : 'LCI_MSO_ConfigureAnalogEdgeTrigger', { ...src, ...level, TriggerSlope: trig.slope });
}

// The lines that changed, as two comma lists (the daemon takes them), the threshold (clamped to its range) and the rate.
export async function configureDigital(a: VbScope['dig'] | null, b: VbScope['dig']) {
  for (const on of [true, false]) {
    const lines = b.on.flatMap((x, k) => (x === on && (!a || a.on[k] !== on) ? [digName(k)] : []));
    if (lines.length) await configure(conns.scope, 'LCI_MSO_EnableDigitalChannels', { InstrumentHandle: handles.scope, Channel: lines.join(','), EnableChannel: on });
  }
  if (!a || a.threshold !== b.threshold) await configure(conns.scope, 'LCI_MSO_ConfigureDigitalThreshold', { InstrumentHandle: handles.scope, Threshold: b.threshold });
  if (!a || a.rate !== b.rate) await fitDigital(b.rate);
}

// The lines' sample rate. Automatic: the scope's own, so a busy line's record stays as small as the analog one.
export const fitDigital = (rate: number | null) => configure(conns.scope, 'LCI_MSO_ConfigureAdvancedDigitalTiming', {
  InstrumentHandle: handles.scope, ...(rate === null ? { DigitalSampleRateControl: 'Automatic' } : { DigitalSampleRateControl: 'Manual', DigitalSampleRate: rate }),
});

// The device keeps whatever the last program chose (NI's app: 250 MS/s), so the panel's own choice is kept in the browser
// and sent at connection.
const RATE_KEY = 'openosc-panel-vb-logicrate';
export const digitalStart = () => ({ ...get().scope.dig, rate: remembered<{ rate: number | null }>(RATE_KEY, (s) => ({ rate: logicRateOk(s.rate) ? s.rate : null })).rate });
useVb.subscribe((s, prev) => { if (s.link === 'connected' && s.scope.dig.rate !== prev.scope.dig.rate) remember(RATE_KEY, { rate: s.scope.dig.rate }); });

export const anyDigital = () => get().scope.dig.on.some(Boolean);

// ---- Bus decoders (../bus.ts): a slot changed is configured or freed; another program's buses read back.
export async function configureBuses(a: VbBuses | null, b: VbBuses) {
  for (let i = 0; i < BUS_SLOTS; i++) {
    const x = a?.[i] ?? null, y = b[i] ?? null, slot = { InstrumentHandle: handles.scope, Bus: busName(i) };
    if (a && sameOnDevice(x, y)) continue;
    if (y) { const [method, args] = busArgs(y); await configure(conns.scope, method, { ...slot, ...args }); }
    else if (x) await configure(conns.scope, 'LCI_MSO_DeconfigureBus', slot);
  }
}

const QUERY: Partial<Record<number, Method>> = { [BUS_TYPE.SPI]: 'LCI_MSO_QuerySPIBus', [BUS_TYPE.I2C]: 'LCI_MSO_QueryI2CBus', [BUS_TYPE.Parallel]: 'LCI_MSO_QueryParallelBus' };

export async function readBuses(): Promise<VbBuses> {
  const c = conns.scope!, h = handles.scope, names = Array.from({ length: BUS_SLOTS }, (_, i) => busName(i));
  const types = await c.call<number[]>('LCI_MSO_QueryBusTypes', { InstrumentHandle: h, Bus: names.join(',') });
  const out: VbBuses = [];
  for (let i = 0; i < BUS_SLOTS; i++) {
    const type = types[i], method = QUERY[type];
    out.push(method ? busOf(type, await c.call<SpiQuery | I2cQuery | ParQuery>(method, { InstrumentHandle: h, Bus: names[i] })) : null);
  }
  return withPanelSide(out, get().scope.buses);
}

// The capture's decoded words, when a bus is on. SPI and I2C: one zoom read over the whole record at its own sample
// period (a coarser one keeps one entry a zoom sample and drops the rest; live VB-8034: 17 ms for 12 k samples). The
// read costs by the sample, so of a record at a faster rate set by hand, about as many as an Automatic one has.
// Parallel: from the capture's lines, no call.
export async function readDecoded(lg: VbLogic | null): Promise<VbDecoded[] | null> {
  const buses = get().scope.buses;
  if (!lg || !buses.some(Boolean)) return null;
  if (!buses.some((b) => b && b.kind !== 'par')) return withParallel([], buses, lg);
  const end = lg.t0 + lg.stamps[lg.stamps.length - 1] * lg.dt;
  const n = lg.stamps[lg.stamps.length - 1], thin = Math.max(1, Math.round(n / TARGET_POINTS[get().via]));
  const z = await conns.scope!.call<ZoomRead>('LCI_MSO_ZoomReadLogicAnalyzer', {
    InstrumentHandle: handles.scope, ExpectedConfigID: 0, ZoomSamplePeriod: Math.round(lg.dt * 3e9) * thin, ...zoomWindow(lg.t0, end), TestMode: true, TimeUnit: 'TriggerTicks',
  });
  return withParallel(decodedOf(z, end), buses, lg);
}

// Deep memory (../deep.ts): the lines of the window `view` and the buses' words in it, one zoom read (the record
// itself is never read). One entry a zoom sample (the last in it, live VB-8034), about `points` of them, never finer
// than the record's own period (`rate`: the lines'): refused (−375994), twice as coarse again.
const TOO_FINE = -375994;
export async function readDeepLogic(view: VbView, points: number, rate: number): Promise<{ logic: VbLogic | null; buses: VbDecoded[] | null }> {
  const buses = get().scope.buses, end = view.t0 + view.span;
  let period = Math.max(1, Math.floor(3e9 / rate), Math.floor((view.span * 3e9) / points));
  for (let k = 0; ; k++) {
    try {
      const z = await conns.scope!.call<ZoomRead & ZoomLogicRead>('LCI_MSO_ZoomReadLogicAnalyzer', {
        InstrumentHandle: handles.scope, ExpectedConfigID: 0, ZoomSamplePeriod: period, ...zoomWindow(view.t0, end), TestMode: true, TimeUnit: 'TriggerTicks',
      });
      const logic = zoomLogic(z);
      return { logic, buses: logic && buses.some(Boolean) ? withParallel(decodedOf(z, end), buses, logic) : null };
    } catch (e) {
      if (k < 8 && e instanceof VbError && e.code === TOO_FINE) period *= 2;
      else throw e;
    }
  }
}
