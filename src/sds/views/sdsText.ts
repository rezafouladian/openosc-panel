// The SDS scope's trigger and acquisition as text: on the plot, on the folds and in the PNG. Pure.
import type { Unit } from '../../device';
import { fmtTime, fmtVolt } from '../../format';
import { t } from '../../i18n';
import type { SdsAcqMode, SdsScope } from '../model';
import { hasLevel, hasLower, LINE_SRC, type SdsTrig, type SdsTrigType } from '../trig';

export const ACQ_LABEL: Record<SdsAcqMode, string> = { SAMPLING: 'Sample', PEAK_DETECT: 'Peak detect', AVERAGE: 'Average', HIGH_RES: 'High resolution' };
export const acqText = ({ acq, navg }: SdsScope) => (acq ? `${t(ACQ_LABEL[acq])}${acq === 'AVERAGE' ? ` ${navg}` : ''}` : '');

const SLOPE = { POS: '↑', NEG: '↓', WINDOW: '↕' } as const;
const limitText = ({ limit, t: a, t2 }: SdsTrig) => (limit === '2' ? `${fmtTime(a)}…${fmtTime(t2)}` : limit === '1' ? `<${fmtTime(a)} >${fmtTime(t2)}` : `${limit === 'S' ? '<' : '>'} ${fmtTime(a)}`);
const low = (tr: SdsTrig) => tr.slope === 'NEG';
// What each type looks for, between the source and its level.
const LOOKS: Record<SdsTrigType, (tr: SdsTrig) => string> = {
  edge: (tr) => SLOPE[tr.slope],
  slew: (tr) => `${SLOPE[tr.slope]} ${t('in')} ${limitText(tr)}`,
  glit: (tr) => `${t(low(tr) ? 'low pulse' : 'high pulse')} ${limitText(tr)}`,
  intv: (tr) => `${SLOPE[tr.slope]}${SLOPE[tr.slope]} ${limitText(tr)}`,
  runt: (tr) => `${t(low(tr) ? 'low runt' : 'high runt')} ${limitText(tr)}`,
  drop: (tr) => `${t('no edge')} ${SLOPE[tr.slope]} ${fmtTime(tr.t)}`,
  tv: (tr) => `${t('video')} ${tr.std === 'CUST' ? t('Custom') : tr.std}${tr.line ? ` ${t('line {n}', { n: tr.line })}` : ''}`,
};
// units: what the channels read, V or A.
export function triggerText(tr: SdsTrig, units: readonly Unit[]) {
  if (tr.type === 'other') return tr.name.toLowerCase() || t('other type');
  const hold = tr.type === 'edge' && tr.holdoff ? ` · ${t('holdoff {time}', { time: fmtTime(tr.holdoff) })}` : '';
  if (tr.src < 0) return (tr.src === LINE_SRC ? t('AC line') : t('other source')) + hold;
  const unit = units[tr.src], level = hasLower(tr.type) ? ` ${fmtVolt(tr.lower, unit)} / ${fmtVolt(tr.level, unit)}` : ` ${fmtVolt(tr.level, unit)}`;
  return `CH${tr.src + 1} ${LOOKS[tr.type](tr)}${hasLevel(tr) ? `${level} ${tr.coupling}` : ''}${hold}`;
}
