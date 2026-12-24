// The Tektronix panel's frame: the ZOYI and VirtualBench panels' header, status bar and toast around the scope and,
// with their options, its DVM and generator (a tab each).
import { Activity, AudioWaveform, Gauge, LogOut, MoreVertical } from 'lucide-react';
import { fmtHz } from '../../format';
import { N_, t } from '../../i18n';
import { ErrorNote, Menu, MenuItem } from '../../ui';
import { instrumentText } from '../../views/InstrumentApp';
import { HeaderTabs, LinkUp, OutputBadge, PanelHeader, StatusLine } from '../../views/PanelHeader';
import { LanguagePicker, ReadoutFonts, ThemePicker } from '../../views/Pickers';
import { FrameRate } from '../../views/ScopeRun';
import { ViewCatch } from '../../views/ViewCatch';
import { disconnect } from '../io';
import { afgFn } from '../model';
import { useTek, type TekPage } from '../store';
import { AFG_LABEL, TekAfgView } from './TekAfg';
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
      <PanelHeader maker="Tektronix" right={<>
        <LinkUp details={info?.model} serial={info?.serial} />
        <LanguagePicker />
        <ThemePicker>{info?.dvm && <ReadoutFonts />}</ThemePicker>
        <Menu id="tek-more-menu" trigger={<MoreVertical size={14} />} title={t('More')} className="w-56 text-sm">
          <MenuItem danger onClick={disconnect}><LogOut size={14} /> {t('Disconnect')}</MenuItem>
        </Menu>
      </>}>
        {(info?.afg || info?.dvm) && <Tabs />}
        <AfgBadge />
      </PanelHeader>
      <main className="relative min-h-0 flex-1 overflow-auto p-4 [container:main/size]">
        <ViewCatch key={tab}><Body /></ViewCatch>
      </main>
      <StatusLine left={<>{info?.via === 'usb' ? 'USB (USBTMC)' : `${t('Network')} (${info?.link ?? 'bridge'})`} · <FrameRate count={framesRead} /></>} details={instrumentText(info)} />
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
  const tabs = TABS.filter((x) => !x.opt || info?.[x.opt]).map((x) => ({ ...x, label: t(x.label) }));
  return <HeaderTabs tabs={tabs} current={tab} onPick={(id) => useTek.getState().set({ tab: id })} />;
}

// The AFG output on while another page is shown: a badge that leads to the generator.
function AfgBadge() {
  const g = useTek((s) => (s.info?.afg && s.afg.out && s.tab !== 'afg' ? s.afg : null));
  if (!g) return null;
  const settings = `${t(AFG_LABEL[g.fn])}${afgFn(g.fn).maxHz ? ` ${fmtHz(g.freq, true)}` : ''}`;
  return <OutputBadge name="AFG" settings={settings} title={`${t('The AFG output is on')}: ${settings}`} onClick={() => useTek.getState().set({ tab: 'afg' })} />;
}

// The frames read (frameSeq), for the status bar's frames/s.
const framesRead = () => useTek.getState().frameSeq;
