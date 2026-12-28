// The messages of decoded buses as rows (VirtualBench, Tektronix, SDS): what their table (views/BusTable.tsx) and CSV show.
import type { BadRow, BusRow } from './decode';
import { t } from './i18n';
import { cell, quoted } from './lanes';

export type BusMessage = BusRow & { slot: number; late?: boolean }; // slot: the bus it came on; late: begun before the record, so t is not its start

export const badText = (bad: BadRow): string => ({
  '': '', framing: t('framing error'), parity: t('parity error'), checksum: t('wrong checksum'), noResponse: t('no response'), crc: t('wrong CRC'), stuff: t('bit stuffing error'),
  noAck: t('not acknowledged'), nack: t('data not acknowledged'), partial: t('incomplete'), fd: t('CAN FD: not decoded'), sync: t('no sync byte'),
})[bad];

// The time from the message before on the same bus, start to start, for rows in time order; null where there is none, or
// where that one began before the record.
export function sinceLast(rows: readonly BusMessage[]): (number | null)[] {
  const last = new Map<number, number>();
  return rows.map((r) => {
    const before = last.get(r.slot);
    if (r.late) last.delete(r.slot); else last.set(r.slot, r.t);
    return before === undefined ? null : r.t - before;
  });
}

// What each bus's messages say, joined as a serial terminal shows it: CR, LF and CRLF break the line, TAB is a tab,
// other bytes that are no text are dots. Only the buses whose messages have a text, in the slots' order.
export function busTexts(rows: readonly BusMessage[]): { slot: number; text: string }[] {
  const bytes = new Map<number, string[]>();
  for (const r of rows) {
    if (!r.text) continue;
    const got = bytes.get(r.slot);
    if (got) got.push(r.data); else bytes.set(r.slot, [r.data]);
  }
  const char = (h: string) => { const b = parseInt(h, 16); return (b >= 32 && b < 127) || b === 9 || b === 10 || b === 13 ? String.fromCharCode(b) : '·'; };
  return [...bytes].sort(([a], [b]) => a - b).map(([slot, d]) => ({ slot, text: d.join(' ').split(' ').map(char).join('').replace(/\r\n?/g, '\n') }));
}

// Every message, in the order given; null without one. tag: a slot's name ("SPI 1").
export function messagesCsv(rows: BusMessage[], tag: (slot: number) => string): string[] | null {
  if (!rows.length) return null;
  return ['time (s),bus,ID,data (hex),text,error\n', ...rows.map((r) => `${r.t.toExponential(9)},${cell(tag(r.slot))},${r.id},${r.data},${quoted(r.text)},${badText(r.bad)}\n`)];
}
