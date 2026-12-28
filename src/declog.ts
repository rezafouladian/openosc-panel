// The decoder log's pure part (io/declog.ts writes the files): a DEC:DATA? CSV as one record of events, PROFIBUS
// FDL telegrams out of UART characters, the meter's clock on the PC's, and pcapng blocks. No I/O, no store.
import { csvCells } from './decoder';

// A record as the CSV header gives it (OpenOSC src/decode/export/csv_stream.cpp): `stampUs` is the meter's clock
// when the capture was armed (1 ms steps), events count samples from the record's first one.
export type LogEvent = { first: number; last: number; kind: string; id: string; bytes: number[]; flags: string[] };
export type LogRecord = { key: string; stampUs: number; samples: number; fs: number; dropped: number; events: LogEvent[] };

const hexBytes = (hex: string) => (hex.match(/[0-9A-Fa-f]{2}/g) ?? []).map((h) => parseInt(h, 16));

// A CSV's `# key=value` lines and its rows by column name.
function readCsv(csv: string) {
  const meta: Record<string, string> = {}, rows: Record<string, string>[] = [];
  let head: string[] | null = null;
  for (const line of csv.split(/\r?\n/)) {
    if (!line) continue;
    const eq = line.indexOf('=');
    if (line.startsWith('# ')) { if (eq > 0) meta[line.slice(2, eq)] = line.slice(eq + 1); continue; }
    const c = csvCells(line);
    if (head) rows.push(Object.fromEntries(head.map((name, i) => [name, c[i] ?? ''])));
    else head = c;
  }
  return { meta, rows };
}

const toEvent = (row: Record<string, string>): LogEvent => ({
  first: +row.start_sample, last: +row.end_sample, kind: row.kind ?? '', id: row.id_hex ?? '',
  bytes: hexBytes(row.data_hex ?? ''), flags: row.flags ? row.flags.split('|') : [],
});

// null: not a decoded record (no key, no sample rate).
export function parseLogCsv(csv: string): LogRecord | null {
  const { meta, rows } = readCsv(csv), fs = +meta.fs_numerator / +meta.fs_denominator;
  if (!meta.record_sequence || !(fs > 0)) return null;
  return {
    key: `${meta.record_generation}/${meta.record_sequence}/${meta.record_timestamp_us}`,
    stampUs: +meta.record_timestamp_us, samples: +meta.record_samples, fs,
    dropped: (+meta.dropped_units || 0) + (+meta.lost_descriptors || 0), events: rows.map(toEvent),
  };
}

// ---- PROFIBUS FDL (IEC 61158-4-3): SD1 10 DA SA FC FCS 16 · SD2 68 LE LEr 68 DA SA FC DU… FCS 16 · SD3 A2 DA SA
// FC DU(8) FCS 16 · SD4 DC DA SA · SC E5. FCS = sum of DA…DU mod 256.
type Telegram = { at: number; bytes: number[]; flags: string[] }; // at: first byte's start, in samples
type Byte = { b: number; at: number; flags: string[] };

function fdlLength(s: Byte[], i: number): number {
  switch (s[i].b) {
    case 0x10: return 6;
    case 0xa2: return 14;
    case 0xdc: return 3;
    case 0xe5: return 1;
    case 0x68: {
      const le = s[i + 1]?.b, ler = s[i + 2]?.b;
      return le !== undefined && le === ler && s[i + 3]?.b === 0x68 && le >= 4 && le <= 249 ? le + 6 : 0;
    }
    default: return 0;
  }
}

function checkFdl(bytes: number[]): string[] {
  const sd = bytes[0];
  if (sd === 0xdc || sd === 0xe5) return [];
  const data = bytes.slice(sd === 0x68 ? 4 : 1, -2), fcs = data.reduce((a, b) => (a + b) & 0xff, 0);
  return [...(fcs !== bytes[bytes.length - 2] ? ['FCS'] : []), ...(bytes[bytes.length - 1] !== 0x16 ? ['ED'] : [])];
}

// UART characters (`uart_data` events) closer than `gapPts` samples are one stream: the firmware splits a group
// at a flagged character and at 255, not where a telegram ends. `charPts`: one character's samples, for the
// start of a character inside an event. Other events break the stream and are left to the caller.
export function fdlTelegrams(events: LogEvent[], charPts: number, gapPts: number): Telegram[] {
  const out: Telegram[] = [];
  let stream: Byte[] = [], end = -Infinity;
  const flush = () => {
    let i = 0;
    while (i < stream.length) {
      const n = fdlLength(stream, i);
      if (!n || i + n > stream.length) {
        const rest = stream.slice(i);
        out.push({ at: rest[0].at, bytes: rest.map((x) => x.b), flags: [...new Set(rest.flatMap((x) => x.flags)), 'NOT_FDL'] });
        break;
      }
      const t = stream.slice(i, i + n), bytes = t.map((x) => x.b);
      out.push({ at: t[0].at, bytes, flags: [...new Set([...t.flatMap((x) => x.flags), ...checkFdl(bytes)])] });
      i += n;
    }
    stream = [];
  };
  for (const e of events) {
    if (e.kind !== 'uart_data') { flush(); end = -Infinity; continue; }
    if (e.first - end > gapPts) flush();
    e.bytes.forEach((b, k) => stream.push({ b, at: e.first + k * charPts, flags: e.flags }));
    end = e.last;
  }
  flush();
  return out;
}

// ---- The meter's clock (SYST:PERF? uptime ms, the same tick as the record stamps) on the PC's wall clock (ms).
// The meter's tick runs off by a few hundred ppm (ZT703S: 221 ppm fast, 13 ms a minute), so a line is fitted, not
// an offset, from the second sync on. Every sync counts (the last 60: 10 min at one per 10 s), except slow ones:
// a round trip over twice the quickest is a busy meter, its midpoint up to half of it off.
type Sync = { meter: number; pc: number; rtt: number };
export class ClockMap {
  private syncs: Sync[] = [];
  private wraps = 0;
  private lastUp = -1;
  add(uptimeMs: number, pcMs: number, rttMs: number) {
    if (uptimeMs < this.lastUp - 2 ** 31) this.wraps++; // uptime is uint32 ms: 49.7 days
    this.lastUp = uptimeMs;
    this.syncs.push({ meter: uptimeMs + this.wraps * 2 ** 32, pc: pcMs, rtt: rttMs });
    if (this.syncs.length > 60) this.syncs.shift();
  }
  get ready() { return this.syncs.length > 0; }
  get bestRtt() { return Math.min(...this.syncs.map((s) => s.rtt)); }
  // PC wall time (µs since 1970) of a meter time (µs).
  toPc(meterUs: number): number {
    const best = this.bestRtt, s = this.syncs.filter((x) => x.rtt <= 2 * best), n = s.length, ms = meterUs / 1000;
    if (n < 2 || s[n - 1].meter === s[0].meter) return (ms + s[n - 1].pc - s[n - 1].meter) * 1000;
    const mx = s.reduce((a, x) => a + x.meter, 0) / n, my = s.reduce((a, x) => a + x.pc, 0) / n;
    const k = s.reduce((a, x) => a + (x.meter - mx) * (x.pc - my), 0) / s.reduce((a, x) => a + (x.meter - mx) ** 2, 0);
    return (my + k * (ms - mx)) * 1000;
  }
}

// ---- Packets of one record, in meter time (µs). Gap and dropped notes are empty packets with a comment.
type Packet = { meterUs: number; data: number[]; comment: string; note?: 'gap' | 'dropped'; flagged?: boolean };
export type Framing = { fdl: boolean; charPts: number; gapPts: number };

const packet = (meterUs: number, data: number[], kind: string, id: string, flags: string[]): Packet =>
  ({ meterUs, data, comment: [kind, id && `id ${id}`, ...flags].filter(Boolean).join(' '), flagged: flags.length > 0 });

// `prevEndUs`: where the previous logged record ended (null: the first); records that seem to overlap give no gap.
export function recordPackets(r: LogRecord, prevEndUs: number | null, f: Framing): Packet[] {
  const us = (pts: number) => r.stampUs + (pts / r.fs) * 1e6, out: Packet[] = [];
  if (prevEndUs !== null && r.stampUs > prevEndUs) out.push({ meterUs: prevEndUs, data: [], comment: `gap ${((r.stampUs - prevEndUs) / 1000).toFixed(1)} ms`, note: 'gap' });
  if (r.dropped) out.push({ meterUs: r.stampUs, data: [], comment: `dropped ${r.dropped} events`, note: 'dropped' });
  if (f.fdl) {
    const tg = fdlTelegrams(r.events, f.charPts, f.gapPts).map((t) => packet(us(t.at), t.bytes, 'fdl', '', t.flags));
    const rest = r.events.filter((e) => e.kind !== 'uart_data').map((e) => packet(us(e.first), e.bytes, e.kind, e.id, e.flags));
    out.push(...[...tg, ...rest].sort((a, b) => a.meterUs - b.meterUs));
  } else out.push(...r.events.map((e) => packet(us(e.first), e.bytes, e.kind, e.id, e.flags)));
  return out;
}

export const recordEndUs = (r: LogRecord) => r.stampUs + (r.samples / r.fs) * 1e6;

// What the Log panel shows (store.decLog), replaced about once a second. Coverage = coveredUs / spanUs.
export type DecLogStatus = {
  startedAt: number; folder: string; fdl: boolean; packets: number; flagged: number; gaps: number; dropped: number;
  names: string[]; bytes: number; coveredUs: number; spanUs: number; // names: the files written, oldest first
};

// ---- pcapng (little-endian): SHB, one IDB (LINKTYPE_USER0 = 147, µs: the default resolution), EPBs with
// opt_comment. 257 (PROFIBUS_DL) is not in Wireshark's linktype map: mergecap refuses it.
const text = new TextEncoder();
const pad4 = (n: number) => (4 - (n % 4)) % 4;
function optComment(c: string): number[] {
  if (!c) return [];
  const b = [...text.encode(c)];
  return [1, 0, b.length & 0xff, b.length >> 8, ...b, ...new Array(pad4(b.length)).fill(0), 0, 0, 0, 0];
}
function block(type: number, body: number[]): Uint8Array<ArrayBuffer> {
  const len = 12 + body.length, out = new Uint8Array(len), v = new DataView(out.buffer);
  v.setUint32(0, type, true); v.setUint32(4, len, true); out.set(body, 8); v.setUint32(len - 4, len, true);
  return out;
}
const u32 = (x: number) => [x & 0xff, (x >>> 8) & 0xff, (x >>> 16) & 0xff, (x >>> 24) & 0xff];

export const pcapHeader = (note: string) => {
  const shb = block(0x0a0d0d0a, [...u32(0x1a2b3c4d), 1, 0, 0, 0, ...u32(0xffffffff), ...u32(0xffffffff), ...optComment(note)]);
  const idb = block(1, [147, 0, 0, 0, ...u32(0)]);
  const out = new Uint8Array(shb.length + idb.length);
  out.set(shb); out.set(idb, shb.length);
  return out;
};

export function pcapPacket(pcUs: number, data: number[], note: string): Uint8Array<ArrayBuffer> {
  const t = Math.round(pcUs);
  return block(6, [...u32(0), ...u32(Math.floor(t / 2 ** 32)), ...u32(t % 2 ** 32), ...u32(data.length), ...u32(data.length),
    ...data, ...new Array(pad4(data.length)).fill(0), ...optComment(note)]);
}
