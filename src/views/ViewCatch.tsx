// A render error in one view (an odd device reply) leaves the header, the other views and the link running. Give it a
// `key` per view: another view starts clean. only: the panel has this one view (the Siglent ones).
import type { ReactNode } from 'react';
import { t } from '../i18n';
import { Btn, Catch } from '../ui';

export function ViewCatch({ only, children }: { only?: boolean; children: ReactNode }) {
  return (
    <Catch fallback={(error, reset) => (
      <div className="mx-auto max-w-lg space-y-3 rounded-lg border border-danger/50 bg-panel p-5 text-sm">
        <p>{only ? t('This view stopped. The connection still works.') : t('This view stopped. The connection and the other views still work.')}</p>
        <pre className="overflow-auto rounded bg-canvas p-2 font-mono text-xs text-danger">{error.message}</pre>
        <Btn onClick={reset}>{t('Try again')}</Btn>
      </div>
    )}>
      {children}
    </Catch>
  );
}
