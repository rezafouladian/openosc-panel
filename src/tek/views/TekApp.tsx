// The Tektronix panel's frame: the ZOYI and VirtualBench panels' header, status bar and toast around the scope.
import { Activity, LogOut, MoreVertical } from 'lucide-react';
import version from '../../../VERSION?raw';
import { t } from '../../i18n';
import { ErrorNote, Menu, MenuItem } from '../../ui';
import { LanguagePicker, ThemePicker } from '../../views/Pickers';
import { FrameRate } from '../../views/ScopeRun';
import { disconnect } from '../io';
import { useTek } from '../store';
import { TekScopeView } from './TekScope';

export function TekApp() {
  const info = useTek((s) => s.info);
  return (
    <div className="flex h-dvh flex-col">
      <header className="flex flex-wrap items-center gap-x-4 gap-y-2 border-b border-border bg-panel px-4 py-2">
        <div className="flex items-center gap-2 font-semibold">
          <Activity size={18} className="text-accent" />
          <span>OpenOSC Panel</span>
          <span className="rounded border border-border px-1.5 py-0.5 text-[11px] font-medium text-muted">Tektronix</span>
        </div>
        <div className="ml-auto flex flex-wrap items-center justify-end gap-2">
          <span className="flex items-center gap-1.5 text-xs">
            <span className="h-2 w-2 rounded-full bg-success" />
            <span className="text-success">{t('Connected')}</span>
            <span className="text-muted max-md:hidden">{info?.model}</span>
          </span>
          <LanguagePicker />
          <ThemePicker />
          <Menu id="tek-more-menu" trigger={<MoreVertical size={14} />} title={t('More')} className="w-56 text-sm">
            <MenuItem danger onClick={disconnect}><LogOut size={14} /> {t('Disconnect')}</MenuItem>
          </Menu>
        </div>
      </header>
      <main className="relative min-h-0 flex-1 overflow-auto p-4 [container:main/size]">
        <TekScopeView />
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

// The frames read (frameSeq), for the status bar's frames/s.
const framesRead = () => useTek.getState().frameSeq;
