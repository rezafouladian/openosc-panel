// The VirtualBench's digital I/O: the eight DIO pins and TRIG as inputs, outputs or one of the device's signals, their
// levels live, and SPI and I2C transfers on the pins those buses take (../dig.ts).
import { clsx } from 'clsx';
import { Send, Trash2 } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { fmtHz } from '../../format';
import { N_, t } from '../../i18n';
import { Btn, Panel, Refusal, Row, Seg, Select, Toggle } from '../../ui';
import { NumField } from '../../views/NumField';
import { asciiOf, BYTES_MAX, drivenPins, groupOf, hex2, hexBytes, i2cPlan, maxAddr, parseBytes, PIN_GROUPS, pinLabel, SIGNALS, SPI_HZ, spiMode, spiModeOf, spiPlan, TRIG_PIN,
  type BusForm, type SendPlan, type VbBusOut, type VbI2cOut, type VbPin, type VbSpiOut, type VbXfer } from '../dig';
import * as vb from '../io';
import { useVb } from '../store';

const get = useVb.getState;
const setPin = (k: number, p: Partial<VbPin>) => get().patch('dig', { pins: get().dig.pins.map((x, i) => (i === k ? { ...x, ...p } : x)) });
const setSpi = (p: Partial<VbSpiOut>) => get().patch('dig', { spi: { ...get().dig.spi, ...p } });
const setI2c = (p: Partial<VbI2cOut>) => get().patch('dig', { i2c: { ...get().dig.i2c, ...p } });
const setForm = (p: Partial<BusForm>) => get().set({ busForm: { ...get().busForm, ...p } });

const FIELD = 'rounded-md border border-border bg-canvas px-2 py-1 font-mono text-sm outline-none focus:border-accent disabled:opacity-40';
const SIGNAL_LABEL: Record<string, string> = { MSOTrigger: N_('Scope trigger'), FGENStart: N_('Generator start'), PowerLineTrigger: N_('Mains frequency') };
const signalLabel = (s: string) => (SIGNAL_LABEL[s] ? t(SIGNAL_LABEL[s]) : s);
const BUS_LABEL: Record<VbBusOut, string> = { spi: 'SPI', i2c: 'I2C' };

export function VbDig() {
  return (
    <div className="mx-auto grid max-w-6xl items-start gap-4 @4xl/main:grid-cols-2">
      <div className="contents min-w-0 space-y-4 @4xl/main:block">
        <Pins />
        <div className="order-last empty:hidden"><Transfers /></div>
      </div>
      <div className="min-w-0 space-y-4">
        <SpiPanel />
        <I2cPanel />
      </div>
    </div>
  );
}

function Pins() {
  const dig = useVb((s) => s.dig);
  return (
    <Panel title={t('Pins')} right={<Btn onClick={vb.allInputs} disabled={!drivenPins(dig).length} title={t('Every pin an input, SPI and I2C off')}>{t('All to inputs')}</Btn>}>
      <ul className="divide-y divide-border">{dig.pins.map((_, k) => <Pin key={k} k={k} />)}</ul>
      <p className="mt-3 text-xs text-muted">{t('Outputs are 3.3 V at up to 4 mA; inputs take 0 to 5 V. An open pin reads low. TRIG is the BNC on the front.')}</p>
    </Panel>
  );
}

function Pin({ k }: { k: number }) {
  const pin = useVb((s) => s.dig.pins[k]);
  const high = useVb((s) => s.digLevels?.[k] ?? null);
  const g = groupOf(k), group = PIN_GROUPS[g];
  const bus = useVb((s) => (group.bus && s.dig[group.bus].on ? group.bus : null));
  const held = useVb((s) => s.digHeld[g]);
  const name = pinLabel(k);
  return (
    <li className="flex min-h-11 flex-wrap items-center gap-x-3 gap-y-1 py-1.5">
      <span className="w-12 font-mono text-sm">{name}</span>
      <span className={clsx('flex w-14 items-center gap-1.5 text-xs', high ? 'text-success' : 'text-muted')} title={t('The level on the pin now')}>
        <span className={clsx('h-2.5 w-2.5 rounded-full border', high ? 'border-success bg-success' : 'border-muted')} />
        {high === null ? '–' : high ? t('High') : t('Low')}
      </span>
      {bus ? <span className="font-mono text-xs text-accent">{BUS_LABEL[bus]} {group.roles![group.pins.indexOf(k)]}</span>
        : !held ? <span className="text-xs text-muted">{t('In use by another program')}</span>
          : <PinControls k={k} name={name} pin={pin} />}
    </li>
  );
}

function PinControls({ k, name, pin }: { k: number; name: string; pin: VbPin }) {
  const signals = SIGNALS.filter((s) => SIGNAL_LABEL[s] || s === pin.sig);
  return (
    <>
      <Seg size="xs" value={pin.mode} onChange={(mode) => setPin(k, { mode })} options={[
        { id: 'in', label: t('Input') }, { id: 'out', label: t('Output') }, { id: 'sig', label: t('Signal'), title: t('A signal of the VirtualBench comes out of the pin') },
      ]} />
      {pin.mode === 'out' && <Seg size="xs" value={pin.level ? 1 : 0} onChange={(v) => setPin(k, { level: v === 1 })}
        options={[{ id: 0, label: t('Low') }, { id: 1, label: t('High'), title: '3.3 V' }]} />}
      {pin.mode === 'sig' && <Select label={t('{pin} signal', { pin: name })} value={pin.sig} onChange={(sig) => setPin(k, { sig })} options={signals.map((s) => ({ id: s, label: signalLabel(s) }))} />}
    </>
  );
}

// A bus's panel: its switch, which takes its pins, and while on its settings and send fields.
function BusPanel({ bus, on, onChange, wiring, children }: { bus: VbBusOut; on: boolean; onChange: (on: boolean) => void; wiring: string; children: ReactNode }) {
  const busy = useVb((s) => s.busBusy);
  return (
    <Panel title={BUS_LABEL[bus]} right={<Toggle label={on ? t('On') : t('Off')} on={on} onChange={onChange} disabled={busy} />}>
      <p className="text-xs text-muted">{wiring}</p>
      {on && <div className="mt-3 space-y-2">{children}</div>}
    </Panel>
  );
}

const PLAN_NOTE: Record<string, string> = {
  bytes: N_('Type bytes in hex: 9F 00 00, 0x9F,0x00 or 9F0000.'),
  empty: N_('Nothing to send.'),
  long: N_('At most {n} bytes at a time.'),
  frame: N_('The bytes do not fill whole words of the length set.'),
};
function useSend(bus: VbBusOut, plan: (f: BusForm) => SendPlan | string) {
  const [note, setNote] = useState<string | null>(null);
  const send = () => {
    const p = plan(get().busForm);
    setNote(typeof p === 'string' ? t(PLAN_NOTE[p], { n: BYTES_MAX }) : null);
    if (typeof p !== 'string') void vb.busSend(bus, p);
  };
  return { note, setNote, send };
}

function BytesField({ label, value, onChange, onSend }: { label: string; value: string; onChange: (v: string) => void; onSend: () => void }) {
  const n = parseBytes(value)?.length;
  return (
    <label className="block text-xs">
      <span className="mb-1 flex justify-between text-muted"><span>{label}</span>{!!n && <span>{n} B</span>}</span>
      <input aria-label={label} value={value} placeholder="9F 00 00" spellCheck={false} autoComplete="off" onChange={(e) => onChange(e.target.value)}
        onKeyDown={(e) => e.key === 'Enter' && onSend()} className={clsx(FIELD, 'w-full')} />
    </label>
  );
}

function SendBtn({ label, onClick }: { label: string; onClick: () => void }) {
  const busy = useVb((s) => s.busBusy);
  return <Btn tone="accent" onClick={onClick} disabled={busy}><Send size={13} /> {label}</Btn>;
}

const MODE_TITLE = [
  N_('Clock idles low, data sampled on the rising edge'), N_('Clock idles low, data sampled on the falling edge'),
  N_('Clock idles high, data sampled on the falling edge'), N_('Clock idles high, data sampled on the rising edge'),
];
const FRAMES = [0, 1, 2, 3, 4, 8];

function SpiPanel() {
  const s = useVb((v) => v.dig.spi), f = useVb((v) => v.busForm);
  const { note, setNote, send } = useSend('spi', spiPlan);
  return (
    <BusPanel bus="spi" on={s.on} onChange={(on) => setSpi({ on })} wiring={t('SCLK on DIO 0, MOSI on DIO 1, MISO on DIO 2, CS on DIO 3. On, it drives those pins.')}>
      <NumField label={t('Clock rate')} value={s.rate} unit="Hz" lo={SPI_HZ.min} hi={SPI_HZ.max} fmt={fmtHz} onSet={(rate) => setSpi({ rate })} setNote={setNote} />
      <Row label={t('Mode')}>
        <Seg size="xs" value={spiMode(s)} onChange={(m) => setSpi(spiModeOf(m))} options={[0, 1, 2, 3].map((m) => ({ id: m, label: String(m),
          title: t(MODE_TITLE[m]) }))} />
      </Row>
      <Row label={t('Select active')}>
        <Seg size="xs" value={s.cs} onChange={(cs) => setSpi({ cs })} options={[{ id: 'IdleHigh', label: t('Low') }, { id: 'IdleLow', label: t('High') }]} />
      </Row>
      <Row label={t('Bytes per select')}>
        <Select label={t('Bytes per select')} value={f.frame} onChange={(frame) => setForm({ frame })} options={FRAMES.map((n) => ({ id: n, label: n ? String(n) : t('All') }))} />
      </Row>
      <BytesField label={t('Bytes to send')} value={f.spi} onChange={(spi) => setForm({ spi })} onSend={send} />
      <div className="flex items-center justify-between gap-3">
        <p className="text-xs text-muted">{t('A byte comes back for each one sent: add 00 for the ones only to read.')}</p>
        <SendBtn label={t('Send')} onClick={send} />
      </div>
      <Refusal text={note} />
    </BusPanel>
  );
}

function I2cPanel() {
  const s = useVb((v) => v.dig.i2c), f = useVb((v) => v.busForm);
  const { note, setNote, send } = useSend('i2c', i2cPlan);
  const writes = !!f.i2c.trim();
  return (
    <BusPanel bus="i2c" on={s.on} onChange={(on) => setI2c({ on })} wiring={t('SCL on DIO 6, SDA on DIO 7.')}>
      <Row label={t('Address')}><Address s={s} setNote={setNote} /></Row>
      <Row label={t('Address length')}>
        <Seg size="xs" value={s.ten ? 10 : 7} onChange={(n) => setI2c({ ten: n === 10, addr: Math.min(s.addr, maxAddr(n === 10)) })} options={[{ id: 7, label: t('7 bits') }, { id: 10, label: t('10 bits') }]} />
      </Row>
      <Row label={t('Clock rate')}>
        <Seg size="xs" value={s.rate} onChange={(rate) => setI2c({ rate })} options={[{ id: 'k100kHz', label: '100 kHz' }, { id: 'k400kHz', label: '400 kHz' }, { id: 'k1MHz', label: '1 MHz' }]} />
      </Row>
      <Toggle label={t('Pull-ups (1.5 kΩ to 3.3 V)')} on={s.pullUps} onChange={(pullUps) => setI2c({ pullUps })} />
      <BytesField label={t('Bytes to write')} value={f.i2c} onChange={(i2c) => setForm({ i2c })} onSend={send} />
      <NumField label={t('Bytes to read')} value={f.read} unit="" lo={0} hi={BYTES_MAX} fmt={(v) => String(v)} onSet={(v) => setForm({ read: Math.round(v) })} setNote={setNote} />
      <div className="flex justify-end">
        <SendBtn label={writes ? (f.read ? t('Write, then read') : t('Write')) : t('Read')} onClick={send} />
      </div>
      <Refusal text={note} />
    </BusPanel>
  );
}

// The address in hex, without the read / write bit.
function Address({ s, setNote }: { s: VbI2cOut; setNote: (n: string | null) => void }) {
  const [draft, setDraft] = useState<string | null>(null);
  const commit = (text: string) => {
    setDraft(null);
    const v = /^\s*(0x)?[0-9a-f]+\s*$/i.test(text) ? parseInt(text.trim().replace(/^0x/i, ''), 16) : NaN;
    if (!(v <= maxAddr(s.ten))) return setNote(t('An address is 00 to {max} in hex, without the read / write bit.', { max: hex2(maxAddr(s.ten)) }));
    setNote(null);
    setI2c({ addr: v });
  };
  return <input aria-label={t('Address')} value={draft ?? `0x${hex2(s.addr)}`} onFocus={(e) => e.target.select()} onChange={(e) => setDraft(e.target.value)}
    onBlur={(e) => { if (draft !== null) commit(e.target.value); }} onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()} className={clsx(FIELD, 'w-28 text-right')} />;
}

function Transfers() {
  const xfers = useVb((s) => s.xfers);
  if (!xfers.length) return null;
  return (
    <Panel title={t('Transfers')} right={<Btn onClick={() => get().set({ xfers: [] })}><Trash2 size={13} /> {t('Clear')}</Btn>}>
      <ol className="max-h-96 space-y-2 overflow-y-auto">{xfers.map((x) => <Transfer key={x.id} x={x} />)}</ol>
    </Panel>
  );
}

function Transfer({ x }: { x: VbXfer }) {
  return (
    <li className="space-y-0.5 rounded-md border border-border bg-canvas px-2 py-1.5 font-mono text-xs">
      <div className="flex justify-between text-muted"><span>{BUS_LABEL[x.bus]}{x.addr !== undefined && ` 0x${hex2(x.addr)}`}</span><span>{new Date(x.at).toLocaleTimeString()}</span></div>
      {x.sent.length > 0 && <Bytes label={t('Sent')} b={x.sent} />}
      {x.got.length > 0 && <Bytes label={t('Reply')} b={x.got} text />}
      {x.error ? <p role="alert" className="text-danger">{x.error}</p> : !x.got.length && <p className="text-success">{t('Acknowledged')}</p>}
    </li>
  );
}

function Bytes({ label, b, text }: { label: string; b: number[]; text?: boolean }) {
  return (
    <div className="flex gap-2">
      <span className="w-14 shrink-0 text-muted">{label}</span>
      <span className="min-w-0 break-words select-text">{hexBytes(b)}{text && <span className="ml-3 text-muted">{asciiOf(b)}</span>}</span>
    </div>
  );
}

// For the header's badge: what is driven ("0, 2, SPI").
export const drivenText = (d: ReturnType<typeof get>['dig']) => [
  ...drivenPins(d).filter((k) => d.pins[k].mode !== 'in').map((k) => (k === TRIG_PIN ? 'TRIG' : String(k))),
  ...(['spi', 'i2c'] as const).filter((b) => d[b].on).map((b) => BUS_LABEL[b]),
].join(', ');
