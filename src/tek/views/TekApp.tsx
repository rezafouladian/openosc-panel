// The Tektronix panel's frame: the ZOYI and VirtualBench panels' header, status bar and toast around the scope and,
// with their options, its DVM, spectrum analyzer, generator and Bode sweep (a tab each).
import { Activity, AudioWaveform, ChartSpline, Gauge, Radio } from 'lucide-react';
import { fmtHz } from '../../format';
import { N_, t } from '../../i18n';
import { ErrorNote } from '../../ui';
import { instrumentText } from '../../views/InstrumentApp';
import { MoreMenu, type InfoRow } from '../../views/MoreMenu';
import { HeaderTabs, LinkUp, OutputBadge, PanelHeader, StatusLine } from '../../views/PanelHeader';
import { LanguagePicker, ReadoutFonts, ThemePicker } from '../../views/Pickers';
import { FrameRate } from '../../views/ScopeRun';
import { ViewCatch } from '../../views/ViewCatch';
import { disconnect, setTab } from '../io';
import { afgFn } from '../model';
import { fmtRfHz } from '../rf';
import { useTek, type TekPage, type TekState } from '../store';
import { AFG_LABEL, TekAfgView } from './TekAfg';
import { TekBodeView } from './TekBode';
import { TekDvmView } from './TekDvm';
import { TekScopeView } from './TekScope';
import { TekSpectrumView } from './TekSpectrum';

// In the VirtualBench's order (Multimeter, Oscilloscope, Generator); opt: the option the page needs (TekInfo).
const TABS: { id: TekPage; label: string; icon: React.ReactNode; body: () => React.ReactNode; opt?: 'afg' | 'dvm' | 'rf' }[] = [
  { id: 'dvm', label: N_('Multimeter'), icon: <Gauge size={15} />, body: TekDvmView, opt: 'dvm' },
  { id: 'scope', label: N_('Oscilloscope'), icon: <Activity size={15} />, body: TekScopeView },
  { id: 'spectrum', label: N_('Spectrum'), icon: <Radio size={15} />, body: TekSpectrumView, opt: 'rf' },
  { id: 'afg', label: N_('Generator'), icon: <AudioWaveform size={15} />, body: TekAfgView, opt: 'afg' },
  { id: 'bode', label: N_('Bode'), icon: <ChartSpline size={15} />, body: TekBodeView, opt: 'afg' },
];

type Info = TekState['info'];
const linkText = (i: Info) => (i?.via === 'usb' ? 'USB (USBTMC)' : `${t('Network')} (${i?.link ?? 'bridge'})`);
const infoRows = (i: Info): InfoRow[] => (i ? [
  [t('Manufacturer'), i.maker], [t('Model'), i.model], [t('Serial'), i.serial], [t('Firmware'), i.fw], [t('Link'), linkText(i)],
  [t('Scope channels'), i.channels], [t('Digital lines'), i.lines], [t('Bandwidth'), `${+(i.bandwidth / 1e6).toPrecision(4)} MHz`],
  [t('Options'), [i.afg && 'AFG', i.dvm && 'DVM', i.rf > 0 && t('RF input to {f}', { f: fmtRfHz(i.rf) })].filter(Boolean).join(', ')],
] : []);

export function TekApp() {
  const info = useTek((s) => s.info), tab = useTek((s) => s.tab);
  const Body = (TABS.find((x) => x.id === tab) ?? TABS[0]).body;
  return (
    <div className="flex h-dvh flex-col">
      <PanelHeader maker="Tektronix" right={<>
        <LinkUp details={info?.model} serial={info?.serial} />
        <LanguagePicker />
        <ThemePicker>{info?.dvm && <ReadoutFonts />}</ThemePicker>
        <MoreMenu id="tek-more-menu" onDisconnect={disconnect} onError={(error) => useTek.getState().set({ error })} rows={infoRows(info)} />
      </>}>
        {(info?.afg || info?.dvm || !!info?.rf) && <Tabs />}
        <AfgBadge />
      </PanelHeader>
      <main className="relative min-h-0 flex-1 overflow-auto p-4 [container:main/size]">
        <ViewCatch key={tab}><Body /></ViewCatch>
      </main>
      <StatusLine left={<>{linkText(info)} · <FrameRate count={framesRead} /></>} details={instrumentText(info)} />
      <TekErrorToast />
    </div>
  );
}

export function TekErrorToast() {
  const error = useTek((s) => s.error);
  return error && <ErrorNote text={error} onDismiss={() => useTek.getState().set({ error: null })} />;
}

// The scope and, with their options, the DVM, the spectrum analyzer and the generator.
function Tabs() {
  const tab = useTek((s) => s.tab), info = useTek((s) => s.info), sweeping = useTek((s) => s.bode.running); // a sweep keeps its page
  const tabs = TABS.filter((x) => !x.opt || info?.[x.opt]).map((x) => ({ ...x, label: t(x.label), off: sweeping && tab !== x.id }));
  return <HeaderTabs tabs={tabs} current={tab} onPick={setTab} />;
}

// The AFG output on while another page is shown: a badge that leads to the generator.
function AfgBadge() {
  const g = useTek((s) => (s.info?.afg && s.afg.out && s.tab !== 'afg' ? s.afg : null));
  if (!g) return null;
  const settings = `${t(AFG_LABEL[g.fn])}${afgFn(g.fn).maxHz ? ` ${fmtHz(g.freq, true)}` : ''}`;
  return <OutputBadge name="AFG" settings={settings} title={`${t('The AFG output is on')}: ${settings}`} onClick={() => setTab('afg')} />;
}

// The frames read, the scope's and the spectrum's, for the status bar's frames/s.
const framesRead = () => useTek.getState().frameSeq + useTek.getState().rfSeq;
