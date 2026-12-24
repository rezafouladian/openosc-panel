// VirtualBench digital I/O: the pins (a Dig session per group of ../dig.ts), and the SPI and I2C instruments, which
// reserve pins of their own (dig/0–3, dig/6–7): turning one on gives that group's session up, off takes it back.
import { API_VERSION } from '../model';
import { I2C_HZ, PIN_COUNT, PIN_GROUPS, pinList, pinName, pinsOf, signalOf, XFERS_KEPT, type SendPlan, type VbBusOut, type VbDig, type VbI2cOut, type VbPin, type VbSpiOut, type VbXfer } from '../dig';
import type { Method } from '../schema';
import type { Value } from '../thrift';
import { configure, conns, errText, fail, get, initArgs, lastSent, remote, set, sleep } from './core';

type Opened = { InstrumentHandleOut: number };
const groups = PIN_GROUPS.map(() => -1); // each group's Dig session
const buses: Record<VbBusOut, number> = { spi: -1, i2c: -1 };
const BUS_GROUP: Record<VbBusOut, number> = { spi: PIN_GROUPS.findIndex((g) => g.bus === 'spi'), i2c: PIN_GROUPS.findIndex((g) => g.bus === 'i2c') };
const ALL_PINS = pinList(Array.from({ length: PIN_COUNT }, (_, k) => k));

const call = <T = undefined>(m: Method, a: Record<string, Value> = {}) => conns.aux!.call<T>(m, a);
const show = () => set({ digHeld: groups.map((h) => h >= 0) });

async function takeGroup(g: number) {
  groups[g] = (await call<Opened>('LCI_Dig_Initialize', { ...initArgs(), Lines: pinList(PIN_GROUPS[g].pins) })).InstrumentHandleOut;
}
async function giveGroup(g: number) {
  const h = groups[g];
  groups[g] = -1;
  if (h >= 0) await call('LCI_Dig_Close', { InstrumentHandleIn: h });
}

// Every group another program does not hold; none: refused as the other instruments are.
export async function openDig() {
  forgetDig();
  let why: unknown = null;
  for (let g = 0; g < groups.length; g++) await takeGroup(g).catch((e: unknown) => { why = e; });
  show();
  if (groups.every((h) => h < 0)) throw why;
  await readDig();
}

// The pins as the device has them (an output's level read off the pin), and the buses' settings while they are on.
async function readDig() {
  const cur = get().dig, pins: VbPin[] = cur.pins.map((p) => ({ ...p, mode: 'in' }));
  const levels = await readPins();
  for (const h of groups) {
    if (h < 0) continue;
    const q = await call<{ StaticLines: string; ExportLines: string }>('LCI_Dig_QueryLineConfiguration', { InstrumentHandle: h });
    for (const k of pinsOf(q.StaticLines)) pins[k] = { ...pins[k], mode: 'out', level: levels[k] };
    for (const k of pinsOf(q.ExportLines)) {
      pins[k] = { ...pins[k], mode: 'sig', sig: signalOf(await call<number>('LCI_Dig_QueryExportSignal', { InstrumentHandle: h, Line: pinName(k) })) };
    }
  }
  remote('dig', { pins, spi: await readSpi(cur.spi), i2c: await readI2c(cur.i2c) });
}

async function readPins() {
  const r = await call<{ Data: boolean[] }>('LCI_Dig_Read', { APIVersionIn: API_VERSION, Lines: ALL_PINS });
  set({ digLevels: r.Data });
  return r.Data;
}

async function readSpi(s: VbSpiOut): Promise<VbSpiOut> {
  if (buses.spi < 0) return { ...s, on: false };
  const q = await call<{ ClockRate: number; ClockPolarity: number; ClockPhase: number; ChipSelectPolarity: number }>('LCI_SPI_QueryBusConfiguration', { InstrumentHandle: buses.spi });
  const idle = (n: number) => (n ? 'IdleHigh' : 'IdleLow');
  return { on: true, rate: q.ClockRate, pol: idle(q.ClockPolarity), phase: q.ClockPhase ? 'SecondEdge' : 'FirstEdge', cs: idle(q.ChipSelectPolarity) };
}
const I2C_RATES = Object.keys(I2C_HZ) as VbI2cOut['rate'][];
async function readI2c(s: VbI2cOut): Promise<VbI2cOut> {
  if (buses.i2c < 0) return { ...s, on: false };
  const q = await call<{ ClockRate: number; Address: number; AddressSize: number; PullUpsEnabled: boolean }>('LCI_I2C_QueryBusConfiguration', { InstrumentHandle: buses.i2c });
  return { on: true, rate: I2C_RATES[q.ClockRate] ?? 'k100kHz', addr: q.Address, ten: q.AddressSize === 1, pullUps: q.PullUpsEnabled };
}

const OPEN = { spi: 'LCI_SPI_Initialize', i2c: 'LCI_I2C_Initialize' } as const;
const CLOSE = { spi: 'LCI_SPI_Close', i2c: 'LCI_I2C_Close' } as const;

// The instrument opens with its last settings but leaves the pins as they were (live VB-8034: chip select low, pull-ups
// off) until they are configured: its own settings are sent back to it.
async function busOn(b: VbBusOut) {
  const g = BUS_GROUP[b];
  await giveGroup(g);
  try { buses[b] = (await call<Opened>(OPEN[b], initArgs())).InstrumentHandleOut; } catch (e) {
    fail(errText(e));
    await takeGroup(g).catch(() => {}); // another program has a pin of it: shown so
    return;
  }
  await (b === 'spi' ? readSpi(get().dig.spi).then(sendSpi) : readI2c(get().dig.i2c).then(sendI2c));
}
// The device goes on driving a bus's pins after its session closes: they are turned back into inputs.
async function busOff(b: VbBusOut) {
  const g = BUS_GROUP[b], h = buses[b];
  buses[b] = -1;
  await call(CLOSE[b], { InstrumentHandleIn: h });
  await takeGroup(g);
  await call('LCI_Dig_TristateLines', { InstrumentHandle: groups[g], Lines: pinList(PIN_GROUPS[g].pins) });
}

async function sendPins(h: number, pins: number[], a: VbPin[], b: VbPin[]) {
  const moved = pins.filter((k) => a[k] !== b[k] && JSON.stringify(a[k]) !== JSON.stringify(b[k]));
  const ins = moved.filter((k) => b[k].mode === 'in' && a[k].mode !== 'in');
  const outs = moved.filter((k) => b[k].mode === 'out');
  if (ins.length) await call('LCI_Dig_TristateLines', { InstrumentHandle: h, Lines: pinList(ins) });
  if (outs.length) await call('LCI_Dig_Write', { InstrumentHandle: h, Lines: pinList(outs), Data: outs.map((k) => b[k].level) });
  for (const k of moved.filter((x) => b[x].mode === 'sig')) await call('LCI_Dig_ExportSignal', { InstrumentHandle: h, Line: pinName(k), Signal: b[k].sig });
}

const sendSpi = (s: VbSpiOut) => configure(conns.aux, 'LCI_SPI_ConfigureBus', { InstrumentHandle: buses.spi, ClockRate: s.rate, ClockPolarity: s.pol, ClockPhase: s.phase, ChipSelectPolarity: s.cs });
const sendI2c = (s: VbI2cOut) => configure(conns.aux, 'LCI_I2C_ConfigureBus', { InstrumentHandle: buses.i2c, ClockRate: s.rate, Address: s.addr, AddressSize: s.ten ? 'k10Bits' : 'k7Bits', EnablePullUps: s.pullUps });

export async function flushDig(a: VbDig, b: VbDig) {
  if (!get().open.dig) return;
  try {
    for (const k of ['spi', 'i2c'] as const) {
      if (b[k].on !== buses[k] >= 0) await (b[k].on ? busOn(k) : busOff(k));
    }
    for (let g = 0; g < groups.length; g++) if (groups[g] >= 0) await sendPins(groups[g], PIN_GROUPS[g].pins, a.pins, b.pins);
    // Not when just turned on: busOn kept the device's settings.
    if (a.spi.on && buses.spi >= 0 && a.spi !== b.spi) await sendSpi(b.spi);
    if (a.i2c.on && buses.i2c >= 0 && a.i2c !== b.i2c) await sendI2c(b.i2c);
  } catch (e) { fail(errText(e)); }
  show();
  await readDig().catch((e) => fail(errText(e)));
}

// The pins' levels while their page is shown.
export async function digLoop(alive: () => boolean) {
  while (alive()) {
    if (get().tab === 'dig' && get().open.dig) await readPins().catch(async (e) => { if (alive()) { fail(errText(e)); await sleep(2000); } });
    await sleep(100);
  }
}

// ---------------------------------------------------------------- transfers
type Poll = { ReadData: number[]; IsFinished: boolean };
let nextXfer = 1;
const START_S = 1; // the I2C instrument's own timeout, past the transfer's length

async function finished(m: 'LCI_SPI_PollTransfer' | 'LCI_I2C_PollTransfer', limitMs: number) {
  const end = performance.now() + limitMs;
  for (;;) {
    const r = await call<Poll>(m);
    if (r.IsFinished) return r.ReadData.map((v) => v & 0xff); // Thrift's bytes are signed
    if (performance.now() > end) throw new Error('the transfer did not finish in time');
    await sleep(10);
  }
}

async function spiTransfer(p: SendPlan) {
  const s = get().dig.spi;
  if (lastSent.dig?.spi !== s) await sendSpi(s); // an edit not sent yet goes first
  await call('LCI_SPI_WriteRead', { InstrumentHandle: buses.spi, WriteData: p.data, BytesPerFrame: p.frame });
  return finished('LCI_SPI_PollTransfer', 2000 + (20e3 * p.data.length) / s.rate);
}
async function i2cTransfer(p: SendPlan) {
  const s = get().dig.i2c, h = { InstrumentHandle: buses.i2c };
  if (lastSent.dig?.i2c !== s) await sendI2c(s);
  const Timeout = START_S + (20 * (p.data.length + p.read + 4)) / I2C_HZ[s.rate];
  if (!p.read) await call('LCI_I2C_Write', { ...h, WriteData: p.data, Timeout });
  else if (!p.data.length) await call('LCI_I2C_Read', { ...h, NumberOfBytesToRead: p.read, Timeout });
  else await call('LCI_I2C_WriteRead', { ...h, WriteData: p.data, NumberOfBytesToRead: p.read, Timeout });
  return finished('LCI_I2C_PollTransfer', 1000 * Timeout + 1000);
}

// One transfer on a bus that is on, one at a time; into the log with its reply or why it failed.
export async function busSend(bus: VbBusOut, plan: SendPlan) {
  if (get().busBusy || buses[bus] < 0) return;
  set({ busBusy: true });
  const conn = conns.aux;
  const x: VbXfer = { id: nextXfer++, bus, at: Date.now(), sent: plan.data, got: [], asked: plan.read, ...(bus === 'i2c' && { addr: get().dig.i2c.addr }) };
  try { x.got = await (bus === 'spi' ? spiTransfer(plan) : i2cTransfer(plan)); } catch (e) { x.error = errText(e); }
  if (conn !== conns.aux) return; // disconnected meanwhile
  set({ busBusy: false, xfers: [x, ...get().xfers].slice(0, XFERS_KEPT) });
}

// ---------------------------------------------------------------- the link ends
// Outputs and signals stay as they are, as the generator's and the supply's do; a bus's pins become inputs.
export async function closeDig() {
  for (const b of ['spi', 'i2c'] as const) if (buses[b] >= 0) await busOff(b).catch(() => {});
  for (let g = 0; g < groups.length; g++) await giveGroup(g).catch(() => {});
}
export function forgetDig() {
  groups.fill(-1);
  buses.spi = buses.i2c = -1;
}
export const allInputs = () => get().patch('dig', { pins: get().dig.pins.map((p) => ({ ...p, mode: 'in' as const })), spi: { ...get().dig.spi, on: false }, i2c: { ...get().dig.i2c, on: false } });
