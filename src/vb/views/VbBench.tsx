// The link benchmark's dialog (a temporary diagnostic, io/bench.ts): run it over Ethernet, reconnect over USB and run
// it again; every run since the page loaded is a column, so the two compare side by side. Copy puts the table on
// the clipboard as text.
import { X } from 'lucide-react';
import { useState } from 'react';
import { t } from '../../i18n';
import { Btn, Modal, Refusal } from '../../ui';
import * as vb from '../io';

export function VbBench({ onClose }: { onClose: () => void }) {
  const [step, setStep] = useState<string | null>(null);
  const [runs, setRuns] = useState(() => [...vb.benchResults]);
  const [note, setNote] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const run = async () => {
    setNote(null);
    try {
      await vb.runBench(setStep);
      setRuns([...vb.benchResults]);
      setCopied(false);
    } catch (e) {
      setNote(e instanceof Error ? e.message : String(e));
    } finally {
      setStep(null);
    }
  };
  const copy = () => navigator.clipboard.writeText(vb.benchText(runs)).then(() => setCopied(true), () => setNote(t('The browser refused the clipboard.')));
  const rows = vb.benchRows(runs);
  return (
    <Modal onClose={() => { if (!step) onClose(); }} labelledBy="vb-bench-title" className="w-2xl max-w-[95vw] border-border p-5">
      <div className="mb-2 flex items-center justify-between">
        <h2 id="vb-bench-title" className="text-sm font-semibold">{t('Link benchmark')}</h2>
        <button aria-label={t('Close')} onClick={onClose} disabled={!!step} className="text-muted hover:text-fg disabled:opacity-40"><X size={16} /></button>
      </div>
      <p className="mb-3 text-xs text-muted">
        {t('The same tests over the link you are connected by: small calls\' round trip, reading CH1 records of 1 k to 100 k points, and the scope\'s capture loop at 5 k and 20 k points (200 µs/div). It takes several seconds; the scope and meter pause, and the scope\'s settings are put back afterwards. Runs stay until the page reloads: run it over Ethernet and over USB to compare.')}
      </p>
      {runs.length > 0 && (
        <div className="mb-3 overflow-x-auto">
          <table className="w-full font-mono text-xs">
            <thead><tr>{rows[0].map((c, i) => <th key={i} className="px-2 py-1 text-left font-semibold text-muted">{c}</th>)}</tr></thead>
            <tbody>
              {rows.slice(1).map((row) => (
                <tr key={row[0]} className="border-t border-border">
                  {row.map((c, i) => <td key={i} className={i ? 'px-2 py-1 text-fg' : 'px-2 py-1 text-muted'}>{c}</td>)}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <Refusal text={note} className="mb-2 text-xs" />
      <div className="flex items-center justify-end gap-2">
        {step && <span className="mr-auto text-xs text-muted">{t('Running: {step}…', { step })}</span>}
        {runs.length > 0 && <Btn onClick={() => void copy()} disabled={!!step}>{copied ? t('Copied') : t('Copy')}</Btn>}
        <Btn tone="accent" onClick={() => void run()} disabled={!!step}>{step ? t('Running…') : t('Run benchmark')}</Btn>
      </div>
    </Modal>
  );
}
