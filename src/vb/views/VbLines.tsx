// The logic lines' readouts of the VirtualBench's capture (../../views/LineTable.tsx), and the lines' sample rate.
import { useEffect, useState } from 'react';
import { fmtHz, fmtTime } from '../../format';
import { t } from '../../i18n';
import { measureLines } from '../../lineMeas';
import { Row, Select } from '../../ui';
import { LineTable } from '../../views/LineTable';
import { deepOf, scopeData } from '../io';
import { digLabel, DIVS_X, LOGIC_RATES, logicPeriod, LOGIC_MAX } from '../model';
import { useVb } from '../store';

// Draws again with each capture shown, which lives in io: while running, a few times a second are enough to read.
const LOOK_MS = 300;
export function useCaptureLook() {
  const run = useVb((s) => s.run), [, look] = useState(0);
  useVb((s) => (s.run ? -1 : s.frameSeq));
  useEffect(() => {
    if (!run) return;
    const id = setInterval(() => look((n) => n + 1), LOOK_MS);
    return () => clearInterval(id);
  }, [run]);
}

export function VbLineRows() {
  return useVb((s) => s.scope.dig.on.some(Boolean)) ? <Rows /> : null;
}
function Rows() {
  const on = useVb((s) => s.scope.dig.on), lg = scopeData.logic;
  useCaptureLook();
  return <LineTable rows={lg ? measureLines(lg).filter((m) => on[m.line]) : []} label={digLabel} />;
}

export const rateText = (r: number) => fmtHz(r, true).replace('Hz', 'S/s');

export function LogicRate() {
  const rate = useVb((s) => s.scope.dig.rate), acq = useVb((s) => s.scope.tdiv * DIVS_X), auto = useVb((s) => logicPeriod(null, null, s.timing?.rate, acq));
  const rates = rate === null || LOGIC_RATES.includes(rate) ? LOGIC_RATES : [...LOGIC_RATES, rate].sort((a, b) => b - a); // another program's
  const set = (v: number) => { const s = useVb.getState(); s.patch('scope', { dig: { ...s.scope.dig, rate: v || null } }); };
  return (
    <>
      <Row label={t('Sample rate')}>
        <Select label={t('Logic sample rate')} value={rate ?? 0} onChange={set}
          options={[{ id: 0, label: rate === null && auto ? t('Automatic ({rate})', { rate: rateText(1 / auto) }) : t('Automatic') }, ...rates.map((r) => ({ id: r, label: rateText(r) }))]} />
      </Row>
      {rate !== null && <RateNotes rate={rate} acq={acq} />}
    </>
  );
}

function RateNotes({ rate, acq }: { rate: number; acq: number }) {
  const deep = useVb((s) => deepOf(s) && s.scope.dig.on.some(Boolean));
  useCaptureLook();
  const dt = scopeData.logic?.dt ?? 0;
  return (
    <p className="text-xs text-muted">
      {t('A pulse shorter than {t} can be missed. Lines that change often take longer to read at a fast rate.', { t: fmtTime(1 / rate) })}
      {deep && dt > 1.5 / rate && ` ${t('While zoomed the screen shows the lines every {t}: use a shorter time/div for shorter pulses, or turn Zoom off to see them all.', { t: fmtTime(dt) })}`}
      {!deep && rate * acq > LOGIC_MAX && ` ${t('At this rate the lines cover only the middle {t} of the screen.', { t: fmtTime(LOGIC_MAX / rate) })}`}
    </p>
  );
}
