// Bode references and the kept last sweep: their types, this app's two Bode CSVs read back, and the stored copy
// parsed defensively. Pure: storage and the store live in bodeKeep.ts.
import { unwrapPhase, type BodePt } from './bodeMath';
import { t } from './i18n';
import type { BodeRan } from './store';

export type BodeKey = 'points' | 'zPoints'; // Sweep's result, Impedance's (store bode)
// The result a sweep fills: the Bode workspace on screen (Sweep when none was picked).
export const bodeKey = (ws: string | undefined): BodeKey => (ws === 'impedance' ? 'zPoints' : 'points');
// A reference point: v is gain in dB (Sweep) or |Z| in Ω (Impedance), so a ref draws under any R. Phase continuous.
export type RefPt = { f: number; v: number; ph: number };
export type Ref = { pts: RefPt[]; source: { time: number } | { file: string } };
export type Slots = [Ref | null, Ref | null]; // R1, R2
// The last finished sweep as it was: H points, its plan and (Impedance) the R it was measured with.
export type LastSweep = { pts: BodePt[]; ran?: BodeRan; r?: number; time: number };
export type BodeSaved = { refs: Record<BodeKey, Slots>; last: Partial<Record<BodeKey, LastSweep>> };

// An instrument store's Bode fields that bodeKeep.ts looks after.
export type BodeKept = {
  bodeSaved: BodeSaved; // refs R1/R2 and the last finished sweep per workspace, mirrored to storage
  bodeRestored: Partial<Record<BodeKey, number>>; // a restored result's sweep time, until the next sweep there
  bodeNorm: 0 | 1 | null; // Sweep shown minus R1/R2
  bodeUnstored: boolean; // the last write of bodeSaved failed: finished results count as unsaved again
};

export const NO_SAVED: BodeSaved = { refs: { points: [null, null], zPoints: [null, null] }, last: {} };
const HEAD: Record<BodeKey, string> = { points: 'freq_hz,gain_db,phase_deg', zPoints: 'freq_hz,z_ohm,phase_deg' };
const SCHEMA = 1;

const fin = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
// A point a ref can hold: positive frequency, and a |Z| the log axis can draw.
const usable = (key: BodeKey) => (p: RefPt) => p.f > 0 && fin(p.v) && fin(p.ph) && (key === 'points' || p.v > 0);

// Sorted by frequency, phase made continuous, unusable points dropped; null when none is left.
export function refPts(key: BodeKey, pts: RefPt[]): RefPt[] | null {
  const ok = pts.filter(usable(key)).toSorted((a, b) => a.f - b.f);
  if (!ok.length) return null;
  const ph = unwrapPhase(ok.map((p) => p.ph));
  return ok.map((p, i) => ({ ...p, ph: ph[i] }));
}

// This app's CSV of that workspace: the export's header first (extra columns after it are ignored), rows with a
// non-number in the first three columns skipped.
export function refFromCsv(key: BodeKey, text: string): { pts: RefPt[] } | { error: string } {
  const lines = text.replace(/^﻿/, '').split(/\r?\n/);
  const head = lines[0].trim();
  if (head !== HEAD[key] && !head.startsWith(HEAD[key] + ',')) return { error: t("Not this workspace's CSV: its first line must start with {head}", { head: HEAD[key] }) };
  const rows = lines.slice(1).map((l) => l.split(',').slice(0, 3).map((c) => (c.trim() === '' ? NaN : Number(c))));
  const pts = refPts(key, rows.map(([f, v, ph]) => ({ f, v, ph })));
  return pts ? { pts } : { error: t('No valid row in the file') };
}

function refOf(key: BodeKey, v: unknown): Ref | null {
  const r = v as { pts?: unknown; source?: { time?: unknown; file?: unknown } } | null;
  if (!r || !Array.isArray(r.pts)) return null;
  const source = fin(r.source?.time) ? { time: r.source.time } : typeof r.source?.file === 'string' ? { file: r.source.file } : null;
  const pts = refPts(key, r.pts.map((p: Partial<RefPt>) => ({ f: Number(p?.f), v: Number(p?.v), ph: Number(p?.ph) })));
  return source && pts ? { pts, source } : null;
}

function ranOf(v: unknown): BodeRan | undefined {
  const r = v as Partial<BodeRan> | null | undefined;
  if (!r || !fin(r.start) || !fin(r.stop) || !fin(r.n) || !(r.ppd === null || fin(r.ppd))) return undefined;
  const chans = Array.isArray(r.chans) && r.chans.length === 2 && r.chans.every((c) => Number.isInteger(c) && c >= 0) ? r.chans : undefined;
  return { start: r.start, stop: r.stop, n: r.n, ppd: r.ppd, ...(chans ? { chans } : {}) };
}

function lastOf(v: unknown): LastSweep | undefined {
  const l = v as Partial<LastSweep> | null;
  if (!l || !Array.isArray(l.pts) || !fin(l.time)) return undefined;
  const pts = l.pts.filter((p) => fin(p?.f) && p.f > 0 && fin(p.db) && fin(p.ph)).map(({ f, db, ph }) => ({ f, db, ph }));
  const ran = ranOf(l.ran);
  return pts.length ? { pts, time: l.time, ...(ran ? { ran } : {}), ...(fin(l.r) && l.r > 0 ? { r: l.r } : {}) } : undefined;
}

// The stored copy: anything unreadable is dropped part by part, never thrown.
export function parseSaved(raw: string | null): BodeSaved {
  let v: { schema?: unknown; refs?: Partial<Record<BodeKey, unknown[]>>; last?: Partial<Record<BodeKey, unknown>> } | null = null;
  try { v = JSON.parse(raw ?? 'null'); } catch { /* nothing kept */ }
  if (!v || v.schema !== SCHEMA) return NO_SAVED;
  const slots = (key: BodeKey): Slots => [refOf(key, v.refs?.[key]?.[0]), refOf(key, v.refs?.[key]?.[1])];
  const last: BodeSaved['last'] = {};
  for (const key of ['points', 'zPoints'] as const) {
    const l = lastOf(v.last?.[key]);
    if (l) last[key] = l;
  }
  return { refs: { points: slots('points'), zPoints: slots('zPoints') }, last };
}

export const savedJson = (s: BodeSaved) => JSON.stringify({ schema: SCHEMA, ...s });
