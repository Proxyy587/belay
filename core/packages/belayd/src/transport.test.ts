import { afterEach, describe, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { connect as netConnect } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { isLive, clearStale, defaultStateRoot, dialBun, dialNode, endpointAt, listenAt, transportMode, type Listener } from "./transport";

const dir = () => mkdtempSync(join(tmpdir(), "belay-tr-"));
const stops: Listener[] = [];
afterEach(() => { for (const l of stops.splice(0)) l.stop(true); });

// An echo server: replies "echo:<line>" per line, so we can tell a connection reached the handlers.
const echo = () => ({
  open(s: any) { s.data = { buf: "" }; },
  data(s: any, chunk: Buffer) {
    s.data.buf += chunk.toString();
    let nl: number;
    while ((nl = s.data.buf.indexOf("\n")) >= 0) { const l = s.data.buf.slice(0, nl); s.data.buf = s.data.buf.slice(nl + 1); s.write(`echo:${l}\n`); }
  },
});

function rawTcp(port: number, send: string, waitMs = 400): Promise<{ got: string; closed: boolean }> {
  return new Promise((resolve) => {
    let got = "", closed = false;
    const s = netConnect({ port, host: "127.0.0.1" });
    s.on("connect", () => { if (send) s.write(send); });
    s.on("data", (d) => { got += d.toString(); });
    s.on("close", () => { closed = true; });
    s.on("error", () => { closed = true; });
    setTimeout(() => { s.destroy(); resolve({ got, closed }); }, waitMs);
  });
}

describe("transport mode", () => {
  test("unix on Mac and Linux, tcp on Windows, env overrides", () => {
    expect(transportMode({}, "darwin")).toBe("unix");
    expect(transportMode({}, "linux")).toBe("unix");
    expect(transportMode({}, "win32")).toBe("tcp");
    expect(transportMode({ BELAY_TRANSPORT: "tcp" }, "darwin")).toBe("tcp");
    expect(transportMode({ BELAY_TRANSPORT: "unix" }, "win32")).toBe("unix");
  });
  test("state root per platform", () => {
    expect(defaultStateRoot("/h", {}, "darwin")).toBe("/h/Library/Application Support/Belay");
    expect(defaultStateRoot("/h", {}, "linux")).toBe("/h/.config/Belay");
    expect(defaultStateRoot("C:\\u", { APPDATA: "C:\\u\\AppData\\Roaming" }, "win32")).toBe("C:\\u\\AppData\\Roaming\\Belay");
  });
});

describe("unix mode (the Mac default) is unchanged", () => {
  test("a 0600 socket, no token, round trip", async () => {
    const p = join(dir(), "a.sock");
    stops.push(listenAt(p, echo(), "unix"));
    expect(statSync(p).isSocket()).toBe(true);
    expect(statSync(p).mode & 0o777).toBe(0o600);
    expect(endpointAt(p)).toEqual({ unix: p });
    let got = "";
    const done = new Promise<void>((r) => { dialBun(p, { open(s) { s.write("hi\n"); }, data(_s, c) { got += c.toString(); r(); }, close() {}, } as any); });
    await done;
    expect(got).toBe("echo:hi\n");
  });
});

describe("tcp mode: loopback + token", () => {
  test("binds 127.0.0.1 only and writes a 0600 endpoint file", () => {
    const p = join(dir(), "a.sock");
    const l = listenAt(p, echo(), "tcp"); stops.push(l);
    expect(l.hostname).toBe("127.0.0.1");
    expect(l.port).toBeGreaterThan(0);
    expect(statSync(p).isFile()).toBe(true);
    expect(statSync(p).mode & 0o777).toBe(0o600);
    const j = JSON.parse(readFileSync(p, "utf8"));
    expect(j).toMatchObject({ belay: "tcp", host: "127.0.0.1", port: l.port });
    expect(j.token.length).toBeGreaterThanOrEqual(32);
  });

  test("good token via dialBun and dialNode", async () => {
    const p = join(dir(), "a.sock");
    stops.push(listenAt(p, echo(), "tcp"));
    let got = "";
    await new Promise<void>((r) => { dialBun(p, { open(s) { s.write("one\n"); }, data(_s, c) { got += c.toString(); r(); }, close() {} } as any); });
    expect(got).toBe("echo:one\n");
    const n = dialNode(p);
    const back = await new Promise<string>((r) => { n.on("data", (d) => r(d.toString())); n.write("two\n"); });
    expect(back).toBe("echo:two\n");
    n.destroy();
  });

  test("data sent in the same packet as the token still arrives", async () => {
    const p = join(dir(), "a.sock");
    const l = listenAt(p, echo(), "tcp"); stops.push(l);
    const tok = JSON.parse(readFileSync(p, "utf8")).token;
    const r = await rawTcp(l.port!, `AUTH ${tok}\nfast\n`);
    expect(r.got).toBe("echo:fast\n");
  });

  test("a wrong token is closed and never reaches the handlers", async () => {
    const p = join(dir(), "a.sock");
    let opened = 0;
    const h = { ...echo(), open(s: any) { opened++; s.data = { buf: "" }; } };
    const l = listenAt(p, h, "tcp"); stops.push(l);
    const r = await rawTcp(l.port!, "AUTH nope\nsecret\n");
    expect(r.got).toBe("");
    expect(r.closed).toBe(true);
    expect(opened).toBe(0);
  });

  test("no token at all (a protocol line first) is rejected", async () => {
    const p = join(dir(), "a.sock");
    const l = listenAt(p, echo(), "tcp"); stops.push(l);
    const r = await rawTcp(l.port!, `{"v":1,"type":"x"}\n`);
    expect(r.got).toBe("");
    expect(r.closed).toBe(true);
  });

  test("a token that is only a prefix or has extra bytes is rejected", async () => {
    const p = join(dir(), "a.sock");
    const l = listenAt(p, echo(), "tcp"); stops.push(l);
    const tok = JSON.parse(readFileSync(p, "utf8")).token as string;
    expect((await rawTcp(l.port!, `AUTH ${tok.slice(0, -1)}\nx\n`)).got).toBe("");
    expect((await rawTcp(l.port!, `AUTH ${tok}x\nx\n`)).got).toBe("");
  });

  test("an oversized unauthenticated line is cut off", async () => {
    const p = join(dir(), "a.sock");
    const l = listenAt(p, echo(), "tcp"); stops.push(l);
    const r = await rawTcp(l.port!, "A".repeat(2000));
    expect(r.closed).toBe(true);
  });

  test("not reachable on another address (loopback only)", async () => {
    const p = join(dir(), "a.sock");
    const l = listenAt(p, echo(), "tcp"); stops.push(l);
    const { networkInterfaces } = await import("node:os");
    const lan = Object.values(networkInterfaces()).flat().find((i) => i && !i.internal && i.family === "IPv4")?.address;
    if (!lan) return; // no external interface here (CI sandbox): the 127.0.0.1 bind assertion above covers it
    const refused = await new Promise<boolean>((r) => {
      const s = netConnect({ port: l.port!, host: lan });
      s.on("connect", () => { s.destroy(); r(false); });
      s.on("error", () => r(true));
    });
    expect(refused).toBe(true);
  });

  test("each listener gets its own token and stop removes the endpoint", () => {
    const d = dir();
    const a = listenAt(join(d, "a.sock"), echo(), "tcp"), b = listenAt(join(d, "b.sock"), echo(), "tcp"); stops.push(a, b);
    const ta = JSON.parse(readFileSync(join(d, "a.sock"), "utf8")).token, tb = JSON.parse(readFileSync(join(d, "b.sock"), "utf8")).token;
    expect(ta).not.toBe(tb);
    a.stop(true);
    expect(endpointAt(join(d, "a.sock"))).toBeNull();
  });

  test("a stale endpoint file is replaced, a stranger file is never touched", () => {
    const d = dir();
    const p = join(d, "a.sock");
    stops.push(listenAt(p, echo(), "tcp"));
    stops.push(listenAt(p, echo(), "tcp")); // restart over the old endpoint file
    const other = join(d, "notes.txt");
    writeFileSync(other, "mine");
    expect(() => clearStale(other)).toThrow(/not a socket/);
    expect(readFileSync(other, "utf8")).toBe("mine");
  });

  test("a client finds the new port after a restart", async () => {
    const p = join(dir(), "a.sock");
    const first = listenAt(p, echo(), "tcp");
    first.stop(true);
    stops.push(listenAt(p, echo(), "tcp"));
    const n = dialNode(p);
    expect(await new Promise<string>((r) => { n.on("data", (d) => r(d.toString())); n.write("again\n"); })).toBe("echo:again\n");
    n.destroy();
  });

  test("dialing a path with nothing there fails", async () => {
    await expect(dialBun(join(dir(), "none.sock"), { data() {} } as any)).rejects.toThrow(/ENOENT/);
  });
});

describe("isLive", () => {
  test("a listening daemon is live, a leftover socket file and an empty path are not", async () => {
    const p = join(dir(), "a.sock");
    expect(await isLive(p)).toBe(false);
    const l = listenAt(p, echo());
    stops.push(l);
    expect(await isLive(p)).toBe(true);
    l.stop(true);
    expect(await isLive(p)).toBe(false);
  });
});
