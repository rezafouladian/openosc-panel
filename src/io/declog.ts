// The decoder log (Decoder workspace): each new DEC:DATA? record, once, into hourly pcapng files in a folder the
// user picked (File System Access: desktop Chrome/Edge). readDecoder hands it the CSVs, decoderPass calls
// decLogTick; leaving the workspace, Disconnect or a lost link stop it. The rules the user follows instead of
// safeguards (tab in front, no PC sleep, Stop before closing) are on the panel.
import { ClockMap, parseLogCsv, pcapHeader, pcapPacket, recordEndUs, recordPackets, type DecLogStatus, type Framing, type LogRecord } from '../declog';
import { t } from '../i18n';
import { errText, fail, get, link, now, set } from './core';

type Pick = (o: { mode: 'readwrite' }) => Promise<FileSystemDirectoryHandle>;
const picker = () => (globalThis as { showDirectoryPicker?: Pick }).showDirectoryPicker;
export const canLog = () => typeof picker() === 'function';

const FLUSH_MS = 1000, SYNC_MS = 10_000;
// The UART family: the only protocols whose characters can be PROFIBUS telegrams.
export const FDL_PROTOCOLS = ['UART', 'RS232', 'RS485'];

type Out = { hour: string; w: FileSystemWritableFileStream };
type Log = {
  dir: FileSystemDirectoryHandle; prot: string; fdl: boolean; charBits: number; baud: number; map: ClockMap;
  out: Out | null; buf: { hour: string; bytes: Uint8Array<ArrayBuffer> }[]; writes: Promise<void>;
  lastKey: string; prevEnd: number | null; firstUs: number | null; lastPcUs: number; status: DecLogStatus; flushAt: number; syncAt: number;
};
let log: Log | null = null;

export async function startDecLog(fdl: boolean) {
  const pick = picker();
  if (!pick || log) return;
  let dir: FileSystemDirectoryHandle;
  try { dir = await pick({ mode: 'readwrite' }); } catch { return; } // cancelled: nothing to say
  const d = get().dec;
  log = {
    dir, prot: d.prot, fdl: fdl && FDL_PROTOCOLS.includes(d.prot), baud: +d.baud,
    charBits: 1 + +d.bits + (d.par === 'NONE' ? 0 : 1) + +d.stop, map: new ClockMap(),
    out: null, buf: [], writes: Promise.resolve(), lastKey: '', prevEnd: null, firstUs: null, lastPcUs: 0, flushAt: 0, syncAt: 0,
    status: { startedAt: Date.now(), folder: dir.name, fdl, packets: 0, flagged: 0, gaps: 0, dropped: 0, names: [], bytes: 0, coveredUs: 0, spanUs: 0 },
  };
  set({ decLog: { ...log.status }, decLogLast: null });
}

// `reason`: why it ended when the user didn't press Stop (said in a toast).
export async function stopDecLog(reason?: string) {
  const l = log;
  if (!l) return;
  log = null;
  set({ decLog: null, decLogLast: { folder: l.status.folder, names: l.status.names } });
  let why = reason;
  try { await queueWrite(l, true); } catch (e) { why ??= t('the file could not be written ({err})', { err: errText(e) }); }
  if (why) fail(t('Decoder log ended: {reason}', { reason: why }));
}

// A new DEC:DATA? CSV (readDecoder, once per revision). A record seen before (same key) adds nothing.
export function logResult(csv: string) {
  const l = log;
  if (!l || !l.map.ready) return; // decLogTick syncs the clock before the first result
  const r = parseLogCsv(csv);
  if (!r || r.key === l.lastKey) return;
  l.lastKey = r.key;
  const s = l.status;
  for (const p of recordPackets(r, l.prevEnd, framing(l, r))) {
    const pcUs = (l.lastPcUs = Math.max(l.map.toPc(p.meterUs), l.lastPcUs)); // a better clock sync never steps back
    l.buf.push({ hour: hourOf(pcUs), bytes: pcapPacket(pcUs, p.data, p.comment) });
    if (p.note === 'gap') s.gaps++;
    else if (p.note === 'dropped') s.dropped += r.dropped;
    else { s.packets++; if (p.flagged) s.flagged++; }
  }
  l.prevEnd = recordEndUs(r);
  l.firstUs ??= r.stampUs;
  s.coveredUs += (r.samples / r.fs) * 1e6;
  s.spanUs = l.prevEnd - l.firstUs;
}

const framing = (l: Log, r: LogRecord): Framing =>
  ({ fdl: l.fdl, charPts: (r.fs * l.charBits) / l.baud, gapPts: (r.fs * 20) / l.baud }); // 20 bits: the firmware's group gap

// Every decoderPass while a log runs: the clock read every SYNC_MS (the first before any result), the buffered
// packets written and the status shown every FLUSH_MS. Time checks in the loop, no timers of their own.
export async function decLogTick() {
  const l = log;
  if (!l) return;
  if (now() >= l.syncAt) { l.syncAt = now() + SYNC_MS; await syncClock(l); }
  if (now() >= l.flushAt && log === l) {
    l.flushAt = now() + FLUSH_MS;
    queueWrite(l, false).catch((e) => void stopDecLog(t('the file could not be written ({err})', { err: errText(e) })));
    set({ decLog: { ...l.status } });
  }
}

// SYST:PERF? field 1: the meter's uptime in ms, the tick the record stamps count (PC time at the round trip's middle).
// A busy meter answers late (bench: up to ~14 ms), which moves the fit by half of it: the quickest of three counts.
async function syncClock(l: Log) {
  let best: { up: number; pc: number; rtt: number } | null = null;
  for (let i = 0; i < 3; i++) {
    const t0 = now();
    const [reply] = await link.texts(['SYST:PERF?']);
    const rtt = now() - t0, up = parseInt(reply ?? '', 10);
    if (Number.isFinite(up) && (!best || rtt < best.rtt)) best = { up, pc: Date.now() - rtt / 2, rtt };
  }
  if (best) l.map.add(best.up, best.pc, best.rtt);
}

// Writes run one after another; `close`: after the last, close the file (Stop).
function queueWrite(l: Log, close: boolean) {
  l.writes = l.writes.then(() => drain(l, close));
  return l.writes;
}

async function drain(l: Log, close: boolean) {
  const buf = l.buf;
  l.buf = [];
  for (let i = 0; i < buf.length;) {
    const hour = buf[i].hour;
    let j = i;
    while (j < buf.length && buf[j].hour === hour) j++;
    if (l.out?.hour !== hour) await openFile(l, hour);
    const parts = buf.slice(i, j).map((x) => x.bytes);
    await l.out!.w.write(new Blob(parts));
    l.status.bytes += parts.reduce((a, b) => a + b.length, 0);
    i = j;
  }
  if (close && l.out) { await l.out.w.close(); l.out = null; }
}

async function openFile(l: Log, hour: string) {
  if (l.out) await l.out.w.close();
  l.out = null;
  const base = `decode-${l.prot}-${hour}00`;
  let name = `${base}.pcapng`;
  for (let n = 2; await exists(l.dir, name); n++) name = `${base}-${n}.pcapng`;
  const w = await (await l.dir.getFileHandle(name, { create: true })).createWritable();
  const note = `OpenOSC Panel decoder log, ${l.prot}${l.fdl ? ' as PROFIBUS FDL telegrams' : ''}, `
    + `PC time from the meter clock (best round trip ${l.map.bestRtt.toFixed(1)} ms)`;
  await w.write(pcapHeader(note));
  l.out = { hour, w };
  l.status.names = [...l.status.names, name];
  if (log === l) set({ decLog: { ...l.status } }); // the new file's name at once
}

const exists = (dir: FileSystemDirectoryHandle, name: string) => dir.getFileHandle(name).then(() => true, () => false);

// "YYYYMMDD-HH" of a PC time (µs since 1970), local time: the file a packet belongs to.
function hourOf(pcUs: number) {
  const d = new Date(pcUs / 1000), p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}`;
}
