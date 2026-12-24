// The Tektronix panel's bus decoding (../bus.ts): the Decode fold (up to four buses, each on channels or digital
// lines), a lane a bus under the logic lanes, and the messages of the capture shown as a table.
import { clsx } from 'clsx';
import { useRef, useState } from 'react';
import { useShallow } from 'zustand/react/shallow';
import { fmtTime, fmtVolt } from '../../format';
import { t } from '../../i18n';
import { useDev } from '../../store';
import { Panel, Refusal, Row, Seg, Select, useChangedDraw } from '../../ui';
import { BusFold } from '../../views/BusFold';
import { CURSOR_CLASS, hasT, useCursorPointer } from '../../views/cursors';
import { NumField } from '../../views/NumField';
import { badText, BAUDS, BUS_DEFAULTS, BUS_KINDS, busSources, busTag, LIMITS, messages, type TekBus, type TekCan, type TekI2c, type TekLin, type TekSpi, type TekUart } from '../bus';
import { scopeData } from '../io';
import { viewWindow } from '../model';
import { useTek } from '../store';
import { DIG_SRC, isDigSrc, srcName } from '../trig';
import { busesHeight, drawTekBuses } from './tekLogic';

const get = useTek.getState;

// A slot's bus (null: none), with its channels and lines turned on: only what the panel reads decodes.
function setBus(slot: number, b: TekBus | null) {
  const s = get(), src = b ? busSources(b) : [], { ch, dig } = s.scope;
  s.set({ buses: s.buses.map((x, i) => (i === slot ? b : x)) });
  if (src.every((k) => (isDigSrc(k) ? dig.on[k - DIG_SRC] : ch[k]?.on))) return;
  s.patch('scope', { ch: ch.map((c, k) => (src.includes(k) ? { ...c, on: true } : c)), dig: { ...dig, on: dig.on.map((on, k) => on || src.includes(DIG_SRC + k)) } });
}

export function DecodeFold({ open, onToggle }: { open: boolean; onToggle: () => void }) {
  const buses = useTek((s) => s.buses), [slot, setSlot] = useState(0), b = buses[slot];
  return (
    <BusFold tags={buses.map((x, i) => x && busTag(x, i))} {...{ slot, setSlot, open, onToggle }} protocol={
      <Select label={t('Protocol')} value={b?.kind ?? 'off'} onChange={(k) => setBus(slot, k === 'off' ? null : { ...BUS_DEFAULTS[k] })}
        options={[{ id: 'off' as const, label: t('Off') }, ...BUS_KINDS.map((id) => ({ id, label: id === 'uart' ? 'UART / RS-232' : id.toUpperCase() }))]} />
    }>
      {b && <BusControls key={`${slot}${b.kind}`} b={b} slot={slot} />}
    </BusFold>
  );
}

type Part<B extends TekBus> = { b: B; set: (p: Partial<B>) => void; setNote: (n: string | null) => void };

function BusControls({ b, slot }: { b: TekBus; slot: number }) {
  const [note, setNote] = useState<string | null>(null), said = useNote(slot);
  const set = (p: object) => setBus(slot, { ...b, ...p } as TekBus), part = { set, setNote };
  return (
    <>
      {b.kind === 'uart' && <UartControls b={b} {...part} />}
      {b.kind === 'lin' && <LinControls b={b} {...part} />}
      {b.kind === 'can' && <CanControls b={b} {...part} />}
      {b.kind === 'i2c' && <I2cControls b={b} {...part} />}
      {b.kind === 'spi' && <SpiControls b={b} {...part} />}
      {busSources(b).some((k) => !isDigSrc(k)) && <Threshold b={b} {...part} />}
      <Refusal text={note} className="text-xs" />
      {said && <p className="text-xs text-amber">{said}</p>}
    </>
  );
}

// Why a bus decodes nothing, or not surely, in the capture shown.
const useNote = (slot: number) => useTek((s) => (s.frameSeq + s.mathSeq >= -1 ? scopeData.decoded.find((d) => d.slot === slot)?.note : '')) ?? '';

function SourcePick({ label, value, onChange }: { label: string; value: number; onChange: (k: number) => void }) {
  const { channels, lines } = useTek(useShallow((s) => ({ channels: s.info?.channels ?? 4, lines: s.info?.lines ?? 0 })));
  const all = [...Array.from({ length: channels }, (_, k) => k), ...Array.from({ length: lines }, (_, k) => DIG_SRC + k)];
  return <Row label={label}><Select label={label} value={value} onChange={onChange} options={all.map((id) => ({ id, label: srcName(id) }))} /></Row>;
}

// The channels' threshold: halfway up the signal, or a level typed (a line's is in the Digital fold).
function Threshold({ b, set, setNote }: Part<TekBus>) {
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
function BitRate({ b, set, setNote }: { b: TekUart | TekLin | TekCan; set: (p: { baud: number }) => void; setNote: (n: string | null) => void }) {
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

function UartControls({ b, set, setNote }: Part<TekUart>) {
  return (
    <>
      <SourcePick label={t('Data')} value={b.src} onChange={(src) => set({ src })} />
      <BitRate b={b} set={set} setNote={setNote} />
      <Row label={t('Data bits')}><Seg size="xs" value={b.bits} onChange={(bits) => set({ bits })} options={[7, 8, 9].map((id) => ({ id, label: String(id) }))} /></Row>
      <Row label={t('Parity')}>
        <Seg size="xs" value={b.parity} onChange={(parity) => set({ parity })} options={[{ id: 'none', label: t('None') }, { id: 'even', label: t('Even') }, { id: 'odd', label: t('Odd') }]} />
      </Row>
      <IdleLevel low={b.idleLow} set={set} />
    </>
  );
}

function LinControls({ b, set, setNote }: Part<TekLin>) {
  return (
    <>
      <SourcePick label={t('Data')} value={b.src} onChange={(src) => set({ src })} />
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

function CanControls({ b, set, setNote }: Part<TekCan>) {
  return (
    <>
      <SourcePick label={t('Data')} value={b.src} onChange={(src) => set({ src })} />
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

function I2cControls({ b, set }: Part<TekI2c>) {
  return (
    <>
      <SourcePick label="SCL" value={b.scl} onChange={(scl) => set({ scl })} />
      <SourcePick label="SDA" value={b.sda} onChange={(sda) => set({ sda })} />
    </>
  );
}

function SpiControls({ b, set, setNote }: Part<TekSpi>) {
  return (
    <>
      <SourcePick label={t('Clock')} value={b.clk} onChange={(clk) => set({ clk })} />
      <SourcePick label={t('Data')} value={b.data} onChange={(data) => set({ data })} />
      <Row label={t('Words')}>
        <Seg size="xs" value={b.cs === null ? 'idle' : 'cs'} onChange={(v) => set({ cs: v === 'cs' ? BUS_DEFAULTS.spi.cs : null })} options={[
          { id: 'cs', label: t('Chip select'), title: t('A word starts when the chip select becomes active') },
          { id: 'idle', label: t('Clock idle'), title: t('A word starts after the clock has been idle for the time set') },
        ]} />
      </Row>
      {b.cs === null ? <NumField label={t('Idle time')} value={b.idle} unit="s" {...LIMITS.idle} fmt={fmtTime} onSet={(idle) => set({ idle })} setNote={setNote} /> : <>
        <SourcePick label={t('Chip select')} value={b.cs} onChange={(cs) => set({ cs })} />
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

// ---------------------------------------------------------------- the lanes and the messages
export function TekBusLanes() {
  return useTek((s) => s.buses.some(Boolean)) ? <Lanes /> : null;
}

function Lanes() {
  const canvas = useRef<HTMLCanvasElement>(null), buses = useTek((s) => s.buses);
  useChangedDraw(() => {
    const s = useTek.getState(), c = canvas.current;
    return c && { key: [s.frameSeq, s.mathSeq, s.buses, s.scope, s.cursors, s.cur, c.clientWidth, c.clientHeight, useDev.getState().theme], draw: () => drawTekBuses(c, s.buses, scopeData.decoded, viewWindow(s.scope, scopeData.record), s) };
  }, [buses]);
  const time = hasT(useTek((s) => s.cursors)), pointer = useCursorPointer(time ? 'T' : 'OFF', useTek.getState);
  return (
    <div className="overflow-hidden rounded-lg border border-border bg-plot">
      <canvas ref={canvas} data-tek-png="buses" {...pointer} className={clsx('block w-full', time && CURSOR_CLASS.T)} style={{ height: busesHeight(buses) }} />
    </div>
  );
}

const ROWS_SHOWN = 100;
export function DecodedMessages() {
  return useTek((s) => s.buses.some(Boolean)) ? <Messages /> : null;
}

function Messages() {
  const buses = useTek((s) => s.buses);
  useTek((s) => s.frameSeq + s.mathSeq); // the decodes live in io
  const dec = scopeData.decoded.filter((d) => buses[d.slot]), rows = messages(dec), notes = dec.filter((d) => d.note);
  return (
    <Panel title={t('Decoded')} right={<span className="text-xs text-muted">{t('messages: {n}', { n: rows.length })}</span>}>
      {notes.map((d) => <p key={d.slot} className="mb-1.5 text-xs text-amber">{busTag(buses[d.slot]!, d.slot)}: {d.note}</p>)}
      {!rows.length && !notes.length && <p className="text-xs text-muted">{t('No message in this capture. Check the bit rate and levels, or show a longer time.')}</p>}
      {rows.length > 0 && (
        <div className="max-h-72 overflow-auto">
          <table className="w-full text-left font-mono text-xs">
            <thead className="sticky top-0 bg-panel text-muted">
              <tr>{[t('Time'), t('Bus'), 'ID', t('Data'), t('Text')].map((h) => <th key={h} className="py-1 pr-3 font-normal">{h}</th>)}</tr>
            </thead>
            <tbody>
              {rows.slice(0, ROWS_SHOWN).map((r, i) => (
                <tr key={i} className="border-t border-border align-top">
                  <td className="whitespace-nowrap py-1 pr-3 text-muted">{fmtTime(r.t)}</td>
                  <td className="whitespace-nowrap py-1 pr-3">{busTag(buses[r.slot]!, r.slot)}</td>
                  <td className="whitespace-nowrap py-1 pr-3 text-accent">{r.id}</td>
                  <td className="py-1 pr-3 break-words">{r.data}{r.bad && <span className="text-danger"> {badText(r.bad)}</span>}</td>
                  <td className="py-1 break-all text-muted">{r.text}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {rows.length > ROWS_SHOWN && <p className="mt-1.5 text-xs text-muted">{t('The first {n} are listed; the CSV export has them all.', { n: ROWS_SHOWN })}</p>}
    </Panel>
  );
}
