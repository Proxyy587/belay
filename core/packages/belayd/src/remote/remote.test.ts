import { afterAll, expect, test } from "bun:test";
import { createHmac, generateKeyPairSync, sign } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Devices } from "./devices";
import { RemoteService } from "./service";

const dirs: string[] = [];
const tmp = () => { const d = mkdtempSync(join(tmpdir(), "belay-remote-")); dirs.push(d); return d; };
afterAll(() => dirs.forEach((d) => rmSync(d, { recursive: true, force: true })));

/** A client: an Ed25519 key kept on its side, and a WebSocket. */
function makeKey() {
  const { publicKey, privateKey } = generateKeyPairSync("ed25519");
  const raw = Buffer.from(publicKey.export({ format: "jwk" }).x!, "base64url");
  return { raw, pub: raw.toString("base64"), sign: (nonce: string) => sign(null, Buffer.from(nonce, "base64"), privateKey).toString("base64") };
}

class Client {
  msgs: any[] = [];
  private waiters: ((m: any) => void)[] = [];
  closed = false;
  private constructor(private ws: WebSocket) {
    ws.onmessage = (e) => { const m = JSON.parse(String(e.data)); const w = this.waiters.shift(); if (w) w(m); else this.msgs.push(m); };
    ws.onclose = () => { this.closed = true; for (const w of this.waiters.splice(0)) w({ type: "closed" }); };
  }
  static open(url: string): Promise<Client> { return new Promise((res, rej) => { const ws = new WebSocket(url); const c = new Client(ws); ws.onopen = () => res(c); ws.onerror = () => rej(new Error("connect failed")); }); }
  next(): Promise<any> { const m = this.msgs.shift(); if (m) return Promise.resolve(m); return new Promise((r) => { this.waiters.push(r); setTimeout(() => r({ type: "timeout" }), 4000).unref?.(); }); }
  send(m: object) { this.ws.send(JSON.stringify(m)); }
  close() { this.ws.close(); }
}

test("pairing: right code enrols, the code is single use, wrong codes burn it", () => {
  let t = 1000;
  const d = new Devices(null, () => t);
  const k = makeKey();
  const nonce = Buffer.alloc(32, 7).toString("base64");
  expect(d.enrol("x", k.pub, nonce, "AAAA").ok).toBe(false); // no code yet
  const { code } = d.startPairing();
  const proof = createHmac("sha256", code).update(Buffer.from(nonce, "base64")).update(k.raw).digest("base64");
  const r = d.enrol("phone", k.pub, nonce, proof);
  expect(r.ok).toBe(true);
  expect(d.enrol("phone", k.pub, nonce, proof).ok).toBe(false); // burned
  expect(d.devices()).toHaveLength(1);

  d.startPairing();
  for (let i = 0; i < 5; i++) expect(d.enrol("evil", k.pub, nonce, Buffer.alloc(32).toString("base64")).ok).toBe(false);
  expect(d.pairing()).toBeNull(); // five wrong tries burn it

  const { expiresAt } = d.startPairing();
  t = expiresAt + 1;
  expect(d.pairing()).toBeNull(); // expired
});

test("the device file is 0600 and holds no private key or code", () => {
  const dir = tmp();
  const d = new Devices(join(dir, "devices.json"));
  const k = makeKey();
  const nonce = Buffer.alloc(32, 1).toString("base64");
  const { code } = d.startPairing();
  d.enrol("p", k.pub, nonce, createHmac("sha256", code).update(Buffer.from(nonce, "base64")).update(k.raw).digest("base64"));
  expect(statSync(join(dir, "devices.json")).mode & 0o777).toBe(0o600);
  expect(readFileSync(join(dir, "devices.json"), "utf8")).not.toContain(code);
});

test("a paired client lists workspaces and answers a card, and only with an offered option; revoke cuts it off", async () => {
  const dir = tmp();
  const approved: string[] = [];
  const svc = new RemoteService({
    stateDir: dir, override: { enabled: true, host: "127.0.0.1", port: 0 },
    workspaces: () => [{ id: "w1", title: "fix login", project: "app", branch: "belay/fix", state: "blocked", waiting: "Run bun test" }],
    approve: (w, id, o) => { approved.push(`${w}/${id}/${o}`); return true; },
    changed: () => {},
  });
  try {
    const url = `ws://${svc.state().listening}/ws`;
    svc.observe("w1", { kind: "approval", id: "a1", title: "Run bun test", detail: null, options: [{ id: "once", label: "Allow", allow: true }, { id: "deny", label: "Don't allow", allow: false }] });

    // Not paired: nothing works, and a wrong proof is refused.
    const anon = await Client.open(url);
    expect((await anon.next()).type).toBe("remote.challenge");
    anon.send({ type: "remote.workspaces" });
    expect((await anon.next()).type).toBe("remote.refused");

    const { code } = svc.startPairing();
    const k = makeKey();
    const bad = await Client.open(url);
    const bn = (await bad.next()).nonce;
    bad.send({ type: "remote.pair", name: "x", publicKey: k.pub, proof: createHmac("sha256", "00000000").update(Buffer.from(bn, "base64")).update(k.raw).digest("base64") });
    expect((await bad.next()).type).toBe("remote.refused");

    const c = await Client.open(url);
    const nonce = (await c.next()).nonce;
    c.send({ type: "remote.pair", name: "my phone", publicKey: k.pub, proof: createHmac("sha256", code).update(Buffer.from(nonce, "base64")).update(k.raw).digest("base64") });
    const paired = await c.next();
    expect(paired.type).toBe("remote.paired");
    c.send({ type: "remote.workspaces" });
    expect((await c.next()).workspaces[0].title).toBe("fix login");
    c.send({ type: "remote.cards" });
    expect((await c.next()).cards).toHaveLength(1);
    c.send({ type: "remote.card.answer", workspaceId: "w1", id: "a1", optionId: "always-forever" });
    expect((await c.next()).ok).toBe(false);
    expect(approved).toEqual([]);
    c.send({ type: "remote.card.answer", workspaceId: "w1", id: "a1", optionId: "once" });
    expect((await c.next()).ok).toBe(true);
    expect(approved).toEqual(["w1/a1/once"]);
    c.send({ type: "remote.card.answer", workspaceId: "w1", id: "a1", optionId: "once" });
    expect((await c.next()).ok).toBe(false); // already answered

    // Later connection: sign the nonce.
    const again = await Client.open(url);
    const n2 = (await again.next()).nonce;
    again.send({ type: "remote.auth", deviceId: paired.deviceId, signature: makeKey().sign(n2) }); // someone else's key
    expect((await again.next()).type).toBe("remote.refused");
    const again2 = await Client.open(url);
    const n3 = (await again2.next()).nonce;
    again2.send({ type: "remote.auth", deviceId: paired.deviceId, signature: k.sign(n3) });
    expect((await again2.next()).type).toBe("remote.ready");

    // Revoke: the live connection is closed and the key no longer works.
    expect(svc.revoke(paired.deviceId)).toBe(true);
    expect((await again2.next()).type).toBe("closed");
    const after = await Client.open(url);
    const n4 = (await after.next()).nonce;
    after.send({ type: "remote.auth", deviceId: paired.deviceId, signature: k.sign(n4) });
    expect((await after.next()).type).toBe("remote.refused");
  } finally { svc.close(); }
});

test("a browser (Origin header) is refused, and the listener is off by default", async () => {
  const off = new RemoteService({ stateDir: tmp(), workspaces: () => [], approve: () => false, changed: () => {} });
  expect(off.state().enabled).toBe(false);
  expect(off.state().listening).toBeNull();
  const on = new RemoteService({ stateDir: tmp(), override: { enabled: true, host: "127.0.0.1", port: 0 }, workspaces: () => [], approve: () => false, changed: () => {} });
  try {
    const r = await fetch(`http://${on.state().listening}/ws`, { headers: { Origin: "https://evil.example" } });
    expect(r.status).toBe(403);
  } finally { on.close(); }
});

test("headless belayd: a real process pairs a client over the network and lists workspaces", async () => {
  const dir = tmp();
  const proc = Bun.spawn(["bun", join(import.meta.dir, "../main.ts"), "--headless", "--listen", "127.0.0.1:0", "--pair", "--state-dir", dir], { stdout: "pipe", stderr: "pipe", stdin: "ignore", env: { ...process.env, HOME: dir } });
  try {
    let out = "";
    const reader = proc.stdout.getReader();
    const deadline = Date.now() + 15_000;
    while (!/pairing code: \d{8}/.test(out) && Date.now() < deadline) { const { value, done } = await reader.read(); if (done) break; out += new TextDecoder().decode(value); }
    const url = /ws:\/\/([^\s/]+)\/ws/.exec(out)?.[1];
    const code = /pairing code: (\d{8})/.exec(out)?.[1];
    expect(url).toBeTruthy();
    expect(code).toBeTruthy();
    const k = makeKey();
    const c = await Client.open(`ws://${url}/ws`);
    const nonce = (await c.next()).nonce;
    c.send({ type: "remote.pair", name: "laptop", publicKey: k.pub, proof: createHmac("sha256", code!).update(Buffer.from(nonce, "base64")).update(k.raw).digest("base64") });
    const paired = await c.next();
    expect(paired.type).toBe("remote.paired");
    c.send({ type: "remote.workspaces" });
    expect((await c.next()).workspaces).toEqual([]);
    c.send({ type: "remote.cards" });
    expect((await c.next()).cards).toEqual([]);
    c.close();
    // Reconnect with the key alone.
    const c2 = await Client.open(`ws://${url}/ws`);
    const n2 = (await c2.next()).nonce;
    c2.send({ type: "remote.auth", deviceId: paired.deviceId, signature: k.sign(n2) });
    expect((await c2.next()).type).toBe("remote.ready");
    expect(statSync(join(dir, "devices.json")).mode & 0o777).toBe(0o600);
    expect(statSync(join(dir, "belayd.sock")).mode & 0o777).toBe(0o600);
    c2.close();
  } finally { proc.kill(); await proc.exited; }
}, 30_000);
