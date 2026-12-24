// What the simulated VirtualBench (vb-fake.mts) answers for Device info, with values as a live VB-8034 gave them.
import type { Value } from '../src/vb/thrift.ts';

const CAL: Record<string, [at: number, temp: number]> = { MSO: [1445629884, 48.0625], DMM: [1445632325, 47.9375], FGEN: [1468540691, 48.0625], PS: [1445629978, 48.0625] };
const TEMPS = [70.9, 48, 49.125, 70.2, 50, 56, 35.8125]; // by LCI_Cal_TempSensorLocation; the eighth it does not have

export class FakeInfo {
  fan = 1628.2;
  saved = ['demo.vbconfig', 'bench.vbconfig'];
  // undefined: not one of these calls; null: refused (−375905).
  answer(method: string, a: Record<string, Value>): Value | null | undefined {
    const m = /^LCI_(MSO|DMM|FGEN|PS)_GetCalibration(Adjustment)?Information$/.exec(method);
    if (m) return m[2] ? { AdjustmentDate: CAL[m[1]][0], AdjustmentTemperature: CAL[m[1]][1] } : { CalibrationDate: CAL[m[1]][0], RecommendedCalibrationInterval: 12, CalibrationInterval: 12 };
    if (method === 'LCI_Cal_ReadTempSensor') return TEMPS[a.Location as number] ?? null;
    if (method === 'LCI_Cal_GetFanSpeed') return this.fan;
    if (method === 'LCI_ConfigStorage_GetConfigurationCapacity') return { StoredCount: this.saved.length, Capacity: 12 };
    return method === 'LCI_ConfigStorage_ListSavedConfigurations' ? this.saved : undefined;
  }
}
