// The VirtualBench panel's frame: the ZOYI panel's header, tabs and status bar (views/PanelHeader.tsx) and toast, over the
// VirtualBench's five instruments, which all run at once.
import { Activity, AudioWaveform, BatteryCharging, Binary, ChartSpline, Gauge, Timer } from 'lucide-react';
import { useState } from 'react';
import { useShallow } from 'zustand/react/shallow';
import { fmtHz } from '../../format';
import { N_, t } from '../../i18n';
import { ErrorNote, MenuItem } from '../../ui';
import { instrumentText } from '../../views/InstrumentApp';
import { MoreMenu } from '../../views/MoreMenu';
import { HeaderTabs, LinkUp, OutputBadge, PanelHeader, RecBadge, StatusLine } from '../../views/PanelHeader';
import { LanguagePicker, ReadoutFonts, ThemePicker } from '../../views/Pickers';
import { FrameRate } from '../../views/ScopeRun';
import { ViewCatch } from '../../views/ViewCatch';
import * as vb from '../io';
import { useVb, type VbPage, type VbState } from '../store';
import { VbBode } from './VbBode';
import { VbBench } from './VbBench';
import { drivenText, VbDig } from './VbDig';
import { VbDmm } from './VbDmm';
import { SHAPE_LABEL, VbGen } from './VbGen';
import { VbInfo } from './VbInfo';
import { VbPower } from './VbPower';
import { VbScope } from './VbScope';

const TABS: { id: VbPage; label: string; icon: React.ReactNode; body: () => React.ReactNode }[] = [
  { id: 'dmm', label: N_('Multimeter'), icon: <Gauge size={15} />, body: VbDmm },
  { id: 'scope', label: N_('Oscilloscope'), icon: <Activity size={15} />, body: VbScope },
  { id: 'gen', label: N_('Generator'), icon: <AudioWaveform size={15} />, body: VbGen },
  { id: 'ps', label: N_('Power supply'), icon: <BatteryCharging size={15} />, body: VbPower },
  { id: 'dig', label: N_('Digital I/O'), icon: <Binary size={15} />, body: VbDig },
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
  const info = useVb((s) => s.info);
  return (
    <PanelHeader maker="VirtualBench" right={<>
      <LinkUp details={info ? `${info.model} · ${info.name} · ${info.iface}` : ''} serial={info?.serial} />
      <LanguagePicker />
      <ThemePicker><ReadoutFonts /></ThemePicker>
      <VbMore />
    </>}>
      <Tabs />
      <Badges />
    </PanelHeader>
  );
}

function Tabs() {
  const tab = useVb((s) => s.tab), sweeping = useVb((s) => s.bode.running); // a sweep keeps its page
  return <HeaderTabs tabs={TABS.map((x) => ({ ...x, label: t(x.label), off: sweeping && tab !== x.id }))} current={tab} onPick={vb.setTab} />;
}

// What goes on while another tab is shown: a logging session (the meter always reads), outputs that are on.
function Badges() {
  const { tab, gen, ps, phase, driven } = useVb(useShallow((s) => ({ tab: s.tab, gen: s.gen, ps: s.ps.on, phase: s.dmmLog.phase, driven: drivenText(s.dig) })));
  const shape = gen.shape === 'DC' ? t(SHAPE_LABEL.DC) : `${t(SHAPE_LABEL[gen.shape])} ${fmtHz(gen.freq, true)}`;
  return (
    <>
      {(phase === 'armed' || phase === 'logging') && tab !== 'dmm' && <RecBadge rec={phase === 'logging'} onClick={() => vb.setTab('dmm')} />}
      {gen.out && tab !== 'gen' && <OutputBadge name="FGEN" settings={shape} title={`${t('Generator output is on')}: ${shape}`} onClick={() => vb.setTab('gen')} />}
      {ps && tab !== 'ps' && <OutputBadge name="PSU" title={t('Supply outputs are on')} onClick={() => vb.setTab('ps')} />}
      {driven && tab !== 'dig' && <OutputBadge name="DIO" settings={driven} title={`${t('Digital pins are driven')}: ${driven}`} onClick={() => vb.setTab('dig')} />}
    </>
  );
}

function VbMore() {
  const [bench, setBench] = useState(false);
  const info = useVb((s) => s.info), via = useVb((s) => s.via);
  return (
    <>
      <MoreMenu id="vb-more-menu" onDisconnect={() => void vb.disconnect()} onError={(error) => useVb.getState().set({ error })} rows={[
        [t('Model'), info?.model], [t('Name'), info?.name], [t('Serial'), info?.serial], [t('Firmware'), info?.fw],
        [t('Link'), via === 'usb' ? t('USB (HID)') : t('Network, through the bridge')], [t('Scope channels'), info?.channels],
        [t('Address'), info?.addrs.join(' ')], [t('MAC address'), info?.mac],
      ]} details={<VbInfo />}>
        <MenuItem onClick={() => setBench(true)}><Timer size={14} /> {t('Link benchmark')}</MenuItem>
      </MoreMenu>
      {bench && <VbBench onClose={() => setBench(false)} />}
    </>
  );
}

// The scope's captures, for the status bar's frames/s (on the scope's tab).
const capturesRead = () => vb.scopeData.captures;

function StatusBar() {
  const info = useVb((s) => s.info);
  const via = useVb((s) => s.via), scope = useVb((s) => s.tab === 'scope');
  return <StatusLine left={<>{via === 'usb' ? 'USB HID' : t('Network (bridge)')}{scope && <> · <FrameRate count={capturesRead} /></>}</>} details={instrumentText(info)} />;
}

export function VbErrorToast() {
  const error = useVb((s) => s.error);
  return error && <ErrorNote text={error} onDismiss={() => useVb.getState().set({ error: null })} />;
}
