// A power supply's recording (Siglent SPD, VirtualBench): each output's voltage and current, a row a reading while any
// output is on. An output that is off is a gap in its lines; all of them off, one row of gaps, not a row a reading.
import { Recording } from './recording';

type Read = { v: number; i: number } | null; // null: off
const ROWS_MAX = 400_000; // ~28 hours at four a second

export class SupplyRec {
  readonly v: Recording[];
  readonly i: Recording[];
  private readonly names: readonly string[]; // the outputs', for the CSV
  private readonly digits: number;
  private readonly onCount: (rows: number) => void;
  private idle = true;

  constructor(names: readonly string[], digits: number, onCount: (rows: number) => void) {
    this.names = names;
    this.digits = digits;
    this.onCount = onCount;
    this.v = names.map(() => new Recording());
    this.i = names.map(() => new Recording());
  }

  get full() { return this.v[0].length >= ROWS_MAX; }

  // A reading of every output; null: all are off.
  push(read: readonly Read[] | null) {
    const off = !read?.some(Boolean);
    if (this.full || (off && this.idle)) return;
    this.idle = off;
    const at = Date.now() / 1000;
    this.names.forEach((_, k) => { this.v[k].push(at, read?.[k]?.v ?? NaN); this.i[k].push(at, read?.[k]?.i ?? NaN); });
    this.onCount(this.v[0].length);
  }

  clear() {
    for (const r of [...this.v, ...this.i]) r.clear();
    this.idle = true;
    this.onCount(0);
  }

  csvRows(): string[] {
    const cell = (x: number) => (Number.isNaN(x) ? '' : x.toFixed(this.digits));
    const rows = [['Time', ...this.names.flatMap((n) => [`${n} (V)`, `${n} (A)`, `${n} (W)`])].join(',')];
    for (let n = 0; n < this.v[0].length; n++) {
      rows.push([new Date(this.v[0].t(n) * 1000).toISOString(), ...this.names.flatMap((_, k) => { const a = this.v[k].v(n), b = this.i[k].v(n); return [cell(a), cell(b), cell(Math.abs(a * b))]; })].join(','));
    }
    return rows;
  }
}
