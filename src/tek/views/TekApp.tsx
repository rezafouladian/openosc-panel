// The Tektronix panel's frame: the ZOYI and VirtualBench panels' header, status bar and toast around the scope and,
// with their options, its DVM and generator (a tab each).
import { clsx } from 'clsx';
import { Activity, AudioWaveform, Gauge, LogOut, MoreVertical, Power } from 'lucide-react';
import version from '../../../VERSION?raw';
import { N_, t } from '../../i18n';
import { ErrorNote, Menu, MenuItem } from '../../ui';
import { LanguagePicker, ReadoutFonts, ThemePicker } from '../../views/Pickers';
import { FrameRate } from '../../views/ScopeRun';
import { ViewCatch } from '../../views/ViewCatch';
import { disconnect } from '../io';
import { useTek, type TekPage } from '../store';
import { TekAfgView } from './TekAfg';
import { TekDvmView } from './TekDvm';
import { TekScopeView } from './TekScope';

// In the VirtualBench's order (Multimeter, Oscilloscope, Generator); opt: the option the page needs (TekInfo).
const TABS: { id: TekPage; label: string; icon: React.ReactNode; body: () => React.ReactNode; opt?: 'afg' | 'dvm' }[] = [
  { id: 'dvm', label: N_('Multimeter'), icon: <Gauge size={15} />, body: TekDvmView, opt: 'dvm' },
  { id: 'scope', label: N_('Oscilloscope'), icon: <Activity size={15} />, body: TekScopeView },
  { id: 'afg', label: N_('Generator'), icon: <AudioWaveform size={15} />, body: TekAfgView, opt: 'afg' },
];

export function TekApp() {
  const info = useTek((s) => s.info), tab = useTek((s) => s.tab);
  const Body = (TABS.find((x) => x.id === tab) ?? TABS[0]).body;
  return (
    <div className="flex h-dvh flex-col">
      <header className="flex flex-wrap items-center gap-x-4 gap-y-2 border-b border-border bg-panel px-4 py-2">
        <div className="flex items-center gap-2 font-semibold">
          <Activity size={18} className="text-accent" />
          <span>OpenOSC Panel</span>
          <span className="rounded border border-border px-1.5 py-0.5 text-[11px] font-medium text-muted">Tektronix</span>
        </div>
        {(info?.afg || info?.dvm) && <Tabs />}
        <div className="ml-auto flex flex-wrap items-center justify-end gap-2">
          <AfgBadge />
          <span className="flex items-center gap-1.5 text-xs">
            <span className="h-2 w-2 rounded-full bg-success" />
            <span className="text-success">{t('Connected')}</span>
            <span className="text-muted max-md:hidden">{info?.model}</span>
          </span>
          <LanguagePicker />
          <ThemePicker>{info?.dvm && <ReadoutFonts />}</ThemePicker>
          <Menu id="tek-more-menu" trigger={<MoreVertical size={14} />} title={t('More')} className="w-56 text-sm">
            <MenuItem danger onClick={disconnect}><LogOut size={14} /> {t('Disconnect')}</MenuItem>
          </Menu>
        </div>
      </header>
      <main className="relative min-h-0 flex-1 overflow-auto p-4 [container:main/size]">
        <ViewCatch key={tab}><Body /></ViewCatch>
      </main>
      <footer className="flex items-center justify-between border-t border-border bg-panel px-4 py-1 font-mono text-[11px] text-muted">
        <span>{info?.via === 'usb' ? 'USB (USBTMC)' : `${t('Network')} (${info?.link ?? 'bridge'})`} · <FrameRate count={framesRead} /></span>
        <span className="max-sm:hidden">{info ? `${info.model} ${info.serial} · ${t('firmware {fw}', { fw: info.fw })}` : ''} · {t('panel v{version}', { version: version.trim() })}</span>
      </footer>
      <TekErrorToast />
    </div>
  );
}

export function TekErrorToast() {
  const error = useTek((s) => s.error);
  return error && <ErrorNote text={error} onDismiss={() => useTek.getState().set({ error: null })} />;
}

// The scope and, with their options, the DVM and the generator.
function Tabs() {
  const tab = useTek((s) => s.tab), info = useTek((s) => s.info);
  return (
    <nav className="flex rounded-lg border border-border bg-canvas p-0.5" aria-label={t('Instrument')}>
      {TABS.filter((x) => !x.opt || info?.[x.opt]).map((x) => (
        <button key={x.id} onClick={() => useTek.getState().set({ tab: x.id })} aria-current={tab === x.id} aria-label={t(x.label)}
          className={clsx('flex items-center gap-1.5 rounded-md px-3 py-1.5 text-sm font-medium transition-colors', tab === x.id ? 'bg-accent text-on-accent' : 'text-muted hover:text-fg')}>
          {x.icon}
          <span className="max-sm:hidden">{t(x.label)}</span>
        </button>
      ))}
    </nav>
  );
}

// The AFG output on while the scope is shown: a badge that leads to the generator.
function AfgBadge() {
  const on = useTek((s) => s.info?.afg && s.afg.out), tab = useTek((s) => s.tab);
  if (!on || tab === 'afg') return null;
  return (
    <button onClick={() => useTek.getState().set({ tab: 'afg' })} className="flex items-center gap-1 rounded-md border border-success/50 px-2 py-0.5 text-xs text-success" title={t('The AFG output is on')}>
      <Power size={12} /> AFG
    </button>
  );
}

// The frames read (frameSeq), for the status bar's frames/s.
const framesRead = () => useTek.getState().frameSeq;
