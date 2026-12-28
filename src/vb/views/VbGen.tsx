// The VirtualBench function generator: shape (an arbitrary waveform's editor under it), a large typed frequency,
// amplitude / offset / duty, the output filter, and the output, laid out as the ZOYI generator view (views/Generator.tsx). The device clamps what it cannot do (io/core.ts configure).
import { clsx } from 'clsx';
import { Power } from 'lucide-react';
import { useState } from 'react';
import { clamp, fmtHz, fmtVolt, parseSI } from '../../format';
import { t } from '../../i18n';
import { Btn, Panel, Refusal, Seg, SIDE, SPLIT, Toggle } from '../../ui';
import { ArbEditor, type ArbDev } from '../../views/ArbEditor';
import { traceWave } from '../../wave';
import { arbFit, ARB_MAX, arbMinHz } from '../arb';
import * as vb from '../io';
import { arbMaxRate, genFilter, genLevels, genMaxHz, GEN_PEAK, VB_SHAPES, type VbShape } from '../model';
import { FreqDial, WavePreview } from '../../views/GenParts';
import { NumField } from '../../views/NumField';
import { useVb, type VbState } from '../store';
import { viewWindow } from './vbCanvas';

type Gen = VbState['gen'];
const setGen = (p: Partial<Gen>) => useVb.getState().patch('gen', p);

// NI's specifications: the device's own clamp has the last word.
const model = () => useVb.getState().info?.model;
const maxHz = (shape: VbShape, points?: number) => genMaxHz(model(), shape, points);
const DUTY = [10, 90];
export const SHAPE_LABEL: Record<VbShape, string> = { Sine: 'Sine', Square: 'Square', Triangle: 'Triangle', DC: 'DC', Arbitrary: 'Arbitrary' };
const SHAPES: VbShape[] = [...VB_SHAPES, 'Arbitrary'];
const choose = (shape: VbShape) => {
  const g = useVb.getState().gen;
  if (shape === 'Arbitrary') vb.playArb();
  else setGen({ shape, ...genLevels(shape, g.amp, g.offset), ...(shape === 'DC' ? {} : { freq: Math.min(g.freq, maxHz(shape)) }) });
};

export function VbGen() {
  const g = useVb((s) => s.gen);
  const [note, setNote] = useState<string | null>(null);
  return (
    <div className={SPLIT}>
      <div className="min-w-0 space-y-4">
        <Panel title={t('Waveform')} right={<OutputButton on={g.out} />}>
          <Seg value={g.shape} onChange={choose}
            options={SHAPES.map((s) => ({ id: s, label: t(SHAPE_LABEL[s]) }))} />
          {g.shape === 'DC' ? <DcLevel g={g} /> : <Frequency g={g} setNote={setNote} />}
          <Refusal text={note} className="text-center text-xs" />
          <Preview g={g} />
        </Panel>
        {g.shape === 'Arbitrary' && <VbArb />}
      </div>
      <aside className={`space-y-4 ${SIDE}`}>
        <Levels g={g} setNote={setNote} />
        <Panel title={t('Output')}>
          <Toggle label={t('Low-pass filter, {f}', { f: fmtHz(genFilter(model()), true) })} on={g.filter} onChange={(filter) => setGen({ filter })} />
          <p className="mt-2 text-xs text-muted">{t('The filter smooths a sine or an arbitrary waveform\'s steps, and slows a square\'s edges.')}</p>
          <p className="mt-2 text-xs text-muted">{t('The generator output (FGEN BNC) drives 50 Ω. Amplitudes are peak to peak into a high impedance load; a 50 Ω load halves them.')}</p>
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
  const arb = g.shape === 'Arbitrary', max = maxHz(g.shape, g.points), lo = arb ? arbMinHz(g.points) : 1e-3;
  const commit = (text: string) => {
    const f = parseSI(text, 'Hz');
    if (f === null || f <= 0) return setNote(t('"{text}" is not a frequency: try 1k, 2.5 MHz or 500 mHz.', { text: text.trim() }));
    if (f > max) setNote(arb ? t('{n} points are limited to {max}: fewer points go faster.', { n: g.points, max: fmtHz(max) }) : t('{shape} is limited to {max}.', { shape: t(SHAPE_LABEL[g.shape]), max: fmtHz(max) }));
    else setNote(arb && f < lo ? t('{n} points start at {lo}: more points go slower.', { n: g.points, lo: fmtHz(lo) }) : null);
    setGen({ freq: clamp(f, arb ? lo : 0, max) });
  };
  return <FreqDial value={g.freq} on={g.out} lo={lo} max={max} onCommit={commit} onSet={(freq) => setGen({ freq })} />;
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
  // Each up to what the other leaves of ±12 V.
  const ampMax = 2 * (GEN_PEAK - Math.abs(g.offset)), offMax = g.shape === 'DC' ? GEN_PEAK : GEN_PEAK - g.amp / 2;
  return (
    <Panel title={t('Levels')}>
      <div className="space-y-2">
        {g.shape !== 'DC' && <NumField label={t('Amplitude')} value={g.amp} unit="Vpp" lo={0} hi={ampMax} fmt={vpp} onSet={(amp) => setGen({ amp })} setNote={setNote} />}
        <NumField label={t('Offset')} value={g.offset} unit="V" lo={0 - offMax} hi={offMax} fmt={fmtVolt} onSet={(offset) => setGen({ offset })} setNote={setNote} />
        {g.shape === 'Square' && <NumField label={t('Duty cycle')} value={g.duty} unit="%" lo={DUTY[0]} hi={DUTY[1]} fmt={(v) => `${+v.toFixed(2)} %`} onSet={(duty) => setGen({ duty })} setNote={setNote} />}
      </div>
    </Panel>
  );
}

// Two periods of the waveform, scaled to its peak.
function Preview({ g }: { g: Gen }) {
  const wave = useVb((s) => s.arb.loaded);
  const at = (ph: number) => {
    const a = g.amp / 2;
    if (g.shape === 'DC') return g.offset;
    if (g.shape === 'Arbitrary') return g.offset + a * (wave?.[Math.floor(ph * wave.length)] ?? 0);
    if (g.shape === 'Square') return g.offset + (ph < g.duty / 100 ? a : -a);
    if (g.shape === 'Triangle') return g.offset + a * (ph < 0.5 ? 4 * ph - 1 : 3 - 4 * ph);
    return g.offset + a * Math.sin(2 * Math.PI * ph);
  };
  return <WavePreview at={at} peak={Math.max(Math.abs(g.offset) + (g.shape === 'DC' ? 0 : g.amp / 2), 0.01) * 1.1} on={g.out} />;
}

// The arbitrary waveform's editor (../arb.ts, io/gen.ts).
function VbArb() {
  const a = useVb((s) => s.arb), freq = useVb((s) => s.gen.freq);
  const dev: ArbDev = {
    get: () => useVb.getState().arb, set: vb.setArb, max: ARB_MAX, maxRate: arbMaxRate(model()), step: 0, file: 'virtualbench',
    traces: () => [
      ...vb.scopeData.traces.map(({ ch, frame }) => ({ id: `c${ch}`, label: `CH${ch + 1}`, frame })),
      ...vb.scopeData.refs.flatMap((r, i) => (r ? [{ id: `r${i}`, label: `R${i + 1}`, frame: r }] : [])),
    ],
    ofTrace: (f, n) => { const s = useVb.getState(); return traceWave(f, viewWindow(s.scope, s.zoom), n, arbFit(n, model())); },
    onUpload: vb.uploadArb,
    hint: (n, f = freq) => (f > maxHz('Arbitrary', n) * (1 + 1e-9) ? t('{n} points play at {f} at most ({rate}): the frequency goes down to it.', { n, f: fmtHz(maxHz('Arbitrary', n)), rate: fmtHz(arbMaxRate(model()), true).replace('Hz', 'S/s') }) : null),
    words: {
      pattern: t('The VirtualBench decodes none of these: they are for another instrument, or a circuit.'),
      on: t('on the VirtualBench'),
      upload: t('Upload replaces the waveform on the VirtualBench. If the output is on, it plays at once. A standard shape clears it there; the panel sends it again when you choose Arbitrary.'),
    },
  };
  return <ArbEditor a={a} dev={dev} />;
}
