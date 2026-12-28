// The frame of a Siglent panel (src/sdm, src/sds, src/spd): the header (the instrument, its link state, the language and theme
// pickers, Disconnect) and the status bar around the instrument's view, as the other panels' own frames.
import type { ReactNode } from 'react';
import { t } from '../i18n';
import { ErrorNote } from '../ui';
import { MoreMenu } from './MoreMenu';
import { FrameRate } from './ScopeRun';
import { LinkUp, PanelHeader, panelVersion, StatusLine } from './PanelHeader';
import { LanguagePicker, ReadoutFonts, ThemePicker } from './Pickers';
import { ViewCatch } from './ViewCatch';

type InstrumentInfo = { maker?: string; model?: string; serial?: string; fw?: string; link?: string; channels?: number };

// The device's details in the status bar, the VirtualBench's and Tektronix's too.
export const instrumentText = (i: InstrumentInfo | null) =>
  `${i?.model ? `${i.model} ${i.serial} · ${t('firmware {fw}', { fw: i.fw ?? '' })} · ` : ''}${panelVersion()}`;

const linkText = (i: InstrumentInfo | null) => (i?.link?.startsWith('USB') ? i.link : `${t('Network')} (${i?.link ?? 'bridge'})`);

export function InstrumentApp({ info, error, setError, onDisconnect, frames, meter, children }: {
  info: InstrumentInfo | null;
  error: string | null;
  setError: (text: string | null) => void;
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
        <MoreMenu id="instrument-more-menu" onDisconnect={onDisconnect} onError={setError} rows={[[t('Manufacturer'), info?.maker], [t('Model'), info?.model], [t('Serial'), info?.serial],
          [t('Firmware'), info?.fw], [t('Link'), linkText(info)], [t('Scope channels'), info?.channels]]} />
      </>} />
      <main className="relative min-h-0 flex-1 overflow-auto p-4 [container:main/size]">
        <ViewCatch only>{children}</ViewCatch>
      </main>
      <StatusLine left={<>{linkText(info)}{frames && <> · <FrameRate count={frames} /></>}</>} details={instrumentText(info)} />
      {error && <ErrorNote text={error} onDismiss={() => setError(null)} />}
    </div>
  );
}
