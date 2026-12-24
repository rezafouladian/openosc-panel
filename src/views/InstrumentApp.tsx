// The frame of a Siglent panel (src/sdm, src/sds): the header (the instrument, its link state, the language and theme
// pickers, Disconnect) and the status bar around the instrument's view, as the other panels' own frames.
import { LogOut, MoreVertical } from 'lucide-react';
import type { ReactNode } from 'react';
import { t } from '../i18n';
import { ErrorNote, Menu, MenuItem } from '../ui';
import { FrameRate } from './ScopeRun';
import { LinkUp, PanelHeader, panelVersion, StatusLine } from './PanelHeader';
import { LanguagePicker, ReadoutFonts, ThemePicker } from './Pickers';
import { ViewCatch } from './ViewCatch';

type InstrumentInfo = { model?: string; serial?: string; fw?: string; link?: string };

// The device's details in the status bar, the VirtualBench's and Tektronix's too.
export const instrumentText = (i: InstrumentInfo | null) =>
  `${i?.model ? `${i.model} ${i.serial} · ${t('firmware {fw}', { fw: i.fw ?? '' })} · ` : ''}${panelVersion()}`;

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
      <PanelHeader maker="Siglent" right={<>
        <LinkUp details={info?.model} serial={info?.serial} />
        <LanguagePicker />
        <ThemePicker>{meter && <ReadoutFonts />}</ThemePicker>
        <Menu id="instrument-more-menu" trigger={<MoreVertical size={14} />} title={t('More')} className="w-56 text-sm">
          <MenuItem danger onClick={onDisconnect}><LogOut size={14} /> {t('Disconnect')}</MenuItem>
        </Menu>
      </>} />
      <main className="relative min-h-0 flex-1 overflow-auto p-4 [container:main/size]">
        <ViewCatch only>{children}</ViewCatch>
      </main>
      <StatusLine left={<>{info?.link?.startsWith('USB') ? info.link : `${t('Network')} (${info?.link ?? 'bridge'})`}{frames && <> · <FrameRate count={frames} /></>}</>} details={instrumentText(info)} />
      {error && <ErrorNote text={error} onDismiss={onDismissError} />}
    </div>
  );
}
