// Packs the desktop app into desktop/out/: the built panel, the bridge and the files here, around Electron. Run on a Mac.
//   npm run desktop                       for this Mac (builds the panel first)
//   npm run desktop -- win linux          for others: mac, win, linux, each with :x64 or :arm64 after it if need be
// None is signed by a registered developer: Windows and another Mac ask before the first start.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { chmodSync, cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { packager } from '@electron/packager';
import { deb } from './deb.mjs';

const root = fileURLToPath(new URL('..', import.meta.url)), out = join(root, 'desktop/out');
const json = (file) => JSON.parse(readFileSync(join(root, file), 'utf8'));
const { version } = json('package.json');
const ID = 'io.github.openosc-panel', NAME = 'OpenOSC Panel', FILE = 'openosc-panel';
const work = mkdtempSync(join(tmpdir(), 'openosc-desktop-')), app = join(work, 'app');
const run = (cmd, ...args) => execFileSync(cmd, args, { stdio: ['ignore', 'ignore', 'inherit'], env: { ...process.env, COPYFILE_DISABLE: '1' } });

// The files at the places they have in the repository, so that their imports hold.
function stage() {
  const FILES = ['desktop/main.mjs', 'desktop/pickers.mjs', 'desktop/picker.html', 'desktop/picker-preload.cjs', 'desktop/panel-preload.cjs', 'scripts/vb-bridge.mjs', 'LICENSE'];
  for (const f of FILES) cpSync(join(root, f), join(app, f));
  cpSync(join(root, 'dist'), join(app, 'dist'), { recursive: true, filter: (f) => !/dist\/(single|bundle)$/.test(f) }); // not the other builds
  writeFileSync(join(app, 'package.json'), JSON.stringify({ name: FILE, productName: NAME, version, type: 'module', main: 'desktop/main.mjs', desktopName: `${FILE}.desktop` }));
}

// ---------------------------------------------------------------- icons, from the panel's own
const png = (size, file) => run('sips', '-z', `${size}`, `${size}`, join(root, 'public/icon-512.png'), '--out', file);

function icns() {
  const set = join(work, 'icon.iconset'), file = join(work, 'icon.icns');
  mkdirSync(set, { recursive: true }); // there already when both Macs are built
  for (const s of [16, 32, 128, 256]) for (const x of [1, 2]) png(s * x, join(set, `icon_${s}x${s}${x > 1 ? '@2x' : ''}.png`));
  cpSync(join(root, 'public/icon-512.png'), join(set, 'icon_512x512.png'));
  run('iconutil', '-c', 'icns', set, '-o', file);
  return file;
}

// A Windows icon: a directory of PNGs (a size of 256 is written as 0).
function ico() {
  const sizes = [16, 24, 32, 48, 64, 256], file = join(work, 'icon.ico');
  const images = sizes.map((s) => { const f = join(work, `${s}.png`); png(s, f); return readFileSync(f); });
  const head = Buffer.alloc(6 + 16 * sizes.length);
  head.writeUInt16LE(1, 2);
  head.writeUInt16LE(sizes.length, 4);
  let at = head.length;
  images.forEach((image, i) => {
    const e = 6 + 16 * i;
    head[e] = head[e + 1] = sizes[i] % 256;
    head.writeUInt16LE(1, e + 4);
    head.writeUInt16LE(32, e + 6);
    head.writeUInt32LE(image.length, e + 8);
    head.writeUInt32LE(at, e + 12);
    at += image.length;
  });
  writeFileSync(file, Buffer.concat([head, ...images]));
  return file;
}

// ---------------------------------------------------------------- what each system needs around it
// macOS tells programs apart on the local network by the UUID in the executable, and every copy of Electron has the same
// one: with another Electron app allowed before, it never asks about this one and refuses its connections (EHOSTUNREACH).
// So the app gets a UUID of its own, the same in every build.
function ownUuid(file) {
  const b = readFileSync(file), LC_UUID = 0x1b;
  let at = 32; // past the 64-bit Mach-O header
  for (let left = b.readUInt32LE(16); left > 0 && b.readUInt32LE(at) !== LC_UUID; left--) at += b.readUInt32LE(at + 4);
  if (b.readUInt32LE(0) !== 0xfeedfacf || b.readUInt32LE(at) !== LC_UUID) throw new Error(`no UUID found in ${file}`);
  const uuid = createHash('sha256').update(ID).digest().subarray(0, 16);
  uuid[6] = (uuid[6] & 0x0f) | 0x50; // marked as a name's hash (version 5)
  uuid[8] = (uuid[8] & 0x3f) | 0x80;
  uuid.copy(b, at + 8);
  writeFileSync(file, b);
}

// Signed ad hoc (a Mac runs no unsigned code).
function finishMac(dir, arch) {
  const bundle = join(dir, `${NAME}.app`);
  ownUuid(join(bundle, 'Contents/MacOS', NAME));
  for (const k of ['NSAudioCaptureUsageDescription', 'NSCameraUsageDescription', 'NSMicrophoneUsageDescription']) run('plutil', '-remove', k, join(bundle, 'Contents/Info.plist')); // Electron's own; not used
  run('codesign', '--force', '--deep', '--sign', '-', bundle);
  run('codesign', '--verify', '--deep', '--strict', bundle);
  const zip = join(out, `${FILE}-${version}-mac-${arch}.zip`);
  run('ditto', '-c', '-k', '--keepParent', bundle, zip);
  return [bundle, zip];
}

function finishWindows(dir, arch) {
  const zip = join(out, `${FILE}-${version}-windows-${arch}.zip`);
  rmSync(zip, { force: true });
  execFileSync('zip', ['-qrX', zip, `${NAME}-win32-${arch}`], { cwd: out, stdio: 'inherit' });
  return [zip];
}

function finishLinux(dir, arch) {
  chmodSync(join(dir, 'chrome-sandbox'), 0o4755); // root's in both archives: Chromium's sandbox where the system allows no other
  const tar = join(out, `${FILE}-${version}-linux-${arch}.tar.gz`), pkg = join(out, `${FILE}_${version}_${arch === 'x64' ? 'amd64' : arch}.deb`);
  run('tar', '--no-xattrs', '--uid', '0', '--gid', '0', '--uname', 'root', '--gname', 'root', '-czf', tar, '-C', out, basename(dir));
  deb({ dir, file: pkg, work: join(work, `deb-${arch}`), name: FILE, title: NAME, version, arch, icon: join(root, 'public/icon-512.png'), rules: join(root, 'linux/70-openosc-panel.rules'), run });
  return [tar, pkg];
}

const bluetooth = 'To connect to a meter over Bluetooth, and to show all serial ports.';
const SYSTEMS = {
  mac: {
    platform: 'darwin', finish: finishMac, icon: icns, arch: process.arch,
    // Without these texts macOS ends the app when it uses Bluetooth (also to list all serial ports) and may not ask about the network.
    more: { appCategoryType: 'public.app-category.utilities', extendInfo: { NSBluetoothAlwaysUsageDescription: bluetooth, NSBluetoothPeripheralUsageDescription: bluetooth, NSLocalNetworkUsageDescription: 'To connect to instruments on your network.' } },
  },
  win: { platform: 'win32', finish: finishWindows, icon: ico, arch: 'x64', more: { win32metadata: { CompanyName: NAME, FileDescription: NAME } } },
  linux: { platform: 'linux', finish: finishLinux, icon: () => undefined, arch: 'x64', more: { name: FILE } }, // no space in the folder's name: Chromium's sandbox helper cannot start from such a path
};

async function build(target) {
  const [name, arch = SYSTEMS[name]?.arch] = target.split(':'), system = SYSTEMS[name];
  if (!system || !['x64', 'arm64'].includes(arch)) throw new Error(`${target}: not one of mac, win, linux (with :x64 or :arm64)`);
  const [dir] = await packager({
    dir: app, out, name: NAME, platform: system.platform, arch, overwrite: true, asar: true, prune: false, quiet: true,
    electronVersion: json('desktop/node_modules/electron/package.json').version, icon: system.icon(), appBundleId: ID, appVersion: version, ...system.more,
  });
  chmodSync(dir, 0o755); // the packager makes it its owner's only
  for (const file of system.finish(dir, arch)) console.log(file);
}

stage();
const targets = process.argv.slice(2);
for (const target of targets.length ? targets : ['mac']) await build(target);
rmSync(work, { recursive: true });
