// The VirtualBench panel's entry, loaded on demand (App.tsx): its connect card until a VirtualBench is connected,
// then the panel.
import { ConnectFrame, type Family } from '../../views/ConnectFrame';
import { useVb } from '../store';
import { VbApp, VbErrorToast } from './VbApp';
import { VbConnect } from './VbConnect';

export default function VbRoot({ onFamily }: { onFamily: (f: Family) => void }) {
  const link = useVb((s) => s.link);
  if (link === 'connected') return <VbApp />;
  return <><ConnectFrame family="vb" onFamily={onFamily} busy={link === 'connecting'}><VbConnect /></ConnectFrame><VbErrorToast /></>;
}
