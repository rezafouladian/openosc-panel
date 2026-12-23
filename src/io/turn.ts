// One message at a time on a link: each call runs after everything queued before it, and a failure does not stop
// what follows. Shared by the SCPI connections (src/io/scpi.ts, src/tek/io/conn.ts).
export class TurnQueue {
  private turn: Promise<unknown> = Promise.resolve();

  run<T>(fn: () => Promise<T>): Promise<T> {
    const next = this.turn.then(fn, fn);
    this.turn = next.catch(() => {});
    return next;
  }

  // Resolves after what is queued now, or after `ms`.
  async settled(ms: number) {
    let timer: ReturnType<typeof setTimeout> | undefined;
    try { await Promise.race([this.turn, new Promise((r) => { timer = setTimeout(r, ms); })]); }
    finally { clearTimeout(timer); }
  }
}
