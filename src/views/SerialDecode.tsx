// The panel's own bus decoding (../serialBus.ts) as the scopes show it: a bus's settings, and for a panel whose buses are
// all its own (Tektronix, Siglent SDS) the Decode fold, a lane a bus under the plot and the messages of the capture shown.
import { clsx } from 'clsx';
import { useState } from 'react';
import { useShallow } from 'zustand/react/shallow';
import { fmtTime, fmtVolt } from '../format';
import { t } from '../i18n';
import { BAUDS, busTag, FIRST_LINE, LIMITS, NO_NAMES, onChannel, SERIAL_DEFAULTS, SERIAL_KINDS, serialLines, serialMessages, type BusDecode, type CanBus, type I2cBus, type LinBus, type SerialBus, type SerialBuses, type SerialKind, type SpiBus, type UartBus } from '../serialBus';
import { useDev, type CursorMode } from '../store';
import { Refusal, Row, Seg, Select, useChangedDraw } from '../ui';
import { BusFold } from './BusFold';
import { BUS_LANE, drawBusLanes } from './busLanes';
import { BusTable } from './BusTable';
import { CURSOR_CLASS, hasT, useCursorPointer } from './cursors';
import { drawLanes } from './logicLanes';
import { LineTraces } from './DigLines';
import { NumField } from './NumField';
import { ParallelControls } from './ParLines';

export const serialOptions = (kinds: readonly SerialKind[]) => kinds.map((id) => ({ id, label: id === 'uart' ? 'UART / RS-232' : id === 'par' ? t('Parallel') : id.toUpperCase() }));

// names: what the sources are called, by their number ('' for one there is not).
type Part<B extends SerialBus> = { b: B; set: (p: Partial<B>) => void; setNote: (n: string | null) => void; names: string[] };

// A bus's settings; said: why it decodes nothing, or not surely, in the capture shown.
export function SerialControls({ b, onChange, names, said }: { b: SerialBus; onChange: (b: SerialBus) => void; names: string[]; said: string }) {
  const [note, setNote] = useState<string | null>(null);
  const part = { set: (p: object) => onChange({ ...b, ...p } as SerialBus), setNote, names };
  return (
    <>
      {b.kind === 'uart' && <UartControls b={b} {...part} />}
      {b.kind === 'lin' && <LinControls b={b} {...part} />}
      {b.kind === 'can' && <CanControls b={b} {...part} />}
      {b.kind === 'i2c' && <I2cControls b={b} {...part} />}
      {b.kind === 'spi' && <SpiControls b={b} {...part} />}
      {b.kind === 'par' && <ParallelControls b={b} set={part.set} name={(k) => names[FIRST_LINE + k] || `D${k}`} count={names.length - FIRST_LINE} />}
      {onChannel(b) && <Threshold b={b} {...part} />}
      <Refusal text={note} className="text-xs" />
      {said && <p className="text-xs text-amber">{said}</p>}
    </>
  );
}

function SourcePick({ label, value, onChange, names }: { label: string; value: number; onChange: (k: number) => void; names: string[] }) {
  return <Row label={label}><Select label={label} value={value} onChange={onChange} options={names.flatMap((name, id) => (name ? [{ id, label: name }] : []))} /></Row>;
}

// The channels' threshold: halfway up the signal, or a level typed (a line's is in the Digital fold).
function Threshold({ b, set, setNote }: Omit<Part<SerialBus>, 'names'>) {
  return (
    <>
      <Row label={t('Threshold')}>
        <Seg size="xs" value={b.thr === null ? 'auto' : 'set'} onChange={(k) => set({ thr: k === 'auto' ? null : 1.4 })}
          options={[{ id: 'auto', label: t('Auto'), title: t('Halfway between the lowest and highest level captured') }, { id: 'set', label: t('Set') }]} />
      </Row>
      {b.thr !== null && <NumField label={t('Level')} value={b.thr} unit="V" {...LIMITS.thr} fmt={fmtVolt} onSet={(thr) => set({ thr })} setNote={setNote} />}
    </>
  );
}

const fmtBaud = (v: number) => (v >= 1e6 ? `${v / 1e6} Mbit/s` : `${v / 1e3} kbit/s`);
function BitRate({ b, set, setNote }: { b: UartBus | LinBus | CanBus; set: (p: { baud: number }) => void; setNote: (n: string | null) => void }) {
  const list = BAUDS[b.kind], [typing, setTyping] = useState(!list.includes(b.baud));
  return (
    <>
      <Row label={t('Bit rate')}>
        <Select label={t('Bit rate')} value={typing ? 0 : b.baud} onChange={(v) => { setTyping(!v); if (v) set({ baud: v }); }}
          options={[...list.map((v) => ({ id: v, label: v >= 50_000 && b.kind === 'can' ? fmtBaud(v) : String(v) })), { id: 0, label: t('Other') }]} />
      </Row>
      {typing && <NumField label={t('Bits a second')} value={b.baud} unit="" {...LIMITS.baud} fmt={(v) => String(+v.toPrecision(7))} onSet={(baud) => set({ baud })} setNote={setNote} />}
    </>
  );
}

function IdleLevel({ low, set }: { low: boolean; set: (p: { idleLow: boolean }) => void }) {
  return (
    <Row label={t('Idle level')}>
      <Seg size="xs" value={low ? 'low' : 'high'} onChange={(v) => set({ idleLow: v === 'low' })}
        options={[{ id: 'high', label: t('High'), title: t('Logic levels, as at a chip\'s pins') }, { id: 'low', label: t('Low'), title: t('Turned over, as on an RS-232 cable') }]} />
    </Row>
  );
}

function UartControls({ b, set, setNote, names }: Part<UartBus>) {
  return (
    <>
      <SourcePick names={names} label={t('Data')} value={b.src} onChange={(src) => set({ src })} />
      <BitRate b={b} set={set} setNote={setNote} />
      <Row label={t('Data bits')}><Seg size="xs" value={b.bits} onChange={(bits) => set({ bits })} options={[7, 8, 9].map((id) => ({ id, label: String(id) }))} /></Row>
      <Row label={t('Parity')}>
        <Seg size="xs" value={b.parity} onChange={(parity) => set({ parity })} options={[{ id: 'none', label: t('None') }, { id: 'even', label: t('Even') }, { id: 'odd', label: t('Odd') }]} />
      </Row>
      <IdleLevel low={b.idleLow} set={set} />
    </>
  );
}

function LinControls({ b, set, setNote, names }: Part<LinBus>) {
  return (
    <>
      <SourcePick names={names} label={t('Data')} value={b.src} onChange={(src) => set({ src })} />
      <BitRate b={b} set={set} setNote={setNote} />
      <Row label={t('Checksum')}>
        <Seg size="xs" value={b.sum} onChange={(sum) => set({ sum })} options={[
          { id: 'any', label: t('Either') }, { id: '1', label: 'LIN 1.x', title: t('Of the data alone') }, { id: '2', label: 'LIN 2.x', title: t('Of the ID and the data') },
        ]} />
      </Row>
      <IdleLevel low={b.idleLow} set={set} />
    </>
  );
}

function CanControls({ b, set, setNote, names }: Part<CanBus>) {
  return (
    <>
      <SourcePick names={names} label={t('Data')} value={b.src} onChange={(src) => set({ src })} />
      <BitRate b={b} set={set} setNote={setNote} />
      <Row label={t('Signal')}>
        <Seg size="xs" value={b.high ? 'high' : 'low'} onChange={(v) => set({ high: v === 'high' })} options={[
          { id: 'low', label: 'CAN L / TX / RX', title: t('Dominant bits are low') }, { id: 'high', label: 'CAN H / H − L', title: t('Dominant bits are high') },
        ]} />
      </Row>
      <NumField label={t('Sample point')} value={b.sample} unit="%" {...LIMITS.sample} fmt={(v) => `${v} %`} onSet={(sample) => set({ sample })} setNote={setNote} />
    </>
  );
}

function I2cControls({ b, set, names }: Part<I2cBus>) {
  return (
    <>
      <SourcePick names={names} label="SCL" value={b.scl} onChange={(scl) => set({ scl })} />
      <SourcePick names={names} label="SDA" value={b.sda} onChange={(sda) => set({ sda })} />
    </>
  );
}

function SpiControls({ b, set, setNote, names }: Part<SpiBus>) {
  return (
    <>
      <SourcePick names={names} label={t('Clock')} value={b.clk} onChange={(clk) => set({ clk })} />
      <SourcePick names={names} label={t('Data')} value={b.data} onChange={(data) => set({ data })} />
      <Row label={t('Words')}>
        <Seg size="xs" value={b.cs === null ? 'idle' : 'cs'} onChange={(v) => set({ cs: v === 'cs' ? SERIAL_DEFAULTS.spi.cs : null })} options={[
          { id: 'cs', label: t('Chip select'), title: t('A word starts when the chip select becomes active') },
          { id: 'idle', label: t('Clock idle'), title: t('A word starts after the clock has been idle for the time set') },
        ]} />
      </Row>
      {b.cs === null ? <NumField label={t('Idle time')} value={b.idle} unit="s" {...LIMITS.idle} fmt={fmtTime} onSet={(idle) => set({ idle })} setNote={setNote} /> : <>
        <SourcePick names={names} label={t('Chip select')} value={b.cs} onChange={(cs) => set({ cs })} />
        <Row label={t('Select active')}>
          <Seg size="xs" value={b.csHigh ? 'high' : 'low'} onChange={(v) => set({ csHigh: v === 'high' })} options={[{ id: 'low', label: t('Low') }, { id: 'high', label: t('High') }]} />
        </Row>
      </>}
      <Row label={t('Sample on')}>
        <Seg size="xs" value={b.rising ? 'r' : 'f'} onChange={(v) => set({ rising: v === 'r' })} options={[{ id: 'r', label: '↑', title: t('Rising') }, { id: 'f', label: '↓', title: t('Falling') }]} />
      </Row>
      <Row label={t('Word length')}>
        <Select label={t('Word length')} value={b.bits} onChange={(bits) => set({ bits })}
          options={Array.from({ length: LIMITS.bits.hi - LIMITS.bits.lo + 1 }, (_, i) => ({ id: LIMITS.bits.lo + i, label: t('{n} bits', { n: LIMITS.bits.lo + i }) }))} />
      </Row>
      <Row label={t('Bit order')}>
        <Seg size="xs" value={b.msb ? 'msb' : 'lsb'} onChange={(v) => set({ msb: v === 'msb' })} options={[{ id: 'msb', label: t('MSB first') }, { id: 'lsb', label: t('LSB first') }]} />
      </Row>
    </>
  );
}

// ---------------------------------------------------------------- the fold, the lanes and the messages
type Cur = Parameters<typeof drawLanes>[4]['cur'];
type BusFields = { buses: SerialBuses; busNames?: string[]; frameSeq: number; mathSeq: number; cursors: CursorMode; cur: Cur; set: (p: { cur?: Cur; busNames?: string[] }) => void };
// busNames: in a panel whose buses can be named. decoded: the capture's, held outside the store (a new one moves frameSeq or mathSeq); win: the time the plot shows, `divs` divisions; kinds: the
// protocols offered; lines: those the logic lanes show, and showing or hiding some, where there are digital lines.
type Spec<S extends BusFields> = {
  use: { <T>(sel: (s: S) => T): T; getState: () => S }; decoded: () => BusDecode[]; setBus: (slot: number, b: SerialBus | null) => void;
  names: (s: S) => string[]; win: (s: S) => { t0: number; span: number }; divs: number;
  kinds?: (s: S) => readonly SerialKind[]; lines?: { drawn: (s: S) => number[]; show: (lines: number[], v: boolean) => void };
};

const none: number[] = [];
export function serialViews<S extends BusFields>({ use, decoded, setBus, names, win, divs, kinds = () => SERIAL_KINDS, lines }: Spec<S>) {
  const useTags = () => use((s) => s.busNames) ?? NO_NAMES;
  const useNote = (slot: number) => use((s) => (s.frameSeq + s.mathSeq >= -1 ? decoded().find((d) => d.slot === slot)?.note : '')) ?? '';

  function Fold({ open, onToggle }: { open: boolean; onToggle: () => void }) {
    const buses = use((s) => s.buses), [slot, setSlot] = useState(0), b = buses[slot], list = use(useShallow(names)), said = useNote(slot);
    const tags = useTags(), named = use((s) => !!s.busNames), offered = use(kinds), drawn = use(useShallow(lines?.drawn ?? (() => none)));
    return (
      <BusFold tags={buses.map((x, i) => x && busTag(x.kind, i, tags))} naming={named ? { names: tags, set: (busNames) => use.getState().set({ busNames }) } : undefined} {...{ slot, setSlot, open, onToggle }} protocol={
        <Select label={t('Protocol')} value={b?.kind ?? 'off'} onChange={(k) => setBus(slot, k === 'off' ? null : { ...SERIAL_DEFAULTS[k] })}
          options={[{ id: 'off' as const, label: t('Off') }, ...serialOptions(offered)]} />
      }>
        {b && <SerialControls key={`${slot}${b.kind}`} b={b} names={list} said={said} onChange={(x) => setBus(slot, x)} />}
        {b && lines && <LineTraces lines={serialLines(b)} drawn={drawn} show={lines.show} />}
      </BusFold>
    );
  }

  // The lanes' canvas while shown: a PNG export takes it.
  const canvas: React.RefObject<HTMLCanvasElement | null> = { current: null };
  function draw(c: HTMLCanvasElement, s: S) {
    const lanes = s.buses.flatMap((b, slot) => (b ? [{ label: busTag(b.kind, slot, s.busNames ?? NO_NAMES), words: decoded().find((d) => d.slot === slot)?.words ?? [] }] : []));
    drawLanes(c, lanes.length, win(s), divs, s, (g, W, _, X, dpr) => drawBusLanes(g, W, 0, lanes, X, dpr));
  }
  function LaneCanvas() {
    const n = use((s) => s.buses.filter(Boolean).length);
    useChangedDraw(() => {
      const s = use.getState(), c = canvas.current;
      return c && { key: [s, c.clientWidth, c.clientHeight, useDev.getState().theme], draw: () => draw(c, s) };
    }, []);
    const time = hasT(use((s) => s.cursors)), pointer = useCursorPointer(time ? 'T' : 'OFF', use.getState);
    return (
      <div className="overflow-hidden rounded-lg border border-border bg-plot">
        <canvas ref={canvas} {...pointer} className={clsx('block w-full', time && CURSOR_CLASS.T)} style={{ height: n * BUS_LANE }} />
      </div>
    );
  }

  function Table() {
    const buses = use((s) => s.buses), tags = useTags();
    use((s) => s.frameSeq + s.mathSeq); // the decodes live in io
    const dec = decoded().filter((d) => buses[d.slot]);
    return <BusTable rows={serialMessages(dec)} tag={(slot) => busTag(buses[slot]!.kind, slot, tags)} notes={dec.filter((d) => d.note)}
      empty={t('No message in this capture. Check the bit rate and levels, or show a longer time.')} />;
  }

  const useAny = () => use((s) => s.buses.some(Boolean));
  return { Fold, canvas, Lanes: () => (useAny() ? <LaneCanvas /> : null), Messages: () => (useAny() ? <Table /> : null) };
}
