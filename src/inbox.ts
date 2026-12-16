// Bytes in, whole messages out: the receive side of a device link (the VirtualBench's Thrift frames, src/vb/io/pipes.ts;
// the Tektronix scope's SCPI response messages, src/tek/io/conn.ts). A `cut` function says where the first message
// in the buffer ends.
// `cut`: the length of the first message in the buffer, or -1 while incomplete.
export class Inbox {
  private buf = new Uint8Array(1 << 16);
  private head = 0;
  private tail = 0;
  private messages: Uint8Array[] = [];
  private waiters: { ok: (m: Uint8Array) => void; fail: (e: Error) => void }[] = [];
  closed = false;
  private why: string;
  private cut: (b: Uint8Array) => number;
  private framed: boolean;
  // framed: `cut` counts the 4-byte length prefix too; the message is what follows it. `why`: what a read after the
  // end rejects with, unless end() gave a reason.
  constructor(cut: (b: Uint8Array) => number, framed = false, why = 'VirtualBench link closed') {
    this.cut = cut;
    this.framed = framed;
    this.why = why;
  }

  push(bytes: Uint8Array) {
    this.append(bytes);
    for (let n = this.cut(this.buf.subarray(this.head, this.tail)); n > 0; n = this.cut(this.buf.subarray(this.head, this.tail))) {
      this.deliver(this.buf.slice(this.head + (this.framed ? 4 : 0), this.head + n));
      this.head += n;
    }
    if (this.head === this.tail) this.head = this.tail = 0;
  }

  // Unread bytes move to the front (into a larger buffer when they don't fit).
  private append(bytes: Uint8Array) {
    if (this.tail + bytes.length > this.buf.length) {
      const live = this.tail - this.head;
      if (live + bytes.length > this.buf.length) {
        const next = new Uint8Array(Math.max(this.buf.length * 2, live + bytes.length));
        next.set(this.buf.subarray(this.head, this.tail));
        this.buf = next;
      } else {
        this.buf.copyWithin(0, this.head, this.tail);
      }
      this.head = 0;
      this.tail = live;
    }
    this.buf.set(bytes, this.tail);
    this.tail += bytes.length;
  }

  private deliver(m: Uint8Array) {
    const w = this.waiters.shift();
    if (w) w.ok(m); else this.messages.push(m);
  }

  next(): Promise<Uint8Array> {
    const m = this.messages.shift();
    if (m) return Promise.resolve(m);
    if (this.closed) return Promise.reject(new Error(this.why));
    return new Promise((ok, fail) => this.waiters.push({ ok, fail }));
  }

  end(why?: string) {
    if (why && !this.closed) this.why = why;
    this.closed = true;
    for (const w of this.waiters.splice(0)) w.fail(new Error(this.why));
  }
}


// A bridge socket's opening: rejects with the bridge's reason (it closes with one when it cannot reach the device),
// or after 8 s without an answer.
const OPEN_MS = 8000;
export function bridgeOpened(ws: WebSocket) {
  return new Promise<void>((ok, fail) => {
    const timer = setTimeout(() => { ws.close(); fail(new Error('no answer from the bridge')); }, OPEN_MS);
    ws.addEventListener('open', () => { clearTimeout(timer); ok(); });
    ws.addEventListener('close', (e) => { clearTimeout(timer); fail(new Error(e.reason || 'the bridge refused the connection')); });
  });
}

// A bridge socket feeding `inbox`; when the bridge closes it (with its reason, when it cannot reach the device or the
// device dropped the connection), the inbox ends and `onClose` hears why, unless the inbox had ended already.
export function bridgeInbox(ws: WebSocket, inbox: Inbox, onClose: (why: string) => void) {
  ws.binaryType = 'arraybuffer';
  ws.addEventListener('message', (e) => inbox.push(new Uint8Array(e.data as ArrayBuffer)));
  ws.addEventListener('close', (e) => {
    if (inbox.closed) return;
    const why = e.reason || 'the bridge closed the connection';
    inbox.end(why);
    onClose(why);
  });
}
