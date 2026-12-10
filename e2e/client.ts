// A tiny belayd client for live tests: one connection, every message kept, wait for the one you want.
export type Msg = { v: number; id?: string; type: string; data: any };
export class Client {
  msgs: Msg[] = [];
  private buf = "";
  private sock!: any;
  private n = 0;
  static async connect(path: string): Promise<Client> {
    const c = new Client();
    await new Promise<void>((res, rej) => {
      Bun.connect({ unix: path, socket: {
        open(s) { c.sock = s; res(); },
        data(_s, d) {
          c.buf += d.toString(); let i;
          while ((i = c.buf.indexOf("\n")) >= 0) { try { c.msgs.push(JSON.parse(c.buf.slice(0, i))); } catch { /* ignore */ } c.buf = c.buf.slice(i + 1); }
        },
        error(_s, e) { rej(e); },
      } }).catch(rej);
    });
    return c;
  }
  send(type: string, data: object = {}) { const id = `t${++this.n}`; this.sock.write(JSON.stringify({ v: 1, id, type, data }) + "\n"); return id; }
  /** Wait until a message matching `pred` arrives (also looks at ones already received after `from`). */
  async wait(pred: (m: Msg) => boolean, ms = 10_000, from = 0): Promise<Msg> {
    const t0 = Date.now();
    for (;;) {
      const m = this.msgs.slice(from).find(pred);
      if (m) return m;
      if (Date.now() - t0 > ms) throw new Error("timeout waiting; last types: " + this.msgs.slice(-5).map((x) => x.type).join(","));
      await Bun.sleep(25);
    }
  }
  /** Send and wait for the message of type `reply` (or an error). */
  async ask(type: string, data: object = {}, reply?: string, ms = 10_000): Promise<Msg> {
    const from = this.msgs.length; const id = this.send(type, data);
    const m = await this.wait((x) => (x.id === id) || (reply ? x.type === reply : false) || x.type === "error", ms, from);
    return m;
  }
  close() { try { this.sock.end(); } catch { /* */ } }
}
