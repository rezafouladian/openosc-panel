// The Decode fold's frame (VirtualBench, Tektronix, SDS): the buses' summary, the slot picked and its protocol; the bus's own
// settings under it.
import { t } from '../i18n';
import { Row, Seg } from '../ui';
import { asBusName, BUS_NAME_MAX } from '../names';
import { NameField } from './NameField';
import { Fold } from './ScopeCapture';

// A slot as a button's choice: a long name (the VirtualBench's are typed) cut to its start, whole in the title.
export const slotOption = (id: number, name: string) => ({ id, label: <span className="block max-w-12 truncate">{name}</span>, title: name });

// tags: each slot's name while it decodes ("SPI 1"), null when off; naming: the names typed, where they can be.
export function BusFold({ tags, naming, slot, setSlot, protocol, open, onToggle, children }: {
  tags: (string | null)[]; naming?: { names: string[]; set: (names: string[]) => void }; slot: number; setSlot: (i: number) => void; protocol: React.ReactNode; open: boolean; onToggle: () => void; children: React.ReactNode;
}) {
  return (
    <Fold title={t('Decode')} summary={tags.filter(Boolean).join(' · ') || t('off')} {...{ open, onToggle }}>
      <div className="space-y-3">
        <Row label={t('Bus')}><Seg size="xs" value={slot} onChange={setSlot} options={tags.map((tag, id) => slotOption(id, tag ?? String(id + 1)))} /></Row>
        <Row label={t('Protocol')}>{protocol}</Row>
        {naming && tags[slot] && <Row label={t('Name')}><NameField key={slot} label={t('Bus name')} value={naming.names[slot]} max={BUS_NAME_MAX} clean={asBusName}
          onCommit={(name) => naming.set(naming.names.map((x, i) => (i === slot ? name : x)))} /></Row>}
        {children}
      </div>
    </Fold>
  );
}
