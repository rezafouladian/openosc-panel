// Writes src/vb/schema.ts from a Thrift IDL of the VirtualBench's LCI protocol: the methods the panel calls, and the
// structs and enums they use. Only the methods listed in METHODS get into the panel, so this list is also its allowlist: nothing
// here writes calibration, firmware, network or other persistent device state.
// Run: npm run vb:schema -- <IDL file>
import { readFileSync, writeFileSync } from 'node:fs';

const METHODS = [
  'LCI_GetDeviceInfo',
  'LCI_DMM_Initialize', 'LCI_DMM_ConfigureMeasurement', 'LCI_DMM_ConfigureDCVoltage', 'LCI_DMM_ConfigureDCCurrent', 'LCI_DMM_ConfigureACCurrent',
  'LCI_DMM_QueryMeasurement', 'LCI_DMM_QueryDCVoltage', 'LCI_DMM_QueryDCCurrent', 'LCI_DMM_QueryACCurrent', 'LCI_DMM_Read', 'LCI_DMM_Close',
  'LCI_MSO_Initialize', 'LCI_MSO_ConfigureAnalogChannel', 'LCI_MSO_QueryAnalogChannel', 'LCI_MSO_ConfigureAnalogChannelCharacteristics',
  'LCI_MSO_QueryAnalogChannelCharacteristics', 'LCI_MSO_ConfigureTiming', 'LCI_MSO_QueryTiming', 'LCI_MSO_ConfigureImmediateTrigger',
  'LCI_MSO_ConfigureAnalogEdgeTrigger', 'LCI_MSO_QueryAnalogEdgeTrigger', 'LCI_MSO_QueryTriggerType', 'LCI_MSO_ConfigureAutoTriggerTimeout',
  'LCI_MSO_Run', 'LCI_MSO_ForceTrigger', 'LCI_MSO_Stop', 'LCI_MSO_Read', 'LCI_MSO_QueryAcquisitionStatus', 'LCI_MSO_Autosetup', 'LCI_MSO_Close',
  // Logic analyzer: lines on/off, threshold, its sample rate following the scope's, digital edge trigger.
  'LCI_MSO_EnableDigitalChannels', 'LCI_MSO_QueryEnabledChannelMask', 'LCI_MSO_ConfigureDigitalThreshold', 'LCI_MSO_QueryDigitalThreshold',
  'LCI_MSO_ConfigureAdvancedDigitalTiming', 'LCI_MSO_QueryAdvancedDigitalTiming', 'LCI_MSO_ConfigureDigitalEdgeTrigger', 'LCI_MSO_QueryDigitalEdgeTrigger',
  // Pulse width (analog and digital) and pattern triggers.
  'LCI_MSO_ConfigureAnalogPulseWidthTrigger', 'LCI_MSO_QueryAnalogPulseWidthTrigger', 'LCI_MSO_ConfigureDigitalPulseWidthTrigger',
  'LCI_MSO_QueryDigitalPulseWidthTrigger', 'LCI_MSO_ConfigureDigitalPatternTrigger', 'LCI_MSO_QueryDigitalPatternTrigger',
  // Glitch trigger (a pulse shorter than one logic sample), and the device's bus decoders (SPI, I2C, parallel; results
  // only through the zoom read).
  'LCI_MSO_ConfigureDigitalGlitchTrigger', 'LCI_MSO_QueryDigitalGlitchTrigger',
  'LCI_MSO_ConfigureSPIBus', 'LCI_MSO_ConfigureI2CBus', 'LCI_MSO_ConfigureParallelBus', 'LCI_MSO_DeconfigureBus', 'LCI_MSO_QueryBusTypes',
  'LCI_MSO_QuerySPIBus', 'LCI_MSO_QueryI2CBus', 'LCI_MSO_QueryParallelBus', 'LCI_MSO_ZoomReadLogicAnalyzer',
  // Deep memory: the record read through a window and a thumbnail (needs the capture's ConfigID, from DataReady events
  // on a second, monitoring session: io/deep.ts).
  'LCI_MSO_ZoomReadScope', 'LCI_GetNextEvent',
  // Digital phosphor: the device's graded image of a window.
  'LCI_MSO_ZoomReadPhosphor',
  'LCI_FGEN_Initialize', 'LCI_FGEN_ConfigureStandardWaveform', 'LCI_FGEN_QueryStandardWaveform', 'LCI_FGEN_QueryWaveformMode',
  'LCI_FGEN_ConfigureArbitraryWaveform', 'LCI_FGEN_ConfigureArbitraryWaveformGainandOffset', 'LCI_FGEN_ConfigureArbitraryWaveformSampleRate',
  'LCI_FGEN_QueryArbitraryWaveform', 'LCI_FGEN_QueryArbitraryWaveformBuffer', 'LCI_FGEN_QueryArbitraryWaveformBufferInformation',
  'LCI_FGEN_QueryArbitraryWaveformGainandOffset', 'LCI_FGEN_EnableFilter', 'LCI_FGEN_QueryFilter',
  'LCI_FGEN_QueryGenerationStatus', 'LCI_FGEN_Run', 'LCI_FGEN_Stop', 'LCI_FGEN_Close',
  'LCI_PS_Initialize', 'LCI_PS_ConfigureVoltageOutput', 'LCI_PS_QueryVoltageOutput', 'LCI_PS_EnableAllOutputs', 'LCI_PS_QueryOutputsEnabled',
  'LCI_PS_EnableTracking', 'LCI_PS_QueryTracking', 'LCI_PS_ReadOutputs', 'LCI_PS_Close',
  // Digital I/O pins, and the SPI and I2C instruments on them.
  'LCI_Dig_Initialize', 'LCI_Dig_TristateLines', 'LCI_Dig_ExportSignal', 'LCI_Dig_QueryLineConfiguration', 'LCI_Dig_QueryExportSignal',
  'LCI_Dig_Write', 'LCI_Dig_Read', 'LCI_Dig_Close',
  'LCI_SPI_Initialize', 'LCI_SPI_ConfigureBus', 'LCI_SPI_QueryBusConfiguration', 'LCI_SPI_WriteRead', 'LCI_SPI_PollTransfer', 'LCI_SPI_Close',
  'LCI_I2C_Initialize', 'LCI_I2C_ConfigureBus', 'LCI_I2C_QueryBusConfiguration', 'LCI_I2C_Read', 'LCI_I2C_Write', 'LCI_I2C_WriteRead',
  'LCI_I2C_PollTransfer', 'LCI_I2C_Close',
  // Device info: calibration dates, temperatures, fan, saved setups (reads only).
  'LCI_MSO_GetCalibrationInformation', 'LCI_MSO_GetCalibrationAdjustmentInformation', 'LCI_DMM_GetCalibrationInformation', 'LCI_DMM_GetCalibrationAdjustmentInformation',
  'LCI_FGEN_GetCalibrationInformation', 'LCI_FGEN_GetCalibrationAdjustmentInformation', 'LCI_PS_GetCalibrationInformation', 'LCI_PS_GetCalibrationAdjustmentInformation',
  'LCI_Cal_ReadTempSensor', 'LCI_Cal_GetFanSpeed', 'LCI_ConfigStorage_GetConfigurationCapacity', 'LCI_ConfigStorage_ListSavedConfigurations',
];

if (!process.argv[2]) {
  console.error('Usage: npm run vb:schema -- <IDL file>');
  process.exit(1);
}
const idl = readFileSync(process.argv[2], 'utf8');

const enums = {};
for (const m of idl.matchAll(/^enum (\w+) \{[^\n]*\n([\s\S]*?)^\}/gm)) {
  enums[m[1]] = Object.fromEntries([...m[2].matchAll(/^\s+(\w+) = (-?\d+),/gm)].map((v) => [v[1], +v[2]]));
}
const structs = {};
for (const m of idl.matchAll(/^(?:struct|exception) (\w+) \{\n([\s\S]*?)^\}/gm)) {
  structs[m[1]] = [...m[2].matchAll(/^\s+(\d+): ([\w<>]+) (\w+),/gm)].map((f) => [+f[1], f[2], f[3]]);
}
// Fields the IDL calls strings that carry bytes (the bus decoders' blobs): read raw.
const BINARY = { LCI_MSO_ZoomReadLogicAnalyzer_return_t: { BusSampleData: 'list<binary>' } };
for (const [st, fields] of Object.entries(BINARY)) structs[st] = structs[st].map((f) => (fields[f[2]] ? [f[0], fields[f[2]], f[2]] : f));
const methods = {};
for (const m of idl.matchAll(/^\s+(oneway )?([\w<>]+) (LCI_\w+)\(([^)]*)\)/gm)) {
  const args = m[4].trim() ? m[4].split(/,\s*/).map((a) => a.match(/(\d+): ([\w<>]+) (\w+)/)).map((a) => [+a[1], a[2], a[3]]) : [];
  methods[m[3]] = { oneway: !!m[1], ret: m[2], args };
}

// The structs and enums reachable from the chosen methods.
const usedStructs = new Set(['LCI_Exception']), usedEnums = new Set();
const visit = (type) => {
  const inner = type.match(/^list<(\w+)>$/)?.[1] ?? type;
  if (enums[inner]) usedEnums.add(inner);
  if (structs[inner] && !usedStructs.has(inner)) { usedStructs.add(inner); structs[inner].forEach((f) => visit(f[1])); }
};
const picked = {};
for (const name of METHODS) {
  const m = methods[name];
  if (!m) throw new Error(`${name} is not in the IDL`);
  picked[name] = m;
  visit(m.ret);
  m.args.forEach((a) => visit(a[1]));
}
visit('LCI_Exception');

const sorted = (set, table) => Object.fromEntries([...set].sort().map((k) => [k, table[k]]));
const json = (v) => JSON.stringify(v);
const out = `// Generated by scripts/gen-vb-schema.mjs from the VirtualBench's Thrift IDL: do not edit by hand.
// The methods the panel may call (its allowlist), and the structs and enums they use. A field is [id, type, name].
// A type is a Thrift base type, list<T>, a struct name or an enum name (sent as i32).
export type Field = readonly [id: number, type: string, name: string];
type MethodSpec = { readonly oneway: boolean; readonly ret: string; readonly args: readonly Field[] };

export const ENUMS: Record<string, Record<string, number>> = ${json(sorted(usedEnums, enums))};

export const STRUCTS: Record<string, readonly Field[]> = ${json(sorted(usedStructs, structs))};

export const METHODS = ${json(picked)} as const satisfies Record<string, MethodSpec>;
export type Method = keyof typeof METHODS;
`;
writeFileSync(new URL('../src/vb/schema.ts', import.meta.url), out);
console.log(`src/vb/schema.ts: ${Object.keys(picked).length} methods, ${usedStructs.size} structs, ${usedEnums.size} enums`);
