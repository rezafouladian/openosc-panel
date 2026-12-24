// Pickers shared by the ZOYI, VirtualBench and Tektronix panels: the header's language and theme menus, the scopes'
// interpolation and cursors.
import { Check, Crosshair, Languages, Palette } from 'lucide-react';
import { clsx } from 'clsx';
import type { ReactNode } from 'react';
import type { Interp } from '../frame';
import { language, LANGUAGES, N_, setLanguage, t } from '../i18n';
import { set, THEMES, useDev } from '../store';
import { setTheme } from '../theme';
import type { CursorMode } from '../store';
import { Menu, MenuItem, Row, Seg, SegOrSelect } from '../ui';
import { CURSOR_OPTS } from './cursors';
import { READOUT_FONT } from './meterTrend';

// children: more choices of looks under the themes (ReadoutFonts, where a multimeter is).
export function ThemePicker({ children }: { children?: ReactNode }) {
  const choice = useDev((s) => s.themeChoice);
  const items = [{ id: 'system', label: t('System'), kind: t('auto') } as const, ...THEMES.map((theme) => ({ ...theme, label: t(theme.label), kind: t(theme.kind) }))];
  return (
    <Menu id="theme-menu" trigger={<Palette size={14} />} title={t('Theme')} className="w-56 text-sm">
      {items.map((item) => (
        <MenuItem key={item.id} keepOpen onClick={() => setTheme(item.id)} pressed={item.id === choice}>
          <span data-swatch={item.id} className="h-4 w-4 shrink-0 rounded-full border border-muted" />
          <span className="flex-1">{item.label}</span>
          <span className="text-[11px] text-muted">{item.kind}</span>
          <Check size={14} className={item.id === choice ? 'text-accent' : 'invisible'} />
        </MenuItem>
      ))}
      {children}
    </Menu>
  );
}

// The theme menu's choice of the multimeter readout's font (every meter's: views/meterTrend.tsx READOUT_FONT).
export function ReadoutFonts() {
  const font = useDev((s) => s.dmmFont);
  const fonts = [{ id: 'MONO', label: t('Mono, bold') }, { id: 'SANS', label: t('Sans, medium') }] as const;
  return (
    <>
      <div role="separator" className="my-1 border-t border-border" />
      <div className="px-2 py-1 text-[11px] text-muted">{t('DMM readout font')}</div>
      {fonts.map((item) => (
        <MenuItem key={item.id} keepOpen onClick={() => set({ dmmFont: item.id })} pressed={item.id === font}>
          <span className={clsx('flex-1', READOUT_FONT[item.id])}>{item.label}</span>
          <Check size={14} className={item.id === font ? 'text-accent' : 'invisible'} />
        </MenuItem>
      ))}
    </>
  );
}

// Each language's name is in that language.
export function LanguagePicker() {
  const choice = language();
  return (
    <Menu id="language-menu" trigger={<Languages size={14} />} title={t('Language')} className="w-48 text-sm">
      {LANGUAGES.map((item) => (
        <MenuItem key={item.id} keepOpen onClick={() => setLanguage(item.id)} pressed={item.id === choice} lang={item.id}>
          <span className="flex-1">{item.name}</span>
          <Check size={14} className={item.id === choice ? 'text-accent' : 'invisible'} />
        </MenuItem>
      ))}
    </Menu>
  );
}

const INTERP_LABEL: Record<Interp, string> = { linear: N_('Linear'), sinc: N_('Sinc'), spline: N_('Spline') };
export const interpLabel = (i: Interp) => t(INTERP_LABEL[i]);

// How a scope trace is drawn between samples wider apart than a pixel column (frame.ts INTERPS): view-only, the
// readouts use the samples. note: the line under it.
export function InterpPick({ value, onChange, note }: { value: Interp; onChange: (i: Interp) => void; note: string }) {
  return <>
    <Row label={t('Interpolation')}><Seg size="xs" value={value} options={(Object.keys(INTERP_LABEL) as Interp[]).map((id) => ({ id, label: interpLabel(id) }))} onChange={onChange} /></Row>
    <p className="text-[11px] text-muted">{note}</p>
  </>;
}

// The cursors' choice (Off, Time, Level, Both), over a scope's plot.
export function CursorPick({ value, onChange }: { value: CursorMode; onChange: (c: CursorMode) => void }) {
  return (
    <span className="flex items-center gap-1.5 text-xs text-muted" title={t('Cursors')}>
      <Crosshair size={13} />
      <SegOrSelect label={t('Cursors')} value={value} options={CURSOR_OPTS.map((o) => ({ ...o, label: t(o.label) }))} onChange={onChange} />
    </span>
  );
}
