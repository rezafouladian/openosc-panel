// The measured voltage or current of both channels over time (io's recording).
import { useMemo } from 'react';
import { t } from '../../i18n';
import { SupplyTrend } from '../../views/SupplyTrend';
import { trend } from '../io';
import { useSpd } from '../store';
import { useFormat } from './useFormat';

const LABELS = ['CH1', 'CH2'], LEAST = { v: 0.2, i: 0.05 };

export function SpdTrend() {
  const { volt, amp, dp } = useFormat(), fmt = useMemo(() => ({ v: volt, i: amp }), [dp]);
  return <SupplyTrend rec={trend} count={useSpd((s) => s.count)} file="spd" labels={LABELS} fmt={fmt} least={LEAST} empty={t('Recorded while CH1 or CH2 is on')} />;
}
