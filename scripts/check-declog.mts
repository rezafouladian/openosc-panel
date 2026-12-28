// Self-check for the decoder log's pure part (src/declog.ts): the CSV record, FDL telegrams, the clock map and
// pcapng bytes. Run: `npm run check:declog`.
import { assert, near, passed } from './assert.mts';
import { ClockMap, fdlTelegrams, parseLogCsv, pcapHeader, pcapPacket, recordEndUs, recordPackets, type LogEvent } from '../src/declog.ts';

// ---- CSV record: the header keys and columns OpenOSC writes (csv_stream.cpp), trimmed to the ones read.
const CSV = [
  '# firmware=0.23.31', '# protocol=uart', '# record_generation=3', '# record_sequence=1379', '# record_timestamp_us=584500710',
  '# record_samples=258048', '# fs_numerator=200000000', '# fs_denominator=154', '# dropped_units=2', '# lost_descriptors=1',
  'event_index,group,start_sample,end_sample,start_s,kind,flags,id_hex,data_hex,data_ascii',
  '0,0,100,500,0.0001,uart_data,,,48 69,"Hi"',
  '1,1,900,950,0.0007,uart_data,PARITY|AMBIGUOUS,,FF,"\\xFF"',
].join('\r\n');
const rec = parseLogCsv(CSV)!;
assert.equal(rec.key, '3/1379/584500710');
assert.equal(rec.stampUs, 584500710);
near(rec.fs, 1298701.2987, 0.001, 'Fs from numerator/denominator');
assert.equal(rec.dropped, 3, 'dropped units + lost descriptors');
assert.deepEqual(rec.events.map((e) => e.bytes), [[0x48, 0x69], [0xff]]);
assert.deepEqual(rec.events[1].flags, ['PARITY', 'AMBIGUOUS']);
assert.equal(parseLogCsv('# protocol=uart\r\nevent_index\r\n'), null, 'no record key: not a record');
near(recordEndUs(rec), 584500710 + 258048 / rec.fs * 1e6, 1e-6, 'record end');

// ---- FDL: 8E1 at 115.2k with 10 samples a bit: a character is 110 samples, the group gap 20 bits = 200.
const CH = 110, GAP = 200;
const ev = (first: number, bytes: number[], flags: string[] = [], kind = 'uart_data'): LogEvent =>
  ({ first, last: first + bytes.length * CH, kind, id: '', bytes, flags });
const fcs = (b: number[]) => b.reduce((a, x) => (a + x) & 0xff, 0);
const sd1 = [0x10, 0x05, 0x02, 0x49, fcs([0x05, 0x02, 0x49]), 0x16];

const ack = fdlTelegrams([ev(0, [...sd1, 0xe5])], CH, GAP);
assert.deepEqual(ack.map((t) => t.bytes), [sd1, [0xe5]], 'SD1 + short ack in one group: two telegrams');
assert.equal(ack[1].at, 6 * CH, 'the ack starts after the six request bytes');
assert.deepEqual(ack.map((t) => t.flags), [[], []]);

const du = [0x05, 0x02, 0x5d, 0x01, 0x02];
const sd2 = [0x68, du.length, du.length, 0x68, ...du, fcs(du), 0x16];
// The firmware puts a flagged character in its own event: the telegram is joined back across the three.
const split = fdlTelegrams([ev(0, sd2.slice(0, 5)), ev(5 * CH, [sd2[5]], ['PARITY']), ev(6 * CH, sd2.slice(6))], CH, GAP);
assert.equal(split.length, 1, 'a parity error inside SD2 keeps one telegram');
assert.deepEqual(split[0].bytes, sd2);
assert.deepEqual(split[0].flags, ['PARITY']);

const bad = [...sd2]; bad[bad.length - 2] ^= 1;
assert.deepEqual(fdlTelegrams([ev(0, bad)], CH, GAP)[0].flags, ['FCS'], 'wrong FCS flagged');
const noEd = [...sd1]; noEd[5] = 0x17;
assert.deepEqual(fdlTelegrams([ev(0, noEd)], CH, GAP)[0].flags, ['ED'], 'wrong end delimiter flagged');

const long = Array.from({ length: 249 - 3 }, (_, i) => i & 0xff), big = [0x68, 249, 249, 0x68, 1, 2, 3, ...long];
const sd2max = [...big, fcs(big.slice(4)), 0x16];
assert.equal(sd2max.length, 255);
const at255 = fdlTelegrams([ev(0, sd2max.slice(0, 200)), ev(200 * CH, sd2max.slice(200))], CH, GAP);
assert.deepEqual(at255.map((t) => [t.bytes.length, t.flags]), [[255, []]], 'a telegram across the firmware\'s group split');

const stray = fdlTelegrams([ev(0, [0xdc, 0x05, 0x02, 0x33, 0x10])], CH, GAP);
assert.deepEqual(stray.map((t) => t.bytes), [[0xdc, 0x05, 0x02], [0x33, 0x10]], 'SD4 then a byte that starts nothing');
assert.ok(stray[1].flags.includes('NOT_FDL'));
const apart = fdlTelegrams([ev(0, [0x33]), ev(CH + GAP + 1, sd1)], CH, GAP);
assert.deepEqual(apart.map((t) => [t.at, t.flags]), [[0, ['NOT_FDL']], [CH + GAP + 1, []]], 'a gap over 20 bits starts a new stream');
const broken = fdlTelegrams([ev(0, [0x10, 0x05]), ev(2 * CH, [], ['CUT'], 'uart_fragment'), ev(3 * CH, [0x02, 0x49, 0x4e, 0x16])], CH, GAP);
assert.ok(broken.every((t) => t.flags.includes('NOT_FDL')), 'a fragment between the halves: neither half is a telegram');

// ---- Packets of a record: a gap note before it, the dropped note, telegrams and other events in time order.
const r2 = { key: 'k', stampUs: 1_000_000, samples: 10_000, fs: 1e6, dropped: 4, events: [ev(0, [...sd1, 0xe5]), ev(5000, [], ['OPEN'], 'uart_break')] };
const pk = recordPackets(r2, 910_000, { fdl: true, charPts: CH, gapPts: GAP });
assert.deepEqual(pk.map((p) => p.comment), ['gap 90.0 ms', 'dropped 4 events', 'fdl', 'fdl', 'uart_break OPEN']);
assert.deepEqual(pk.map((p) => p.meterUs), [910_000, 1_000_000, 1_000_000, 1_000_000 + 6 * CH, 1_005_000]);
assert.deepEqual(pk.map((p) => p.note ?? (p.flagged ? 'flagged' : '')), ['gap', 'dropped', '', '', 'flagged'], 'notes and flagged packets for the status');
assert.equal(recordPackets(r2, 1_200_000, { fdl: false, charPts: CH, gapPts: GAP })[0].comment, 'dropped 4 events', 'overlap: no gap');
assert.deepEqual(recordPackets(r2, null, { fdl: false, charPts: CH, gapPts: GAP }).map((p) => p.data.length), [0, 7, 0], 'no option: an event a packet');

// ---- Clock map: a meter tick 221 ppm fast, uptime near the uint32 wrap, a sync every 10 s with 1–3 ms round
// trips whose midpoint is off by up to half of it. After 24 h a record stamp maps within 1 ms of the truth.
let seed = 1;
const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
const PPM = 221e-6, OFF = 2 ** 32 - 3_600_000, PC0 = 1_766_000_000_000;
const meterAt = (pcMs: number) => OFF + (pcMs - PC0) * (1 + PPM); // unwrapped meter ms
const map = new ClockMap();
for (let pc = PC0; pc <= PC0 + 86_400_000; pc += 10_000) {
  const rtt = 1 + 2 * rnd();
  map.add(Math.floor(meterAt(pc)) % 2 ** 32, pc + (rnd() - 0.5) * rtt, rtt);
}
const end = PC0 + 86_400_000;
near(map.toPc(meterAt(end) * 1000) / 1000, end, 1, 'meter time → PC after 24 h, past the uint32 wrap');
near(map.toPc(meterAt(end - 300_000) * 1000) / 1000, end - 300_000, 1, '5 min before the last sync');
// The first minute: two syncs 10 s apart already carry the drift (an offset alone is 13 ms off after a minute),
// and a slow sync (a busy meter, 30 ms round trip) is left out.
const early = new ClockMap();
early.add(Math.floor(meterAt(PC0)), PC0, 1);
early.add(Math.floor(meterAt(PC0 + 5_000)), PC0 + 5_000 - 15, 30);
early.add(Math.floor(meterAt(PC0 + 10_000)), PC0 + 10_000, 1);
near(early.toPc(meterAt(PC0 + 60_000) * 1000) / 1000, PC0 + 60_000, 2, 'a minute on from two quick syncs (1 ms ticks), the slow one ignored');
const one = new ClockMap();
one.add(5000, PC0, 1);
assert.equal(one.toPc(6_000_000), (PC0 + 1000) * 1000, 'one sync: an offset');

// ---- pcapng bytes, against hand-built blocks (pcapng spec: SHB 0x0A0D0D0A, IDB 1, EPB 6, little-endian).
const h = pcapHeader('ab');
assert.deepEqual([...h], [
  0x0a, 0x0d, 0x0d, 0x0a, 40, 0, 0, 0, 0x4d, 0x3c, 0x2b, 0x1a, 1, 0, 0, 0, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff,
  1, 0, 2, 0, 0x61, 0x62, 0, 0, 0, 0, 0, 0, 40, 0, 0, 0,
  1, 0, 0, 0, 20, 0, 0, 0, 147, 0, 0, 0, 0, 0, 0, 0, 20, 0, 0, 0,
]);
const t = 2 ** 32 + 5; // µs: high word 1, low word 5
assert.deepEqual([...pcapPacket(t, [0xe5], '')], [
  6, 0, 0, 0, 36, 0, 0, 0, 0, 0, 0, 0, 1, 0, 0, 0, 5, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 0xe5, 0, 0, 0, 36, 0, 0, 0,
]);
const withNote = pcapPacket(1_766_000_000_123_456, [], 'gap');
assert.equal(withNote.length, 32 + 12, 'empty packet + comment option + end of options');
assert.equal(new DataView(withNote.buffer).getUint32(4, true), withNote.length, 'block length');
const v = new DataView(withNote.buffer);
assert.equal(v.getUint32(12, true) * 2 ** 32 + v.getUint32(16, true), 1_766_000_000_123_456, 'µs timestamp split');

passed('declog');
