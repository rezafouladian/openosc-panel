# OpenOSC Panel as a desktop app

The panel in a window of its own, with the instrument bridge running inside: network instruments (VirtualBench, Tektronix,
Siglent) connect without `npm run bridge`, and USB, serial and Bluetooth devices are chosen in the app's own list.
The panel is the web build, unchanged.

## Build it

On a Mac with Node 22.12 or newer:

```bash
npm run desktop
```

builds the app for this Mac. For the others, name them (`mac`, `win`, `linux`; 64-bit Intel for the last two unless `:arm64`
follows, as in `linux:arm64`):

```bash
npm run desktop -- mac win linux
```

GitHub builds all of them too, both kinds of Mac included: Actions → Desktop apps → Run workflow; the files are at the bottom of
the run's page (`.github/workflows/desktop.yml`). It also runs after a push to main that changes the app, and attaches the files to
a published release. Each app is started on its own system there and connected to a simulated instrument, which can be done here too:

```bash
node desktop/smoke.mjs "desktop/out/OpenOSC Panel-darwin-arm64/OpenOSC Panel.app/Contents/MacOS/OpenOSC Panel"
```

In `desktop/out/`:

| System | File | To install |
| --- | --- | --- |
| Mac | `OpenOSC Panel-darwin-<arch>/OpenOSC Panel.app`, and the same as `openosc-panel-<version>-mac-<arch>.zip` | drag it to Applications |
| Windows 10 / 11 | `openosc-panel-<version>-windows-x64.zip` | unpack it anywhere, start `OpenOSC Panel.exe` |
| Ubuntu, Debian | `openosc-panel_<version>_amd64.deb` | `sudo apt install ./openosc-panel_<version>_amd64.deb` |
| other Linux | `openosc-panel-<version>-linux-x64.tar.gz` | unpack it, start `openosc-panel` |

The Mac app has been used with real instruments. The Linux one has been tried in Ubuntu 24.04 (a virtual machine, ARM) with
simulated instruments. The Windows one has not been started on a real system yet.

To update, build again and replace the app. Settings and recordings stay (Mac `~/Library/Application Support/OpenOSC Panel`,
Windows `%APPDATA%\OpenOSC Panel`, Linux `~/.config/OpenOSC Panel`); they are separate from those of a browser.

## Mac

- macOS asks to allow devices on the local network when a network instrument is first dialled, and Bluetooth only for a
  Bluetooth connection or with "Show all serial ports" on (Chromium lists Bluetooth ports too). Both are under System
  Settings → Privacy & Security. Without the first no network instrument answers ("cannot reach … EHOSTUNREACH"): allow
  it, then press Connect again.
- The app is signed only for the Mac it was built on. On another Mac, macOS blocks it until it is allowed under
  Privacy & Security.

## Windows

- The app is not signed: SmartScreen shows "Windows protected your PC" at the first start (More info → Run anyway).
- USB instruments need the same drivers as in a browser; the connect screen says which.

## Linux

- The `.deb` sets up USB access for the instruments and the meter: unplug and replug them once after installing it.
- With the `.tar.gz`, unpack it where the path has no space in it, copy `linux/70-openosc-panel.rules` as it says inside, and add yourself to the `dialout` group for the
  meter. If the app says that its sandbox helper is not configured correctly, run in its folder
  `sudo chown root:root chrome-sandbox && sudo chmod 4755 chrome-sandbox`.

## Good to know

- An OpenOSC meter on USB connects without a list (with two, the first one found: "Show all serial ports" lets you pick).
- A picked USB or serial device is used again without asking. Forget Allowed Devices… (app menu on a Mac, else File) undoes that.
- Closing the window ends the app and its bridge. The bridge listens only on this computer, for the app's own page.
- It uses port 18090, which its saved settings belong to. If another program has the port, the app says so and ends.

## Files

`main.mjs` the window, the server and the bridge (`../scripts/vb-bridge.mjs`); `pickers.mjs`, `picker.html` and
`picker-preload.cjs` the device chooser; `panel-preload.cjs` the meter's port without Bluetooth; `package.mjs` and
`deb.mjs` the packaging; `smoke.mjs` the start-up test.
