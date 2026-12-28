// A decoder test pattern's settings (../arbPatterns.ts), one code for every generator that plays them: the ZOYI's (Arbitrary.tsx),
// the VirtualBench's and the Tektronix's (ArbEditor.tsx). formats: the IR ones offered.
import { Info } from 'lucide-react';
import { IR_LABEL, IR_MAX, patternNote, TEXT_MAX, UART_BAUDS, type IrFormat, type Pattern } from '../arbPatterns';
import { clamp } from '../format';
import { t } from '../i18n';
import { Row, Seg, Select, SiField } from '../ui';

const NUM = 'w-20 rounded border border-border bg-canvas px-2 py-1 text-right font-mono text-xs';
const IR_FORMATS: IrFormat[] = ['NEC', 'RC5', 'RC6'];
const hex = (v: number) => `0x${v.toString(16).toUpperCase().padStart(2, '0')}`;
export function PatternFields({ p, formats = IR_FORMATS, onChange }: { p: Pattern; formats?: IrFormat[]; onChange: (c: Partial<Pattern>) => void }) {
  const code = (key: 'addr' | 'cmd', label: string) => (
    <Row label={`${label}, 0–${IR_MAX[p.ir][key]}`}>
      <SiField label={label} value={p[key]} fmt={hex} onCommit={(text) => { const v = Number(text); if (Number.isInteger(v)) onChange({ [key]: clamp(v, 0, IR_MAX[p.ir][key]) }); }} className={NUM} />
    </Row>
  );
  return (
    <div className="space-y-2">
      <Seg size="xs" value={p.kind} options={[{ id: 'uart', label: 'UART' }, { id: 'sbus', label: 'SBUS' }, { id: 'ir', label: 'IR' }]} onChange={(kind) => onChange({ kind })} />
      {p.kind === 'uart' && (
        <>
          <Row label={t('Text (\\xNN for any byte)')}>
            <input aria-label={t('Text')} value={p.text} maxLength={TEXT_MAX} onChange={(e) => onChange({ text: e.target.value })} className="w-48 rounded border border-border bg-canvas px-2 py-1 font-mono text-xs" />
          </Row>
          <Row label={t('Baud')}><Select label={t('Baud')} value={p.baud} options={UART_BAUDS.map((b) => ({ id: b, label: String(b) }))} onChange={(baud) => onChange({ baud })} /></Row>
          <Row label={t('Parity')}><Seg size="xs" value={p.par} options={[{ id: 'NONE', label: t('None') }, { id: 'EVEN', label: t('Even') }, { id: 'ODD', label: t('Odd') }]} onChange={(par) => onChange({ par })} /></Row>
          <Row label={t('Stop bits')}><Seg size="xs" value={p.stop} options={[{ id: 1, label: '1' }, { id: 2, label: '2' }]} onChange={(stop) => onChange({ stop })} /></Row>
          <Row label={t('Line')}><Seg size="xs" value={p.idleLow ? 'low' : 'high'} options={[{ id: 'high', label: t('Idle high') }, { id: 'low', label: t('Idle low') }]} onChange={(v) => onChange({ idleLow: v === 'low' })} /></Row>
        </>
      )}
      {p.kind === 'ir' && (
        <>
          <Row label={t('Format')}><Seg size="xs" value={p.ir} options={formats.map((f) => ({ id: f, label: IR_LABEL[f] }))} onChange={(ir) => onChange({ ir, addr: Math.min(p.addr, IR_MAX[ir].addr), cmd: Math.min(p.cmd, IR_MAX[ir].cmd) })} /></Row>
          {code('addr', t('Address'))}
          {code('cmd', t('Command'))}
        </>
      )}
      <p className="flex gap-1.5 text-[11px] text-muted"><Info size={13} className="shrink-0" /> {patternNote(p)}</p>
    </div>
  );
}
