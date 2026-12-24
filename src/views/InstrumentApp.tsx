// The frame of a Siglent panel (src/sdm, src/sds): the header (the instrument, its link state, the language and theme
// pickers, Disconnect) and the status bar around the instrument's view, as the other panels' own frames.
import { Activity, LogOut, MoreVertical } from 'lucide-react';
import type { ReactNode } from 'react';
import version from '../../VERSION?raw';
import { t } from '../i18n';
import { ErrorNote, Menu, MenuItem } from '../ui';
import { FrameRate } from './ScopeRun';
import { LanguagePicker, ReadoutFonts, ThemePicker } from './Pickers';
import { ViewCatch } from './ViewCatch';

type InstrumentInfo = { model?: string; serial?: string; fw?: string; link?: string };

export function InstrumentApp({ info, error, onDismissError, onDisconnect, frames, meter, children }: {
  info: InstrumentInfo | null;
  error: string | null;
  onDismissError: () => void;
  onDisconnect: () => void;
  frames?: () => number;
  meter?: boolean; // a multimeter: the theme menu has its readout's font
  children: ReactNode;
}) {
  return (
    <div className="flex h-dvh flex-col">
      <header className="flex flex-wrap items-center gap-x-4 gap-y-2 border-b border-border bg-panel px-4 py-2">
        <div className="flex items-center gap-2 font-semibold">
          <Activity size={18} className="text-accent" />
          <span>OpenOSC Panel</span>
          <span className="rounded border border-border px-1.5 py-0.5 text-[11px] font-medium text-muted">Siglent</span>
        </div>
        <div className="ml-auto flex flex-wrap items-center justify-end gap-2">
          <span className="flex items-center gap-1.5 text-xs">
            <span className="h-2 w-2 rounded-full bg-success" />
            <span className="text-success">{t('Connected')}</span>
            <span className="text-muted max-md:hidden">{info?.model}</span>
          </span>
          <LanguagePicker />
          <ThemePicker>{meter && <ReadoutFonts />}</ThemePicker>
          <Menu id="instrument-more-menu" trigger={<MoreVertical size={14} />} title={t('More')} className="w-56 text-sm">
            <MenuItem danger onClick={onDisconnect}><LogOut size={14} /> {t('Disconnect')}</MenuItem>
          </Menu>
        </div>
      </header>
      <main className="relative min-h-0 flex-1 overflow-auto p-4 [container:main/size]">
        <ViewCatch only>{children}</ViewCatch>
      </main>
      <footer className="flex items-center justify-between border-t border-border bg-panel px-4 py-1 font-mono text-[11px] text-muted">
        <span>{info?.link?.startsWith('USB') ? info.link : `${t('Network')} (${info?.link ?? 'bridge'})`}{frames && <> · <FrameRate count={frames} /></>}</span>
        <span className="max-sm:hidden">{info?.model ? `${info.model} ${info.serial} · ${t('firmware {fw}', { fw: info.fw ?? '' })}` : ''} · {t('panel v{version}', { version: version.trim() })}</span>
      </footer>
      {error && <ErrorNote text={error} onDismiss={onDismissError} />}
    </div>
  );
}
