// The Tektronix Generator page's arbitrary waveform (arb.ts, io/arb.ts), with the function Arbitrary: the shared editor
// (views/ArbEditor.tsx) over the scope's edit memory, and its four slots.
import { useEffect, useState } from 'react';
import { useShallow } from 'zustand/react/shallow';
import { fmtHz } from '../../format';
import { t } from '../../i18n';
import { Btn, Panel, Row } from '../../ui';
import { ArbEditor, type ArbDev } from '../../views/ArbEditor';
import { traceWave } from '../../wave';
import { afgMatch, ARB_MAX, ARB_RATE, ARB_STEP } from '../arb';
import * as tek from '../io';
import { viewWindow } from '../model';
import { useTek } from '../store';

export function TekArbEditor() {
  const a = useTek((s) => s.arb), freq = useTek((s) => s.afg.freq);
  // The scope's own waveform first: opening the page replaces nothing.
  useEffect(() => { if (!useTek.getState().arb.loaded) void tek.loadArb(); }, []);
  const dev: ArbDev = {
    get: () => useTek.getState().arb, set: tek.setArb, max: ARB_MAX, maxRate: ARB_RATE, step: ARB_STEP, file: 'tektronix',
    // Each channel's last capture, the references.
    traces: () => [
      ...tek.scopeData.traces.map(({ ch, frame }) => ({ id: `c${ch}`, label: `CH${ch + 1}`, frame })),
      ...tek.scopeData.refs.flatMap((frame, i) => (frame ? [{ id: `r${i}`, label: `R${i + 1}`, frame }] : [])),
    ],
    ofTrace: (f, n) => { const s = useTek.getState(); return traceWave(f, viewWindow(s.scope, tek.scopeData.record), n, afgMatch(s.afg.load)); },
    onUpload: () => void tek.uploadArb(), onRead: () => void tek.loadArb(),
    hint: (n, f = freq) => (n * f > ARB_RATE ? t('Above {f} the generator leaves points out: it plays {rate} a second.', { f: fmtHz(ARB_RATE / n), rate: fmtHz(ARB_RATE).replace('Hz', 'S') }) : null),
    words: {
      pattern: t('The panel\'s UART decoder reads UART, and SBUS as 100000 baud with even parity, idle low. IR is for another instrument.'),
      on: t('on the scope'), read: t('Read the scope\'s waveform again, after a change made there'),
      upload: t('Upload replaces the waveform in the scope\'s edit memory, which it keeps when switched off. If the output is on, it plays at once.'),
    },
  };
  return <ArbEditor a={a} dev={dev} />;
}

export function ArbSlots() {
  const { slots, busy, pending } = useTek(useShallow((s) => ({ slots: s.arb.slots, busy: s.arb.busy, pending: !!s.arb.pending })));
  const [name, setName] = useState(''), [sure, setSure] = useState<number | null>(null);
  const save = (k: number, taken: boolean) => {
    if (taken && sure !== k) return setSure(k);
    setSure(null);
    void tek.saveSlot(k, name.trim() || `Arb ${k}`);
  };
  return (
    <Panel title={t('Slots on the scope')}>
      <div className="space-y-2">
        <Row label={t('Name to save as')}>
          <input aria-label={t('Name to save as')} value={name} maxLength={24} placeholder="Arb" onChange={(e) => setName(e.target.value)} className="w-32 rounded border border-border bg-canvas px-2 py-1 text-xs" />
        </Row>
        {(slots ?? []).map((s, i) => {
          const k = i + 1, taken = !!s.saved;
          return (
            <div key={k} className="flex items-center gap-1.5 text-xs">
              <span className="min-w-0 flex-1 truncate" title={s.saved}>{k}. {taken ? s.label || t('Unnamed') : <span className="text-muted">{t('Empty')}</span>}</span>
              <Btn disabled={!taken || busy} onClick={() => void tek.recallSlot(k)} title={t('Into the edit memory, and play it')}>{t('Recall')}</Btn>
              <Btn disabled={busy || pending} tone={sure === k ? 'danger' : 'neutral'} onClick={() => save(k, taken)}>{sure === k ? t('Replace?') : t('Save')}</Btn>
            </div>
          );
        })}
        <p className="text-[11px] text-muted">{pending ? t('Upload the waveform first: a slot takes what is in the edit memory.') : t('A slot takes what is in the edit memory. The scope keeps it when switched off.')}</p>
      </div>
    </Panel>
  );
}
