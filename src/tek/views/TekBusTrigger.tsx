// The bus trigger's part of the Trigger fold (../busTrig.ts): one of the Decode fold's buses, set up on the scope as well,
// and what to look for in its messages. A bus set up on the scope itself shows as such.
import { fmtVolt } from '../../format';
import { t } from '../../i18n';
import { Row, Seg, Select } from '../../ui';
import { SERIAL_DEFAULTS, SERIAL_KINDS, busTag } from '../../serialBus';
import { canTrigger, idBits, mostWords, noTrigger, patternOf, patternText, sameBus, wordBits, type BusCond, type BusOn, type BusQual, type TekBusTrig, type TrigBus } from '../busTrig';
import { levelsOf, setBus, trigOn } from '../io/buses';
import { patchTekTrig, useTek } from '../store';

type Kind = TrigBus['kind'];
type Opt<T> = { id: T; label: string };
const get = useTek.getState;
const tr = <T,>(opts: readonly Opt<T>[]) => opts.map((o) => ({ ...o, label: t(o.label) }));

const CONDS: Record<Kind, Opt<BusOn>[]> = {
  uart: [{ id: 'start', label: 'Start bit' }, { id: 'data', label: 'Data' }, { id: 'end', label: 'End of packet' }],
  lin: [{ id: 'sync', label: 'Sync field' }, { id: 'id', label: 'ID' }, { id: 'data', label: 'Data' }, { id: 'iddata', label: 'ID and data' }, { id: 'error', label: 'Error' }, { id: 'wake', label: 'Wake-up' }, { id: 'sleep', label: 'Sleep' }],
  can: [{ id: 'start', label: 'Start of frame' }, { id: 'id', label: 'ID' }, { id: 'data', label: 'Data' }, { id: 'iddata', label: 'ID and data' }, { id: 'frame', label: 'Type of frame' }, { id: 'ack', label: 'Not acknowledged' }, { id: 'error', label: 'Bit stuffing error' }, { id: 'end', label: 'End of frame' }],
  i2c: [{ id: 'start', label: 'Start' }, { id: 'rstart', label: 'Repeated start' }, { id: 'stop', label: 'Stop' }, { id: 'ack', label: 'Not acknowledged' }, { id: 'id', label: 'Address' }, { id: 'data', label: 'Data' }, { id: 'iddata', label: 'Address and data' }],
  spi: [{ id: 'start', label: 'Start of message' }, { id: 'data', label: 'Data' }],
};
const QUALS: Opt<BusQual>[] = [{ id: 'EQ', label: 'Equal to' }, { id: 'UNEQ', label: 'Not equal to' }, { id: 'LESS', label: 'Less than' }, { id: 'LESSEQ', label: 'At most' }, { id: 'MORE', label: 'More than' }, { id: 'MOREEQ', label: 'At least' }];
const RANGES: Opt<BusQual>[] = [{ id: 'IN', label: 'Between' }, { id: 'OUT', label: 'Outside' }];
const WHERE: Partial<Record<Kind, string>> = {
  uart: 'Hex, X for any digit, or text in quotes ("OK"): found anywhere in the traffic.',
  can: 'Hex, X for any digit, from the first byte of the message.', lin: 'Hex, X for any digit, from the first byte of the message.',
};

export function BusTriggerControls({ setNote }: { setNote: (n: string | null) => void }) {
  const bt = useTek((s) => s.scope.busTrig), auto = useTek((s) => s.scope.trig.mode === 'AUTO');
  return <>
    <BusPick bt={bt} setNote={setNote} />
    {bt.bus && <Condition key={bt.bus.kind} bus={bt.bus} cond={bt.cond} setNote={setNote} />}
    {bt.bus && auto && <p className="text-xs text-muted">{t('Auto sweep also captures when nothing matches: choose Normal to see only what does.')}</p>}
  </>;
}

// The Decode fold's buses, a new one in a free slot, or the scope's own when it is none of them.
function BusPick({ bt, setNote }: { bt: TekBusTrig; setNote: (n: string | null) => void }) {
  const buses = useTek((s) => s.buses), kinds = useTek((s) => s.info?.busTrig) ?? [], names = useTek((s) => s.busNames);
  const now = buses.findIndex((b) => sameBus(b, bt.bus)), free = buses.indexOf(null);
  const options = [
    ...(now < 0 ? [{ id: 'own', label: bt.bus ? t('{bus} (set on the scope)', { bus: bt.bus.kind.toUpperCase() }) : t('Set on the scope'), disabled: true }] : []),
    ...buses.flatMap((b, i) => { const why = b && noTrigger(b, kinds); return b ? [{ id: String(i), label: busTag(b.kind, i, names), disabled: !!why, title: why ? t(why) : undefined }] : []; }),
    ...(free < 0 ? [] : SERIAL_KINDS.filter((k) => kinds.includes(k)).map((k) => ({ id: k as string, label: t('New {bus}', { bus: k.toUpperCase() }) }))),
  ];
  const pick = (id: string) => {
    const kind = SERIAL_KINDS.find((k) => k === id), b = kind ? { ...SERIAL_DEFAULTS[kind] } : buses[+id];
    if (!canTrigger(b, kinds)) return;
    setNote(null);
    if (kind) setBus(free, b);
    trigOn(b);
  };
  return <>
    <Row label={t('Bus')}><Select label={t('Trigger bus')} value={now < 0 ? 'own' : String(now)} options={options} onChange={pick} /></Row>
    <p className="text-xs text-muted">{now < 0 ? t('Choose a bus of the Decode section, or a new one.') : t('Its lines and bit rate are set in the Decode section.')}</p>
  </>;
}

type Part = { bus: TrigBus; cond: BusCond; set: (p: Partial<BusCond>) => void; setNote: (n: string | null) => void };
function Condition({ bus, cond, setNote }: Omit<Part, 'set'>) {
  const set = (p: Partial<BusCond>) => { const s = get(); s.patch('scope', { busTrig: { ...s.scope.busTrig, cond: { ...s.scope.busTrig.cond, ...p } } }); };
  const part = { bus, cond, set, setNote }, { on } = cond;
  return <>
    <Row label={t('Condition')}><Select label={t('Trigger condition')} value={on} options={tr(CONDS[bus.kind])} onChange={(v) => { setNote(null); set({ on: v }); }} /></Row>
    {(on === 'id' || on === 'iddata') && <Identifier {...part} />}
    {(on === 'data' || on === 'iddata') && <Data {...part} />}
    {bus.kind === 'uart' && on === 'end' && <Row label={t('Packet ends with')}><Select label={t('Packet ends with')} value={cond.eop} onChange={(eop) => set({ eop })}
      options={[{ id: 'LF', label: 'LF (0A)' }, { id: 'CR', label: 'CR (0D)' }, { id: 'NUL', label: 'NUL (00)' }, { id: 'SP', label: t('Space (20)') }, { id: 'XFF', label: 'FF' }]} /></Row>}
    {bus.kind === 'can' && on === 'frame' && <Row label={t('Frame')}><Select label={t('Frame')} value={cond.frame} onChange={(frame) => set({ frame })}
      options={tr([{ id: 'DATA', label: 'Data' }, { id: 'REM', label: 'Remote' }, { id: 'ERR', label: 'Error' }, { id: 'OVERL', label: 'Overload' }] as const)} /></Row>}
    {bus.kind === 'lin' && on === 'error' && <Row label={t('Error')}><Select label={t('Error')} value={cond.err} onChange={(err) => set({ err })}
      options={tr([{ id: 'SYNC', label: 'Sync' }, { id: 'PAR', label: 'ID parity' }, { id: 'CH', label: 'Checksum' }] as const)} /></Row>}
  </>;
}

function Identifier({ bus, cond, set, setNote }: Part) {
  const long = bus.kind === 'can' ? 29 : bus.kind === 'i2c' ? 10 : 0;
  const resize = (ext: boolean) => { if (ext !== cond.ext) set({ ext, id: 'X'.repeat(idBits(bus, ext)) }); };
  return <>
    {long > 0 && <Row label={bus.kind === 'can' ? t('ID length') : t('Address length')}><Seg size="xs" value={cond.ext ? long : 0} onChange={(v) => resize(v > 0)}
      options={[{ id: 0, label: t('{n} bits', { n: idBits(bus, false) }) }, { id: long, label: t('{n} bits', { n: long }) }]} /></Row>}
    <Pattern label={bus.kind === 'i2c' ? t('Address') : t('ID')} value={cond.id} bits={idBits(bus, cond.ext)} most={1} onSet={(id) => set({ id })} setNote={setNote} />
    {bus.kind === 'i2c' && <Row label={t('Direction')}><Seg size="xs" value={cond.dir} onChange={(dir) => set({ dir })}
      options={tr([{ id: 'READ', label: 'Read' }, { id: 'WRITE', label: 'Write' }, { id: 'NOCARE', label: 'Either' }] as const)} /></Row>}
  </>;
}

function Data({ bus, cond, set, setNote }: Part) {
  const lin = bus.kind === 'lin', bits = wordBits(bus), field = { bits, most: mostWords(bus), setNote }, two = cond.qual === 'IN' || cond.qual === 'OUT';
  // LIN's upper end has as many bytes as its value.
  const size = (hi: string, n: number) => hi.slice(0, n).padEnd(n, 'X');
  const setData = (data: string) => set({ data, ...(lin ? { hi: size(cond.hi, data.length) } : {}) });
  return <>
    {(lin || bus.kind === 'can') && <Row label={t('Compare')}><Select label={t('Compare the data')} value={cond.qual} options={tr(lin ? [...QUALS, ...RANGES] : QUALS)} onChange={(qual) => set({ qual })} /></Row>}
    <Pattern label={two ? t('From') : t('Data')} value={cond.data} {...field} onSet={setData} />
    {two && <Pattern label={t('To')} value={cond.hi} {...field} most={cond.data.length / bits} onSet={(hi) => set({ hi: size(hi, cond.data.length) })} />}
    <p className="text-xs text-muted">{t(WHERE[bus.kind] ?? 'Hex, X for any digit.')}</p>
  </>;
}

// Words in hex, kept as the scope's pattern of bits.
function Pattern({ label, value, bits, most, onSet, setNote }: { label: string; value: string; bits: number; most: number; onSet: (p: string) => void; setNote: Part['setNote'] }) {
  const shown = patternText(value, bits);
  const commit = (el: HTMLInputElement) => {
    const p = patternOf(el.value, bits, most);
    const text = el.value.trim();
    setNote(p ? null : most > 1 ? t('"{text}" does not fit: up to {n} hex words of {bits} bits.', { text, n: most, bits }) : t('"{text}" is not a hex number of {bits} bits.', { text, bits }));
    if (p && p !== value) onSet(p);
    el.value = p ? patternText(p, bits) : shown;
  };
  return (
    <Row label={label}>
      <input key={shown} defaultValue={shown} aria-label={label} spellCheck={false} autoComplete="off" onBlur={(e) => commit(e.currentTarget)}
        onKeyDown={(e) => { if (e.key === 'Escape') e.currentTarget.value = shown; if (e.key === 'Enter' || e.key === 'Escape') e.currentTarget.blur(); }}
        className="w-40 rounded-md border border-border bg-canvas px-2 py-1 text-right font-mono text-sm outline-none focus:border-accent" />
    </Row>
  );
}

// The levels put halfway up the signals shown, offered where one is half a division off it.
export function LevelsHalfway({ bus }: { bus: TrigBus }) {
  const { levels } = useTek((s) => s.scope.trig), ch = useTek((s) => s.scope.ch), units = useTek((s) => s.units);
  useTek((s) => s.frameSeq); // the traces live in io
  const to = levelsOf({ ...bus, thr: null }), k = to.findIndex((v, i) => Math.abs(v - levels[i]) > ch[i]?.scale / 2);
  if (k < 0) return null;
  return <button className="text-xs text-accent hover:underline" onClick={() => patchTekTrig({ levels: to })}>{t('Set halfway up the signal ({v})', { v: fmtVolt(to[k], units[k]) })}</button>;
}
