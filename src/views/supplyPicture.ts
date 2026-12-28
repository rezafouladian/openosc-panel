// A power supply's outputs in the picture-in-picture window (VirtualBench, Siglent SPD): each one's measured voltage, with its
// current, power and regulation under it.
import { fmtStable } from '../format';
import { t } from '../i18n';
import { colors } from '../theme';
import type { Picture, PipReading, Tag } from './pip';

// read: null while it is off, or not read yet; badge: whether its CV / CC means anything; volt, amp: as the page writes them.
type SupplyOutput = { name: string; color?: string; on: boolean; read: { v: number; i: number; cc: boolean } | null; badge?: boolean; set: { v: number; i: number } };
type Format = { volt: (v: number) => string; amp: (i: number) => string };

function outputReading({ name, color, on, read, badge = true }: SupplyOutput, { volt, amp }: Format): PipReading {
  if (!read) return { name, color, text: on ? '…' : t('OFF'), unit: '', tone: 'muted' };
  const v = volt(read.v), at = v.lastIndexOf(' '), cc = badge && read.cc;
  const under = [amp(read.i), fmtStable(Math.abs(read.v * read.i), 'W', 4).text, badge && (cc ? 'CC' : 'CV')].filter(Boolean).join('  ·  ');
  return { name, color, text: v.slice(0, at), unit: v.slice(at + 1), tone: cc ? 'amber' : 'success', under };
}

// data: another value with each reading of the outputs.
export function supplyPicture(outs: SupplyOutput[], data: unknown, tags: Tag[], fmt: Format): Picture {
  const on = outs.some((o) => o.on);
  return {
    title: t('Power supply'), tags: [...tags, on ? { text: t('ON'), tone: 'success' } : { text: t('OFF'), tone: 'muted' }], data, frozen: !on,
    reading: outs.map((o) => outputReading(o, fmt)),
    rows: outs.map((o) => ({ parts: [`${o.name}:`, t('set {v}, limit {i}', { v: fmt.volt(o.set.v), i: fmt.amp(o.set.i) })], sep: ' ', color: colors().muted })),
  };
}
