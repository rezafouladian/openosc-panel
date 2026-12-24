// The VirtualBench's own part of Device info: calibration per instrument, the temperatures inside (live while it is
// open), the fan and the setups saved on the device.
import { clsx } from 'clsx';
import { useEffect, useState, type ReactNode } from 'react';
import { N_, t } from '../../i18n';
import { calDue, offCal, type Sensor, type VbCal, type VbDetails, type VbHealth } from '../info';
import * as vb from '../io';

const EVERY_MS = 2000;
const INST: Record<VbCal['inst'], string> = { MSO: N_('Oscilloscope'), DMM: N_('Multimeter'), FGEN: N_('Generator'), PS: N_('Power supply') };
const SENSOR: Record<Sensor, string> = {
  ZynqCore: N_('Processor'), KintexCore: 'FPGA', Scope: N_('Oscilloscope'), DMM: N_('Multimeter'), FGEN: N_('Generator'), VPSNonIsolated: N_('Power supply'),
};
const degrees = (c: number) => (Number.isFinite(c) ? `${c.toFixed(1)} °C` : '—');
const signed = (d: number) => `${d < 0 ? '−' : '+'}${Math.abs(d).toFixed(1)}`;
const day = (d: Date) => d.toLocaleDateString([], { dateStyle: 'medium' });

export function VbInfo() {
  const [details, setDetails] = useState<VbDetails | null>(null);
  const [health, setHealth] = useState<VbHealth | null>(null);
  useEffect(() => {
    let on = true, timer: ReturnType<typeof setTimeout>;
    const again = async () => {
      const h = await vb.readHealth();
      if (!on) return;
      setHealth(h);
      timer = setTimeout(() => void again(), EVERY_MS);
    };
    void vb.readDetails().then((d) => { if (on) setDetails(d); return again(); });
    return () => { on = false; clearTimeout(timer); };
  }, []);
  if (!details) return <p className="mt-4 text-sm text-muted">{t('Reading the details…')}</p>;
  return (
    <>
      {details.cals.length > 0 && <Calibration cals={details.cals} />}
      {health && health.temps.length > 0 && <Section title={t('Temperatures inside')}>
        <dl className="grid gap-x-4 sm:grid-cols-2 gap-y-1">
          {health.temps.map((x) => <Item key={x.id} name={t(SENSOR[x.id])} value={degrees(x.c)} off={offCal(details.cals, x)} />)}
          {health.fan !== null && <Item name={t('Fan')} value={health.fan > 0 ? `${Math.round(health.fan)} rpm` : t('Stopped')} />}
        </dl>
        {health.temps.some((x) => offCal(details.cals, x) !== null) && <p className="mt-2 text-xs text-muted">{t('+ or −: how far from its calibration’s temperature. NI’s accuracy figures are for within 5 °C of it, after 30 minutes of warm-up; further off, its temperature coefficients add to them.')}</p>}
      </Section>}
      {details.saved && <Section title={t('Setups saved on the device ({n} of {max})', { n: details.saved.names.length, max: details.saved.capacity })}>
        <p className="font-mono text-xs break-words">{details.saved.names.join(', ') || t('None')}</p>
      </Section>}
    </>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return <section className="mt-4 border-t border-border pt-3 text-sm"><h3 className="mb-2 text-xs font-semibold text-fg">{title}</h3>{children}</section>;
}

// off: °C from the instrument's calibration.
function Item({ name, value, off = null }: { name: string; value: string; off?: number | null }) {
  return <div className="flex justify-between gap-2"><dt className="text-muted">{name}</dt><dd className="font-mono whitespace-nowrap tabular-nums">{off !== null && <span className="mr-1 text-xs text-muted">{signed(off)}</span>}{value}</dd></div>;
}

function Calibration({ cals }: { cals: VbCal[] }) {
  return (
    <Section title={t('Calibration')}>
      <table className="w-full text-left">
        <thead className="text-xs text-muted">
          <tr><th className="pb-1 font-normal">{t('Instrument')}</th><th className="pb-1 font-normal">{t('Calibrated')}</th><th className="pb-1 font-normal">{t('Due')}</th>
            <th className="pb-1 text-right font-normal max-sm:hidden" title={t('The temperature inside when it was calibrated')}>{t('Temp. inside')}</th></tr>
        </thead>
        <tbody>
          {cals.map((c) => {
            const due = calDue(c), late = due.getTime() < Date.now();
            return (
              <tr key={c.inst}>
                <td className="py-0.5 pr-2 text-muted">{t(INST[c.inst])}</td>
                <td className="pr-2 font-mono text-xs whitespace-nowrap">{day(new Date(c.at * 1000))}</td>
                <td className={clsx('pr-2 font-mono text-xs whitespace-nowrap', late && 'text-amber')} title={late ? t('Past its calibration interval') : undefined}>{day(due)}</td>
                <td className="text-right font-mono text-xs whitespace-nowrap max-sm:hidden">{degrees(c.temp)}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
      {cals.some((c) => calDue(c).getTime() < Date.now()) && <p className="mt-2 text-xs text-amber">{t('Some calibrations are past their interval. The instruments still work, but NI’s accuracy figures are no longer assured.')}</p>}
    </Section>
  );
}
