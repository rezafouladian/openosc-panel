// The VirtualBench function generator: shape, a large typed frequency, amplitude / offset / duty, and the output, laid
// out as the ZOYI generator view (views/Generator.tsx). The device clamps what it cannot do (io/core.ts configure).
import { clsx } from 'clsx';
import { Power } from 'lucide-react';
import { useState } from 'react';
import { fmtHz, fmtVolt, parseSI } from '../../format';
import { t } from '../../i18n';
import { Btn, Panel, Refusal, Seg, SIDE, SPLIT } from '../../ui';
import { VB_SHAPES, type VbShape } from '../model';
import { FreqDial, WavePreview } from '../../views/GenParts';
import { NumField } from '../../views/NumField';
import { useVb, type VbState } from '../store';

type Gen = VbState['gen'];
const setGen = (p: Partial<Gen>) => useVb.getState().patch('gen', p);

// Datasheet limits (VB-8012 / 8034 / 8054): the device's own clamp has the last word.
const MAX_HZ: Record<VbShape, number> = { Sine: 20e6, Square: 5e6, Triangle: 5e6, DC: 0 };
const AMP = [0, 24], OFFSET = [-12, 12], DUTY = [10, 90];
export const SHAPE_LABEL: Record<VbShape, string> = { Sine: 'Sine', Square: 'Square', Triangle: 'Triangle', DC: 'DC' };

export function VbGen() {
  const g = useVb((s) => s.gen);
  const [note, setNote] = useState<string | null>(null);
  return (
    <div className={SPLIT}>
      <div className="min-w-0 space-y-4">
        <Panel title={t('Waveform')} right={<OutputButton on={g.out} />}>
          <Seg value={g.shape} onChange={(shape) => setGen(shape === 'DC' ? { shape } : { shape, freq: Math.min(g.freq, MAX_HZ[shape]) })}
            options={VB_SHAPES.map((s) => ({ id: s, label: t(SHAPE_LABEL[s]) }))} />
          {g.shape === 'DC' ? <DcLevel g={g} /> : <Frequency g={g} setNote={setNote} />}
          <Refusal text={note} className="text-center text-xs" />
          <Preview g={g} />
        </Panel>
      </div>
      <aside className={`space-y-4 ${SIDE}`}>
        <Levels g={g} setNote={setNote} />
        <Panel title={t('Output')}>
          <p className="text-xs text-muted">{t('The generator output (FGEN BNC) drives 50 Ω. Amplitudes are peak to peak into a high impedance load; a 50 Ω load halves them.')}</p>
        </Panel>
      </aside>
    </div>
  );
}

function OutputButton({ on }: { on: boolean }) {
  return (
    <Btn tone={on ? 'success' : 'neutral'} active={on} onClick={() => setGen({ out: !on })} title={t('Turn the generator output on or off')}>
      <Power size={13} /> {on ? t('Output on') : t('Output off')}
    </Btn>
  );
}

function Frequency({ g, setNote }: { g: Gen; setNote: (n: string | null) => void }) {
  const max = MAX_HZ[g.shape];
  const commit = (text: string) => {
    const f = parseSI(text, 'Hz');
    if (f === null || f <= 0) return setNote(t('"{text}" is not a frequency: try 1k, 2.5 MHz or 500 mHz.', { text: text.trim() }));
    setNote(f > max ? t('{shape} is limited to {max}.', { shape: t(SHAPE_LABEL[g.shape]), max: fmtHz(max) }) : null);
    setGen({ freq: Math.min(f, max) });
  };
  return <FreqDial value={g.freq} on={g.out} lo={1e-3} max={max} onCommit={commit} onSet={(freq) => setGen({ freq })} />;
}

function DcLevel({ g }: { g: Gen }) {
  return (
    <div className="py-6 text-center">
      <div className={clsx('font-mono text-[length:clamp(2.5rem,7vw,5.5rem)] leading-none font-bold tabular-nums', g.out ? 'text-success' : 'text-accent')}>{fmtVolt(g.offset)}</div>
      <p className="mt-2 text-xs text-muted">{t('DC: the output holds the offset.')}</p>
    </div>
  );
}

function Levels({ g, setNote }: { g: Gen; setNote: (n: string | null) => void }) {
  const vpp = (v: number) => `${fmtVolt(v)}pp`;
  return (
    <Panel title={t('Levels')}>
      <div className="space-y-2">
        {g.shape !== 'DC' && <NumField label={t('Amplitude')} value={g.amp} unit="Vpp" lo={AMP[0]} hi={AMP[1]} fmt={vpp} onSet={(amp) => setGen({ amp })} setNote={setNote} />}
        <NumField label={t('Offset')} value={g.offset} unit="V" lo={OFFSET[0]} hi={OFFSET[1]} fmt={fmtVolt} onSet={(offset) => setGen({ offset })} setNote={setNote} />
        {g.shape === 'Square' && <NumField label={t('Duty cycle')} value={g.duty} unit="%" lo={DUTY[0]} hi={DUTY[1]} fmt={(v) => `${+v.toFixed(2)} %`} onSet={(duty) => setGen({ duty })} setNote={setNote} />}
      </div>
    </Panel>
  );
}

// Two periods of the waveform, scaled to its peak.
function Preview({ g }: { g: Gen }) {
  const at = (ph: number) => {
    const a = g.amp / 2;
    if (g.shape === 'DC') return g.offset;
    if (g.shape === 'Square') return g.offset + (ph < g.duty / 100 ? a : -a);
    if (g.shape === 'Triangle') return g.offset + a * (ph < 0.5 ? 4 * ph - 1 : 3 - 4 * ph);
    return g.offset + a * Math.sin(2 * Math.PI * ph);
  };
  return <WavePreview at={at} peak={Math.max(Math.abs(g.offset) + (g.shape === 'DC' ? 0 : g.amp / 2), 0.01) * 1.1} on={g.out} />;
}
