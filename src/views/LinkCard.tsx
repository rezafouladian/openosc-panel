// The connect card of an instrument reached over the network (through the bridge: a browser cannot open a TCP port
// itself) or over USB (WebHID, WebUSB): the VirtualBench's and the Tektronix scope's. The wording is the family's.
import { Loader2, Network, Usb } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { t } from '../i18n';
import { webUsb } from '../io/usbtmc';
import { hostOs } from '../platform';
import { Btn, Seg } from '../ui';
import { remember, remembered } from '../viewPrefs';
import { useOwnBridge } from './ConnectFrame';

type LinkChoice = { via: 'net' | 'usb'; host: string; bridge: string; proto?: string }; // proto: a `protocols` id
// A network protocol to pick (the Tektronix scope's VXI-11 or socket server), with what to know about it.
type Protocol = { id: string; label: string; note: string };
type LinkText = {
  title: string; intro: string;
  host: string; placeholder: string; netNote?: string; ownBridge: string; noBridge: string; // network
  usb: string[]; noUsb: string; usbOs?: { windows?: string; linux?: string }; // USB: what to know, what to do without the browser API, per system
};
const DEFAULT_BRIDGE = 'localhost:8090';
const field = 'w-full rounded-md border border-border bg-canvas px-2.5 py-1.5 font-mono text-sm text-fg outline-none focus:border-accent';

// The link props of a panel over the network or USBTMC (WebUSB) with nothing else to choose: the Siglent SDM and SDS.
export const lanOrUsb = (connect: (to: { via: 'usb' } | { via: 'net'; host: string; bridge: string }) => Promise<void>) => ({
  usbOk: !!webUsb() && isSecureContext,
  onConnect: (c: LinkChoice) => void connect(c.via === 'usb' ? { via: 'usb' } : { via: 'net', host: c.host, bridge: c.bridge }),
});

// `storeKey`: the localStorage key of the fields; `ours`: whether the page's own bridge relays to this family (its
// /vb/hello); `onConnect` is given the bridge to use (the page's own when it relays). `protocols`: network protocols to
// pick from (the first by default), each with its note in place of `text.netNote`. `netOnly`: the instrument is
// reached over the network only (no USB), so no Network / USB choice is shown.
export function LinkCard({ storeKey, ours, usbOk, busy, text, protocols, netOnly, onConnect }: {
  storeKey: string; ours: (hello: { bridge?: string; vb?: boolean; tek?: number; sdm?: number; sds?: number; spd?: number }) => boolean; usbOk: boolean; busy: boolean; text: LinkText;
  protocols?: Protocol[]; netOnly?: boolean; onConnect: (c: LinkChoice) => void;
}) {
  const [saved, setSaved] = useState(() => remembered<LinkChoice>(storeKey, (s) => ({
    via: s.via === 'usb' && !netOnly ? 'usb' : 'net', host: s.host ?? '', bridge: s.bridge ?? DEFAULT_BRIDGE,
    proto: protocols?.some((p) => p.id === s.proto) ? s.proto : protocols?.[0].id,
  })));
  const own = useOwnBridge(ours);
  const update = (p: Partial<LinkChoice>) => setSaved((s) => ({ ...s, ...p }));
  const ready = saved.via === 'usb' ? usbOk : saved.host.trim() !== '' && (own || saved.bridge.trim() !== '');
  const go = () => {
    remember(storeKey, saved);
    onConnect({ ...saved, bridge: own ? location.host : saved.bridge });
  };
  const label = (icon: ReactNode, s: string) => <span className="flex items-center gap-1.5">{icon} {s}</span>;
  return (
    <>
      <h1 className="text-xl font-semibold">{text.title}</h1>
      <p className="mt-1 text-sm text-muted">{text.intro}</p>
      {!netOnly && (
        <Seg
          className="mt-4"
          value={saved.via}
          onChange={(via) => update({ via })}
          options={[{ id: 'net', label: label(<Network size={13} />, t('Network')), disabled: busy }, { id: 'usb', label: label(<Usb size={13} />, 'USB'), disabled: busy }]}
        />
      )}
      {saved.via === 'net'
        ? <NetFields saved={saved} update={update} own={own} text={text} protocols={protocols} busy={busy} onEnter={() => ready && !busy && go()} />
        : <UsbNotes ok={usbOk} text={text} />}
      <Btn tone="accent" className="mt-5 w-full py-2.5 text-sm" onClick={go} disabled={busy || !ready}>
        {busy ? <><Loader2 size={15} className="animate-spin" /> {t('Connecting…')}</> : saved.via === 'usb' ? <><Usb size={15} /> {t('Connect over USB')}</> : <><Network size={15} /> {t('Connect over the network')}</>}
      </Btn>
    </>
  );
}

function NetFields({ saved, update, own, text, protocols, busy, onEnter }: {
  saved: LinkChoice; update: (p: Partial<LinkChoice>) => void; own: boolean | null; text: LinkText; protocols?: Protocol[]; busy: boolean; onEnter: () => void;
}) {
  const enter = (e: React.KeyboardEvent) => e.key === 'Enter' && onEnter();
  const proto = protocols?.find((p) => p.id === saved.proto) ?? protocols?.[0];
  const note = proto?.note ?? text.netNote;
  return (
    <div className="mt-4 space-y-3 text-sm">
      <label className="block">
        <span className="mb-1 block text-xs text-muted">{text.host}</span>
        <input className={field} value={saved.host} onChange={(e) => update({ host: e.target.value })} onKeyDown={enter} placeholder={text.placeholder} spellCheck={false} autoComplete="off" />
      </label>
      {protocols && proto && (
        <div className="flex items-center justify-between gap-3">
          <span className="text-xs text-muted">{t('Protocol')}</span>
          <Seg size="xs" value={proto.id} onChange={(id) => update({ proto: id })} options={protocols.map((p) => ({ id: p.id, label: p.label, disabled: busy }))} />
        </div>
      )}
      {note && <p className="text-xs text-muted">{note}</p>}
      {own ? (
        <p className="flex gap-2 text-xs text-muted"><span className="text-success">✓</span> {text.ownBridge}</p>
      ) : own === false && (
        <>
          <p className="rounded-md border border-amber/40 bg-amber/10 p-3 text-xs text-amber">{text.noBridge}</p>
          {location.protocol === 'https:' && <HttpsNote />}
          <label className="block">
            <span className="mb-1 block text-xs text-muted">{t('Bridge address')}</span>
            <input className={field} value={saved.bridge} onChange={(e) => update({ bridge: e.target.value })} onKeyDown={enter} spellCheck={false} autoComplete="off" />
          </label>
        </>
      )}
    </div>
  );
}

// A page from https (the published site) may not open a ws:// socket: Safari blocks it, Chrome and Firefox allow it to
// loopback only, and the bridge must be told to take this origin. Served by the bridge itself, any browser works.
function HttpsNote() {
  const here = location.origin + location.pathname.replace(/[^/]*$/, '');
  return (
    <p className="text-xs text-muted">
      {t('This page comes over https, so Safari will not let it reach a bridge on this computer. In any browser: start the bridge with --app {app} and open', { app: here })}{' '}
      <a className="text-accent underline" href={`http://${DEFAULT_BRIDGE}/`}>{`http://${DEFAULT_BRIDGE}/`}</a>.{' '}
      {t('In Chrome, Edge or Firefox this page can use it too if the bridge runs with --allow-origin {origin} (allow access to the local network if asked).', { origin: location.origin })}
    </p>
  );
}

function UsbNotes({ ok, text }: { ok: boolean; text: LinkText }) {
  const os = hostOs(), osNote = os === 'other' ? undefined : text.usbOs?.[os];
  return (
    <>
      <ul className="mt-4 space-y-2 text-sm">
        {text.usb.map((item) => <li key={item} className="flex gap-2"><span className="text-success">✓</span> <span>{item}</span></li>)}
      </ul>
      {ok && osNote && <p className="mt-4 select-text text-xs text-amber">{osNote}</p>}
      {!ok && <p className="mt-4 text-xs text-amber">{text.noUsb}</p>}
    </>
  );
}
