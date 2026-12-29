// What each view offers on the connected device: disabled controls with their reason, hidden items and offered
// lists, all from the capability record. Pure, so check-screens can record them for every fixture device.
import { bodeEta, bodeMaxHz, dmmFormatter, genHalvesScope, TRIG_TYPES, type DmmFunc, type LinkKind, type Mode, type Shape, type Unit, type Workspace } from '../device';
import { fmtHz } from '../format';
import { decOptions, decProtocols, type DecField } from '../decoder';
import type { IrFormat } from '../arbPatterns';
import { N_, t } from '../i18n';
import { currentRefusal, MEAS_MAX, MEAS_PICKS, unitsOf, useDev, type Channel, type MeasPick, type State } from '../store';
import { POWER_KEYS } from '../meas';
import { allowOf, msgText, need, NOT_REPORTED, type Caps, type Feature } from '../caps';
import { derivedOff, modeOff, twoInputs } from '../caps/derive';

// The connected device as the views see it.
export type Device = Caps;
export const deviceOf = (s: Pick<State, 'caps'>): Device => s.caps;
export const useDevice = () => useDev(deviceOf);

// While the link is switching or reconnecting setMode ignores a click: say why instead.
export const linkBusy = (s: State) => (s.link === 'reconnecting' ? t('Device link lost, reconnecting…') : s.link === 'switching' ? t('Switching instrument profile…') : null);

type Gen = State['gen'];
type Ch = { on: boolean }[];
// The device's own reason when it gave one, else a plain one: a control is off by its capability, never by a reason.
const why = (d: Device, f: Feature, plain: string) => msgText(d.why[f] ?? { text: plain });

// App header, footer, PNG name
export const boardLabel = (d: Device) => d.board;
export const firmwareLabel = (d: Device) => d.firmware;
export function workspaceOff(d: Device, id: Workspace) {
  if (id === 'arb') return d.gen?.arb ? null : why(d, 'arb', N_('This generator has no arbitrary waveform'));
  return id === 'decoder' && !d.decoder ? t('This device has no decoder') : null;
}
export const modeTabOff = (d: Device, m: Mode) => msgText(modeOff(d, m) ?? undefined) ?? null;
export const filesOff = (d: Device) => (d.files ? null : why(d, 'files', N_('This device has no files')));
type Chans = State['scope']['ch'];
export const curveOff = (d: Device, ch: Chans) => currentRefusal(unitsOf(ch), d.channels);
export const calOff = (d: Device, ch: Chans) => (d.scope.calibration ? curveOff(d, ch) : why(d, 'cal', N_('This device has no scope calibration')));

// Scope: channels, lists, acquisition
export const ch2Off = (d: Device) => msgText(twoInputs(d) ?? undefined);
export const scopeChannels = (d: Device): (0 | 1)[] => (d.channels === 1 ? [0] : [0, 1]);
export const measSources = (d: Device): (0 | 1 | 2)[] => (d.channels === 1 ? [0] : [0, 1, 2]); // CH2 and MATH columns
// Saved readout picks this device can show; the rest stay saved for a device that has their source.
const ownPick = (d: Device) => (p: MeasPick) => measSources(d).includes(+p[0] as 0);
export const shownMeasPicks = (d: Device, picks: MeasPick[]) => picks.filter(ownPick(d));
// The picks after ticking `p`: hidden ones are kept while the total stays within MEAS_MAX.
export function toggleMeasPick(d: Device, picks: MeasPick[], p: MeasPick): MeasPick[] {
  const shown = shownMeasPicks(d, picks), next = shown.includes(p) ? shown.filter((x) => x !== p) : [...shown, p];
  const kept = picks.filter((x) => !ownPick(d)(x)).slice(0, Math.max(0, MEAS_MAX - next.length));
  return MEAS_PICKS.filter((x) => next.includes(x) || kept.includes(x));
}
export const probeChoices = (d: Device, unit: Unit) => (unit === 'A' ? d.scope.ampProbes : d.scope.probes);
export const ampOff = (d: Device, i: 0 | 1) => (i && ch2Off(d)) || (d.scope.ampProbes.length ? undefined : why(d, 'amp', N_('This device has no current channels')));
// The ratio this type had before, so ×1 → Current → Voltage is ×1 again; else the meter's own rule
// (ScopeRequest::setProbeKind): one both types have stays, or the new type's first.
export function typeChange(d: Device, c: Pick<Channel, 'probe' | 'probeWas'>, unit: Unit) {
  const list = probeChoices(d, unit);
  return { unit, probe: [c.probeWas, c.probe].find((p) => p && list.includes(p)) ?? list[0], probeWas: c.probe };
}
export const vdivSteps = (d: Device) => d.scope.vdivMv;
// The time/div steps offered (s/div); in X-Y only those the meter's X-Y takes.
export const timebaseSteps = (d: Device, xy: boolean) => (xy ? d.scope.timebases.filter((tb) => tb <= d.scope.xyMaxTb) : d.scope.timebases);
// A value's place in its step list; one off the list (the meter's 200 ms knob under X-Y) sits where it would go, so a step
// down lands on the nearest step below it.
export const stepAt = (steps: number[], v: number) => (steps.includes(v) ? steps.indexOf(v) : steps.filter((x) => x < v).length);
export const memDepths = (d: Device, ch: Ch) => d.scope.depths.map((x) => (d.scope.depthShared && ch[0].on && ch[1].on ? x / 2 : x));
// A control whose command the device doesn't list (COMMANDS.md): off, with the reason. OpenOSC lists none: all on.
export const cmdOff = (d: Device, cmd: string): string | undefined =>
  !d.commands || allowOf(d.commands)(cmd) ? undefined : msgText(NOT_REPORTED)!;
export const genHalved = (d: Device, g: Gen) => !!d.gen && genHalvesScope(d.gen, g);
export const samplesShown = (d: Device) => d.scope.mean;
export const overviewShown = (d: Device) => d.scope.frames;
export const interleaveOff = (d: Device) => (d.scope.interleave ? undefined : ch2Off(d) ?? t('This device has no interleave'));
export const interleaveNote = (d: Device) => msgText(d.scope.interleaveNote)!;
// Every trigger type, those the device lacks off with the reason (Edge is always on).
export const trigTypes = (d: Device) =>
  TRIG_TYPES.map((o) => ({ ...o, off: d.scope.trigTypes.includes(o.id as never) ? undefined : why(d, 'qualTrig', N_('This device has no such trigger')) }));
export const holdoffOff = (d: Device) => (d.scope.holdoff ? undefined : why(d, 'holdoff', N_('This device has no trigger holdoff')));
export function xyOff(d: Device, ch: Ch) {
  const off = derivedOff(d).xy;
  if (off) return msgText(off)!;
  return ch[0].on && ch[1].on ? null : t('X-Y needs CH1 and CH2 on');
}
// A readout kind with no CH1 pick (phase/delay: CH2 against CH1) on a one-input device.
export const measKindOff = (d: Device, ch1Pick: boolean) => (ch1Pick ? undefined : ch2Off(d));
// The Measure picker's groups; every readout kind is in exactly one (check-screens).
type MeasKind = MeasPick extends infer P ? (P extends `${string}:${infer K}` ? K : never) : never;
export const MEAS_GROUPS = [
  { l: N_('Amplitude'), kinds: ['vpp', 'max', 'min', 'amp', 'top', 'base', 'mean', 'rms', 'acRms'] },
  { l: N_('Timing'), kinds: ['freq', 'period', 'fc', 'duty', 'edges', 'rise', 'pwid', 'nwid'] },
  { l: N_('CH2 vs CH1'), kinds: ['phase', 'delay'] },
  { l: N_('Power'), kinds: ['p', 's', 'pf'] },
] as const satisfies readonly { l: string; kinds: readonly MeasKind[] }[];
export const isPower = (k: string) => (POWER_KEYS as readonly string[]).includes(k);
// Why a source's readout is off; null when the source never has it.
function tileOff(d: Device, k: MeasKind, own: boolean, powerWhy: string | null): string | undefined | null {
  if (own) return (isPower(k) && (ampOff(d, 0) || powerWhy)) || undefined;
  return k === 'phase' || k === 'delay' ? measKindOff(d, false) ?? null : null;
}
// A source's tiles by group: the readouts it has, plus phase/delay off with the reason on a one-input device.
// `powerWhy`: why P, S and PF can't be turned on (store powerBlocker). `why`: a wholly off group's reason, shown as text
// (a touch screen shows no tooltip).
export const measGroups = (d: Device, src: 0 | 1 | 2, powerWhy: string | null) =>
  MEAS_GROUPS.map((g) => {
    const tiles = g.kinds.flatMap((k) => {
      const p = `${src}:${k}` as MeasPick, off = tileOff(d, k, MEAS_PICKS.includes(p), powerWhy);
      return off === null ? [] : [{ k, p, off }];
    });
    return { l: g.l, tiles, why: tiles.every((x) => x.off) ? tiles[0]?.off : undefined };
  }).filter((g) => g.tiles.length);

// Decoder
export const decoderSetup = (d: Device) => !!d.decoder?.setup;
export const decProtocolChoices = (d: Device) =>
  d.decoder ? decProtocols(d.decoder).map((p) => ({ ...p, off: p.lines === 'both' ? ch2Off(d) : undefined })) : [];
export const decFieldOptions = (d: Device, f: DecField & { kind: 'choice' }) => decOptions(f, ch2Off(d));
export const decoderOffText = (d: Device) => (decoderSetup(d) ? undefined : why(d, 'decoderSetup', N_('The decoder is off at the meter: turn it on there.')));

// Generator
// The Generator tab and its workspaces open only where the device has one (modeOff).
const gen = (d: Device) => need(d, 'gen');
export const genSpec = gen;
export const shapeOff = (d: Device, shape: Shape) => (gen(d).maxHz[shape] ? undefined : why(d, 'shapes', N_('This generator has no such shape')));
export const levelPanel = (d: Device) => gen(d).level;
export const fixedLevelLabel = (d: Device) => msgText(gen(d).fixedLabel ?? undefined);
export const fixedLevelNote = (d: Device) => msgText(gen(d).fixedNote ?? undefined);
export const arbLimits = (d: Device) => d.gen?.arb ?? null;
export const arbNote = (d: Device) => msgText(gen(d).arbNote ?? undefined) ?? null;
// Decoder test patterns: RC-5 and RC-6 need a decoder that reads them.
export const irFormats = (d: Device): IrFormat[] => (d.decoder?.irRc ? ['NEC', 'RC5', 'RC6'] : ['NEC']);

// Bode
export const bodeSineMax = (d: Device, amp: number) => bodeMaxHz(gen(d), amp);
export const bodeSineText = (d: Device, amp: number) => {
  const top = fmtHz(bodeSineMax(d, amp), true);
  return gen(d).sineByAmp ? t('Sine, up to {top} at {amp} V.', { top, amp: amp.toFixed(1) }) : t('Sine, up to {top}.', { top });
};
export const bodeTime = (d: Device, plan: number[], via: LinkKind) => bodeEta(plan, d, via);

// Multimeter
// The Multimeter tab opens only where the device has one; its format also serves a recording shown after one.
export const dmmFormat = (d: Device, func: DmmFunc | undefined) => dmmFormatter(!!d.dmm?.valueText, func);
export const dmmNativeTc = (d: Device) => !!d.dmm?.nativeTc;
export const hasLoop = (d: Device) => !!d.dmm?.loop;
// The function buttons: each group with only the functions the device offers, empty groups dropped.
export const funcGroups = (d: Device, groups: DmmFunc[][]) => groups.map((g) => g.filter((f) => !!d.dmm?.funcs.includes(f))).filter((g) => g.length);
export const dmmCounts = (d: Device) => need(d, 'dmm').counts;
