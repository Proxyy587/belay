// Bun's socket.write may accept only part of a large payload and expects the rest to be sent on `drain`. This keeps what is left per
// socket so a big reply (a long tool list, a big diff) is never cut short.
import type { Socket } from "bun";

const pending = new WeakMap<Socket<any>, Uint8Array[]>();
const enc = new TextEncoder();

export function writeAll(s: Socket<any>, text: string) {
  const q = pending.get(s);
  if (q) { q.push(enc.encode(text)); return; }
  const bytes = enc.encode(text);
  const n = s.write(bytes);
  if (n < bytes.length) pending.set(s, [bytes.subarray(Math.max(0, n))]);
}

/** Call from the socket's `drain` handler. */
export function drain(s: Socket<any>) {
  const q = pending.get(s);
  if (!q) return;
  while (q.length) {
    const head = q[0]!;
    const n = s.write(head);
    if (n < head.length) { q[0] = head.subarray(Math.max(0, n)); return; }
    q.shift();
  }
  pending.delete(s);
}
