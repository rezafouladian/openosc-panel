// The VirtualBench scope's settings and cursors as text: the plot header, the readouts and the PNG export (vbPng.ts).
import { fmtStable, fmtTime, fmtVolt } from '../../format';
import { t } from '../../i18n';
import type { CursorMode } from '../../store';
import { cursorCells } from '../../views/channelText';
import { DIVS_X, isDigSrc, patternTerms, trigSourceLabel, widthLimits, type VbView } from '../model';
import type { VbChannel, VbScope, VbState, VbTrig } from '../store';
import { viewWindow } from './vbCanvas';

export const fmtSps = (r: number) => `${fmtStable(r, 'S/s', 3).text}`;

// The time/div on screen: a zoom's, with its factor.
// A deep memory view only moved (its width the time/div's) reads as the time/div alone.
export const tdivText = (tdiv: number, zoom: VbView | null) =>
  (zoom && Math.abs(zoom.span / (DIVS_X * tdiv) - 1) > 1e-6 ? `${fmtTime(zoom.span / DIVS_X)}/div · zoom ×${+((DIVS_X * tdiv) / zoom.span).toPrecision(3)}` : `${fmtTime(tdiv)}/div`);

export const ARROW = { Rising: '↑', Falling: '↓', Either: '↕' } as const;

// The trigger in a few characters, for the plot's header and the fold's summary.
export function trigText(trig: VbTrig): string {
  if (trig.type === 'pattern') {
    const terms = patternTerms(trig.pattern);
    return terms.length ? `${terms.slice(0, 4).join(' ')}${terms.length > 4 ? ' …' : ''}` : t('any pattern');
  }
  if (trig.type === 'glitch') return t('{line} glitch', { line: trigSourceLabel(trig.src) });
  const level = isDigSrc(trig.src) ? '' : ` ${fmtVolt(trig.level)}`;
  const what = trig.type === 'width' ? `${trig.pol === 'Positive' ? '⊓' : '⊔'} ${widthText(trig)}` : ARROW[trig.slope];
  return `${trigSourceLabel(trig.src)} ${what}${level}`;
}

function widthText({ cmp, lo, hi }: VbTrig) {
  const { LowerLimit: a, UpperLimit: b } = widthLimits(cmp, lo, hi);
  return { GreaterThanUpperLimit: `> ${fmtTime(b)}`, LessThanLowerLimit: `< ${fmtTime(a)}`, InsideLimits: `${fmtTime(a)}–${fmtTime(b)}`, OutsideLimits: `∉ ${fmtTime(a)}–${fmtTime(b)}` }[cmp];
}

// The A/B cursors' readouts, as the other scopes' (views/channelText.ts).
export const vbCursorCells = (mode: CursorMode, cur: VbState['cur'], scope: VbScope, zoom: VbView | null) =>
  cursorCells(mode, cur, { ch: scope.ch.map((c) => ({ on: c.on, scale: c.vdiv })) }, viewWindow(scope, zoom));

// A channel's label: V/div, coupling, probe; 50 Ω and the bandwidth limit when set (as the Tektronix's).
export function chText(i: number, c: VbChannel) {
  return [`CH${i + 1} ${fmtVolt(c.vdiv)}/div ${c.coup} ×${c.probe}`, c.imp === 50 && '50 Ω', c.bwLimit && 'BW 20 MHz'].filter(Boolean).join(' · ');
}
