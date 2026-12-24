// The frame's parts every panel shares: the header that stays on one row where it can, its instrument tabs, the
// badges of what goes on in another tab, and the one-line status bar.
import { clsx } from 'clsx';
import { Activity } from 'lucide-react';
import { useLayoutEffect, useRef, type ReactNode, type RefObject } from 'react';
import version from '../../VERSION?raw';
import { t } from '../i18n';

// One header row where it can be: data-fit1…8 on the header shorten its items in this order, as few as fit.
// 1 device details (the status bar has them), 2 app name, 3 Keys label (the maker's name on the other panels),
// 4 the output badges' settings, 5 tab names, 6 "Not isolated" text ("Connected" on the other panels), 7 the room between and
// in the tabs (five on a phone), 8 the logo. Each item hides its part with `group-data-[fitN]/hdr:hidden`.
const FIT_STEPS = 8;
// One row: every item overlaps every other vertically. Open menus and dialogs (in the top layer) don't count.
function oneRow(h: HTMLElement) {
  const rects = [...h.children]
    .flatMap((c) => (c instanceof HTMLElement && c.dataset.fitGroup !== undefined ? [...c.children] : [c]))
    .filter((c) => !c.matches('[popover], dialog')).map((c) => c.getBoundingClientRect()).filter((r) => r.height > 0);
  return Math.max(...rects.map((r) => r.top)) < Math.min(...rects.map((r) => r.bottom));
}

function useHeaderFit(ref: RefObject<HTMLElement | null>) {
  useLayoutEffect(() => {
    const h = ref.current;
    if (!h) return;
    const fit = () => {
      let k = 0;
      for (; ; k++) {
        for (let i = 1; i <= FIT_STEPS; i++) h.toggleAttribute(`data-fit${i}`, i <= k);
        if (k === FIT_STEPS || oneRow(h)) break;
      }
    };
    fit();
    // Width and late fonts resize the header; a badge or text coming or going (REC, GEN, link, language) changes its
    // subtree, even when one row keeps its size. Fitting only sets the header's own attributes, which neither
    // observer watches, and re-fitting to the same level keeps the size, so both settle.
    const ro = new ResizeObserver(fit), mo = new MutationObserver(fit);
    ro.observe(h);
    mo.observe(h, { subtree: true, childList: true, characterData: true });
    return () => { ro.disconnect(); mo.disconnect(); };
  }, [ref]);
}

// `maker`: whose instruments the panel is for (none: the ZOYI's); `children`: the tabs and badges; `right`: the link,
// the buttons and menus.
export function PanelHeader({ maker, children, right }: { maker?: string; children?: ReactNode; right: ReactNode }) {
  const ref = useRef<HTMLElement>(null);
  useHeaderFit(ref);
  return (
    <header ref={ref} className="group/hdr flex flex-wrap items-center gap-x-4 gap-y-2 border-b border-border bg-panel px-4 py-2 data-[fit7]:gap-x-2">
      <div className="flex items-center gap-2 font-semibold group-data-[fit8]/hdr:hidden" title={maker ? `OpenOSC Panel · ${maker}` : 'OpenOSC Panel'}>
        <Activity size={18} className="text-accent" />
        <span className="group-data-[fit2]/hdr:hidden">OpenOSC Panel</span>
        {maker && <span className="rounded border border-border px-1.5 py-0.5 text-[11px] font-medium text-muted group-data-[fit3]/hdr:hidden">{maker}</span>}
      </div>
      {children}
      <div data-fit-group className="ml-auto flex flex-wrap items-center justify-end gap-2">{right}</div>
    </header>
  );
}

// `label`: translated; `off`: can't be picked now, `why`: the reason, for its title.
type HeaderTab<T extends string> = { id: T; label: string; icon: ReactNode; off?: boolean; why?: string | null };

export function HeaderTabs<T extends string>({ tabs, current, onPick }: { tabs: HeaderTab<T>[]; current: T; onPick: (id: T) => void }) {
  return (
    <nav className="flex rounded-lg border border-border bg-canvas p-0.5" aria-label={t('Instrument')}>
      {tabs.map((tab) => (
        <button
          key={tab.id}
          onClick={() => onPick(tab.id)}
          disabled={tab.off}
          title={tab.why ?? tab.label}
          aria-current={current === tab.id}
          aria-label={tab.label}
          className={clsx(
            'flex items-center gap-1.5 rounded-md px-3 py-1.5 text-sm font-medium transition-colors group-data-[fit7]/hdr:px-2 disabled:cursor-not-allowed disabled:opacity-40',
            current === tab.id ? 'bg-accent text-on-accent' : 'text-muted hover:text-fg',
          )}
        >
          {tab.icon}
          <span className="group-data-[fit5]/hdr:hidden">{tab.label}</span>
        </button>
      ))}
    </nav>
  );
}

// The link of a panel that shows its header only while connected. `serial`: on the details' title.
export function LinkUp({ details, serial }: { details?: string; serial?: string }) {
  return (
    <span className="flex items-center gap-1.5 text-xs" title={t('Connected')}>
      <span className="h-2 w-2 rounded-full bg-success" />
      <span className="text-success group-data-[fit6]/hdr:sr-only">{t('Connected')}</span>
      <span className="text-muted group-data-[fit1]/hdr:hidden" title={serial ? t('Serial {serial}', { serial }) : undefined}>{details}</span>
    </span>
  );
}

// An output that is on while another tab is shown: a click leads to its own. `settings`: what it plays.
export function OutputBadge({ name, settings, title, disabled, onClick }: { name: string; settings?: string; title: string; disabled?: boolean; onClick: () => void }) {
  return (
    <button onClick={onClick} disabled={disabled} className="flex items-center gap-1.5 rounded border border-success/40 px-2 py-0.5 font-mono text-xs text-success disabled:opacity-50" title={title}>
      <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-success" />
      {name}{settings && <span className="group-data-[fit4]/hdr:hidden"> {settings}</span>}
    </button>
  );
}

// A multimeter log, or a trigger waiting to start one, going on while another tab is shown; a click leads back to it.
export function RecBadge({ rec, onClick }: { rec: boolean; onClick: () => void }) {
  return (
    <button onClick={onClick}
      className={clsx('flex items-center gap-1.5 rounded border px-2 py-0.5 font-mono text-xs', rec ? 'border-danger/50 text-danger' : 'border-amber/50 text-amber')}
      title={rec ? t('The multimeter is logging') : t('The multimeter waits for its start condition')}>
      {rec && <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-danger" />}
      {rec ? 'REC' : 'ARM'}
    </button>
  );
}

export const panelVersion = () => t('panel v{version}', { version: version.trim() });

// One line: the left part and the device details (full text on hover) truncate; `end` stays whole.
export function StatusLine({ left, details, mark, end }: { left: ReactNode; details: string; mark?: ReactNode; end?: ReactNode }) {
  return (
    <footer className="flex items-center justify-between gap-3 whitespace-nowrap border-t border-border bg-panel px-4 py-1 font-mono text-[11px] text-muted">
      <span className="min-w-0 truncate">{left}</span>
      <span className="flex min-w-0 items-center gap-3">
        {mark}
        <span className="min-w-0 truncate max-sm:hidden" title={details}>{details}</span>
        {end}
      </span>
    </footer>
  );
}
