// The header's More menu of the panels beside the ZOYI's: Device info, picture-in-picture, a panel's own items, Disconnect.
import { Check, Info, LogOut, MoreVertical, PictureInPicture2, X } from 'lucide-react';
import { useLayoutEffect, useState, type ReactNode } from 'react';
import { t } from '../i18n';
import { useDev } from '../store';
import { Btn, Menu, MenuItem, Modal } from '../ui';
import { otherPanel, pipOffered, togglePip } from './pip';

// What Device info lists, in order; a row without a value is left out.
export type InfoRow = [label: string, value: string | number | null | undefined];

// `details`: a panel's own part of Device info, under the rows, mounted while it is open. `onError`: shows a message in the panel.
export function MoreMenu({ id, rows, details, onDisconnect, onError, children }: { id: string; rows: InfoRow[]; details?: ReactNode; onDisconnect: () => void; onError: (text: string) => void; children?: ReactNode }) {
  useLayoutEffect(otherPanel, []); // the menu is there while the panel is connected
  const [about, setAbout] = useState(false);
  return (
    <>
      <Menu id={id} trigger={<MoreVertical size={14} />} title={t('More')} className="w-60 text-sm">
        <MenuItem onClick={() => setAbout(true)}><Info size={14} /> {t('Device info')}</MenuItem>
        {pipOffered() && <PipItem onError={onError} />}
        {children}
        <MenuItem danger onClick={onDisconnect}><LogOut size={14} /> {t('Disconnect')}</MenuItem>
      </Menu>
      {about && <DeviceInfo rows={rows} onClose={() => setAbout(false)}>{details}</DeviceInfo>}
    </>
  );
}

function PipItem({ onError }: { onError: (text: string) => void }) {
  const on = useDev((s) => s.pip);
  return (
    <MenuItem pressed={on} onClick={() => void togglePip(onError)}>
      <PictureInPicture2 size={14} /> <span className="flex-1">{t('Picture-in-picture')}</span>{on && <Check size={14} className="text-accent" />}
    </MenuItem>
  );
}

function DeviceInfo({ rows, onClose, children }: { rows: InfoRow[]; onClose: () => void; children?: ReactNode }) {
  return (
    <Modal onClose={onClose} labelledBy="device-info-title" className="w-md border-border p-5">
      <div className="mb-3 flex items-center justify-between">
        <h2 id="device-info-title" className="text-sm font-semibold">{t('Device info')}</h2>
        <button aria-label={t('Close')} onClick={onClose} className="text-muted hover:text-fg"><X size={16} /></button>
      </div>
      <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-1.5 text-sm">
        {rows.map(([k, v]) => !!v && <div key={k} className="contents"><dt className="text-muted">{k}</dt><dd className="min-w-0 font-mono wrap-anywhere">{v}</dd></div>)}
      </dl>
      {children}
      <div className="mt-4 flex justify-end"><Btn onClick={onClose}>{t('Close')}</Btn></div>
    </Modal>
  );
}
