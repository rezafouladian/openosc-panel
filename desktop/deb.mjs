// A Debian / Ubuntu package of the Linux app: the program in /opt, its menu entry and icon, and the USB access rules, which
// the instruments need on Linux. Written here, as a Mac has no dpkg-deb: an `ar` archive of two tar files.
import { chmodSync, cpSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

// The meter is a serial port, root's and the dialout group's by default; ModemManager would talk to it first.
const METER = `# OpenOSC meters (USB serial).
SUBSYSTEM=="tty", ATTRS{idVendor}=="0483", ATTRS{idProduct}=="572a", MODE="0660", TAG+="uaccess", ENV{ID_MM_DEVICE_IGNORE}="1"
`;
// What Electron needs, under Debian 13's and Ubuntu 24.04's names and the ones before.
const NEEDS = ['libgtk-3-0t64 | libgtk-3-0', 'libnss3', 'libasound2t64 | libasound2', 'libgbm1', 'libatspi2.0-0t64 | libatspi2.0-0', 'libxss1', 'libxtst6', 'libnotify4', 'libsecret-1-0', 'xdg-utils'];
const RELOAD = '#!/bin/sh\nset -e\nif command -v udevadm > /dev/null; then udevadm control --reload-rules || true; udevadm trigger --subsystem-match=usb --subsystem-match=hidraw --subsystem-match=tty || true; fi\n';

const entry = (name, body) => {
  const head = `${name.padEnd(16)}${'0'.padEnd(12)}${'0'.padEnd(6)}${'0'.padEnd(6)}${'100644'.padEnd(8)}${String(body.length).padEnd(10)}\`\n`;
  return Buffer.concat([Buffer.from(head), body, Buffer.alloc(body.length % 2, '\n')]);
};

export function deb({ dir, file, work, name, title, version, arch, icon, rules, run }) {
  const data = join(work, 'data'), control = join(work, 'control');
  const put = (base, path, text, mode = 0o644) => { mkdirSync(dirname(join(base, path)), { recursive: true }); writeFileSync(join(base, path), text, { mode }); };
  run('ditto', dir, join(data, 'opt', name));
  chmodSync(join(data, 'opt', name, 'chrome-sandbox'), 0o4755); // ditto drops the setuid bit; without it Ubuntu 24.04 starts no Electron app
  mkdirSync(join(data, 'usr/bin'), { recursive: true });
  symlinkSync(`/opt/${name}/${name}`, join(data, 'usr/bin', name));
  put(data, `usr/share/applications/${name}.desktop`, `[Desktop Entry]\nType=Application\nName=${title}\nComment=Multimeters, oscilloscopes and bench instruments\nExec=/opt/${name}/${name}\nIcon=${name}\nCategories=Development;Electronics;\nStartupWMClass=${name}\n`);
  mkdirSync(join(data, 'usr/share/icons/hicolor/512x512/apps'), { recursive: true });
  cpSync(icon, join(data, `usr/share/icons/hicolor/512x512/apps/${name}.png`));
  put(data, `usr/lib/udev/rules.d/70-${name}.rules`, `${readFileSync(rules, 'utf8').trimEnd()}\n${METER}`);

  put(control, 'control', `Package: ${name}\nVersion: ${version}\nArchitecture: ${arch === 'x64' ? 'amd64' : arch}\nMaintainer: OpenOSC Panel contributors\nSection: electronics\nPriority: optional\nDepends: ${NEEDS.join(', ')}\nDescription: ${title}\n Panel for OpenOSC meters and for NI VirtualBench, Tektronix and Siglent instruments.\n`);
  put(control, 'postinst', RELOAD, 0o755);
  put(control, 'postrm', RELOAD, 0o755);
  const pack = (from, tar) => { run('tar', '--no-xattrs', '--format', 'ustar', '--uid', '0', '--gid', '0', '--uname', 'root', '--gname', 'root', '-czf', join(work, tar), '-C', from, '.'); return entry(tar, readFileSync(join(work, tar))); };
  writeFileSync(file, Buffer.concat([Buffer.from('!<arch>\n'), entry('debian-binary', Buffer.from('2.0\n')), pack(control, 'control.tar.gz'), pack(data, 'data.tar.gz')]));
}
