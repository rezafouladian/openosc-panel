// A logic pattern's line (VirtualBench, Tektronix): a button with its level, a click steps X → 1 → 0.
import { clsx } from 'clsx';
import { t } from '../i18n';
import { DIG_COLOR } from './DigLines';

type PatternLevel = 'X' | '0' | '1';
const NEXT: Record<PatternLevel, PatternLevel> = { X: '1', 1: '0', 0: 'X' };

// `pattern`: a level a character; `at`: this line's. name: its label; short: the button's text.
export function PatternLine({ pattern, at, name, short, color = DIG_COLOR, onSet }: { pattern: string; at: number; name: string; short: string; color?: string; onSet: (pattern: string) => void }) {
  const level = pattern[at] as PatternLevel;
  return (
    <button onClick={() => onSet(pattern.slice(0, at) + NEXT[level] + pattern.slice(at + 1))} title={`${name} = ${level}`} aria-label={t('{line} level', { line: name })}
      className={clsx('flex h-8 min-w-6 flex-col items-center justify-center rounded border px-1 font-mono leading-none',
        level === '1' ? 'border-transparent text-on-channel' : level === '0' ? 'border-fg text-fg' : 'border-border text-muted hover:text-fg')}
      style={level === '1' ? { background: color } : undefined}>
      <span className="text-[8px] opacity-80">{short}</span>
      <span className="text-[11px] font-bold">{level}</span>
    </button>
  );
}
