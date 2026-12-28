// An error's text, from anything thrown.
export const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));

// An error shown in a panel's toast (ErrorNote) for 8 s, and logged with the panel's tag. One timer a tag: a panel's
// parts (its link, its Bode sweep …) show theirs in the same toast, and an older one's end must not take a newer one away.
const timers = new Map<string, ReturnType<typeof setTimeout>>();
export function errorToast(tag: string, show: (msg: string | null) => void) {
  return (msg: string) => {
    console.warn(`[${tag}]`, msg);
    show(msg);
    clearTimeout(timers.get(tag));
    timers.set(tag, setTimeout(() => show(null), 8000));
  };
}
