// Starts a packaged app and connects it to the simulated Siglent SDM3055 through the app's own bridge: the window, the page,
// the server and the network link work on this system. Needs Node only, nothing installed.
//   node desktop/smoke.mjs <the app's executable> [screenshot.png]
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as nap } from 'node:timers/promises';
import { FakeSdm, serveFakeSdm } from '../scripts/sdm-fake.mts';

const [exe, picture] = process.argv.slice(2);
if (!exe) throw new Error('usage: node desktop/smoke.mjs <executable> [screenshot.png]');
const PORT = 18190, DEBUG = 18191; // not the app's own: one may be running here
const data = mkdtempSync(join(tmpdir(), 'openosc-smoke-'));

// Asks until there is an answer; GitHub's machines can take a while over a first start.
async function until(what, ask, seconds = 60) {
  for (const end = Date.now() + seconds * 1000; Date.now() < end; await nap(200)) {
    const answer = await ask();
    if (answer) { console.log(`ok   ${what}`); return answer; }
  }
  throw new Error(`not in ${seconds} s: ${what}`);
}

// The page over Chromium's debugging protocol.
async function attach(url) {
  const ws = new WebSocket(url), waiting = new Map();
  await once(ws, 'open');
  let id = 0;
  ws.onmessage = (e) => { const m = JSON.parse(e.data); waiting.get(m.id)?.(m); waiting.delete(m.id); };
  const send = (method, params = {}) => new Promise((ok) => { waiting.set(++id, ok); ws.send(JSON.stringify({ id, method, params })); });
  const run = async (expression) => {
    const { result } = await send('Runtime.evaluate', { expression, returnByValue: true, userGesture: true });
    if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description ?? result.exceptionDetails.text);
    return result.result.value;
  };
  return { send, run };
}

const pageUrl = async () => {
  const list = await fetch(`http://127.0.0.1:${DEBUG}/json`).then((r) => r.json(), () => []);
  return list.find((t) => t.type === 'page' && t.url.startsWith(`http://127.0.0.1:${PORT}`))?.webSocketDebuggerUrl;
};
const click = (label) => `(() => { const b = [...document.querySelectorAll('button')].find((x) => !x.disabled && x.innerText.trim().startsWith('${label}')); b?.click(); return !!b; })()`;
const HOST = `(() => { const i = [...document.querySelectorAll('input')].find((x) => x.type === 'text'); if (!i) return false;
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(i, '127.0.0.1'); i.dispatchEvent(new Event('input', { bubbles: true })); return true; })()`;

async function check() {
  const { send, run } = await attach(await until('the window shows the panel', pageUrl));
  try { await connect(run); } catch (e) { console.error(`On the page:\n${await run('document.body.innerText')}`); throw e; }
  if (picture) writeFileSync(picture, Buffer.from((await send('Page.captureScreenshot')).result.data, 'base64'));
  void send('Page.close');
}

async function connect(run) {
  await until('the meter\'s tab', () => run(click('Siglent SDM')));
  await until('its page', () => run(`document.body.innerText.includes('Connect your Siglent SDM')`)); // until then the page before is shown, with an address and a Connect too
  await until('the app\'s own bridge', () => run(`document.body.innerText.includes('The bridge serving this page relays')`)); // before that Connect dials localhost:8090
  await until('its address', () => run(HOST));
  await until('Connect', () => run(click('Connect over the network')));
  await until('connected to the simulated SDM3055', () => run(`/SDM3055/.test(document.body.innerText) && /firmware/.test(document.body.innerText)`));
  await until('readings come in', () => reads > 3);
}

let reads = 0;
class Meter extends FakeSdm {
  begin(cmd) { reads += /READ\?/i.test(cmd); return super.begin(cmd); }
}

const fake = await serveFakeSdm(new Meter());
const app = spawn(exe, [`--remote-debugging-port=${DEBUG}`, `--user-data-dir=${data}`], { env: { ...process.env, OPENOSC_PORT: `${PORT}` }, stdio: 'inherit' });
const ended = new Promise((ok, fail) => { app.on('error', fail); app.on('exit', (code, signal) => ok(code ?? signal)); });
let failed = null;
try {
  await Promise.race([check(), ended.then((code) => { throw new Error(`the app ended by itself: ${code}`); })]);
  const code = await Promise.race([ended, nap(20_000, 'still running')]);
  if (code !== 0) throw new Error(`closing the window: ${code}`);
  console.log('ok   closing the window ends the app');
} catch (e) { failed = e; }
if (app.kill()) await Promise.race([ended.catch(() => {}), nap(5000)]);
await fake.close();
rmSync(data, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
if (failed) { console.error(`FAIL ${failed.message}`); process.exit(1); }
process.exit(0);
