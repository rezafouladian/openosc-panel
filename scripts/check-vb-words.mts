// Self-check for the VirtualBench's decoded messages (src/vb/busRows.ts, src/busRows.ts): the device's entries put
// together as I2C transfers, SPI selections and parallel values; then through the real bridge to the simulator's bus
// traffic (scripts/vb-fake-bus.mts): the table's rows, the message picked and zoomed to, and the CSV. Run: `npm run check`.
import { assert, near, passed } from './assert.mts';
import { until } from './fake-device.mts';
import { linkFakeVb } from './vb-fake-link.mts';
import { busTexts, messagesCsv, sinceLast, type BusMessage } from '../src/busRows.ts';
import { busTag } from '../src/serialBus.ts';
import { BUS_DEFAULTS, STATE as S, type VbBus, type VbDecoded } from '../src/vb/bus.ts';
import { vbMessages } from '../src/vb/busRows.ts';
import { connect, disconnect, exportDecoded, pickMessage, resetZoom, scopeData, setTab, shownMessages } from '../src/vb/io/index.ts';
import { screenWindow, viewOn, type VbLogic } from '../src/vb/model.ts';
import { useVb } from '../src/vb/store.ts';

const vb = useVb.getState;

// ---------------------------------------------------------------- entries to messages; an entry each µs
const US = 1e-6;
const dec = (entries: [state: number, data?: number][], slot = 0): VbDecoded => ({
  slot, t0: 0, dt: US, end: entries.length * US, stamps: Uint32Array.from(entries, (_, j) => j), states: Uint8Array.from(entries, ([s]) => s), data: Uint32Array.from(entries, ([, d = 0]) => d),
});
const rows = (b: VbBus, d: VbDecoded, lg: VbLogic | null = null) => vbMessages([b], [d], lg).map((m) => [Math.round(m.t / US), Math.round(m.end / US), m.id, m.data, m.bad]);
const i2c = (...e: [number, number?][]) => rows(BUS_DEFAULTS.i2c, dec(e));

assert.deepEqual(i2c([S.Idle], [S.Start], [S.AddrWrite, 0x50], [S.Ack], [S.Data, 0x3c], [S.Ack], [S.Data, 1], [S.Ack], [S.Stop], [S.Idle]), [[1, 9, 'W 50', '3C 01', '']], 'start to stop');
assert.deepEqual(i2c([S.Start], [S.AddrWrite, 0x50], [S.Ack], [S.Data, 0], [S.Ack], [S.ReStart], [S.AddrRead, 0x50], [S.Ack], [S.Data, 7], [S.Nack], [S.Stop], [S.Idle]),
  [[0, 5, 'W 50', '00', ''], [5, 11, 'R 50', '07', '']], 'a repeated start begins another; a read ends in a nack');
assert.deepEqual(i2c([S.Start], [S.AddrWrite, 0x21], [S.Nack], [S.Stop], [S.Idle]), [[0, 4, 'W 21', '', 'noAck']], 'nobody there');
assert.deepEqual(i2c([S.Start], [S.AddrRead, 0x21], [S.Nack], [S.Stop], [S.Idle]), [[0, 4, 'R 21', '', 'noAck']]);
assert.deepEqual(i2c([S.Start], [S.AddrWrite, 0x21], [S.Ack], [S.Data, 9], [S.Nack], [S.Stop], [S.Idle]), [[0, 6, 'W 21', '09', 'nack']]);
assert.deepEqual(i2c([S.Start], [S.Partial10Write, 2], [S.Ack], [S.Addr10Write, 0x2a5], [S.Ack], [S.Data, 9], [S.Ack], [S.Stop], [S.Idle]), [[0, 8, 'W 2A5', '09', '']], '10-bit');
// Cut by the window: its start (data with no address; an ack or a stop alone is no message), its end.
assert.deepEqual(i2c([S.Data, 5], [S.Ack], [S.Stop], [S.Idle], [S.Start], [S.AddrWrite, 0x50]), [[0, 3, '', '05', 'partial'], [4, 6, 'W 50', '', 'partial']]);
assert.deepEqual(i2c([S.Ack], [S.Stop], [S.Idle]), []);
assert.deepEqual(i2c(), []);

// SPI by the chip select (D3 high at the sample's bit 3): low 1–5 and 7–10 µs, and from 11 µs on.
const lines = (cs: number[]): VbLogic => ({ lines: [0, 1, 3], stamps: Uint32Array.from([...cs.keys(), cs.length]), lo: Uint32Array.from([...cs, 0], (v) => v << 3), hi: new Uint32Array(cs.length + 1), t0: 0, dt: US });
const spi = BUS_DEFAULTS.spi, words = dec([[S.Idle], [S.Data, 0xa5], [S.Idle], [S.Data, 0x3c], [S.Idle], [S.Idle], [S.Idle], [S.Data, 0x41], [S.Data, 0x42], [S.Idle], [S.Idle], [S.Data, 0x43], [S.Idle]]);
const cs = lines([1, 0, 0, 0, 0, 1, 1, 0, 0, 0, 1, 0, 0]);
assert.deepEqual(rows(spi, words, cs), [[1, 4, '', 'A5 3C', ''], [7, 9, '', '41 42', ''], [11, 12, '', '43', 'partial']], 'a message a selection; the last goes past the record');
assert.deepEqual(vbMessages([spi], [words], cs).map((m) => m.text), ['·<', 'AB', 'C']);
assert.deepEqual(rows(spi, words, lines(Array<number>(13).fill(0))), [[1, 12, '', 'A5 3C 41 42 43', 'partial']], 'selected all along');
assert.deepEqual(rows(spi, words).map((r) => r[3]), ['A5', '3C', '41', '42', '43'], 'the chip select not captured: word by word');
assert.deepEqual(rows({ ...spi, framing: 'idle', idle: 1.5 * US }, words, cs).map((r) => r[3]), ['A5 3C', '41 42', '43'], 'by the clock\'s pauses');
assert.deepEqual(rows({ ...spi, bits: 12 }, dec([[S.Data, 0xabc], [S.Idle], [S.Indeterminate], [S.Idle]]), lines([1, 0, 0, 1])).at(-1)!.slice(3), ['', 'partial'], 'a word cut short');
assert.deepEqual(rows({ ...BUS_DEFAULTS.par, lines: Array.from({ length: 12 }, (_, k) => k) }, dec([[S.Data, 0xab], [S.Data, 0x123]])), [[0, 1, '', '0AB', ''], [1, 2, '', '123', '']]);

// Several buses in time order; a decode of a slot since turned off is left out.
const both = vbMessages([BUS_DEFAULTS.i2c, null, BUS_DEFAULTS.par], [dec([[S.Idle], [S.Start], [S.AddrWrite, 1], [S.Ack], [S.Stop]], 0), dec([[S.Data, 1]], 1), dec([[S.Data, 1], [S.Data, 2], [S.Data, 3]], 2)], null);
assert.deepEqual(both.map((m) => m.slot), [2, 0, 2, 2]);
assert.equal(messagesCsv([], () => ''), null);

// Δt: from the message before on the same bus, start to start, whatever another bus has between; not from one begun
// before the record, whose start is not known.
const gaps = (m: BusMessage[]) => sinceLast(m).map((d) => (d === null ? null : Math.round(d / US)));
assert.deepEqual([both.map((m) => Math.round(m.t / US)), gaps(both)], [[0, 1, 1, 2], [null, null, null, 1]], 'the value the record opens with has no start');
assert.deepEqual(gaps(vbMessages([spi], [words], cs)), [null, 6, 4]);
assert.deepEqual(gaps(vbMessages([spi], [words], lines([0, 0, 0, 0, 0, 1, 1, 0, 0, 0, 1, 0, 0]))), [null, null, 4], 'a selection begun before the record');
assert.deepEqual(gaps(vbMessages([BUS_DEFAULTS.i2c], [dec([[S.Data, 5], [S.Stop], [S.Start], [S.AddrWrite, 1], [S.Stop], [S.Start], [S.AddrWrite, 1], [S.Stop]])], null)), [null, null, 3]);
const mixed = (['a', 'b', 'a', 'b'] as const).map((id, i): BusMessage => ({ t: i * i * US, id, data: '', text: '', bad: '', slot: id === 'a' ? 0 : 3 }));
assert.deepEqual([gaps(mixed), gaps(mixed.filter((m) => m.slot === 3))], [[null, null, 4, 8], [null, 8]], 'the same with one bus picked');

// The text view: a bus's messages joined, CRLF (also cut between two), CR and LF a new line, TAB a tab; other bytes dots.
const said = (slot: number, data: string, text = '?'): BusMessage => ({ t: 0, id: '', data, text, bad: '', slot });
assert.deepEqual(busTexts([said(2, '4F 4B 0D'), said(0, '41 09 42 00 FF'), said(2, '0A 31 0D 32 0A'), said(1, '0AB', '')]), [{ slot: 0, text: 'A\tB··' }, { slot: 2, text: 'OK\n1\n2\n' }]);
assert.deepEqual(busTexts([said(0, '048 1FF')]), [{ slot: 0, text: 'H·' }], 'nine data bits');
assert.deepEqual(busTexts([said(0, 'ABCD', '')]), [], 'no bus with a text');

// The view on a message: a quarter of it at most, inside the record, never under the least span.
const rec = { t0: -1e-3, span: 2e-3 };
const v = viewOn(rec, { t: 0, end: 20e-6 }, 0)!;
assert.deepEqual([+(v.t0 * 1e6).toFixed(6), +(v.span * 1e6).toFixed(6)], [-40, 100]);
assert.equal(viewOn(rec, { t: -1e-3, end: -0.99e-3 }, 0)!.t0, -1e-3, 'held in the record');
near(viewOn(rec, { t: 0, end: 0 }, 40e-6)!.span, 50e-6, 1e-12);
assert.equal(viewOn(rec, { t: 0, end: 0.9e-3 }, 0), null, 'too long to zoom to');

// ---------------------------------------------------------------- through the bridge
const { target, close } = await linkFakeVb();
await connect(target);
setTab('scope');
const dig = vb().scope.dig, SPI: VbBus = { ...spi, clk: 10, data: 11, cs: 12 }, I2C: VbBus = { kind: 'i2c', sda: 13, scl: 14 };
vb().patch('scope', { deep: false, tdiv: 20e-6, buses: [SPI, null, I2C, null], dig: { ...dig, on: dig.on.map((x, k) => x || (k >= 10 && k <= 14)) } });
await until(() => new Set(shownMessages().map((m) => m.slot)).size === 2, 'messages of both buses', 5000);
pickMessage(shownMessages()[0]);
assert.equal(vb().busPick, null, 'not while running');
vb().set({ run: false });
await until(() => vb().stat === 'STOP', 'stopped');
// One under way as the capture begins (in its first µs) still shows its start, at the edge, and one that ends just past the
// record its stop: shorter than they were.
const got = shownMessages(), { t0, dt } = scopeData.logic!, { t0: s0, span } = screenWindow(vb().scope), whole = got.filter((m) => !m.bad && m.t > t0 + dt / 2 && m.end < s0 + span - 1e-6);
assert.ok(whole.length >= 4 && whole.filter((m) => m.slot === 0).every((m) => m.data === 'A5 3C' && m.id === ''), JSON.stringify(got));
assert.ok(whole.filter((m) => m.slot === 2).every((m) => m.id === 'W 50' && m.data === '3C' && m.text === '<'));
whole.forEach((m) => near(m.end - m.t, m.slot ? 39e-6 : 17e-6, 0.2e-6, 'from its start to its end'));

const m = whole.find((x) => x.slot === 0)!;
pickMessage(m);
assert.deepEqual(vb().busPick, { slot: 0, t: m.t, end: m.end });
const z = vb().zoom!;
assert.ok(z.t0 <= m.t && z.t0 + z.span >= m.end && z.span < screenWindow(vb().scope).span, 'zoomed to it');
assert.deepEqual(shownMessages(), got, 'the table stays');
resetZoom();
assert.ok(vb().busPick, 'the whole capture again: still marked');
pickMessage(m);
assert.equal(vb().busPick, null, 'again: unmarked');

// The CSV as downloaded.
let file: { name: string; blob: Blob } | null = null;
Object.assign(globalThis, { document: { createElement: () => ({ href: '', download: '', click(this: { download: string }) { file!.name = this.download; } }) } });
URL.createObjectURL = (b) => { file = { name: '', blob: b as Blob }; return 'blob:'; };
URL.revokeObjectURL = () => {};
exportDecoded();
const csv = (await file!.blob.text()).trimEnd().split('\n');
assert.match(file!.name, /^virtualbench-decoded-\d+\.csv$/);
assert.equal(csv[0], 'time (s),bus,ID,data (hex),text,error');
assert.equal(csv.length, got.length + 1);
assert.equal(csv[1 + got.indexOf(m)], `${m.t.toExponential(9)},${busTag('spi', 0, [])},,A5 3C,"·<",`);

// Run again, or the buses changed: the mark goes.
pickMessage(m);
vb().patch('scope', { buses: [SPI, null, null, null] });
assert.equal(vb().busPick, null);
pickMessage(shownMessages()[0]);
assert.ok(vb().busPick);
vb().set({ run: true });
assert.equal(vb().busPick, null);

// Deep memory: the view's messages; one picked is marked, the view stays.
vb().patch('scope', { deep: true, buses: [SPI, null, I2C, null] });
await until(() => scopeData.thumb !== null && new Set(shownMessages().map((x) => x.slot)).size === 2, 'the view of a long record, decoded', 8000);
vb().set({ run: false });
await until(() => vb().stat === 'STOP', 'stopped');
const view = vb().zoom;
pickMessage(shownMessages()[1]);
assert.ok(vb().busPick && vb().zoom === view);
await disconnect();
assert.equal(vb().busPick, null);
await close();
passed('check-vb-words');
process.exit(0);
