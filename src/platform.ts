// The computer's system, for the USB driver notes and errors (the VirtualBench's and the Tektronix scope's).
// Windows: a vendor's driver can hold the instrument. Linux (not Android or ChromeOS): udev decides who may open it.
type HostOs = 'windows' | 'linux' | 'other';

export function hostOs(): HostOs {
  const ua = typeof navigator === 'undefined' ? '' : navigator.userAgent;
  if (/Windows/.test(ua)) return 'windows';
  if (/Linux/.test(ua) && !/Android|CrOS/.test(ua)) return 'linux';
  return 'other';
}

// The udev rules for the USB instruments (linux/70-openosc-panel.rules), and the command that installs them.
const UDEV_RULES = 'https://raw.githubusercontent.com/rezafouladian/openosc-panel/main/linux/70-openosc-panel.rules';
export const UDEV_INSTALL = `sudo wget -O /etc/udev/rules.d/70-openosc-panel.rules ${UDEV_RULES} && sudo udevadm control --reload-rules`;
