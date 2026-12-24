// Reads what Device info shows (../info.ts). A call the device refuses leaves its value out.
import { CAL_CALLS, SENSORS, type VbCal, type VbDetails, type VbHealth } from '../info';
import type { Method } from '../schema';
import type { Value } from '../thrift';
import { conns } from './core';

const ask = <T>(m: Method, a: Record<string, Value> = {}) => conns.aux?.call<T>(m, a).catch(() => null) ?? null;

export async function readDetails(): Promise<VbDetails> {
  const cals: VbCal[] = [];
  for (const [inst, m] of Object.entries(CAL_CALLS) as [VbCal['inst'], (typeof CAL_CALLS)['MSO']][]) {
    const c = await ask<{ CalibrationDate: number; RecommendedCalibrationInterval: number; CalibrationInterval: number }>(m.info);
    const a = await ask<{ AdjustmentTemperature: number }>(m.adjust);
    if (c?.CalibrationDate) cals.push({ inst, at: c.CalibrationDate, months: c.CalibrationInterval || c.RecommendedCalibrationInterval, temp: a?.AdjustmentTemperature ?? NaN });
  }
  const room = await ask<{ Capacity: number }>('LCI_ConfigStorage_GetConfigurationCapacity');
  const names = await ask<string[]>('LCI_ConfigStorage_ListSavedConfigurations');
  return { cals, saved: room && names && { names, capacity: room.Capacity } };
}

export async function readHealth(): Promise<VbHealth> {
  const temps: VbHealth['temps'] = [];
  for (const id of SENSORS) {
    const c = await ask<number>('LCI_Cal_ReadTempSensor', { Location: id });
    if (c !== null) temps.push({ id, c });
  }
  return { temps, fan: await ask<number>('LCI_Cal_GetFanSpeed') };
}
