// One SCPI session with a Tektronix scope over a link: VXI-11 (vxi11.ts) or the socket server (TCP 4000) through the
// bridge (scripts/vb-bridge.mjs, paths /vxi11 and /tek, or `npm run dev`), or USBTMC over WebUSB (src/io/usbtmc.ts).
// Text commands out, whole response messages in.
// Everything goes out in turn, a write too: a message sent while an answer is still pending makes the scope drop that
// answer ("Query INTERRUPTED", event 410; seen on the MDO3104). A query left unanswered (the scope sends nothing for,
// e.g., CURVe? of a channel that is off) closes the link: the answers would be out of step from then on. Unless the link
// can clear the scope (VXI-11): then that query fails alone, and the link goes on.
import { bridgeInbox, bridgeOpened, Inbox } from '../../inbox';
import { TurnQueue } from '../../io/turn';
import { scpiCut, units, type TekVia } from '../model';

export const QUERY_MS = 5000;
type Answer = (string | Uint8Array)[];

// A query the scope gave no answer to within the link's own timeout (VXI-11's device_read): the link is fine.
export class NoAnswer extends Error {}

// A link: program messages out (each line one message), response messages in, whole.
export type TekLink = {
  via: TekVia;
  name: string; // what it is, shown: VXI-11, socket server, USBTMC
  send(lines: readonly string[]): Promise<void>;
  recv(ms: number): Promise<Uint8Array>; // the next response message, its '\n' included; `ms`: a link with its own timeout
  clear?(): Promise<void>; // a device clear: what the scope has in hand dropped (after a NoAnswer)
  close(): void;
  onClose: ((why: string) => void) | null; // it went down by itself, and why (not called for close())
};

// The bridge's socket to the scope's socket server: response messages cut from the byte stream (model.ts scpiCut).
// `url`: e.g. ws://localhost:8090/tek?host=10.0.0.5
export async function wsLink(url: string): Promise<TekLink> {
  const ws = new WebSocket(url);
  const inbox = new Inbox(scpiCut, false, 'Tektronix link closed');
  const enc = new TextEncoder();
  const link: TekLink = {
    via: 'net',
    name: 'socket server',
    async send(lines) {
      if (ws.readyState !== WebSocket.OPEN) throw new Error('Tektronix link closed');
      ws.send(enc.encode(lines.join('\n') + '\n'));
    },
    recv: () => inbox.next(),
    close() { inbox.end('Tektronix link closed'); ws.close(); },
    onClose: null,
  };
  bridgeInbox(ws, inbox, (why) => link.onClose?.(why));
  await bridgeOpened(ws);
  return link;
}

export class TekConn {
  private link: TekLink;
  private turns = new TurnQueue();
  closed = false;
  get clears() { return !!this.link.clear; } // an unanswered query fails alone, the link goes on
  slack = 0; // ms more for every answer: the scope is silent while it works out a narrow RBW's spectrum (rf.ts rfSlack)
  // The link went down by itself (or after an unanswered query), and why. Not called for close().
  onClose: ((why: string) => void) | null = null;

  constructor(link: TekLink) {
    this.link = link;
    link.onClose = (why) => this.lost(why);
  }

  get via() { return this.link.via; }
  get name() { return this.link.name; }

  private lost(why: string) {
    if (this.closed) return;
    this.closed = true;
    this.link.close();
    this.onClose?.(why);
  }

  // After the answer on its way, if any (at most `ms`): closing under it makes the scope log "Query INTERRUPTED".
  async closeAfterPending(ms: number) {
    await this.turns.settled(ms);
    this.close();
  }

  close() {
    if (this.closed) return;
    this.closed = true;
    this.link.close();
  }

  // In turn after everything sent before it.
  private inTurn<T>(run: () => Promise<T>): Promise<T> {
    return this.turns.run(run);
  }

  private send(lines: readonly string[]) {
    if (this.closed) throw new Error('Tektronix link closed');
    return this.link.send(lines);
  }

  // Commands (no answer), each its own line. Their errors go to the scope's event queue (`errors`). A link they fail on
  // is lost, as for a query: a sweep cut off there would else have ended before its socket says so, and no one told that
  // the generator may still be on.
  write(cmds: string | readonly string[]) {
    const list = typeof cmds === 'string' ? [cmds] : cmds;
    if (!list.length) return Promise.resolve();
    return this.inTurn(async () => {
      try { await this.send(list); } catch (e) {
        if (!(e instanceof NoAnswer)) this.lost(e instanceof Error ? e.message : String(e));
        throw e;
      }
    });
  }

  // One message of queries (joined with ';', each absolute with a leading ':' after the first); its answers.
  // A link that fails under it, or no answer in `limit` ms, closes the session; on a link that can clear the scope, no
  // answer fails the query alone (the link's own timeout, then a device clear: ~0.1 s on the MDO3104).
  query(q: string, limit = QUERY_MS): Promise<Answer> {
    return this.inTurn(async () => {
      const ms = limit + this.slack;
      const what = `no answer from the scope to ${q.length > 60 ? q.slice(0, 57) + '…' : q} in ${ms / 1000} s`;
      let timer: ReturnType<typeof setTimeout> | undefined;
      const late = new Promise<never>((_ok, fail) => {
        timer = setTimeout(() => fail(new Error(what)), this.link.clear ? ms + 3000 : ms); // a link with its own timeout: a lost one
      });
      try {
        await this.send([q]);
        return units(await Promise.race([this.link.recv(ms), late]));
      } catch (e) {
        if (e instanceof NoAnswer && this.link.clear && !this.closed) {
          await this.link.clear().catch((c) => { this.lost(c instanceof Error ? c.message : String(c)); throw c; });
          throw new NoAnswer(what);
        }
        this.lost(e instanceof Error ? e.message : String(e));
        throw e;
      } finally {
        clearTimeout(timer);
      }
    });
  }

  // The scope's event queue, emptied: the errors of commands since the last call (none: []).
  async errors(): Promise<string[]> {
    const [esr] = await this.query('*ESR?');
    if (!(+String(esr) & 0x3c)) return []; // QYE, DDE, EXE, CME
    // One answer: code,"text" pairs joined by commas (the text may hold ';'), e.g. 2244,"Source waveform is not active".
    const ev = (await this.query('ALLEv?')).map(String).join(';');
    return [...ev.matchAll(/(-?\d+),"((?:[^"]|"")*)"/g)].filter((m) => +m[1] !== 0).map((m) => `${m[1]} ${m[2].replace(/""/g, '"')}`);
  }
}
