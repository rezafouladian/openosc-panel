// The names on a scope's logic lanes as handles: dragged up or down (or Up / Down on them) they reorder the lines.
import { clamp } from '../format';
import { t } from '../i18n';
import { laneText } from './logicLanes';

// lines: from the top, `lane` CSS px each. In the page by line number whatever their order, so that one keeps the pointer
// while it moves. The canvas under them draws the names: here they only give the width.
export function LaneOrder({ lines, lane, label, onMove }: { lines: number[]; lane: number; label: (line: number) => string; onMove: (line: number, to: number) => void }) {
  if (lines.length < 2) return null;
  const move = (k: number, to: number) => { const at = clamp(to, 0, lines.length - 1); if (at !== lines.indexOf(k)) onMove(k, at); };
  const drag = (e: React.PointerEvent<HTMLButtonElement>, k: number) => {
    if (!e.currentTarget.hasPointerCapture(e.pointerId)) return;
    move(k, Math.floor((e.clientY - e.currentTarget.parentElement!.getBoundingClientRect().top) / lane));
  };
  const key = (e: React.KeyboardEvent, k: number) => {
    if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return;
    e.preventDefault();
    move(k, lines.indexOf(k) + (e.key === 'ArrowDown' ? 1 : -1));
  };
  return (
    <div className="absolute top-0 left-0">
      {[...lines].sort((a, b) => a - b).map((k) => (
        <button key={k} style={{ top: lines.indexOf(k) * lane, height: lane }} title={t('{line}: drag up or down to reorder', { line: label(k) })}
          onPointerDown={(e) => e.currentTarget.setPointerCapture(e.pointerId)} onPointerMove={(e) => drag(e, k)} onKeyDown={(e) => key(e, k)}
          className="absolute left-0 cursor-grab touch-none rounded-sm px-[3px] font-mono text-[10px] whitespace-pre text-transparent select-none hover:bg-accent/20 focus-visible:bg-accent/20 active:cursor-grabbing active:bg-accent/30">
          {laneText(label(k))}
        </button>
      ))}
    </div>
  );
}
