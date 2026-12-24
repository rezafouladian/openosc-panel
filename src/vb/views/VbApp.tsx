// The VirtualBench panel's frame: the same header, tabs, status bar and toast as the ZOYI panel (App.tsx), over the
// VirtualBench's four instruments, which all run at once.
import { clsx } from 'clsx';
import { Activity, AudioWaveform, BatteryCharging, ChartSpline, Gauge, Info, LogOut, MoreVertical, Timer, X } from 'lucide-react';
import { useState } from 'react';
import { useShallow } from 'zustand/react/shallow';
import version from '../../../VERSION?raw';
import { fmtHz } from '../../format';
import { N_, t } from '../../i18n';
import { Btn, ErrorNote, Menu, MenuItem, Modal } from '../../ui';
import { LanguagePicker, ReadoutFonts, ThemePicker } from '../../views/Pickers';
import { FrameRate } from '../../views/ScopeRun';
import { ViewCatch } from '../../views/ViewCatch';
import * as vb from '../io';
import { useVb, type VbPage, type VbState } from '../store';
import { VbBode } from './VbBode';
import { VbBench } from './VbBench';
import { VbDmm } from './VbDmm';
import { VbGen } from './VbGen';
import { VbPower } from './VbPower';
import { VbScope } from './VbScope';

const TABS: { id: VbPage; label: string; icon: React.ReactNode; body: () => React.ReactNode }[] = [
  { id: 'dmm', label: N_('Multimeter'), icon: <Gauge size={15} />, body: VbDmm },
  { id: 'scope', label: N_('Oscilloscope'), icon: <Activity size={15} />, body: VbScope },
  { id: 'gen', label: N_('Generator'), icon: <AudioWaveform size={15} />, body: VbGen },
  { id: 'ps', label: N_('Power supply'), icon: <BatteryCharging size={15} />, body: VbPower },
  { id: 'bode', label: N_('Bode'), icon: <ChartSpline size={15} />, body: VbBode },
];

// A page's instruments opened (Bode: the scope and the generator).
const opened = (s: VbState) => (s.tab === 'bode' ? s.open.scope && s.open.gen : s.open[s.tab]);

export function VbApp() {
  const tab = useVb((s) => s.tab);
  const open = useVb(opened);
  const Body = TABS.find((x) => x.id === tab)!.body;
  return (
    <div className="flex h-dvh flex-col">
      <Header />
      <main className="relative min-h-0 flex-1 overflow-auto p-4 [container:main/size]">
        <ViewCatch key={tab}>{open ? <Body /> : <Unavailable />}</ViewCatch>
      </main>
      <StatusBar />
      <VbErrorToast />
    </div>
  );
}

function Unavailable() {
  return (
    <div className="flex h-full items-center justify-center">
      <p className="max-w-md text-center text-sm text-muted">
        {t('This instrument could not be opened. Another program (the VirtualBench app, a LabVIEW or Python script) may be controlling it: close it and connect again.')}
      </p>
    </div>
  );
}

function Header() {
  return (
    <header className="flex flex-wrap items-center gap-x-4 gap-y-2 border-b border-border bg-panel px-4 py-2">
      <div className="flex items-center gap-2 font-semibold">
        <Activity size={18} className="text-accent" />
        <span>OpenOSC Panel</span>
        <span className="rounded border border-border px-1.5 py-0.5 text-[11px] font-medium text-muted">VirtualBench</span>
      </div>
      <Tabs />
      <OutputBadges />
      <div className="ml-auto flex flex-wrap items-center justify-end gap-2">
        <LinkStatus />
        <LanguagePicker />
        <ThemePicker><ReadoutFonts /></ThemePicker>
        <MoreMenu />
      </div>
    </header>
  );
}

function Tabs() {
  const tab = useVb((s) => s.tab), sweeping = useVb((s) => s.bode.running); // a sweep keeps its page
  return (
    <nav className="flex rounded-lg border border-border bg-canvas p-0.5" aria-label={t('Instrument')}>
      {TABS.map((x) => (
        <button
          key={x.id}
          onClick={() => vb.setTab(x.id)}
          disabled={sweeping && tab !== x.id}
          aria-current={tab === x.id}
          aria-label={t(x.label)}
          className={clsx('flex items-center gap-1.5 rounded-md px-3 py-1.5 text-sm font-medium transition-colors disabled:opacity-40', tab === x.id ? 'bg-accent text-on-accent' : 'text-muted hover:text-fg')}
        >
          {x.icon}
          <span className="max-sm:hidden">{t(x.label)}</span>
        </button>
      ))}
    </nav>
  );
}

// Outputs that are live while another view is shown: a click leads to their view.
function OutputBadges() {
  const { tab, gen, ps } = useVb(useShallow((s) => ({ tab: s.tab, gen: s.gen, ps: s.ps.on })));
  const badge = 'flex items-center gap-1.5 rounded border border-success/40 px-2 py-0.5 font-mono text-xs text-success';
  const dot = <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-success" />;
  return (
    <>
      {gen.out && tab !== 'gen' && (
        <button onClick={() => vb.setTab('gen')} className={badge} title={t('Generator output is on')}>{dot} FGEN {gen.shape === 'DC' ? 'DC' : `${gen.shape} ${fmtHz(gen.freq, true)}`}</button>
      )}
      {ps && tab !== 'ps' && <button onClick={() => vb.setTab('ps')} className={badge} title={t('Supply outputs are on')}>{dot} PSU</button>}
    </>
  );
}

function LinkStatus() {
  const info = useVb((s) => s.info);
  return (
    <span className="flex items-center gap-1.5 text-xs">
      <span className="h-2 w-2 rounded-full bg-success" />
      <span className="text-success">{t('Connected')}</span>
      <span className="text-muted max-md:hidden" title={info ? t('Serial {serial}', { serial: info.serial }) : undefined}>{info?.model} · {info?.name} · {info?.iface}</span>
    </span>
  );
}

function MoreMenu() {
  const [about, setAbout] = useState(false);
  const [bench, setBench] = useState(false);
  return (
    <>
      <Menu id="vb-more-menu" trigger={<MoreVertical size={14} />} title={t('More')} className="w-60 text-sm">
        <MenuItem onClick={() => setAbout(true)}><Info size={14} /> {t('Device info')}</MenuItem>
        <MenuItem onClick={() => setBench(true)}><Timer size={14} /> {t('Link benchmark')}</MenuItem>
        <MenuItem danger onClick={() => void vb.disconnect()}><LogOut size={14} /> {t('Disconnect')}</MenuItem>
      </Menu>
      {about && <DeviceInfo onClose={() => setAbout(false)} />}
      {bench && <VbBench onClose={() => setBench(false)} />}
    </>
  );
}

function DeviceInfo({ onClose }: { onClose: () => void }) {
  const info = useVb((s) => s.info);
  const via = useVb((s) => s.via);
  const rows: [string, string][] = info ? [
    [t('Model'), info.model], [t('Name'), info.name], [t('Serial'), info.serial], [t('Firmware'), info.fw],
    [t('Link'), via === 'usb' ? t('USB (HID)') : t('Network, through the bridge')], [t('Scope channels'), String(info.channels)],
  ] : [];
  return (
    <Modal onClose={onClose} labelledBy="vb-info-title" className="w-md border-border p-5">
      <div className="mb-3 flex items-center justify-between">
        <h2 id="vb-info-title" className="text-sm font-semibold">{t('Device info')}</h2>
        <button aria-label={t('Close')} onClick={onClose} className="text-muted hover:text-fg"><X size={16} /></button>
      </div>
      <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 text-sm">
        {rows.map(([k, v]) => <div key={k} className="contents"><dt className="text-muted">{k}</dt><dd className="font-mono">{v}</dd></div>)}
      </dl>
      <div className="mt-4 flex justify-end"><Btn onClick={onClose}>{t('Close')}</Btn></div>
    </Modal>
  );
}

// The scope's captures, for the status bar's frames/s (on the scope's tab).
const capturesRead = () => vb.scopeData.captures;

function StatusBar() {
  const info = useVb((s) => s.info);
  const via = useVb((s) => s.via), scope = useVb((s) => s.tab === 'scope');
  return (
    <footer className="flex items-center justify-between border-t border-border bg-panel px-4 py-1 font-mono text-[11px] text-muted">
      <span>{via === 'usb' ? 'USB HID' : t('Network (bridge)')}{scope && <> · <FrameRate count={capturesRead} /></>}</span>
      <span className="max-sm:hidden">{info ? `${info.model} ${info.serial} · ${t('firmware {fw}', { fw: info.fw })}` : ''} · {t('panel v{version}', { version: version.trim() })}</span>
    </footer>
  );
}

export function VbErrorToast() {
  const error = useVb((s) => s.error);
  return error && <ErrorNote text={error} onDismiss={() => useVb.getState().set({ error: null })} />;
}
