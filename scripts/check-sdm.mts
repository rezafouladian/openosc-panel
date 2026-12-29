// Self-check for the Siglent SDM3055 side (src/sdm): the SCPI message cut and answers, the CONFigure? parse, the
// settings diffs, then the panel's I/O end to end through the real bridge (scripts/vb-bridge.mjs, path /sdm) to the
// simulator (scripts/sdm-fake.mts) on 127.0.0.1:5025. Run: `npm run check`.
import { once } from 'node:events';
import { connect as netConnect } from 'node:net';
import { assert, passed } from './assert.mts';
import { until, settled } from './fake-device.mts';
import { FakeSdm, FakeUsbSdm, serveFakeSdm } from './sdm-fake.mts';
import { fakeWebUsb, noWebUsb, refusedWithoutUsb } from './fake-usbtmc.mts';
import { bridgedLan } from './fake-net.mts';
import { heldBy, rangeUnit, SDM_SENSORS, sdmSpec, sensorOf, confFunc, confRange, readingsOf, scpiCut, units } from '../src/sdm/model.ts';
import { setupCommands } from '../src/sdm/io/index.ts';
import { splitMessage } from '../src/io/usbtmc.ts';
import { connect, disconnect, freeRun, setFunc, trend, clearTrend, meterLogging, togglePause } from '../src/sdm/io/index.ts';
import { SDM_INITIAL, useSdm } from '../src/sdm/store.ts';

const enc = (s: string) => new TextEncoder().encode(s);

// ---------------------------------------------------------------- the message cut and answers
{
  assert.equal(scpiCut(enc('+1.0000E-2\n')), 11);
  assert.equal(scpiCut(enc('+1.0000E-2')), -1, 'no end yet');
  assert.equal(scpiCut(enc('1\n2\n')), 2, 'the first message only');
  const q = enc('"VOLT:AC; a\nb";5\n');
  assert.equal(scpiCut(q), q.length, 'a quoted string may hold \';\' and \'\\n\'');
  assert.equal(scpiCut(enc('"VOLT')), -1, 'an open quote waits');
  // R?'s answer: a definite-length block inside a message.
  const block = enc('#247-1.06469770E-03,-1.08160033E-03,-1.22469433E-03\n');
  assert.equal(scpiCut(block), block.length);
  assert.equal(scpiCut(block.subarray(0, 20)), -1, 'a block cut short waits');
  const u = units(enc('"VOLT +2.00000000E-01";1;+1.00000000E+01;0\n'));
  assert.deepEqual(u, ['"VOLT +2.00000000E-01"', '1', '+1.00000000E+01', '0']);
}

// ---------------------------------------------------------------- CONFigure? and readings
{
  assert.equal(confFunc('"VOLT +2.00000000E-01"'), 'VOLT');
  assert.equal(confFunc('"VOLT:AC +2.00000000E-01"'), 'VOLT:AC');
  assert.equal(confFunc('"FREQ +3.00000000E+00,+3.00000000E-05"'), 'FREQ');
  assert.equal(confRange('"VOLT +2.00000000E-01"'), 0.2);
  assert.equal(confRange('"FREQ +3.00000000E+00,+3.00000000E-05"'), 3, 'the first value');
  assert.equal(confRange('"TEMP"'), null);
  assert.deepEqual(readingsOf('+1.10522470E-02'), [{ v: 0.011052247, over: false }]);
  assert.deepEqual(readingsOf('+1.0E-2,+2.0E-2'), [{ v: 0.01, over: false }, { v: 0.02, over: false }], 'several samples');
  assert.deepEqual(readingsOf('+9.90000000E+37'), [{ v: null, over: true }], 'an overload');
}

// ---------------------------------------------------------------- settings → commands
{
  const base = SDM_INITIAL.setup;
  assert.deepEqual(setupCommands(base, { ...base, nplc: 1 }), ['VOLT:DC:NPLC 1']);
  assert.deepEqual(setupCommands(base, { ...base, auto: false, range: 2 }), ['VOLT:DC:RANG:AUTO OFF', 'VOLT:DC:RANG 2']);
  assert.deepEqual(setupCommands(base, { ...base, null: true }), ['VOLT:DC:NULL:STAT ON']);
  assert.deepEqual(setupCommands(base, { ...base, func: 'RES' }), ['CONF:RES', 'RES:RANG:AUTO ON', 'RES:NPLC 10', 'RES:NULL:STAT OFF'], 'a function change is CONFigure, then the settings');
  assert.deepEqual(setupCommands({ ...base, func: 'CONT' }, { ...base, func: 'CONT', null: true }), [], 'continuity has no NULL');
  assert.deepEqual(setupCommands(base, { ...base, func: 'CONT', cont: 10 }), ['CONF:CONT', 'CONT:THR:VAL 10'], 'a function and a threshold at once');
  assert.deepEqual(setupCommands(base, { ...base, func: 'CONT' }), ['CONF:CONT'], 'the meter keeps its threshold: not overwritten');
  assert.deepEqual(setupCommands({ ...base, func: 'CONT' }, { ...base, func: 'CONT', cont: 120 }), ['CONT:THR:VAL 120'], 'the continuity threshold');
  assert.deepEqual(setupCommands(base, { ...base, cont: 120 }), [], 'the threshold is sent only in continuity');
  // NULL: its value after it, alone, or left to the next reading; temperature with its sensor; the filter.
  assert.deepEqual(setupCommands(base, { ...base, null: true, nullAt: 0.05 }), ['VOLT:DC:NULL:STAT ON', 'VOLT:DC:NULL:VAL 0.05']);
  assert.deepEqual(setupCommands({ ...base, null: true, nullAt: 0.05 }, { ...base, null: true, nullAt: -1 }), ['VOLT:DC:NULL:VAL -1']);
  assert.deepEqual(setupCommands({ ...base, null: true, nullAt: 0.05 }, base), ['VOLT:DC:NULL:STAT OFF']);
  assert.deepEqual(setupCommands(base, { ...base, filter: true }), ['VOLT:DC:FILT ON']);
  const temp = { ...base, func: 'TEMP' as const };
  assert.deepEqual(setupCommands(base, temp), ['CONF:TEMP THER,KITS90', 'TEMP:NULL:STAT OFF'], 'never a bare CONF:TEMP: the meter goes to type B');
  assert.deepEqual(setupCommands(base, { ...temp, sensor: 'PT1000' })[0], 'CONF:TEMP RTD,PT1000');
  assert.deepEqual(setupCommands(temp, { ...temp, sensor: 'PT100' }), ['TEMP:MDEF:RTD:TRAN PT100']);
  assert.deepEqual(setupCommands(base, { ...temp, sensor: 'USER DEFINE,THER,MINE' })[0], 'FUNC "TEMP"', 'a sensor the panel cannot name is left as it is');
  assert.deepEqual([sensorOf('MANU DEFINE,THER,JITS90'), sensorOf('MANU DEFINE,RTD,PT100'), sensorOf('USER DEFINE,THER,MINE')], ['JITS90', 'PT100', 'USER DEFINE,THER,MINE']);
  assert.equal(new Set(SDM_SENSORS.map((x) => x.id)).size, 10);
  // The trigger: only readings that come by themselves, and soon.
  assert.equal(heldBy(['IMM', '1', '+1', '1', '+1.0E+00']), null, 'an automatic delay is not the one kept');
  assert.equal(heldBy(['IMM', '2', '+5', '1', '+0.0E+00']), null, 'ten at once');
  assert.deepEqual(heldBy(['EXT', '1', '+1', '1', '+0.0E+00']), { src: 'EXT', n: 1, delay: 0 });
  assert.equal(heldBy(['IMM', '+9.9E+37', '+1', '1', '+0.0E+00'])?.src, 'IMM', 'endless');
  assert.equal(heldBy(['IMM', '1', '+1', '0', '+6.0E+00'])?.delay, 6);
  assert.deepEqual(setupCommands(base, base), []);
}

// ---------------------------------------------------------------- a long line cut for USB (Siglent: short messages)
{
  const line = 'CONF?;:VOLT:DC:RANG:AUTO?;:VOLT:DC:NPLC?;:VOLT:DC:NULL:STAT?;:VOLT:DC:IMP?';
  const parts = splitMessage(line, 48);
  assert.deepEqual(parts, ['CONF?;:VOLT:DC:RANG:AUTO?;:VOLT:DC:NPLC?', ':VOLT:DC:NULL:STAT?;:VOLT:DC:IMP?']);
  assert.equal(parts.join(';'), line, 'nothing lost');
  assert.deepEqual(splitMessage('A "x;y";B', 3), ['A "x;y"', 'B'], 'not cut inside a quoted string; a long unit alone');
  assert.deepEqual(splitMessage('CONF?;:READ?', 48), ['CONF?;:READ?']);
}

// ---------------------------------------------------------------- end to end: panel → bridge → simulator
{
  const fake = new FakeSdm();
  const lan = await bridgedLan('/sdm', await serveFakeSdm(fake, 0));
  const s = () => useSdm.getState();

  await connect(lan.to);
  await until(() => s().link === 'connected', 'connected');
  assert.equal(s().info?.model, 'SDM3055');
  assert.equal(s().info?.serial, 'SDM35GBD4R0953');
  assert.equal(s().info?.link, 'LAN (5025)');
  assert.deepEqual(s().setup, { func: 'VDC', auto: true, range: 0.2, nplc: 10, null: false, nullAt: null, hiZ: false, filter: false, temp: 'C', sensor: 'KITS90', cont: 50 }, 'the meter\'s settings read');

  await until(() => s().count >= 3, 'readings');
  assert.equal(trend.rec.length, s().count, 'every reading recorded');
  assert.equal(trend.stats.n, s().count);

  togglePause();
  const frozen = s().count;
  await new Promise((resolve) => setTimeout(resolve, 110));
  assert.equal(s().count, frozen, 'in-flight reading dropped when paused');
  assert.ok(Number.isNaN(trend.rec.v(trend.rec.length - 1)), 'pause breaks the line');
  s().patch({ hiZ: true });
  await until(() => fake.impedance === '10G', 'input impedance changed while paused');
  togglePause();
  setFunc('VAC');
  s().set({ dbRef: 0.5 });
  assert.equal(s().dbRef, 0.5, 'dB rel has its reference on AC volts');
  setFunc('RES');
  assert.equal(s().dbRef, null, 'and loses it on leaving them');
  await until(() => fake.func === 'RES', 'CONF:RES sent');
  await until(() => s().setup.func === 'RES', 'RES read back');
  assert.ok(fake.got.includes('CONF:RES'));

  await until(() => trend.rec.valid > 0, 'resistance recorded');
  assert.equal(trend.rec.v(0), 1234.5, 'no voltage in the resistance log');
  assert.ok(sdmSpec('RES').ranges.includes(2e6), 'SDM3055 resistance range');
  assert.equal(sdmSpec('AAC').ranges[0], 0.02, 'AC starts at 20 mA');
  s().patch({ auto: false, range: 200 });
  await until(() => fake.auto === false && fake.range === 200, 'range sent');
  s().patch({ nplc: 1 });
  await until(() => fake.nplc === 1, 'NPLC sent');
  s().patch({ null: true });
  assert.equal(trend.rec.valid, 0, 'relative readings start a new log');
  await until(() => fake.nul === true, 'NULL sent');
  await until(() => s().setup.null === true && s().setup.nplc === 1 && s().setup.auto === false, 'all read back');

  setFunc('FREQ');
  await until(() => fake.func === 'FREQ', 'CONF:FREQ sent');
  await until(() => s().setup.func === 'FREQ' && s().setup.auto === true, 'FREQ read back, its range auto again');

  assert.equal(rangeUnit('FREQ'), 'V');
  assert.equal(rangeUnit('PER'), 'V');
  await until(() => s().setup.range === 20, 'input voltage range read independently of CONF?');
  s().patch({ range: 2, auto: false });
  await until(() => fake.range === 2 && s().reading?.v === 1000, 'manual frequency input range');
  fake.func = 'VOLT:AC';
  await until(() => s().setup.func === 'VAC' && s().reading?.v === 0.707, 'front panel to AC');
  fake.func = 'VOLT:DC';
  await until(() => s().setup.func === 'VDC', 'bare VOLT after AC means DC');
  // NULL on takes the next reading; a typed value starts the recording over; the filter is each function's own.
  s().patch({ null: true });
  await until(() => s().setup.nullAt !== null, 'the value it took read back');
  assert.ok(Math.abs(s().setup.nullAt! - fake.nulAt['VOLT:DC']) < 1e-9 && fake.nulAt['VOLT:DC'] > 1);
  clearTrend();
  await until(() => trend.rec.valid >= 2, 'relative readings');
  const taken = s().setup.nullAt!, valid = trend.rec.valid;
  await until(() => trend.rec.valid > valid + 3, 'reading on');
  assert.equal(s().setup.nullAt, taken);
  s().patch({ nullAt: -0.25 });
  assert.equal(trend.rec.valid, 0, 'another value: a new recording');
  await until(() => fake.nulAt['VOLT:DC'] === -0.25 && (s().reading?.v ?? 0) > 1, 'the typed value subtracted');
  s().patch({ filter: true });
  await until(() => fake.filter.VOLT, 'filter sent');
  setFunc('ADC');
  await until(() => s().setup.func === 'ADC' && !s().setup.filter && s().reading !== null, 'current has its own');
  assert.equal(fake.filter.CURR, false);
  setFunc('VDC');
  await until(() => s().setup.func === 'VDC' && s().setup.filter && s().reading !== null, 'volts\' still on');
  assert.deepEqual([s().setup.null, s().setup.nullAt], [false, null], 'NULL off after a function change');
  // The meter set to an external trigger: no READ? (it would block the meter), and back by the panel.
  fake.press = () => { fake.trig.src = 'EXT'; };
  await until(() => s().held?.src === 'EXT', 'seen');
  const asked = await settled(() => fake.got.filter((x) => x === 'READ?').length, 'no READ? while held');
  await new Promise((r) => setTimeout(r, 1300));
  assert.deepEqual([fake.got.filter((x) => x === 'READ?').length, fake.stuck, s().link], [asked, false, 'connected'], 'left alone, the link up');
  assert.ok(Number.isNaN(trend.rec.v(trend.rec.length - 1)), 'the line breaks there');
  await freeRun();
  const n0 = s().count;
  await until(() => s().held === null && s().count > n0 + 2, 'reading again');
  // Set while paused, and resumed at once.
  togglePause();
  await settled(() => fake.got.filter((x) => x === 'READ?').length, 'no READ? while paused');
  fake.trig.src = 'EXT';
  togglePause();
  await until(() => s().held?.src === 'EXT', 'seen before the first READ?');
  assert.equal(fake.stuck, false);
  setFunc('CAP');
  await until(() => s().held === null && s().reading?.v === 1e-9, 'a function change sets the trigger back');
  Object.assign(fake.trig, { count: 100, samples: 3 });
  await until(() => s().held?.n === 300, 'too many a trigger');
  await freeRun();
  await until(() => s().held === null && fake.trig.count === 1 && fake.trig.samples === 1, 'one at a time');
  fake.cont = 75; // set at the meter before
  setFunc('CONT');
  await until(() => s().setup.func === 'CONT' && s().reading?.v === 0.5, 'continuity');
  assert.equal(s().setup.cont, 75, 'the meter\'s own threshold read, not overwritten');
  assert.ok(fake.got.includes('CONT:THR:VAL?'), 'asked for in continuity');
  s().patch({ cont: 200 });
  await until(() => fake.cont === 200, 'threshold sent');
  fake.cont = 30; // set on the front panel
  await until(() => s().setup.cont === 30, 'a front-panel threshold read back');
  fake.noThreshold = true; // a meter that does not know the command: the manual's default
  await until(() => s().setup.cont === 50 && s().reading?.v === 0.5, 'no threshold answered: the default, readings go on');
  fake.noThreshold = false;
  fake.errors.length = 0;
  setFunc('DIOD');
  await until(() => s().reading?.v === 0.6, 'diode with no unsupported queries');
  setFunc('TEMP');
  await until(() => s().reading?.v === 25, 'temperature');
  assert.ok(fake.got.includes('CONF:TEMP THER,KITS90') && s().setup.sensor === 'KITS90', 'on the sensor the meter had');
  s().patch({ sensor: 'PT100' });
  assert.equal(trend.rec.valid, 0, 'another sensor: a new recording');
  await until(() => fake.sensor === 'MANU DEFINE,RTD,PT100' && s().reading !== null, 'sensor sent');
  fake.sensor = 'MANU DEFINE,THER,JITS90'; // set at the meter
  await until(() => s().setup.sensor === 'JITS90', 'a sensor set at the meter read back');
  s().set({ trendY: { func: 'TEMP', lo: 0, hi: 30 } });
  s().patch({ temp: 'F' });
  assert.equal(s().trendY, null, 'a new unit resets the trend scale');
  assert.equal(trend.rec.valid, 0, 'Celsius and Fahrenheit stay separate');
  await until(() => fake.unit === 'F' && s().reading?.v === 25, 'temperature unit');
  fake.batch = 3;
  const before = trend.rec.length;
  clearTrend();
  assert.equal(trend.rec.length, 0, 'the recording cleared');
  await until(() => trend.rec.length > before, 'recording goes on');

  await until(() => s().count >= 6, 'multi-reading batches');
  assert.equal(trend.rec.valid, s().count);
  fake.batch = 1;

  // Logging on a condition: the free recording first, armed on a value, a lap, the meter's function ends it.
  setFunc('RES');
  let ohms = 100;
  const as = fake as unknown as { value: () => string }, value = as.value;
  as.value = () => String(ohms);
  const at = (r: number) => { ohms = r; return until(() => s().reading?.v === r, `${r} Ω`); };
  await at(100);
  await until(() => trend.rec.valid > 1, 'recorded from the start');
  meterLogging.setTrig({ start: { above: true, v: 1000 }, stop: { above: false, v: 500 } });
  meterLogging.start();
  const free = trend.rec.valid;
  await at(200);
  assert.deepEqual([s().log.phase, trend.rec.valid, meterLogging.preview.valid > 0, trend.stats.n], ['armed', free, true, free], 'armed: watched, neither recorded nor counted');
  await at(2000);
  await at(300);
  assert.equal(s().log.phase, 'stopped', 'the stop condition ended it');
  const kept = trend.rec.valid;
  await at(400);
  assert.deepEqual([trend.rec.valid, trend.rec.v(trend.rec.length - 2), trend.rec.sessions.length], [kept, 300, 2], 'its last reading is the one that met it');
  setFunc('VDC');
  assert.deepEqual([s().log.phase, s().log.trig.start, trend.rec.length], ['free', null, 0], 'a function change records freely again');
  as.value = value;
  await until(() => trend.rec.valid > 0, 'volts recorded');
  assert.deepEqual(fake.errors, []);
  disconnect();
  await lan.close();
}

// ---------------------------------------------------------------- USB: USBTMC through WebUSB (src/io/usbtmc.ts)
{
  const s = () => useSdm.getState();
  await refusedWithoutUsb(connect, s);

  const fake = new FakeSdm();
  const dev = new FakeUsbSdm(fake);
  // A Siglent scope granted before: the same vendor ID, not this panel's (no SDM in its name).
  const scope = { ...dev, productId: 0xee38, productName: 'SDS1204X-E' };
  const usb = fakeWebUsb([scope], dev);

  // A reply a session left unread: the device clear at connection drops it, so *IDN? gets its own.
  dev.outBuf = Buffer.from('+1.00000000E+00\n');
  await connect({ via: 'usb' });
  assert.equal(s().link, 'connected', s().error ?? '');
  assert.equal(usb.picks, 1, 'the chooser: the granted scope is not taken');
  assert.deepEqual(usb.filters, [{ vendorId: 0xf4ec, classCode: 0xfe, subclassCode: 3 }], 'the chooser lists Siglent USBTMC devices');
  assert.equal(dev.clears, 1, 'a device clear at connection');
  assert.equal(s().info?.model, 'SDM3055');
  assert.equal(s().info?.link, 'USB (USBTMC)');
  assert.deepEqual(s().setup, { func: 'VDC', auto: true, range: 0.2, nplc: 10, null: false, nullAt: null, hiZ: false, filter: false, temp: 'C', sensor: 'KITS90', cont: 50 }, 'settings read in short messages, answers joined');
  assert.ok(dev.longest <= 48, `no message over 48 bytes (${dev.longest})`);
  await until(() => s().count >= 3, 'readings over USB');
  assert.equal(trend.rec.valid, s().count);
  setFunc('RES');
  await until(() => fake.func === 'RES' && s().reading?.v === 1234.5, 'a function change over USB');
  setFunc('CONT');
  await until(() => s().setup.func === 'CONT' && s().reading?.v === 0.5, 'continuity over USB');
  s().patch({ cont: 120 });
  await until(() => fake.cont === 120 && s().setup.cont === 120, 'the threshold over USB');
  setFunc('RES');
  await until(() => fake.func === 'RES' && s().reading?.v === 1234.5, 'back to resistance');
  assert.ok(dev.longest <= 48, `still no message over 48 bytes (${dev.longest})`);

  // Disconnect, then again: the meter granted before needs no chooser.
  disconnect();
  await until(() => !dev.opened, 'the device is closed');
  await connect({ via: 'usb' });
  assert.equal(s().link, 'connected', s().error ?? '');
  assert.equal(usb.picks, 1, 'no chooser for a meter granted before');
  assert.equal(s().setup.func, 'RES', 'the meter\'s function read');

  // A meter whose USB has no device clear (INITIATE_CLEAR stalls, as the SDS1204X-E's): connects all the same.
  disconnect();
  await until(() => !dev.opened, 'closed');
  dev.noClear = true;
  const clears = dev.clears;
  await connect({ via: 'usb' });
  assert.equal(s().link, 'connected', s().error ?? '');
  assert.equal(dev.clears, clears, 'no clear done');
  await until(() => s().reading?.v === 1234.5, 'readings without a device clear');

  // Unplugged: the link says so.
  usb.unplug(dev);
  assert.equal(s().link, 'disconnected');
  assert.match(s().error ?? '', /multimeter was unplugged/);
  assert.equal(usb.listeners.size, 0, 'the link stops listening');
  assert.deepEqual(fake.errors, []);
  noWebUsb();
}

// A client gone with a reset (as Windows ends a closed program's connections) leaves the simulator running.
{
  const meter = await serveFakeSdm(new FakeSdm(), 0), ask = () => netConnect(meter.port, '127.0.0.1');
  const gone = ask();
  gone.write('*IDN?\n');
  await once(gone, 'data');
  gone.resetAndDestroy();
  await once(gone, 'close');
  const next = ask();
  next.write('*IDN?\n');
  assert.match(String((await once(next, 'data'))[0]), /SDM3055/, 'the next client is answered');
  next.destroy();
  await meter.close();
}

passed('SDM3055');
