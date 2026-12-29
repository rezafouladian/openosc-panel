// The VirtualBench's bus decoders: up to four, each SPI or I2C on logic lines, decoded by the device, or parallel
// (values built from the lines) (../bus.ts), or UART, LIN or CAN on a channel or a line, decoded by the panel
// (../serial.ts), drawn as lanes under the logic lanes (vbBus.ts). A bus turns its lines and channels on (io/buses.ts).
import { useState } from 'react';
import { fmtTime } from '../../format';
import { t } from '../../i18n';
import { Refusal, Row, Seg, Select } from '../../ui';
import { BusFold } from '../../views/BusFold';
import { BusTable } from '../../views/BusTable';
import { SerialControls, serialOptions } from '../../views/SerialDecode';
import { busTag, SERIAL_DEFAULTS, serialLines, type SerialBus } from '../../serialBus';
import { BUS_DEFAULTS, busLines, msbFirst, SPI_BITS, type VbBus, type VbI2c, type VbParallel, type VbSpi } from '../bus';
import { pickMessage, scopeData, shownMessages } from '../io';
import { setDeviceBus, setSerialBus, showLines } from '../io/buses';
import { DIG_LINES, DIG_SRC, PAR_LINES, trigSourceLabel } from '../model';
import { kindAt, VB_SERIAL } from '../serial';
import { useVb } from '../store';
import { LineTraces } from '../../views/DigLines';
import { useCaptureLook, useDrawnLines, useLineName } from './VbLines';
import { NumField } from '../../views/NumField';
import { ARROW } from './vbText';
import { ParallelControls } from '../../views/ParLines';
import { busCount } from './vbBus';

const get = useVb.getState;
type Protocol = VbBus['kind'] | (typeof VB_SERIAL)[number] | 'off';
const IDLE = { min: 10e-9, max: 1 } as const; // s

export function DecodeFold({ open, onToggle }: { open: boolean; onToggle: () => void }) {
  const buses = useVb((s) => s.scope.buses), serial = useVb((s) => s.serial), names = useVb((s) => s.busNames), drawn = useDrawnLines(), [slot, setSlot] = useState(0);
  const tags = buses.map((_, i) => { const kind = kindAt(buses, serial, i); return kind ? busTag(kind, i, names) : null; });
  const own = VB_SERIAL.find((k) => !buses[slot] && k === serial[slot]?.kind);
  const pick = (k: Protocol) => {
    const mine = VB_SERIAL.find((x) => x === k);
    if (mine) setSerialBus(slot, { ...SERIAL_DEFAULTS[mine] });
    else setDeviceBus(slot, k === 'off' ? null : { ...BUS_DEFAULTS[k as VbBus['kind']] });
  };
  return (
    <BusFold tags={tags} naming={{ names, set: (busNames) => get().set({ busNames }) }} {...{ slot, setSlot, open, onToggle }} protocol={
      <Select<Protocol> label={t('Protocol')} value={buses[slot]?.kind ?? own ?? 'off'} onChange={pick}
        options={[{ id: 'off', label: t('Off') }, ...serialOptions(VB_SERIAL), { id: 'i2c', label: 'I2C' }, { id: 'spi', label: 'SPI' }, { id: 'par', label: t('Parallel') }]} />
    }>
      {buses[slot] ? <DeviceControls b={buses[slot]} slot={slot} /> : serial[slot] && <OwnControls key={`${slot}${own}`} b={serial[slot]} slot={slot} />}
      <LineTraces lines={buses[slot] ? busLines(buses[slot]) : serial[slot] ? serialLines(serial[slot]) : []} drawn={drawn} show={showLines} />
    </BusFold>
  );
}

function DeviceControls({ b, slot }: { b: VbBus; slot: number }) {
  const name = useLineName(), on = useVb((s) => s.scope.dig.on), off = busLines(b).filter((k) => !on[k]), set = (p: Partial<VbBus>) => setDeviceBus(slot, { ...b, ...p } as VbBus);
  return (
    <>
      {b.kind === 'spi' && <SpiControls b={b} set={set} />}
      {b.kind === 'i2c' && <I2cControls b={b} set={set} />}
      {b.kind === 'par' && <ParControls b={b} set={set} />}
      {off.length > 0 && <Refusal className="text-xs" text={t('{lines} off: the device decodes only lines that are on.', { lines: off.map(name).join(', ') })} />}
    </>
  );
}

// The panel's own (../serial.ts).
function OwnControls({ b, slot }: { b: SerialBus; slot: number }) {
  const line = useLineName(), channels = useVb((s) => s.info?.channels ?? 4), said = useVb((s) => (s.frameSeq + s.mathSeq >= -1 ? scopeData.decoded.find((d) => d.slot === slot)?.note : '')) ?? '';
  const names = Array.from({ length: DIG_SRC + DIG_LINES }, (_, k) => (k >= DIG_SRC ? line(k - DIG_SRC) : k < channels ? trigSourceLabel(k) : ''));
  return <SerialControls b={b} names={names} said={said} onChange={(x) => setSerialBus(slot, x)} />;
}

// The messages of the capture shown; stopped, a row finds its message.
const SHOWN = { running: 100, stopped: 500 };
export function DecodedMessages() {
  return useVb((s) => busCount(s.scope.buses, s.serial)) ? <Messages /> : null;
}

function Messages() {
  const buses = useVb((s) => s.scope.buses), serial = useVb((s) => s.serial), run = useVb((s) => s.run), picked = useVb((s) => s.busPick), names = useVb((s) => s.busNames);
  useCaptureLook(); // the decodes live in io
  const rows = shownMessages().filter((m) => kindAt(buses, serial, m.slot));
  return <BusTable rows={rows} tag={(slot) => busTag(kindAt(buses, serial, slot)!, slot, names)} notes={scopeData.decoded.filter((d) => d.note)} shown={run ? SHOWN.running : SHOWN.stopped} picked={picked} onPick={run ? undefined : pickMessage}
    empty={t('No message in this capture. Check the lines and settings, or show a longer time.')} />;
}

function LinePick({ label, value, onChange }: { label: string; value: number; onChange: (k: number) => void }) {
  const name = useLineName();
  return (
    <Row label={label}>
      <Select label={label} value={value} onChange={onChange} options={Array.from({ length: DIG_LINES }, (_, k) => ({ id: k, label: name(k) }))} />
    </Row>
  );
}

function SpiControls({ b, set }: { b: VbSpi; set: (p: Partial<VbSpi>) => void }) {
  const [note, setNote] = useState<string | null>(null);
  return (
    <>
      <LinePick label={t('Clock')} value={b.clk} onChange={(clk) => set({ clk })} />
      <LinePick label={t('Data')} value={b.data} onChange={(data) => set({ data })} />
      <LinePick label={t('Chip select')} value={b.cs} onChange={(cs) => set({ cs })} />
      <Row label={t('Words')}>
        <Seg size="xs" value={b.framing} onChange={(framing) => set({ framing })} options={[
          { id: 'cs', label: t('Chip select'), title: t('A word starts when the chip select becomes active') },
          { id: 'idle', label: t('Clock idle'), title: t('A word starts after the clock has been idle for the time set') },
        ]} />
      </Row>
      {b.framing === 'cs'
        ? <Row label={t('Select active')}>
          <Seg size="xs" value={b.csIdle} onChange={(csIdle) => set({ csIdle })} options={[{ id: 'IdleHigh', label: t('Low') }, { id: 'IdleLow', label: t('High') }]} />
        </Row>
        : <NumField label={t('Idle time')} value={b.idle} unit="s" lo={IDLE.min} hi={IDLE.max} fmt={fmtTime} onSet={(idle) => set({ idle })} setNote={setNote} />}
      <Row label={t('Sample on')}>
        <Seg size="xs" value={b.edge} onChange={(edge) => set({ edge })} options={(['Rising', 'Falling'] as const).map((x) => ({ id: x, label: ARROW[x], title: t(x) }))} />
      </Row>
      <Row label={t('Word length')}>
        <Select label={t('Word length')} value={b.bits} onChange={(bits) => set({ bits })}
          options={Array.from({ length: SPI_BITS.max - SPI_BITS.min + 1 }, (_, i) => ({ id: SPI_BITS.min + i, label: t('{n} bits', { n: SPI_BITS.min + i }) }))} />
      </Row>
      <Row label={t('Bit order')}>
        <Seg size="xs" value={b.order} onChange={(order) => set({ order })} options={[{ id: 'MSBFirst', label: t('MSB first') }, { id: 'LSBFirst', label: t('LSB first') }]} />
      </Row>
      <Refusal text={note} className="text-xs" />
    </>
  );
}

function I2cControls({ b, set }: { b: VbI2c; set: (p: Partial<VbI2c>) => void }) {
  return (
    <>
      <LinePick label="SDA" value={b.sda} onChange={(sda) => set({ sda })} />
      <LinePick label="SCL" value={b.scl} onChange={(scl) => set({ scl })} />
      <p className="text-xs text-muted">{t('Addresses in hex, 7-bit, with R or W. S start, Sr repeated start, P stop, A ack, N nack.')}</p>
    </>
  );
}

// The lines in any order (the device takes up to 32 D lines, not mixed with CLK), then the panel's clock.
const ParControls = ({ b, set }: { b: VbParallel; set: (p: Partial<VbParallel>) => void }) => (
  <ParallelControls b={{ ...b, lines: msbFirst(b) }} set={(p) => set(p.lines ? { ...p, order: 'MSBFirst' } : p)} name={useLineName()} count={PAR_LINES} clks={DIG_LINES - PAR_LINES} />
);
