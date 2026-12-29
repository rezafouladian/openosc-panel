# OpenOSC Panel

## Fork Info

This fork of the [original OpenOSC Panel](https://github.com/Fyfar/openosc-panel) adds support for the National Instruments VirtualBench (and potentially the Digilent Analog Discovery Pro 5000 series), the Tektronix MDO3000 series, the Siglent SDM3055 multimeter and four-channel Siglent SDS1000X-E oscilloscopes.

The NI VirtualBench VB-8034 and Tektronix MDO3104 have been tested on hardware. Initial Siglent protocol checks used an SDM3055 and SDS1204X-E. The updated Siglent controls have been tested with local simulators.

For things related to the Zoyi part of the code, I recommend submitting them to the [original OpenOSC Panel](https://github.com/Fyfar/openosc-panel) repo so those changes make it upstream.

## Bridge Info

The VirtualBench, Tektronix and Siglent panels use a small bridge for network connections. It runs on
your computer and relays messages between the browser's WebSocket and the instrument's TCP connection.
USB needs no bridge (see below). The bridge needs [Node.js](https://nodejs.org/) 22.18 or newer and a
clone of this repo. Only a local build needs `npm install`.

**Just the bridge, with the published panel** (nothing to build):

```sh
npm run bridge:pages     # serves https://rezafouladian.github.io/openosc-panel/ at http://localhost:8090/
```

Open http://localhost:8090/ and enter the instrument's address on the connect screen. The bridge fetches the
site's latest version for each request and keeps the last copy for when you're offline. It also lets the
github.io page itself use the bridge: open https://rezafouladian.github.io/openosc-panel/ and enter
`localhost:8090` as the bridge on the connect screen (see the browser notes below).

**The whole server, from your own build:**

```sh
npm run build
npm run bridge           # serves dist/ and relays, at http://localhost:8090/
```

For development, `npm run dev` has the same bridge built into Vite's server.

**Options** (after `--`, e.g. `npm run bridge -- --only tek --port 9000`):

| Option | What it does |
|---|---|
| `--only vb` / `tek` / `sdm` / `sds` | Relay to that instrument family only (default: all). The other instruments' connect cards then ask for a bridge address. |
| `--port <n>` | The port it serves on (8090). |
| `--listen <address>` | The address it listens on (127.0.0.1: this computer only). `0.0.0.0` lets other machines use it: only on a network you trust. |
| `--allow-origin <origin>` | Another page origin that may use the bridge (repeatable). Pages the bridge serves itself are always allowed. |
| `--app <address>` | Serve the panel from that web address instead of `dist/` (what `bridge:pages` does). |
| `--dir <folder>` | Serve a build from another folder than `dist/`. |

What it dials: a VirtualBench's TCP 9090; a Tektronix scope's VXI-11 server (its portmapper on TCP 111, then the
port that names) or its socket server on TCP 4000 (turn it on at the scope: Utility → I/O → Socket Server); a
Siglent SDM multimeter's or SDS scope's SCPI port, TCP 5025. It dials no other port, and only pages from its own
origin (or one you allow) may use it, so other websites can't use it to reach your network.

**Browsers:**

| The page | Chrome, Edge, Opera | Firefox | Safari |
|---|---|---|---|
| Served by the bridge (http://localhost:8090/) | Yes | Yes | Yes |
| github.io, using a bridge on this computer (`bridge:pages`, or `--allow-origin https://rezafouladian.github.io`) | Yes (Chrome may ask to allow local network access) | Yes | No: it blocks `ws://` from an https page. Open http://localhost:8090/ instead |
| github.io, using a bridge on another computer | No (mixed content) | No | No |

A bridge on another computer: open the panel that bridge serves (`http://<that computer>:8090/`, with
`--listen 0.0.0.0`). WebHID and WebUSB need https or localhost, so USB only works from a page on this computer.

## USB Connection Info

USB needs no bridge: the browser talks to the instrument itself, the VirtualBench through **WebHID** and the
Tektronix and Siglent instruments through **WebUSB** (their USBTMC interface). It's slower than Ethernet: the scope reads fewer points
per frame.

**Browsers:** Chrome, Edge or Opera on a desktop, from https (the github.io page) or localhost. Firefox and Safari
have neither WebHID nor WebUSB. On Linux, use Google Chrome's own package: Ubuntu's Chromium is a snap, which
keeps devices from it.

**Drivers** (tested with a VB-8034 and an MDO3104):

- **macOS:** nothing to install.
- **Windows:** the browser can only use an instrument whose driver is Windows' generic one, and NI's software
  installs its own:
  - *VirtualBench* (not in the browser's list): NI's VirtualBench software and Digilent WaveForms bind it to NI's
    driver. In Device Manager, under **VirtualBench Devices**, for each of the four "NI VB-80xx Interface n of 4":
    right-click → **Update driver** → **Browse my computer for drivers** → **Let me pick from a list** → **USB
    Input Device**.
  - *Tektronix scope* (in the list, but "Access denied"): NI-VISA's or TekVISA's USBTMC driver holds it, and
    WebUSB needs **WinUSB**. Device Manager doesn't offer WinUSB here; use [Zadig](https://zadig.akeo.ie/):
    **Options → List All Devices**, pick the scope, choose **WinUSB**, **Replace Driver**.
  - *Siglent SDM / SDS*: the same as the Tektronix scope if a VISA's or Siglent's USBTMC driver holds it.

  NI's apps (VirtualBench) or VISA programs (Tektronix) then can't reach that instrument over USB on that computer;
  **Roll back driver** in Device Manager undoes it. The network is unaffected.
- **Linux:** a normal user can't open either instrument without a udev rule ("Failed to open the device", "Access
  denied"), and the kernel's `usbtmc` driver claims the Tektronix scope ("Unable to claim interface"). The rules in
  [`linux/70-openosc-panel.rules`](linux/70-openosc-panel.rules) give the logged-in user access to both (no group
  to join) and release Tektronix and Siglent instruments from `usbtmc`; other USBTMC instruments keep it. Install them, then unplug
  and replug the instrument:

  ```sh
  sudo wget -O /etc/udev/rules.d/70-openosc-panel.rules https://raw.githubusercontent.com/rezafouladian/openosc-panel/main/linux/70-openosc-panel.rules
  sudo udevadm control --reload-rules
  ```

  Programs that use the scope through `/dev/usbtmc*` then no longer see it. Tested on Ubuntu 22.04.

The connect screen shows the note for your system when you pick USB.

# Original Zoyi Info

**Control your ZOYI ZT703S, ZT706S or ZT702S with OpenOSC firmware from a computer, tablet or phone.** You get
the oscilloscope, signal generator, Bode plotter and multimeter on a big screen, over USB, Wi-Fi or Bluetooth. The
panel opens in your browser, with no drivers and nothing to install. It also **works without internet**, and your
measurements stay on your device. In eight languages.

[![Build](https://img.shields.io/github/actions/workflow/status/Fyfar/openosc-panel/ci.yml?branch=main&label=build)](https://github.com/Fyfar/openosc-panel/actions/workflows/ci.yml)
[![Version](https://img.shields.io/github/package-json/v/Fyfar/openosc-panel?label=version&color=3b82f6)](https://github.com/Fyfar/openosc-panel/blob/main/package.json)
[![License: MIT](https://img.shields.io/badge/license-MIT-22c55e)](./LICENSE)
![Firmware: OpenOSC 0.21.4+ only](https://img.shields.io/badge/firmware-OpenOSC%200.21.4%2B%20only-f59e0b)
![Stack: Vite · React · TypeScript · Tailwind](https://img.shields.io/badge/stack-Vite%20·%20React%2019%20·%20TypeScript%20·%20Tailwind%20v4-3b82f6)

![OpenOSC Panel: oscilloscope, generator, Bode and multimeter for the ZOYI ZT703S on OpenOSC firmware, shown as the multimeter, oscilloscope and generator views](./images/hero.jpg)

### **[Open the app →](https://rezafouladian.github.io/openosc-panel/)** · [User guide →](https://github.com/Fyfar/openosc-panel/wiki)

> [!IMPORTANT]
> This panel is made for the **[OpenOSC](https://github.com/bve/OpenOSC) firmware**. The
> stock ZOYI firmware has no remote control over USB. Still on stock firmware? See
> [below](#stock-firmware). Hantek 2C42, 2C72, 2D42 and 2D72 scopes work too, with
> [their own open firmware](#hantek-scopes).

## Have the Wireless Module? You already have this panel

OpenOSC's optional [Wireless Module](https://github.com/bve/OpenOSC/wiki/Mod-ESP32-C3-Wireless-Module) (an ESP32 board
you add to a ZT703S or ZT706S) comes with this panel built in. There is nothing to download, and no internet is needed:

1. On the meter, open *Settings → Wireless Module* and turn on **Wi-Fi SCPI**.
2. Put your computer, tablet or phone on the same Wi-Fi as the module. No router? Set the module to **Access point**
   and join its own `OpenOSC-…` network.
3. Open [`http://openosc.local/panel/`](http://openosc.local/panel/). If that doesn't open, use the module's IP address:
   [`http://192.168.4.1/panel/`](http://192.168.4.1/panel/) in Access point mode.

The built-in panel can be a little older than the latest one here. It is updated together with the module's firmware.

No module? USB works on every supported meter, see below.

## Does it need internet?

No. It opens in a browser, but it runs on your own device and talks straight to the meter. Your measurements are not
sent anywhere, and there is no account.

| How you open it | Internet | Connects over |
|---|---|---|
| [Live app](https://rezafouladian.github.io/openosc-panel/) | Only the first time, and for updates | USB, Bluetooth |
| [Downloaded file](https://github.com/Fyfar/openosc-panel/releases/latest/download/openosc-panel.html) | Only to download it | USB, Bluetooth |
| Built into the Wireless Module | Never | Wi-Fi |

## How to run it

**Over USB** use **Chrome, Edge, Opera or Firefox 151+** on a desktop (not Safari). Plug the
device in, then pick one:

1. **Open the [live app](https://rezafouladian.github.io/openosc-panel/).** After the first visit it also opens
   offline, at the same address. Optional: install it from the address bar and it gets its own window
   and icon.
2. **Download one file:**
   [`openosc-panel.html`](https://github.com/Fyfar/openosc-panel/releases/latest/download/openosc-panel.html)
   and open it in Chrome or Edge. It is the whole panel, so it works on a computer that is never online, even
   from a USB stick. It doesn't update itself: download it again for a newer version.

Then click **Connect over USB** and choose the meter's serial port.

**Over Wi-Fi** use the panel built into the [Wireless Module](#have-the-wireless-module-you-already-have-this-panel).
Any browser works, Safari and every browser on iPhone and iPad included. One wireless client at a time; USB takes
priority. A dropped connection comes back by itself, and on OpenOSC 0.23.7 or newer the status bar shows the
signal level and warns you when it gets weak.

**Over Bluetooth** use Chrome or Edge and **OpenOSC 0.23.20 or newer** on the meter and the Wireless
Module; older module firmware answers only the first connection after pairing. On iPhone and iPad
open the [live app](https://rezafouladian.github.io/openosc-panel/) in the free **Bluefy** browser (Safari has no Bluetooth).
After a Disconnect, **Reconnect** takes you back to the same meter without the device list.

> [!NOTE]
> Wireless is slower and less precise than USB because of the protocol's limits. Expect roughly
> 70% of USB's speed, sometimes less, and coarser scope traces and FFT. Bode points are as precise as
> over USB from OpenOSC 0.23.30. USB still gives the full speed and accuracy the hardware has.

## Features

### Multimeter

- **Up to a week of continuous logging**, 1.8 million readings, with the whole run on the chart
  and every spike and overload still visible.
- **Your measurements are safe.** After a page reload, a tab or browser crash or a power cut, the
  panel offers to restore the recording and you carry on logging.
- **Start and stop logging on the reading itself**: log only while a current is above or a
  voltage below a value you set, once or every time it happens. The levels show on the chart, each run
  counts as a lap, and a beep tells you when logging starts and stops.
- Trend chart you can zoom, histogram and statistics describe exactly the readings you logged; one
  click exports them as CSV.
- **Battery capacity and drain tests**: a DC current log counts the charge in mAh / Ah, by the
  same rule as the meter's own counter.
- **Pass/Fail testing of parts**: check resistors, diodes and capacitors against a reference and a
  tolerance, with an optional beep. Each part becomes a row, the batch gets its yield and
  statistics, and the list exports as CSV.
- **4-20 mA current loop** (OpenOSC 0.23.30 or newer): the loop as a percentage or in your own units
  (°C, psi, ppm and so on), with open-loop and NAMUR fault states.
- **AC level in dB**: dBm at 50 or 600 Ω, dBu, dBV, or relative to a reference you set.
- **Thermocouple types B, E, J, N, R, S and T**, besides type K (OpenOSC 0.22.12 or newer; older
  firmware has type K only).
- **Safety reminders**: a red warning above 60 V DC or 30 V AC (or at the meter's own thresholds on
  OpenOSC 0.23.7 or newer), and a reminder to move the red lead when you leave the current ranges.

### Oscilloscope

- **Up to 8 readouts of your choice** out of 19 (frequency, Vpp, RMS, duty, pulse widths and more),
  each with min, max, mean and σ, from the device's own measurements. Tap a readout to see on the trace
  where it was measured.
- **An FFT you can measure on:** peak frequency and level, two markers for differences, and plain
  notes on the panel when a spectrum can't be trusted.
- **Catch glitches and bad pulses** with Pulse width, Runt and Rise/fall triggers: set the
  polarity, the levels and a time limit like `50us` (OpenOSC 0.21.19 or newer).
- **Protocol decoder:** set up 23 protocols from the panel (OpenOSC 0.22.12 or newer): UART, RS-232, RS-485,
  I²C, SPI, 1-Wire, CAN and CAN FD, LIN, Modbus RTU, DMX512, SBUS, CRSF, DShot, MAVLink, SWD, WS2812, IR and
  more. Newer ones need newer firmware. Events land in a table you can filter and save as CSV, with readable
  values (`addr 1 fn 03 Read Holding Registers`, LED colours, RC channels) or as plain text.
- **Decoder log:** record decoded events for hours into pcapng files, one per hour, to line up with a Wireshark
  capture. The meter can't capture while it decodes, so gaps are marked. Desktop Chrome or Edge.
- **MATH:** add, subtract, multiply or divide the channels, or take the integral, derivative or moving average of one.
- **Step back through the last 100 frames** while stopped, with readouts and MATH for each, or keep old
  traces fading on screen with persistence, as on the meter.
- **Two reference traces:** freeze the trace on screen, or load a CSV you exported earlier, and
  compare it with the live signal.
- **Export the full capture record**, not just what's on screen: as CSV, or as a PulseView (.sr)
  session that opens in PulseView and sigrok-cli as is. A PNG of the screen, with the readouts and
  cursor values, is one click too.
- **Peak, HD mean or Auto**, as the meter's *Samples* setting (Acquisition → Samples, OpenOSC 0.23.28 or
  newer): Peak keeps every glitch, HD mean draws a clean, thin trace of a noisy signal, and Auto picks
  between them as the meter does. HD mean is best over USB; over Wi-Fi it updates a few times a second.
- **Guided scope calibration** (More → Scope calibration, OpenOSC 0.23.28 or newer): runs the meter's own
  gain and zero calibration step by step, with the error before and after.
- **Smooth fast traces:** when samples are wider apart than a pixel, the trace is drawn with Sinc as
  on the meter, or Spline or Linear if you prefer (Acquisition → Interpolation).
- **XY mode:** plot CH2 against CH1 for Lissajous figures, component curves or vector art, like a clock face
  drawn by an ESP32's two DACs. Hover or tap the curve to read its values (OpenOSC 0.21.9 or newer).
- **Curve tracer:** one click turns XY into a component tester. With a resistor between CH1 and CH2, the
  generator sweeps a diode, LED or resistor and the panel plots its current against its voltage. The bare
  generator is enough (about 0–2.6 V on the ZT703S).
- **Keyboard shortcuts**, so your hands can stay on the probes: Space Run/Stop, S Single, ←/→ time/div,
  ↑/↓ volts/div, 1/2 pick the channel the arrows change. The keyboard icon on the scope lists them.

### Bode plot

- **One click sweeps the generator** and re-ranges each channel as the gain changes, so small signals
  in a filter's stopband are still measured properly.
- **The meter measures each point itself** from OpenOSC 0.23.30, from every sample of the capture:
  faster over USB (168 points from 100 Hz to 223 kHz in about 45 s), and as precise over Wi-Fi and
  Bluetooth as over USB.
- **The same results as the device's own Bode:** peak or notch, both −3 dB corners and the
  bandwidth, gain and phase margin, and the roll-off in dB per decade.
- **A and B cursors** that snap to measured points and read frequency, gain and phase at each, plus
  the difference between them. Hover for any point, drag to zoom, export as CSV or PNG.
- **Compare sweeps:** keep up to two as references under the live one, or subtract one to take your cables
  and probes out of the result. References and your last sweep survive a reload.
- **Impedance analyzer:** with a known resistor in series, the same sweep measures a capacitor, inductor or
  resistor: |Z| and phase, ESR, C with D or L with Q, and the series resonance. It suggests a better resistor
  when yours is far off, and shows low losses as limits rather than made-up values.
- Sets the scope up for the sweep itself, whatever you left it at, and puts your scope and
  generator settings back when it's done, trigger included.

### Generator

- Type frequencies the way you say them: `10k`, `2.5 MHz`, `500 mHz`.
- Keeps running while you work in another view.
- **Arbitrary waveforms (AWG):** build a table from a CSV file, a preset (sinc, exponential decay,
  staircase, noise, a heartbeat and more) or a scope trace, preview it, upload it and set its sample
  rate (OpenOSC 0.22.12 or newer, ZT703S and ZT706S).
- **Test signals for the decoder:** play your own UART text, an SBUS frame or an IR remote code into a scope
  channel. SBUS needs the ZT703S.
- **Servo tester:** set the pulse width or the angle of an RC servo.
- For fun, Heart, Duck and Shark presets draw filled pictures on the scope:

  ![The Duck, Shark and Heart AWG presets drawn on the scope](./images/awg-art.png)

### Everywhere

- **Control the device from your computer.** The settings you'd otherwise dig for with the small
  screen and buttons (timebase, volts per division, trigger, meter function and range, generator
  shape and level) are a click away on a big screen, and changes made on the device's own
  buttons show up in the panel too.
- Lock the device's buttons while you work from the computer, and save a picture of the device's
  own screen.
- The panel switches the device between its scope and multimeter modes for you, in about a
  second. Switched with the MODE key on the device instead? The panel reconnects by itself and
  opens the matching view. After you click Disconnect it stays disconnected.
- **Your saved files, on your computer:** list the device's screenshots, logs, captures, decoder
  and FRA files and download them, compressed captures unpacked (OpenOSC 0.21.9 or newer).
  Read-only by design: nothing is deleted or overwritten.
- **Picture-in-picture:** keep the scope's plot or the multimeter's reading in a small window on top of your
  other programs (More menu, in Chrome and Edge). A lost link or a reading that stopped is said there, so an
  old value never looks live.
- For advanced users: a console to send the firmware's text commands (SCPI) directly.
- **Your firmware stays untouched.** The panel never uploads firmware or restarts the device into
  Recovery, and refuses those commands in any spelling, from the console or from a script or AI
  agent driving the panel, so nobody can brick a device by accident.
- Dark and light colour themes, and a choice of font for the multimeter's digits. By default the panel follows
  your system's setting.
- **Languages:** English, German, Spanish, French, Italian, Russian, Ukrainian and Simplified
  Chinese (globe button next to the theme button; the browser's language is the default). The text
  of commands (SCPI), units, file exports and the device-style readouts stay English. In the
  panel built into the Wireless Module, a language other than English needs internet once to download; after that
  it works offline.

## What you need

- A **ZOYI ZT703S** with **OpenOSC 0.21.4 or newer** (tested on 0.21.4 to 0.21.19, 0.22 and
  0.23). Older or unrecognised firmware gets a warning before connecting, and features it lacks
  stay off. The **ZT706S** works too (reported by an owner). Reports
  welcome.
- The one-channel **ZT702S / XE-702S** works with the
  [ZT702S port of OpenOSC](https://github.com/bve/OpenOSC-ZT702S) (0.23.19-702s or newer): one input, a
  square-only generator (0.1 Hz to 5 MHz) at a fixed logic level of about 3 V, no Bode. What it lacks stays
  on screen, greyed out, with a tooltip saying why. Tested by a ZT702S owner; reports welcome.
- **The latest OpenOSC is recommended.** From 0.21.9 the scope updates about three times faster,
  short glitches stay visible on long captures, and the measurements come from the device
  itself. 0.22.12 speeds up the scope again and lets you set up the decoder from the panel.
  0.23.7 adds more decoder protocols and the Wi-Fi signal level. 0.23.28 adds scope calibration and HD
  mean, 0.23.30 faster and more precise Bode sweeps and the current loop, 0.24 the newest decoders (SWD, I³C,
  SMBus, DCF77 and more).
- On the device: USB on in *Settings → Files & USB*. From OpenOSC 0.24.5 any performance profile
  works; older firmware needs 200/100 (its faster profiles switch USB off).
- **USB:** Chrome, Edge, Opera or Firefox 151+ on desktop. Safari and iOS have no Web Serial.
- **Wi-Fi:** the Wireless Module and **OpenOSC 0.22.19 or newer** on both the meter and the
  module. Any browser, phones and tablets included.
- **Bluetooth:** the Wireless Module and **OpenOSC 0.23.20 or newer** on both. Chrome or Edge.

> [!CAUTION]
> **The USB port is not isolated.** Probe ground is tied to your computer's ground. Never
> measure mains while the cable is in.

## Hantek scopes

The Hantek **2C42, 2C72, 2D42 and 2D72** work with the panel when they run
[hantek2xx2-fw](https://github.com/anarsoul/hantek2xx2-fw), an open firmware by anarsoul. Hantek's stock firmware
doesn't work. Turn on **Show all serial ports (other firmware)** on the connect screen, then connect over USB.

You get the scope, FFT, exports, multimeter and generator, and Bode on the 2D models. The protocol decoder, arbitrary
waveforms, scope calibration and Files are off. It's tested on a real 2C72 by the firmware's author; reports from
the other models are welcome. [More in the wiki](https://github.com/Fyfar/openosc-panel/wiki/Hantek-Scopes).

## Stock firmware?

The stock firmware has no remote control, so the panel can't connect to it. Two options:

- **Keep it and use [Multimeter·Live](https://github.com/Fyfar/multimeter-live)**
  ([open the app](https://fyfar.github.io/multimeter-live/)). It reads the multimeter through
  the meter's serial output over a USB-UART adapter or Bluetooth. Multimeter only: no scope,
  generator or control.
- **Install OpenOSC.** The [OpenOSC README](https://github.com/bve/OpenOSC#installation) and
  [wiki](https://github.com/bve/OpenOSC/wiki/Installation) cover installing it and going back
  to stock. Flashing firmware is at your own risk.

## Good to know

- Scope and multimeter can't run at the same time: they are separate USB profiles on the
  device. The generator keeps running across the switch.
- The multimeter recording is kept until you press **Clear data**. At 1.8 million readings
  logging stops: export the CSV, then clear to start a new one.
- The panel remembers its own view settings between visits: colour theme, scope cursors, trace
  interpolation and open sidebar sections, FFT window/scale/span, the Bode range and points, and the multimeter chart's time
  window and manual Y range. The device's settings stay on the device. The multimeter recording is
  saved too, and so are your last Bode sweep and its references. Scope captures start fresh.
- Each time you open the live app online, it loads the latest version. If a new one comes out while the panel is open,
  it asks first (**Update** / **Later**) and never reloads on its own, so an unsaved log is safe.
- One device, one tab: the serial port is exclusive.

Every view, its limits, what to expect from its speed and how to fix common problems are in the
[user guide](https://github.com/Fyfar/openosc-panel/wiki).

> Independent project, not affiliated with ZOYI or ZOTEK, National Instruments, Tektronix, and separate from the OpenOSC
> firmware project. Product names are used only to identify the hardware.

## Development

Needs Node 22.18+.

```sh
git clone https://github.com/Fyfar/openosc-panel.git && cd openosc-panel
npm install
npm run dev
```

Then open [http://localhost:5173](http://localhost:5173).

To host your own copy, run `npm run build` and serve `dist/` from any static host with HTTPS.
On GitHub: fork the repo, set *Settings → Pages → Source* to **GitHub Actions**, then run
*Actions → Deploy to GitHub Pages → Run workflow*.

## License

[MIT](./LICENSE)
