// What changed between two settings, as SCPI commands: each field that differs, as `header value` (value: the new one,
// through `text`). Each is answered by nothing; errors go to the scope's event queue.
export type Field<T> = [keyof T & string, string, ((v: never) => string)?];
export function changed<T>(a: T, b: T, fields: Field<T>[]) {
  return fields.filter(([k]) => a[k as keyof T] !== b[k as keyof T]).map(([k, head, text]) => `${head} ${text ? text(b[k as keyof T] as never) : b[k as keyof T]}`);
}
export const onOff = (v: boolean) => (v ? 'ON' : 'OFF');
