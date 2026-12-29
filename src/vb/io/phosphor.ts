// The device's phosphor image (../phosphor.ts), read after a capture with its ConfigID, so it needs zoom's event
// session (./deep.ts).
import { screenWindow, hasPhosphor } from '../model';
import { phosphorArgs, readImage, type PhosphorRead, type VbPhosphor } from '../phosphor';
import type { VbState } from '../store';
import { VbError } from '../thrift';
import { inUnits, zoomCall } from './deep';
import { errText, get } from './core';

const TOO_FINE = -375994; // also too many columns

// error: why the last read gave no image (the traces are drawn then).
export const phosphor = { error: null as string | null };

// The model has it, and its event session is open.
export const phosphorOk = (s: VbState) => s.deepOk && hasPhosphor(s.info?.model);
export const phosphorOn = (s: VbState) => s.phosphor && phosphorOk(s) && !s.xy && s.link === 'connected' && s.scope.ch.some((c) => c.on);

// The image of the view (deep memory) or the screen, of the capture the device holds; null when off or refused.
export async function readPhosphor(): Promise<VbPhosphor | null> {
  const s = get(), rate = s.timing?.rate;
  if (!phosphorOn(s) || !rate) return null;
  const args = phosphorArgs((s.scope.deep && s.zoom) || screenWindow(s.scope), rate, s.phosLevel);
  phosphor.error = null;
  for (let k = 0; ; k++) {
    try {
      const img = readImage(inUnits(await zoomCall<PhosphorRead>('LCI_MSO_ZoomReadPhosphor', { ...args, ZoomSamplePeriod: args.ZoomSamplePeriod * 2 ** k })));
      if (!img) phosphor.error = 'The device sent no phosphor image.';
      return img;
    } catch (e) {
      if (k < 4 && e instanceof VbError && e.code === TOO_FINE) continue;
      phosphor.error = errText(e);
      return null;
    }
  }
}
