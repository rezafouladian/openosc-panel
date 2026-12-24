// Frame history's step buttons on a stopped scope plot (also , . Home End), for the ZOYI's Trace (Scope.tsx) and the
// VirtualBench's, Tektronix's and Siglent's scopes. back: 0 the held record, k the k-th before it; n: the records kept.
import { clsx } from 'clsx';
import { ChevronFirst, ChevronLast, ChevronLeft, ChevronRight } from 'lucide-react';
import { t } from '../i18n';
import { Btn } from '../ui';

export function HistorySteps({ back, n, show, step, title }: { back: number; n: number; show: (k: number) => void; step: (d: number) => void; title: string }) {
  const oldest = back >= n - 1;
  return (
    <span className="absolute bottom-7 left-12 z-10 flex items-center gap-1" title={title}>
      <Btn onClick={() => show(Infinity)} disabled={oldest} title={t('The oldest frame kept (Home)')}><ChevronFirst size={13} /></Btn>
      <Btn onClick={() => step(1)} disabled={oldest} title={t('An older frame (,)')}><ChevronLeft size={13} /></Btn>
      <span className={clsx('min-w-[7ch] text-center font-mono text-[11px]', back ? 'text-accent' : 'text-muted')}>{back ? `−${back}` : 0} / {n}</span>
      <Btn onClick={() => step(-1)} disabled={!back} title={t('A newer frame (.)')}><ChevronRight size={13} /></Btn>
      <Btn onClick={() => show(0)} disabled={!back} title={t('The held record (End)')}><ChevronLast size={13} /></Btn>
    </span>
  );
}

// , and . by their place on the keyboard (e.code), as the ZOYI's: e.key is another letter on some layouts.
const KEYS: Record<string, (back: number) => number> = { Comma: (k) => k + 1, Period: (k) => k - 1, Home: () => Infinity, End: () => 0 };
export function historyKey(e: KeyboardEvent, back: number, show: (k: number) => void) {
  const to = KEYS[e.code] ?? KEYS[e.key];
  if (!to) return;
  e.preventDefault();
  show(to(back));
}
