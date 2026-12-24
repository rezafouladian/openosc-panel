// What Device info shows of the VirtualBench beside its name: calibration, temperatures, fan, saved setups. Pure
// (./io/info.ts reads them). Every call is a read that needs no session (live VB-8034, 2026-12-24: 3–9 ms each).
import type { Method } from './schema';

// An instrument's last calibration: when (Unix s), how long it holds (months), and the temperature inside then.
export type VbCal = { inst: 'MSO' | 'DMM' | 'FGEN' | 'PS'; at: number; months: number; temp: number };
export const CAL_CALLS: Record<VbCal['inst'], { info: Method; adjust: Method }> = {
  MSO: { info: 'LCI_MSO_GetCalibrationInformation', adjust: 'LCI_MSO_GetCalibrationAdjustmentInformation' },
  DMM: { info: 'LCI_DMM_GetCalibrationInformation', adjust: 'LCI_DMM_GetCalibrationAdjustmentInformation' },
  FGEN: { info: 'LCI_FGEN_GetCalibrationInformation', adjust: 'LCI_FGEN_GetCalibrationAdjustmentInformation' },
  PS: { info: 'LCI_PS_GetCalibrationInformation', adjust: 'LCI_PS_GetCalibrationAdjustmentInformation' },
};

// The sensors listed (LCI_Cal_TempSensorLocation), in order; one a model does not have is refused and left out.
export const SENSORS = ['ZynqCore', 'KintexCore', 'Scope', 'DMM', 'FGEN', 'VPSNonIsolated'] as const;
export type Sensor = (typeof SENSORS)[number];
export type VbHealth = { temps: { id: Sensor; c: number }[]; fan: number | null };
export type VbDetails = { cals: VbCal[]; saved: { names: string[]; capacity: number } | null };

// How far a sensor is from its instrument's temperature at calibration (°C), which NI's accuracy figures are for
// (within 5 °C); null for one that is no instrument's.
const INST_OF: Partial<Record<Sensor, VbCal['inst']>> = { Scope: 'MSO', DMM: 'DMM', FGEN: 'FGEN', VPSNonIsolated: 'PS' };
export function offCal(cals: VbCal[], x: { id: Sensor; c: number }): number | null {
  const d = x.c - (cals.find((c) => c.inst === INST_OF[x.id])?.temp ?? NaN);
  return Number.isFinite(d) ? d : null;
}

// When a calibration runs out: the same day `months` later, or that month's last day.
export function calDue(c: Pick<VbCal, 'at' | 'months'>): Date {
  const d = new Date(c.at * 1000), day = d.getDate();
  d.setDate(1);
  d.setMonth(d.getMonth() + c.months);
  d.setDate(Math.min(day, new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate()));
  return d;
}

// The device's addresses without their port ('10.0.0.5:9090;[fd18::1]:9090'); link-local IPv6 left out: no use
// without the interface it is on.
export const addressesOf = (list: string) => list.split(';').map((a) => a.trim().replace(/:\d+$/, '').replace(/^\[(.*)\]$/, '$1')).filter((a) => a && !/^fe80:/i.test(a));
