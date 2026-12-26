// Runs every `check:*` script of package.json, one process each (each has its own store and link; they mostly wait on the
// fake device's real timing, so three at once a core: all 32 at once on GitHub's four cores kept the simulators from
// answering in time). The long ones go first. Each script's output is printed whole when it ends;
// the run fails if any does. Run: `npm run check`; one alone: `npm run check:scope`.
import { spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { availableParallelism } from 'node:os';

const { scripts } = JSON.parse(readFileSync('package.json', 'utf8'));

const run = (name) => new Promise((done) => {
  const child = spawn(scripts[name], { shell: true, stdio: ['ignore', 'pipe', 'pipe'] });
  let out = '';
  child.stdout.on('data', (b) => (out += b));
  child.stderr.on('data', (b) => (out += b));
  child.on('close', (code) => {
    process.stdout.write(code === 0 ? out : `\n✗ ${name} failed (exit ${code}):\n${out}\n`);
    done(code === 0);
  });
});

const LONG = ['scope', 'vb', 'link', 'tek', 'dmm', 'transports', 'contract'].map((n) => `check:${n}`);
const names = Object.keys(scripts).filter((n) => n.startsWith('check:'));
const queue = [...LONG.filter((n) => names.includes(n)), ...names.filter((n) => !LONG.includes(n))];
let failed = false;
const worker = async () => { while (queue.length) if (!(await run(queue.shift()))) failed = true; };
await Promise.all(Array.from({ length: 3 * availableParallelism() }, worker));
if (failed) process.exit(1);
