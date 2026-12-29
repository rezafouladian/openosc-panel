// A scope page's saved setups (VirtualBench, Tektronix: setups.ts), in the toolbar: save the settings now under a name, load, export
// or delete one.
import { Bookmark, Download, FolderOpen, Trash2 } from 'lucide-react';
import { useRef, useState } from 'react';
import { t } from '../i18n';
import { asSetupName, type Setup, type SetupList } from '../setups';
import { Btn, Menu, MenuItem, Refusal } from '../ui';
import { ItemText } from './exports';
import { menuTrigger } from './ScopeRun';

type Saved = Setup<unknown, unknown>;

// note: what a setup holds, and what it leaves alone.
export function SetupsMenu<X extends Saved>({ id, setups, note: holds }: { id: string; setups: SetupList<X>; note: string }) {
  const close = () => document.getElementById(id)?.hidePopover();
  const [list, setList] = useState(setups.saved), [note, setNote] = useState<string | null>(null), [asking, setAsking] = useState<string | null>(null);
  const file = useRef<HTMLInputElement>(null);
  const done = (kept: boolean) => { setList(setups.saved()); setAsking(null); setNote(kept ? null : t('This browser did not keep it: its storage is full or turned off.')); };
  const load = (x: X) => { setAsking(null); setNote(null); setups.load(x); };
  const open = async (f: File) => {
    const got = setups.fromFile(await f.text());
    if (!got) return setNote(t('Not a setup file from this panel.'));
    done(got.kept);
    setups.load(got.setup);
  };
  return (
    <Menu id={id} title={t('Save the scope settings and names under a name, and load them again')} className="w-80 text-xs" trigger={menuTrigger(<Bookmark size={13} />, t('Setups'))}>
      <SaveAs taken={list.map((x) => x.name)} onSave={(name) => done(setups.save(name))} />
      <Refusal text={note} className="px-2 py-1 text-xs" />
      <div className="max-h-72 overflow-y-auto">
        {list.map((x) => (
          <SetupRow key={x.name} x={x} asking={asking === x.name} onLoad={() => { load(x); close(); }} onAsk={() => setAsking(x.name)} onDrop={() => done(setups.drop(x.name))} onFile={() => setups.toFile(x)} />
        ))}
        {!list.length && <p className="px-2 py-1.5 text-muted">{t('No setups saved yet.')}</p>}
      </div>
      <div className="mt-1 border-t border-border pt-1">
        <MenuItem keepOpen onClick={() => file.current?.click()}><ItemText Icon={FolderOpen} label={t('Open a setup file…')} hint={t('Adds it to the list and loads it')} /></MenuItem>
        <p className="px-2 py-1 text-[11px] text-muted">{holds}</p>
      </div>
      <input ref={file} type="file" accept=".json,application/json" hidden onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) void open(f); }} />
    </Menu>
  );
}

function SaveAs({ taken, onSave }: { taken: string[]; onSave: (name: string) => void }) {
  const [text, setText] = useState(''), name = asSetupName(text);
  return (
    <form className="flex items-center gap-2 p-1" onSubmit={(e) => { e.preventDefault(); if (name) { onSave(name); setText(''); } }}>
      <input value={text} onChange={(e) => setText(e.target.value)} maxLength={40} aria-label={t('Setup name')} placeholder={t('Name for the settings now')}
        className="min-w-0 flex-1 rounded-md border border-border bg-canvas px-2 py-1 text-fg outline-none focus:border-accent" />
      <Btn disabled={!name} title={taken.includes(name) ? t('Replaces the setup of this name') : undefined}>{taken.includes(name) ? t('Replace') : t('Save')}</Btn>
    </form>
  );
}

const ICON = 'rounded p-1 text-muted hover:bg-surface hover:text-fg';
function SetupRow({ x, asking, onLoad, onAsk, onDrop, onFile }: { x: Saved; asking: boolean; onLoad: () => void; onAsk: () => void; onDrop: () => void; onFile: () => void }) {
  return (
    <div className="flex items-center gap-1 rounded pr-1 hover:bg-surface">
      <button onClick={onLoad} title={t('Load {name}', { name: x.name })} className="min-w-0 flex-1 px-2 py-1.5 text-left">
        <span className="block truncate">{x.name}</span>
        <span className="block text-[11px] text-muted">{new Date(x.at).toLocaleString()}</span>
      </button>
      {asking ? <Btn tone="danger" onClick={onDrop}>{t('Delete')}</Btn> : <>
        <button onClick={onFile} aria-label={t('Save {name} as a file', { name: x.name })} title={t('Save as a file')} className={ICON}><Download size={13} /></button>
        <button onClick={onAsk} aria-label={t('Delete {name}', { name: x.name })} title={t('Delete')} className={ICON}><Trash2 size={13} /></button>
      </>}
    </div>
  );
}
