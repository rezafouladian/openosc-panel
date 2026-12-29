// Names typed for channels, digital lines and buses, as the panels keep them: '' without one.
export const BUS_NAME_MAX = 16;
export const asName = (max: number) => (s: string) => s.replace(/\s+/g, ' ').trim().slice(0, max).trim();
export const asBusName = asName(BUS_NAME_MAX);
// The check of `n` names kept in the browser (viewPrefs.ts).
export const namesOf = (n: number, clean: (s: string) => string) => (v: unknown) => (Array.isArray(v) ? Array.from({ length: n }, (_, i) => (typeof v[i] === 'string' ? clean(v[i]) : '')) : undefined);
