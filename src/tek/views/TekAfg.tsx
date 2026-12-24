// The Tektronix AFG (option AFG, MDO3000) and AUX OUT: the function, a large typed frequency, levels into the load
// chosen, the function's own setting (duty, pulse width, symmetry), added noise, the output, and what AUX OUT carries.
// Laid out as the VirtualBench generator (src/vb/views/VbGen.tsx). The scope clamps what it cannot do; the panel
// reads its settings back (io/index.ts).
import { clsx } from 'clsx';
import { Power } from 'lucide-react';
import { useState } from 'react';
import { clamp, fmtHz, fmtTime, fmtVolt, parseSI } from '../../format';
import { N_, t } from '../../i18n';
import { Btn, Panel, Refusal, Row, Select, Seg, SIDE, SPLIT } from '../../ui';
import { FreqDial, WavePreview } from '../../views/GenParts';
import { NumField } from '../../views/NumField';
import { AFG_FUNCS, AFG_MIN_HZ, afgFn, afgLimits, type TekAfg, type TekAfgFn, type TekAux } from '../model';
import { useTek } from '../store';
import { ArbSlots, TekArbEditor } from './TekArb';

const setAfg = (p: Partial<TekAfg>) => useTek.getState().patch('afg', p);

export const AFG_LABEL: Record<TekAfgFn, string> = {
  SINE: N_('Sine'), SQUARE: N_('Square'), PULSE: N_('Pulse'), RAMP: N_('Ramp'), NOISE: N_('Noise'), DC: N_('DC'), SINC: N_('Sin(x)/x'),
  GAUSSIAN: N_('Gaussian'), LORENTZ: N_('Lorentz'), ERISE: N_('Exponential rise'), EDECAY: N_('Exponential decay'),
  HAVERSINE: N_('Haversine'), CARDIAC: N_('Cardiac'), ARBITRARY: N_('Arbitrary'),
};
const AUX: { id: TekAux; label: string; title: string }[] = [
  { id: 'ATRIGGER', label: N_('A trigger'), title: N_('A pulse at each trigger of the scope') },
  { id: 'AFG', label: N_('AFG sync'), title: N_('A square at the AFG frequency') },
];

export function TekAfgView() {
  const g = useTek((s) => s.afg);
  const [note, setNote] = useState<string | null>(null);
  const fn = afgFn(g.fn);
  return (
    <div className={SPLIT}>
      <div className="min-w-0 space-y-4">
        <Panel title={t('Waveform')} right={<OutputButton on={g.out} />}>
          <Row label={t('Function')}>
            <Select label={t('AFG function')} value={g.fn} onChange={(id) => setAfg(fnChange(g, id))}
              options={AFG_FUNCS.map((f) => ({ id: f.id, label: t(AFG_LABEL[f.id]) }))} />
          </Row>
          {fn.maxHz ? <Frequency g={g} setNote={setNote} /> : <Level g={g} />}
          <Refusal text={note} className="text-center text-xs" />
          <Preview g={g} />
        </Panel>
        {g.fn === 'ARBITRARY' && <TekArbEditor />}
      </div>
      <aside className={`space-y-4 ${SIDE}`}>
        <Levels g={g} setNote={setNote} />
        {g.fn === 'ARBITRARY' && <ArbSlots />}
        <AuxOut aux={g.aux} />
        <Panel title={t('Output')}>
          <p className="text-xs text-muted">{t('The AFG OUT connector drives 50 Ω. Set the load to what it drives: with High Z the levels are what a scope input sees, and a real 50 Ω load would get half; with 50 Ω they are what that load gets.')}</p>
        </Panel>
      </aside>
    </div>
  );
}

// A new function, and a frequency it can make (the scope would clamp it too; the panel says nothing then).
const fnChange = (g: TekAfg, fn: TekAfgFn): Partial<TekAfg> => {
  const max = afgFn(fn).maxHz;
  return max ? { fn, freq: Math.min(g.freq, max) } : { fn };
};

function OutputButton({ on }: { on: boolean }) {
  return (
    <Btn tone={on ? 'success' : 'neutral'} active={on} onClick={() => setAfg({ out: !on })} title={t('Turn the AFG output on or off')}>
      <Power size={13} /> {on ? t('Output on') : t('Output off')}
    </Btn>
  );
}

function Frequency({ g, setNote }: { g: TekAfg; setNote: (n: string | null) => void }) {
  const max = afgFn(g.fn).maxHz;
  const commit = (text: string) => {
    const f = parseSI(text, 'Hz');
    if (f === null || f <= 0) return setNote(t('"{text}" is not a frequency: try 1k, 2.5 MHz or 500 mHz.', { text: text.trim() }));
    setNote(f > max || f < AFG_MIN_HZ ? t('{shape} is limited to {lo} … {max}.', { shape: t(AFG_LABEL[g.fn]), lo: fmtHz(AFG_MIN_HZ), max: fmtHz(max) }) : null);
    setAfg({ freq: clamp(f, AFG_MIN_HZ, max) });
  };
  return <FreqDial value={g.freq} on={g.out} lo={AFG_MIN_HZ} max={max} onCommit={commit} onSet={(freq) => setAfg({ freq })} />;
}

// DC holds the offset; noise has no frequency: its amplitude and offset are on the right.
function Level({ g }: { g: TekAfg }) {
  return (
    <div className="py-6 text-center">
      <div className={clsx('font-mono text-[length:clamp(2.5rem,7vw,5.5rem)] leading-none font-bold tabular-nums', g.out ? 'text-success' : 'text-accent')}>
        {g.fn === 'DC' ? fmtVolt(g.offset) : `${fmtVolt(g.amp)}pp`}
      </div>
      <p className="mt-2 text-xs text-muted">{g.fn === 'DC' ? t('DC: the output holds the offset.') : t('Noise: no frequency; its amplitude is peak to peak.')}</p>
    </div>
  );
}

function Levels({ g, setNote }: { g: TekAfg; setNote: (n: string | null) => void }) {
  const lim = afgLimits(g.load), fn = afgFn(g.fn), ampMax = g.load === 'FIFTY' ? fn.amp / 2 : fn.amp;
  const vpp = (v: number) => `${fmtVolt(v)}pp`, pct = (v: number) => `${+v.toFixed(1)} %`;
  const period = 1 / g.freq;
  return (
    <Panel title={t('Levels')}>
      <div className="space-y-2">
        <Row label={t('Load')}>
          <Seg size="xs" value={g.load} onChange={(load) => setAfg({ load })} options={[
            { id: 'HIGHZ', label: t('High Z'), title: t('Levels as a high impedance load sees them') },
            { id: 'FIFTY', label: '50 Ω', title: t('Levels as a 50 Ω load sees them (half the reach)') },
          ]} />
        </Row>
        {g.fn !== 'DC' && <NumField label={t('Amplitude')} value={g.amp} unit="Vpp" lo={lim.minAmp} hi={ampMax} fmt={vpp} onSet={(amp) => setAfg({ amp })} setNote={setNote} />}
        <NumField label={t('Offset')} value={g.offset} unit="V" lo={-lim.offset} hi={lim.offset} fmt={fmtVolt} onSet={(offset) => setAfg({ offset })} setNote={setNote} />
        {g.fn !== 'DC' && <Row label={t('High / low')}><span className="font-mono text-xs">{fmtVolt(g.offset + g.amp / 2)} / {fmtVolt(g.offset - g.amp / 2)}</span></Row>}
        {g.fn === 'SQUARE' && <NumField label={t('Duty cycle')} value={g.duty} unit="%" lo={10} hi={90} fmt={pct} onSet={(duty) => setAfg({ duty })} setNote={setNote} />}
        {g.fn === 'PULSE' && <NumField label={t('Pulse width')} value={g.width} unit="s" lo={Math.max(10e-9, 0.1 * period)} hi={0.9 * period} fmt={fmtTime} onSet={(width) => setAfg({ width })} setNote={setNote} />}
        {g.fn === 'RAMP' && <NumField label={t('Symmetry')} value={g.sym} unit="%" lo={0} hi={100} fmt={pct} onSet={(sym) => setAfg({ sym })} setNote={setNote} />}
        {g.fn !== 'DC' && (
          <Row label={t('Add noise')}>
            <Seg size="xs" value={g.noise ? 'ON' : 'OFF'} onChange={(v) => setAfg({ noise: v === 'ON' })} options={[{ id: 'OFF', label: t('Off') }, { id: 'ON', label: t('On') }]} />
          </Row>
        )}
        {g.fn !== 'DC' && g.noise && <NumField label={t('Noise')} value={g.noisePct} unit="%" lo={0} hi={100} fmt={pct} onSet={(noisePct) => setAfg({ noisePct })} setNote={setNote} />}
      </div>
    </Panel>
  );
}

// AUX OUT: the A trigger's pulse or the AFG's sync (measured on an MDO3104: model.ts TekAux).
function AuxOut({ aux }: { aux: TekAux }) {
  return (
    <Panel title={t('AUX OUT')}>
      <Seg size="xs" value={aux} onChange={(v) => setAfg({ aux: v })} options={AUX.map((x) => ({ id: x.id, label: t(x.label), title: t(x.title) }))} />
      <p className="mt-2 text-xs text-muted">
        {aux === 'AFG'
          ? t('A 0–3.3 V square at the AFG frequency, rising where each period starts, whatever the function; nothing while the AFG output is off.')
          : t('3.3 V while the scope waits for a trigger; it falls at the trigger and stays low through the acquisition.')}
      </p>
    </Panel>
  );
}

// Two periods of the waveform, scaled to its peak. Shapes the manual names but does not draw
// (cardiac) are left out; the others are sketches of the scope's. Arbitrary has its own plot (TekArb.tsx).
const SHAPES: Partial<Record<TekAfgFn, (p: number, g: TekAfg) => number>> = {
  SINE: (p) => Math.sin(2 * Math.PI * p),
  SQUARE: (p, g) => (p < g.duty / 100 ? 1 : -1),
  PULSE: (p, g) => (p < g.width * g.freq ? 1 : -1),
  RAMP: (p, g) => { const s = g.sym / 100; return s > 0 && p < s ? 2 * (p / s) - 1 : s < 1 ? 1 - 2 * ((p - s) / (1 - s)) : 1; },
  DC: () => 0,
  SINC: (p) => { const x = (p - 0.5) * 8 * Math.PI; return x === 0 ? 1 : (2 * (Math.sin(x) / x + 0.217)) / 1.217 - 1; },
  GAUSSIAN: (p) => 2 * Math.exp(-(((p - 0.5) * 6) ** 2)) - 1,
  LORENTZ: (p) => 2 / (1 + ((p - 0.5) * 20) ** 2) - 1,
  ERISE: (p) => 2 * (1 - Math.exp(-p * 6)) - 1,
  EDECAY: (p) => 2 * Math.exp(-p * 6) - 1,
  HAVERSINE: (p) => -Math.cos(2 * Math.PI * p),
  NOISE: (p) => Math.sin(p * 9137.1) * Math.cos(p * 3721.7),
};
function Preview({ g }: { g: TekAfg }) {
  const shape = SHAPES[g.fn];
  if (!shape) return null;
  const a = g.fn === 'DC' ? 0 : g.amp / 2;
  return <WavePreview at={(p) => g.offset + a * shape(p, g)} peak={Math.max(Math.abs(g.offset) + a, 0.01) * 1.1} on={g.out} />;
}
