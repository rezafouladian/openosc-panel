// A name typed for a channel, a logic line or a bus: committed on Enter or on leaving the field, Escape puts it back.
import { t } from '../i18n';
import { FIELD } from './ScopeFields';

// clean: what the instrument or the panel keeps of the text.
export function NameField({ label, value, max, clean, onCommit }: { label: string; value: string; max: number; clean: (s: string) => string; onCommit: (name: string) => void }) {
  const commit = (el: HTMLInputElement) => {
    el.value = clean(el.value);
    if (el.value !== value) onCommit(el.value);
  };
  return (
    <input key={value} defaultValue={value} maxLength={max} aria-label={label} placeholder={t('none')} className={FIELD}
      onBlur={(e) => commit(e.currentTarget)}
      onKeyDown={(e) => {
        if (e.key === 'Escape') e.currentTarget.value = value;
        if (e.key === 'Enter' || e.key === 'Escape') e.currentTarget.blur();
      }} />
  );
}
