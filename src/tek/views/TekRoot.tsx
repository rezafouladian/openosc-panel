// The Tektronix panel's entry, loaded on demand (App.tsx): its connect card until a scope is connected, then the panel.
import { ConnectFrame, type Family } from '../../views/ConnectFrame';
import { useTek } from '../store';
import { TekApp, TekErrorToast } from './TekApp';
import { TekConnect } from './TekConnect';

export default function TekRoot({ onFamily }: { onFamily: (f: Family) => void }) {
  const link = useTek((s) => s.link);
  if (link === 'connected') return <TekApp />;
  return <><ConnectFrame family="tek" onFamily={onFamily} busy={link === 'connecting'}><TekConnect /></ConnectFrame><TekErrorToast /></>;
}
