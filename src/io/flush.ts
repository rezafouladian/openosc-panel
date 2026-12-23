// A debounced, serialized flush, shared by the Siglent panels: edits within `ms` go out together, and a change made
// while one run is going out is sent by one more run (each run diffs the settings as they are when it starts).
export function debouncedFlush(step: () => Promise<void>, onError: (e: unknown) => void) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let running: Promise<void> | null = null, again = false;
  return () => {
    if (running) { again = true; return; }
    if (timer) return;
    timer = setTimeout(() => {
      timer = undefined;
      running = (async () => {
        try {
          do { again = false; await step(); } while (again);
        } catch (e) {
          onError(e);
        } finally {
          running = null;
        }
      })();
    }, 60);
  };
}
