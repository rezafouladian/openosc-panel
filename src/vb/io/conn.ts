// One connection to the VirtualBench daemon: LCI calls go out one at a time (the daemon handles a connection's calls
// in order) and each waits for the reply carrying its sequence number. A call that goes unanswered fails on its own
// and the connection stays: the daemon stalls now and then for seconds (a DMM_Read took 5 s on a live VB-8034 while
// the same call takes 0.1–0.9 s), and its late reply is recognised by its number and dropped. The link counts as lost
// when the connection closes, or when it has heard nothing for DEAD_MS while a call waited.
import { METHODS, type Method } from '../schema';
import { decodeReply, encodeCall, replySeq, type Value } from '../thrift';
import type { MsgPipe } from './pipes';

const CALL_MS = 5000;
const DEAD_MS = 15_000;

type Waiter = { ok: (msg: Uint8Array) => void; fail: (e: Error) => void };

export class VbConn {
  private chain: Promise<unknown> = Promise.resolve();
  private seq = 0;
  private waiting = new Map<number, Waiter>();
  private owed = new Set<number>(); // calls that gave up: their replies may still come
  private heard = performance.now(); // the last message, or the last call sent onto a quiet connection
  private readonly deadMs: number;
  closed = false;
  readonly pipe: MsgPipe;

  constructor(pipe: MsgPipe, deadMs = DEAD_MS) {
    this.pipe = pipe;
    this.deadMs = deadMs;
    void this.listen();
  }

  // The method's return value (a struct as an object of its fields); throws VbError when the device refuses.
  call<T = Value | undefined>(method: Method, args: Record<string, Value> = {}, timeout = CALL_MS): Promise<T> {
    const run = async () => {
      if (this.closed) throw new Error('VirtualBench link closed');
      const seq = ++this.seq;
      if (!this.waiting.size && !this.owed.size) this.heard = performance.now(); // nothing owed: no silence yet
      const reply = METHODS[method].oneway ? null : this.reply(seq, method, timeout);
      await this.pipe.send(encodeCall(method, seq, args));
      return (reply ? decodeReply(method, await reply) : undefined) as T;
    };
    const p = this.chain.then(run, run);
    this.chain = p.catch(() => {});
    return p;
  }

  // Replies go to their call by number; one whose call already gave up is dropped.
  private async listen() {
    for (;;) {
      let msg: Uint8Array;
      try { msg = await this.pipe.recv(); } catch (e) {
        this.closed = true;
        for (const w of this.waiting.values()) w.fail(new Error(e instanceof Error ? e.message : 'VirtualBench link closed'));
        this.waiting.clear();
        return;
      }
      this.heard = performance.now();
      const seq = replySeq(msg), w = this.waiting.get(seq);
      this.waiting.delete(seq);
      // A late reply is dropped; the ones before it will not come any more (in order).
      for (const o of this.owed) if (o <= seq) this.owed.delete(o);
      w?.ok(msg);
    }
  }

  private reply(seq: number, method: Method, timeout: number) {
    return new Promise<Uint8Array>((ok, fail) => {
      const timer = setTimeout(() => {
        this.waiting.delete(seq);
        this.owed.add(seq);
        const silent = performance.now() - this.heard;
        if (silent >= this.deadMs) {
          const why = `the VirtualBench has not answered for ${Math.round(silent / 1000)} s`;
          this.close(why);
          return fail(new Error(why));
        }
        fail(new Error(`no answer from the VirtualBench to ${method.replace(/^LCI_/, '')} in ${timeout / 1000} s`));
      }, timeout);
      this.waiting.set(seq, {
        ok: (msg) => { clearTimeout(timer); ok(msg); },
        fail: (e) => { clearTimeout(timer); fail(e); },
      });
    });
  }

  // `why`: the link is given up as lost (reported through the pipe's onClose); without it, a deliberate close.
  close(why?: string) {
    if (this.closed) return;
    this.closed = true;
    this.pipe.close(why);
  }
}
