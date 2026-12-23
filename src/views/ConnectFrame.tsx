// The connect screen's frame, shared by all instrument panels: title, language and theme, the
// device family (only where the other panels are built in: not on the Wireless Module's page), and the family's
// connect card.
import { Activity } from 'lucide-react';
import { useEffect, useState, type ReactNode } from 'react';
import { t } from '../i18n';
import { Seg } from '../ui';
import { LanguagePicker, ThemePicker } from './Pickers';

export type Family = 'zoyi' | 'vb' | 'tek' | 'sdm' | 'sds';
declare const __PANEL_REMOTE__: boolean | undefined;
export const VB_BUILT_IN = !(typeof __PANEL_REMOTE__ !== 'undefined' && __PANEL_REMOTE__);

const KEY = 'openosc-panel.family';
export function savedFamily(): Family {
  try {
    const f = localStorage.getItem(KEY);
    return VB_BUILT_IN && (f === 'vb' || f === 'tek' || f === 'sdm' || f === 'sds') ? f : 'zoyi';
  } catch { return 'zoyi'; }
}
export function saveFamily(f: Family) {
  try { localStorage.setItem(KEY, f); } catch { /* not remembered */ }
}

export function ConnectFrame({ family, onFamily, busy, children }: { family: Family; onFamily: (f: Family) => void; busy: boolean; children: ReactNode }) {
  return (
    <div className="flex min-h-dvh items-center justify-center p-4">
      <div className="min-w-0 w-full max-w-lg space-y-4">
        <div className="flex flex-wrap items-center gap-2 text-lg font-semibold">
          <Activity size={22} className="text-accent" /> OpenOSC Panel
          <div className="-my-0.5 ml-auto flex"><LanguagePicker /><ThemePicker /></div>
        </div>
        {VB_BUILT_IN && (
          <Seg
            className="w-full flex-wrap gap-0.5 [&>button]:min-w-0 [&>button]:basis-[45%] [&>button]:py-2 [&>button]:whitespace-normal [&>button]:[overflow-wrap:anywhere] sm:[&>button]:basis-[30%]"
            value={family}
            onChange={onFamily}
            options={[
              { id: 'zoyi', label: t('ZOYI ZT70xS'), disabled: busy },
              { id: 'vb', label: t('NI VirtualBench / Digilent ADP'), disabled: busy },
              { id: 'tek', label: t('Tektronix MDO/MSO'), disabled: busy },
              { id: 'sdm', label: t('Siglent SDM (DMM)'), disabled: busy },
              { id: 'sds', label: t('Siglent SDS (scope)'), disabled: busy },
            ]}
          />
        )}
        <div className="rounded-lg border border-border bg-panel p-5">{children}</div>
      </div>
    </div>
  );
}

// A connect card's remembered fields (localStorage): `parse` makes good values of whatever was stored, or of {}.
export function remembered<T>(key: string, parse: (s: Partial<T>) => T): T {
  try { return parse(JSON.parse(localStorage.getItem(key) ?? '{}') as Partial<T>); } catch { return parse({}); }
}
export const remember = (key: string, v: unknown) => { try { localStorage.setItem(key, JSON.stringify(v)); } catch { /* not remembered */ } };

// The bridge serving this page answers /vb/hello (scripts/vb-bridge.mjs HELLO): then it needs no address. `ours`
// says whether that bridge relays to this family's device. null while asking.
export function useOwnBridge(ours: (hello: { bridge?: string; vb?: boolean; tek?: number; sdm?: number; sds?: number }) => boolean) {
  const [own, setOwn] = useState<boolean | null>(null);
  useEffect(() => {
    if (!location.protocol.startsWith('http')) return setOwn(false);
    let live = true;
    fetch('/vb/hello').then((r) => r.ok && r.json()).then((j: { bridge?: string; vb?: boolean; tek?: number; sdm?: number; sds?: number } | false) => live && setOwn(j !== false && ours(j)), () => live && setOwn(false));
    return () => { live = false; };
  }, []); // asked once
  return own;
}
