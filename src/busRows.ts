// The messages of decoded buses as rows (VirtualBench, Tektronix): what their table (views/BusTable.tsx) and CSV show.
import type { BadRow, BusRow } from './decode';
import { t } from './i18n';

export type BusMessage = BusRow & { slot: number }; // slot: the bus it came on

export const badText = (bad: BadRow): string => ({
  '': '', framing: t('framing error'), parity: t('parity error'), checksum: t('wrong checksum'), noResponse: t('no response'), crc: t('wrong CRC'), stuff: t('bit stuffing error'),
  noAck: t('not acknowledged'), nack: t('data not acknowledged'), partial: t('incomplete'), fd: t('CAN FD: not decoded'), sync: t('no sync byte'),
})[bad];

const quoted = (s: string) => `"${s.replaceAll('"', '""')}"`;
const cell = (s: string) => (/[",]/.test(s) ? quoted(s) : s); // a bus's name may hold them
// Every message, in the order given; null without one. tag: a slot's name ("SPI 1").
export function messagesCsv(rows: BusMessage[], tag: (slot: number) => string): string[] | null {
  if (!rows.length) return null;
  return ['time (s),bus,ID,data (hex),text,error\n', ...rows.map((r) => `${r.t.toExponential(9)},${cell(tag(r.slot))},${r.id},${r.data},${quoted(r.text)},${badText(r.bad)}\n`)];
}
