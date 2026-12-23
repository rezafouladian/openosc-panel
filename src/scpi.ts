// SCPI message framing, shared by the panels that speak SCPI over a socket (Tektronix, Siglent SDM / SDS): an answer is
// text, a quoted string (may hold ';' or '\n'), or a binary block '#N<N digits: length><bytes>', possibly several joined
// by ';', ended by '\n'.

const SEMI = 0x3b, NL = 0x0a, QUOTE = 0x22, HASH = 0x23;

// Skip the blank lines that can follow a waveform on the SDS.
export const realMessage = (m: Uint8Array) => m.some((b) => b !== NL && b !== 0x0d);

// Where the definite-length block starting at b[at] ('#') ends, or -1 while incomplete.
function blockEnd(b: Uint8Array, at: number) {
  if (at + 2 > b.length) return -1;
  const n = parseInt(String.fromCharCode(b[at + 1]), 16);
  if (!(n > 0)) throw new Error('indefinite-length SCPI block');
  if (at + 2 + n > b.length) return -1;
  const digits = String.fromCharCode(...b.subarray(at + 2, at + 2 + n));
  if (!/^\d+$/.test(digits)) throw new Error('Invalid SCPI block length');
  const end = at + 2 + n + Number(digits);
  return end > b.length ? -1 : end;
}

// The first message's length in `b` with its '\n', or -1 while incomplete. '#' counts as a block only at a unit's start
// (the message's or after ';'): elsewhere it is text (a file name). `blockAnywhere`: it always does (the SDS's
// "C1:WF DAT2,#9…").
export function scpiCut(b: Uint8Array, blockAnywhere = false) {
  let i = 0, unitStart = true;
  while (i < b.length) {
    const c = b[i];
    if (c === HASH && (unitStart || blockAnywhere)) {
      const end = blockEnd(b, i);
      if (end < 0) return -1;
      i = end;
      unitStart = false;
      continue;
    }
    if (c === QUOTE) {
      const close = b.indexOf(QUOTE, i + 1);
      if (close < 0) return -1;
      i = close + 1;
      unitStart = false;
      continue;
    }
    if (c === NL) return i + 1;
    unitStart = c === SEMI;
    i++;
  }
  return -1;
}

// The block in `msg` (after any text head): its bytes; null when there is none.
export function blockOf(msg: Uint8Array) {
  const at = msg.indexOf(HASH);
  if (at < 0) return null;
  const end = blockEnd(msg, at);
  if (end < 0) return null;
  const n = parseInt(String.fromCharCode(msg[at + 1]), 16);
  return msg.subarray(at + 2 + n, end);
}

// A message's answers as text: several queries' answers are joined by ';'.
export function textOf(msg: Uint8Array): string[] {
  const i = msg[0] === HASH ? -1 : msg.indexOf(NL);
  return new TextDecoder().decode(i >= 0 ? msg.subarray(0, i) : msg).split(';').map((s) => s.trim()).filter(Boolean);
}

// A message's answers: text (quotes kept, as sent) or a block's bytes. Without '\n'.
export function units(msg: Uint8Array): (string | Uint8Array)[] {
  const out: (string | Uint8Array)[] = [];
  const dec = new TextDecoder();
  for (let start = 0; start < msg.length;) {
    const end = unitEnd(msg, start);
    out.push(msg[start] === HASH ? blockData(msg, start) : dec.decode(msg.subarray(start, end)).trim());
    if (msg[end] !== SEMI) break; // '\n' or the end
    start = end + 1;
  }
  return out;
}
function unitEnd(msg: Uint8Array, at: number) {
  if (msg[at] === HASH) return blockEnd(msg, at);
  for (let i = at; i < msg.length; i++) {
    if (msg[i] === QUOTE) i = msg.indexOf(QUOTE, i + 1) < 0 ? msg.length : msg.indexOf(QUOTE, i + 1);
    else if (msg[i] === SEMI || msg[i] === NL) return i;
  }
  return msg.length;
}
function blockData(msg: Uint8Array, at: number) {
  const n = parseInt(String.fromCharCode(msg[at + 1]), 16);
  return msg.subarray(at + 2 + n, blockEnd(msg, at));
}
