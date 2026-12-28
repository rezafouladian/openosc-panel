import { mock } from 'node:test';
import { assert, passed } from './assert.mts';

const written: string[] = [];
const copied: unknown[] = [];
const pen = new Proxy({}, {
  get: (_, name) => (name === 'fillText' ? (text: string) => written.push(text) : name === 'drawImage' ? (source: unknown) => copied.push(source)
    : name === 'measureText' ? (text: string) => ({ width: text.length * 15 }) : name === 'fillStyle' ? '#000000' : () => {}),
  set: () => true,
});
const doc = { pictureInPictureEnabled: true, pictureInPictureElement: null as FakeVideo | null, refuse: '', opened: 0 };
const tracks = { live: 0 };

class FakeCanvas {
  width = 0;
  height = 0;
  getContext() { return pen; }
  captureStream() { tracks.live++; return { getTracks: () => [{ stop: () => { tracks.live--; } }] }; }
}
class FakeVideo extends EventTarget {
  paused = true;
  async play() { this.paused = false; }
  async requestPictureInPicture() {
    if (doc.refuse) throw new Error(doc.refuse);
    doc.opened++;
    doc.pictureInPictureElement = this;
  }
}
const define = (name: string, value: unknown) => Object.defineProperty(globalThis, name, { configurable: true, value });
const browser = (userAgent: string) => define('navigator', { userAgent });
define('matchMedia', () => ({ matches: true, addEventListener() {} }));
define('getComputedStyle', () => ({ getPropertyValue: () => '#000000' }));
define('document', Object.assign(doc, {
  documentElement: {},
  createElement: (tag: string) => (tag === 'video' ? new FakeVideo() : new FakeCanvas()),
  async exitPictureInPicture() {
    const video = doc.pictureInPictureElement!;
    doc.pictureInPictureElement = null;
    video.dispatchEvent(new Event('leavepictureinpicture'));
  },
}));
const CHROME = 'Mozilla/5.0 (Macintosh) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/159.0.0.0 Safari/537.36';
browser(CHROME);

const { otherPanel, paint, pipOffered, showPicture, togglePip } = await import('../src/views/pip.ts');
const { supplyPicture } = await import('../src/views/supplyPicture.ts');
const { useDev } = await import('../src/store.ts');

for (const [agent, offered] of [[CHROME, true], [`${CHROME} Edg/159.0.0.0`, true], ['Mozilla/5.0 (Macintosh) AppleWebKit/605.1.15 Version/19.0 Safari/605.1.15', false], ['Mozilla/5.0 (X11; Linux) Gecko/20100101 Firefox/150.0', false]] as const) {
  browser(agent);
  assert.equal(pipOffered(), offered, agent);
}
browser(CHROME);
doc.pictureInPictureEnabled = false;
assert.equal(pipOffered(), false, 'switched off in the browser');
doc.pictureInPictureEnabled = true;

mock.timers.enable({ apis: ['setInterval', 'setTimeout'] });
let clock = 0;
mock.method(performance, 'now', () => clock);
const drawn = () => { written.length = copied.length = 0; paint(pen as CanvasRenderingContext2D); return [...written]; };
const has = (texts: string[], part: string) => texts.some((text) => text.includes(part));
const LIVE = { text: 'LIVE', tone: 'success' as const }, HOLD = { text: 'HOLD', tone: 'amber' as const };
const reading = { title: 'DC V', tags: [LIVE] as (typeof LIVE | typeof HOLD)[], data: {} as unknown, frozen: false, reading: { text: '229.87', unit: 'V', tone: 'accent' as const }, alerts: [] as { text: string; tone: 'danger' }[], rows: [{ parts: ['Range: 250 V'], sep: ' ', color: '#000000' }] };
const hide = showPicture(() => reading);

useDev.setState({ link: 'connected' });
clock = 345_000;
reading.data = null;
assert.equal(has(drawn(), 'No new data'), false, 'no reading yet: the time the page has been open is not a stall');
reading.data = {};
let texts = drawn();
assert.deepEqual([has(texts, '229.87'), has(texts, 'LIVE'), has(texts, 'Range: 250 V'), has(texts, 'No new data')], [true, true, true, false], 'a live reading');

for (const link of ['reconnecting', 'switching', 'disconnected', 'connecting'] as const) {
  useDev.setState({ link });
  texts = drawn();
  assert.equal(has(texts, '229.87') || has(texts, 'LIVE'), false, `${link}: no old value`);
  assert.equal(texts.length, 1, `${link}: only the message`);
}
useDev.setState({ link: 'connected' });

clock += 2900;
assert.equal(has(drawn(), 'LIVE'), true, 'a slow function stays live');
clock += 5000;
texts = drawn();
assert.deepEqual([has(texts, 'No new data for 7 s'), has(texts, 'LIVE')], [true, false], 'readings stopped on a link that looks up: said, not live');
reading.tags = [HOLD];
assert.deepEqual([has(drawn(), 'HOLD'), has(drawn(), 'No new data')], [true, true], 'a stall keeps the other tags');
Object.assign(reading, { tags: [LIVE], data: {} });
texts = drawn();
assert.deepEqual([has(texts, 'No new data'), has(texts, 'LIVE')], [false, true], 'live again with the next one');

Object.assign(reading, { tags: [HOLD], frozen: true });
clock += 60_000;
texts = drawn();
assert.deepEqual([has(texts, 'HOLD'), has(texts, 'No new data')], [true, false], 'HOLD is said and is not a stall');
Object.assign(reading, { tags: [LIVE], frozen: false });
clock += 100;
assert.equal(has(drawn(), 'No new data'), false, 'HOLD released: the held time is not a stall');
clock += 4000;
assert.equal(has(drawn(), 'No new data for 4 s'), true, 'readings that do not come back after HOLD are');
Object.assign(reading, { tags: [], frozen: false, data: {}, reading: { text: 'OL', unit: 'V', tone: 'danger' }, alerts: [{ text: 'Hazardous voltage', tone: 'danger' }] });
texts = drawn();
assert.deepEqual([has(texts, 'OL'), has(texts, 'Hazardous voltage'), has(texts, 'LIVE')], [true, true, false], 'overload and high voltage');

hide();
texts = drawn();
assert.deepEqual([texts.length, has(texts, 'OL')], [1, false], 'another view: a message, not the last reading');
const plot = Object.assign(new FakeCanvas(), { width: 2020, height: 960 }), unsized = new FakeCanvas();
showPicture(() => ({ title: 'Scope', tags: [], data: plot, frozen: false, plots: [plot, unsized] as unknown as HTMLCanvasElement[], rows: [] }));
drawn();
assert.deepEqual(copied, [plot], 'the plot is copied; one without a size is left out');

let paints = 0;
showPicture(() => { paints++; return reading; });
mock.timers.tick(1000);
assert.deepEqual([paints, tracks.live], [0, 0], 'closed: nothing runs');
await togglePip();
assert.deepEqual([useDev.getState().pip, doc.opened, tracks.live], [true, 1, 1], 'opened');
paints = 0;
mock.timers.tick(1000);
assert.equal(paints, 10, 'drawn ten times a second');
const video = doc.pictureInPictureElement!;
video.paused = true;
video.dispatchEvent(new Event('pause'));
assert.equal(video.paused, false, 'a media key cannot freeze the picture');
await togglePip();
paints = 0;
mock.timers.tick(1000);
assert.deepEqual([useDev.getState().pip, paints, tracks.live], [false, 0, 0], 'closed again: nothing runs');
doc.refuse = 'refused';
await togglePip();
paints = 0;
mock.timers.tick(1000);
assert.deepEqual([useDev.getState().pip, useDev.getState().error, paints, tracks.live], [false, 'refused', 0, 0], 'a refusal is said and leaves nothing running');

doc.refuse = '';

// ---------------------------------------------------------------- the other panels
// Their link is their own: while one is connected its picture shows, whatever the ZOYI's link says.
useDev.setState({ link: 'disconnected', error: null });
Object.assign(reading, { tags: [LIVE], frozen: false, data: {}, reading: { text: '1.2345', unit: 'V', tone: 'accent' }, alerts: [] });
let away = showPicture(() => reading);
assert.deepEqual([has(drawn(), '1.2345'), has(drawn(), 'Not connected')], [false, true], 'no panel connected');
const gone = otherPanel();
assert.equal(has(drawn(), '1.2345'), true, 'connected');
away();
assert.deepEqual([drawn().length, has(drawn(), 'No picture-in-picture for this view yet')], [1, true], 'its page without a picture');
gone();
assert.equal(has(drawn(), 'Not connected'), true, 'disconnected');

const back = otherPanel(), said: string[] = [];
doc.refuse = 'refused';
await togglePip((text) => said.push(text));
assert.deepEqual([said, useDev.getState().error, useDev.getState().pip], [['refused'], null, false], 'a refusal goes to the panel that asked');
doc.refuse = '';

// Data that takes long by itself (a slow time/div, a narrow resolution bandwidth) is not a stall until twice that has passed.
const slow = { ...reading, data: {}, every: 10 };
away = showPicture(() => slow);
drawn();
clock += 22_000;
assert.equal(has(drawn(), 'No new data'), false, 'a slow capture');
clock += 2000;
assert.equal(has(drawn(), 'No new data for 24 s'), true, 'one that does not come');
away();

// A supply: each output's name, voltage, current, power and regulation; off, not read yet.
const fmt = { volt: (v: number) => `${v.toFixed(3)} V`, amp: (i: number) => `${i.toFixed(3)} A` };
const set = { v: 5, i: 0.1 }, read = { v: 4.999, i: 0.1, cc: true };
const supply = (...o: Parameters<typeof supplyPicture>[0]) => supplyPicture(o, o, [], fmt);
let outs = supply({ name: 'CH1', on: true, read, set }, { name: 'CH2', on: true, read, badge: false, set }, { name: 'CH3', on: false, read: null, set });
away = showPicture(() => outs);
texts = drawn();
for (const part of ['CH1', '4.999', '0.100 A  ·  499.9 mW  ·  CC', 'CH3', 'OFF', 'ON', 'CH2: set 5.000 V, limit 0.100 A']) assert.equal(has(texts, part), true, part);
assert.deepEqual([outs.reading].flat().map((x) => [x!.text, x!.unit, x!.tone, x!.under?.includes('CC') ?? null]), [['4.999', 'V', 'amber', true], ['4.999', 'V', 'success', false], ['OFF', '', 'muted', null]]);
outs = supply({ name: 'CH1', on: false, read: null, set });
clock += 60_000;
texts = drawn();
assert.deepEqual([outs.frozen, has(texts, 'No new data'), has(texts, 'OFF')], [true, false, true], 'all off: nothing is awaited');
outs = supply({ name: 'CH1', on: true, read: null, set });
assert.deepEqual([outs.frozen, has(drawn(), '…')], [false, true], 'on, not read yet');
away();
back();

passed('check-pip');
