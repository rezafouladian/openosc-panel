// The Siglent SDM3055 bench multimeter: its SCPI functions, ranges and reading formats (SDM Series Programming
// guide, EN02A), and the SCPI message framing its text answers come in. Pure, no device access (io talks to it).
//
// The panel drives it with CONFigure (function, range) + READ? (one measurement, blocking): the meter's own
// statistics (CALCulate:AVERage) are cleared by every READ?, so the panel keeps them (stats.ts), as it does for the
// other meters.

// ---------------------------------------------------------------- SCPI message framing
// An answer is text, a quoted string, or a binary block, possibly several joined by ';', ended by '\n' (src/scpi.ts).
export { scpiCut, units } from '../scpi';
const unquote = (s: string) => (s.startsWith('"') && s.endsWith('"') ? s.slice(1, -1) : s);

// ---------------------------------------------------------------- functions and ranges
// As the front panel's keys: V DC/AC, mV (the same VOLT with a 200 mV range), A DC/AC, mA (CURR), Ω 2-wire, 4-wire
// (FRES), continuity, diode, capacitance, frequency, period, temperature.
export type SdmFunc = 'VDC' | 'VAC' | 'ADC' | 'AAC' | 'RES' | 'FRES' | 'FREQ' | 'PER' | 'CAP' | 'CONT' | 'DIOD' | 'TEMP';

type SdmFnSpec = {
  id: SdmFunc;
  label: string;
  unit: string; // what a reading is in
  conf: string; // its CONFigure command
  ranges: number[]; // its manual ranges (none: no range control)
  nplc?: string; // the integration-time command, on functions that have one
  ac?: boolean;
  filter?: string; // the DC filter's command, on functions that have one
  nullMax?: number; // the largest NULL value it takes, either sign (none: it has no NULL); live, a larger one is ignored without an error
};

const VOLT_DC = [0.2, 2, 20, 200, 1000], VOLT_AC = [0.2, 2, 20, 200, 750];
const CURR = [200e-6, 2e-3, 20e-3, 0.2, 2, 10];
const RES = [200, 2e3, 20e3, 200e3, 2e6, 10e6, 100e6];

export const SDM_FUNCS: SdmFnSpec[] = [
  { id: 'VDC', label: 'DC voltage', unit: 'V', conf: 'VOLT:DC', ranges: VOLT_DC, nplc: 'VOLT:DC:NPLC', filter: 'VOLT:DC:FILT', nullMax: 1100 },
  { id: 'VAC', label: 'AC voltage', unit: 'V', conf: 'VOLT:AC', ranges: VOLT_AC, ac: true, nullMax: 825 },
  { id: 'ADC', label: 'DC current', unit: 'A', conf: 'CURR:DC', ranges: CURR, nplc: 'CURR:DC:NPLC', filter: 'CURR:DC:FILT', nullMax: 11 },
  { id: 'AAC', label: 'AC current', unit: 'A', conf: 'CURR:AC', ranges: CURR.slice(2), ac: true, nullMax: 11 },
  { id: 'RES', label: 'Resistance', unit: 'Ω', conf: 'RES', ranges: RES, nplc: 'RES:NPLC', nullMax: 1.1e8 },
  { id: 'FRES', label: '4-wire resistance', unit: 'Ω', conf: 'FRES', ranges: RES, nplc: 'FRES:NPLC', nullMax: 1.1e8 },
  { id: 'FREQ', label: 'Frequency', unit: 'Hz', conf: 'FREQ', ranges: VOLT_AC, nullMax: 1.2e6 },
  { id: 'PER', label: 'Period', unit: 's', conf: 'PER', ranges: VOLT_AC, nullMax: 1.2e6 },
  { id: 'CAP', label: 'Capacitance', unit: 'F', conf: 'CAP', ranges: [2e-9, 20e-9, 200e-9, 2e-6, 20e-6, 200e-6, 10e-3], nullMax: 12e-3 },
  { id: 'CONT', label: 'Continuity', unit: 'Ω', conf: 'CONT', ranges: [] },
  { id: 'DIOD', label: 'Diode', unit: 'V', conf: 'DIODe', ranges: [] },
  { id: 'TEMP', label: 'Temperature', unit: '°C', conf: 'TEMP', ranges: [], nullMax: 1e15 },
];

export const sdmSpec = (f: SdmFunc) => SDM_FUNCS.find((x) => x.id === f)!;

// Frequency and period range their input in volts, independently of the measured unit.
export const voltageInput = (f: SdmFunc) => f === 'FREQ' || f === 'PER';
export const rangeUnit = (f: SdmFunc) => voltageInput(f) ? 'V' : sdmSpec(f).unit;
export const readingUnit = ({ func, temp }: { func: SdmFunc; temp: string }) =>
  func === 'TEMP' ? (temp === 'K' ? temp : '°' + temp) : sdmSpec(func).unit;

// The continuity threshold: a reading at or below it beeps (`[SENSe:]CONTinuity:THReshold:VALue`, 0–2000 Ω; the SDM
// Series Programming guide EN02A p. 112 gives the default 50 Ω, which the meter had; the SDM3055 Remote
// Manual's p. 89 says 0). CONFigure leaves it as it is (live; both manuals say it resets it).
export const CONT_OHMS = { min: 0, max: 2000, default: 50 };

// ---------------------------------------------------------------- the temperature sensor
// The built-in ones, as TEMP:MDEF:THER:TRAN:LIST? and :RTD: list them (live, fw 1.02.01.29R1).
export const SDM_SENSORS = [...['K', 'J', 'T', 'E', 'N', 'S', 'R', 'B'].map((x) => ({ id: `${x}ITS90`, kind: 'THER', type: x })),
  { id: 'PT100', kind: 'RTD', type: 'PT100' }, { id: 'PT1000', kind: 'RTD', type: 'PT1000' }];
const sensorSpec = (id: string) => SDM_SENSORS.find((x) => x.id === id);
// TEMP:TRAN?'s answer ("MANU DEFINE,THER,KITS90"): the sensor's name; one defined by the user keeps the whole answer.
export function sensorOf(reply: string): string {
  const [by, , name] = reply.split(',').map((x) => x.trim());
  return /^MANU/i.test(by) && sensorSpec(name) ? name : reply.trim();
}
// Into temperature with `sensor`. A bare CONFigure:TEMPerature puts the meter on type B (live; the manual says K), so the
// sensor goes with it; FUNCtion leaves it as it is, for one the panel can't name.
export const tempCommand = (sensor: string) => { const s = sensorSpec(sensor); return s ? `CONF:TEMP ${s.kind},${s.id}` : 'FUNC "TEMP"'; };
export const sensorCommands = (sensor: string) => { const s = sensorSpec(sensor); return s ? [`TEMP:MDEF:${s.kind}:TRAN ${s.id}`] : []; };

// ---------------------------------------------------------------- the trigger
// READ? answers once `n` readings have been triggered. While the meter waits for a trigger from outside it answers nothing,
// on any connection, and neither ABORt nor a VXI-11 clear ends that (live): so it is asked for only when the readings come
// by themselves, and soon. held: the setting that keeps them from it.
export type SdmTrig = { src: string; n: number; delay: number };
export const TRIG_QUERY = 'TRIG:SOUR?;:TRIG:COUN?;:SAMP:COUN?;:TRIG:DEL:AUTO?;:TRIG:DEL?';
export const FREE_RUN = ['TRIG:SOUR IMM', 'TRIG:COUN 1', 'SAMP:COUN 1', 'TRIG:DEL:AUTO ON'];
const HELD = { n: 10, wait: 5 }; // readings a READ?, seconds of delay in all
export function heldBy(a: readonly string[]): SdmTrig | null {
  if (a.length < 5) return null; // a meter without these queries
  const trig = { src: a[0].trim(), n: +a[1] * +a[2], delay: a[3] === '1' ? 0 : +a[4] };
  return trig.src !== 'IMM' || trig.n > HELD.n || trig.n * trig.delay > HELD.wait ? trig : null;
}

// The NPLC values the SDM3055 takes (its manual: {0.3|1|10}, Fast / Middle / Slow).
export const SDM_NPLCS = [0.3, 1, 10];

// A function from CONFigure?'s answer ("VOLT +2.00000000E-01", "RES", "FREQ", "CAP +2.00000000E-06"): the short
// function name. Bare VOLT and CURR mean DC on the SDM3055.
export function confFunc(reply: string): string {
  return unquote(reply).trim().split(/\s+/)[0].toUpperCase();
}
// The range in CONF?'s answer, or null when it names none.
export function confRange(reply: string): number | null {
  const p = unquote(reply).trim().split(/\s+/)[1];
  const v = p === undefined ? NaN : parseFloat(p);
  return Number.isFinite(v) ? v : null;
}

// ---------------------------------------------------------------- readings
// A reading: its value (null: none), whether it is an overload.
export type SdmReading = { v: number | null; over: boolean };
const OVER = 9.9e37;

// READ?'s answer, one value ("+1.10522470E-02"), or several joined by ',' (SAMPle:COUNt > 1).
export function readingsOf(reply: string): SdmReading[] {
  return reply.split(',').map((x) => x.trim()).filter(Boolean).map((x) => {
    const v = parseFloat(x);
    if (!Number.isFinite(v) || Math.abs(v) >= OVER * 0.999) return { v: null, over: true };
    return { v, over: false };
  });
}
