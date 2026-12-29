// A parallel bus's settings (VirtualBench, Tektronix): its lines typed in any order from the most significant bit, or dragged
// into another order, and its clock.
import { ArrowLeftRight } from 'lucide-react';
import { useState } from 'react';
import { t } from '../i18n';
import { allLines, moved } from '../lineView';
import { linesFrom, linesText, type ParallelSetup } from '../parallel';
import { Btn, Refusal, Row, Seg, Select } from '../ui';
import { DIG_COLOR } from './DigLines';
import { laneText } from './logicLanes';
import { NameField } from './NameField';

type Name = (k: number) => string;
const EDGES = [{ id: 'Rising', label: '↑' }, { id: 'Falling', label: '↓' }, { id: 'Either', label: '↕' }] as const;

// count, clks: the D lines and clock lines there are; name: a line's.
export function ParallelControls({ b, set, name, count, clks = 0 }: { b: ParallelSetup; set: (p: Partial<ParallelSetup>) => void; name: Name; count: number; clks?: number }) {
  const lines = [...allLines(count), ...allLines(clks).map((k) => count + k)];
  return (
    <>
      <ParLines lines={b.lines} set={(lines) => set({ lines })} {...{ name, count, clks }} />
      <Row label={t('Clock')}>
        <Select label={t('Clock')} value={b.clk ?? -1} onChange={(k) => set({ clk: k < 0 ? null : k })} options={[{ id: -1, label: t('None') }, ...lines.map((id) => ({ id, label: name(id) }))]} />
      </Row>
      {b.clk !== null && <Row label={t('Sample on')}><Seg size="xs" value={b.clkEdge} onChange={(clkEdge) => set({ clkEdge })} options={EDGES.map((x) => ({ ...x, title: t(x.id) }))} /></Row>}
      <p className="text-xs text-muted">
        {b.clk === null ? t('{n}-bit values in hex, one at each change of the lines: lines that change a little apart show the values between.', { n: b.lines.length })
          : t('{n}-bit values in hex, one at each clock edge, as the lines were just before it. Clock and lines come from the capture: a clock level, or data settling before the edge, shorter than a logic sample is missed.', { n: b.lines.length })}
      </p>
    </>
  );
}

// lines: from the most significant bit.
type Order = { lines: number[]; set: (lines: number[]) => void; name: Name };
function ParLines({ lines, set, name, count, clks }: Order & { count: number; clks: number }) {
  const [bad, setBad] = useState(false);
  const parse = (s: string) => linesFrom(s, count, clks);
  const clean = (s: string) => { const l = parse(s); setBad(!l); return l ? linesText(l) : s; };
  return (
    <>
      <Row label={t('Lines')}>
        <NameField wide label={t('Bus lines, most significant first')} value={linesText(lines)} max={200} clean={clean} onCommit={(s) => { const l = parse(s); if (l) set(l); }} />
      </Row>
      <Refusal text={!bad ? null : clks ? t('Type lines like D7–D0 or D1, D0, D2: each once, D lines or CLK lines but not both.') : t('Type lines like D7–D0 or D1, D0, D2, each once.')} className="text-xs" />
      <BitOrder key={lines.join()} {...{ lines, set, name }} />
      <div className="flex items-center justify-between gap-2">
        <p className="text-xs text-muted">{t('Most significant bit first: drag a line to move it.')}</p>
        <Btn onClick={() => set([...lines].reverse())} title={t('The first line becomes the least significant bit')}><ArrowLeftRight size={12} /> {t('Reverse')}</Btn>
      </div>
    </>
  );
}

// In the page by line number, placed by the CSS order, so that a line keeps the pointer while it moves; sent as it is dropped.
function BitOrder({ lines, set, name }: Order) {
  const [order, setOrder] = useState(lines);
  const drag = (e: React.PointerEvent<HTMLButtonElement>, k: number) => {
    if (!e.currentTarget.hasPointerCapture(e.pointerId)) return;
    const over = document.elementsFromPoint(e.clientX, e.clientY).map((x) => (x as HTMLElement).dataset.bitLine).find((x) => x !== undefined);
    const to = over === undefined ? -1 : order.indexOf(Number(over));
    if (to >= 0 && to !== order.indexOf(k)) setOrder(moved(order, k, to));
  };
  const drop = () => { if (order.join() !== lines.join()) set(order); };
  const key = (e: React.KeyboardEvent, k: number) => {
    const to = order.indexOf(k) + (e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0);
    if (to === order.indexOf(k)) return;
    e.preventDefault();
    if (to >= 0 && to < order.length) set(moved(order, k, to));
  };
  return (
    <div className="flex flex-wrap gap-1">
      {[...order].sort((a, b) => a - b).map((k) => {
        const bit = order.length - 1 - order.indexOf(k);
        return (
          <button key={k} data-bit-line={k} style={{ order: order.indexOf(k), borderColor: DIG_COLOR, color: DIG_COLOR }} title={t('{line}: bit {n}', { line: name(k), n: bit })}
            onPointerDown={(e) => e.currentTarget.setPointerCapture(e.pointerId)} onPointerMove={(e) => drag(e, k)} onPointerUp={drop} onPointerCancel={() => setOrder(lines)} onKeyDown={(e) => key(e, k)}
            className="cursor-grab touch-none rounded border bg-canvas px-1.5 py-0.5 font-mono text-[10px] select-none active:cursor-grabbing active:bg-accent/30">
            {laneText(name(k))}
          </button>
        );
      })}
    </div>
  );
}
