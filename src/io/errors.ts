// An error's text, from anything thrown.
export const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));

// An error shown in a panel's toast (ErrorNote) for 8 s, and logged with the panel's tag.
export function errorToast(tag: string, show: (msg: string | null) => void) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  return (msg: string) => {
    console.warn(`[${tag}]`, msg);
    show(msg);
    clearTimeout(timer);
    timer = setTimeout(() => show(null), 8000);
  };
}
