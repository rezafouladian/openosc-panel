// A SCPI session over the bridge's WebSocket (a browser cannot open a TCP port itself), or over USBTMC (usbtmc.ts:
// its link fits ScpiSocket): text commands out, whole response messages in, cut by the caller's framing (src/scpi.ts).
// Shared by the Siglent panels (src/sdm, src/sds, src/spd); the Tektronix one has its own session (TekConn: VXI-11 too).
import { bridgeInbox, bridgeOpened, Inbox } from '../inbox';
import { realMessage, units } from '../scpi';
import { TurnQueue } from './turn';

// A link: program messages out (each line one message), response messages in, whole.
type ScpiSocket = {
  send(lines: readonly string[]): Promise<void>;
  recv(ms: number): Promise<Uint8Array>;
  close(): void;
  onClose: ((why: string) => void) | null; // it went down by itself, and why (not called for close())
};

// The bridge's WebSocket to a device's SCPI port, its answers cut by `cut`. `skipBlank`: messages that are only
// newlines (a block's ending flag) are dropped. `url`: e.g. ws://localhost:8090/sdm?host=10.40.3.249
export async function wsScpiLink(url: string, cut: (b: Uint8Array) => number, why: string, skipBlank = false): Promise<ScpiSocket> {
  const ws = new WebSocket(url);
  const inbox = new Inbox(cut, false, why);
  const enc = new TextEncoder();
  const link: ScpiSocket = {
    async send(lines) {
      if (ws.readyState !== WebSocket.OPEN) throw new Error(why);
      ws.send(enc.encode(lines.join('\n') + '\n'));
    },
    async recv() {
      for (;;) {
        const m = await inbox.next();
        if (!skipBlank || realMessage(m)) return m;
      }
    },
    close() { inbox.end(why); ws.close(); },
    onClose: null,
  };
  bridgeInbox(ws, inbox, (why) => link.onClose?.(why));
  await bridgeOpened(ws);
  return link;
}

// The bridge's WebSocket URL for a device at `host`: `path` (e.g. '/sdm'). A page the bridge serves itself reaches it
// on its own origin (wss when the page is https).
export function bridgeWsUrl(bridge: string | undefined, host: string, path: string) {
  const b = bridge || (typeof location !== 'undefined' ? location.host : 'localhost:8090');
  const secure = typeof location !== 'undefined' && location.protocol === 'https:' && b === location.host;
  return `${secure ? 'wss' : 'ws'}://${b}${path}?host=${encodeURIComponent(host.trim())}`;
}

export class ScpiConn {
  private link: ScpiSocket;
  private turns = new TurnQueue();
  closed = false;
  onClose: ((why: string) => void) | null = null;

  constructor(link: ScpiSocket) {
    this.link = link;
    link.onClose = (why) => this.lost(why);
  }

  private lost(why: string) {
    if (this.closed) return;
    this.closed = true;
    this.link.close();
    this.onClose?.(why);
  }

  close() {
    if (this.closed) return;
    this.closed = true;
    this.link.close();
  }

  // After the answer on its way, if any (at most `ms`): closing under it leaves the instrument's server stuck.
  async closeAfterPending(ms: number) {
    await this.turns.settled(ms);
    this.close();
  }

  private inTurn<T>(run: () => Promise<T>): Promise<T> {
    return this.turns.run(run);
  }

  // Commands (no answer), each its own line.
  write(cmds: string | readonly string[]) {
    const list = typeof cmds === 'string' ? [cmds] : cmds;
    if (!list.length) return Promise.resolve();
    return this.inTurn(async () => {
      if (this.closed) throw new Error('SCPI link closed');
      await this.link.send(list);
    });
  }

  // One message of queries (joined with ';'); its raw answer. No answer in `ms` fails it and closes the session:
  // the answers would be out of step from then on.
  query(q: string, ms = 8000): Promise<Uint8Array> {
    return this.inTurn(async () => {
      if (this.closed) throw new Error('SCPI link closed');
      let timer: ReturnType<typeof setTimeout> | undefined;
      const late = new Promise<never>((_ok, fail) => {
        timer = setTimeout(() => fail(new Error(`no answer from the instrument to ${q.length > 60 ? q.slice(0, 57) + '…' : q} in ${ms / 1000} s`)), ms);
      });
      try {
        await this.link.send([q]);
        return await Promise.race([this.link.recv(ms), late]);
      } catch (e) {
        this.lost(e instanceof Error ? e.message : String(e));
        throw e;
      } finally {
        clearTimeout(timer);
      }
    });
  }

  // A text query's answers (a block's bytes come through as bytes).
  async answers(q: string, ms?: number) {
    return units(await this.query(q, ms));
  }
}
