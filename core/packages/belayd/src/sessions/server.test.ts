import { afterAll, beforeAll, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { CoreReply } from "@belay/protocol";
import type { Deps } from "../engines/detect";
import { startServer } from "../server";
import { dialBun } from "../transport";

// The session bus through the real server, over its sockets. The installer edits a TEMP home, never the real one.
const dir = mkdtempSync(join(tmpdir(), "belayd-sessions-"));
const home = join(dir, "home");
const sock = join(dir, "run", "b.sock");
const hookSock = join(dir, "run", "agent-hooks.sock");
const deps: Deps = { env: { PATH: "/bin" }, home, isExecutable: () => false, exec: async () => ({ code: 1, stdout: "", stderr: "" }) };
let server: ReturnType<typeof startServer>;
beforeAll(() => {
  mkdirSync(join(home, ".claude"), { recursive: true });
  writeFileSync(join(home, ".claude", "settings.json"), JSON.stringify({ hooks: { Stop: [{ hooks: [{ type: "command", command: "say done" }] }] } }, null, 2) + "\n");
  server = startServer({ socketPath: sock, deps, hooksHome: home, shim: ["/opt/belayd"], hold: { enabled: true, seconds: 20 } });
});
afterAll(() => server.stop());

/** Opens the shell socket, sends each request, and collects every line until `until` matches. */
function shell(reqs: { type: string; data?: object }[], until: (m: any) => boolean): Promise<any[]> {
  return new Promise((resolve, reject) => {
    const got: any[] = [];
    let buf = "";
    const timer = setTimeout(() => reject(new Error("timeout; got " + JSON.stringify(got.map((g) => g.type)))), 4000);
    dialBun(sock, {
        open(s) { reqs.forEach((r, i) => s.write(JSON.stringify({ v: 1, id: String(i), type: r.type, data: r.data ?? {} }) + "\n")); },
        data(s, c) {
          buf += c.toString();
          let nl;
          while ((nl = buf.indexOf("\n")) >= 0) {
            const m = JSON.parse(buf.slice(0, nl)); buf = buf.slice(nl + 1); got.push(m);
            if (until(m)) { clearTimeout(timer); s.end(); resolve(got); }
          }
        },
    });
  });
}
const hook = (event: string, payload: object) => new Promise<string>((resolve) => {
  let out = "";
  dialBun(hookSock, { open(s) { s.write(JSON.stringify({ v: 1, agent: "claude", event, env: {}, payload }) + "\n"); }, data(_s, c) { out += c; }, close() { resolve(out); } });
});

test.skipIf(process.platform === "win32")("the hook socket sits beside belayd's, 0600", () => {
  expect(statSync(hookSock).mode & 0o777).toBe(0o600);
});

test("sessions.list and the pushed events match protocol v1", async () => {
  const live = shell([{ type: "sessions.list" }], (m) => m.type === "session.updated" && m.data.session.id === "claude:a");
  await Bun.sleep(100);
  await hook("UserPromptSubmit", { session_id: "a", cwd: "/p/proj" });
  const got = await live;
  for (const m of got) expect(CoreReply.safeParse({ type: m.type, ...m.data }).success).toBe(true);
  const upd = got.find((m) => m.type === "session.updated")!;
  expect(upd.data.session.status).toBe("working");
  expect(upd.data.attention).toBe(0);
  const [list] = await shell([{ type: "sessions.list" }], (m) => m.type === "sessions.result");
  expect(list.data.sessions.some((s: any) => s.id === "claude:a")).toBe(true);
  expect(list.data.hold).toEqual({ enabled: true, seconds: 20 });
});

test("a held question is answered by sessions.answer from the shell, and only by it", async () => {
  const ask = hook("PermissionRequest", { session_id: "b", cwd: "/p", tool_name: "Bash", tool_input: { command: "make deploy" } });
  let requestId = "";
  for (let i = 0; i < 50 && !requestId; i++) {
    await Bun.sleep(40);
    const [r] = await shell([{ type: "sessions.list" }], (m) => m.type === "sessions.result");
    requestId = r.data.sessions.find((s: any) => s.id === "claude:b")?.pending?.requestId ?? "";
  }
  expect(requestId).not.toBe("");
  const answered = shell([{ type: "sessions.answer", data: { requestId, decision: "allow" } }], (m) => m.type === "session.updated");
  expect(JSON.parse(await ask).hookSpecificOutput.decision.behavior).toBe("allow");
  await answered;
  // a second answer is too late and says so
  const late = await shell([{ type: "sessions.answer", data: { requestId, decision: "allow" } }], (m) => m.type === "hooks.refused");
  expect(late.at(-1).type).toBe("hooks.refused");
});

test("turning the hold off is a shell request, and a bad request is refused", async () => {
  const [r] = await shell([{ type: "sessions.hold", data: { enabled: false } }], (m) => m.type === "sessions.result");
  expect(r.data.hold.enabled).toBe(false);
  expect((await shell([{ type: "sessions.answer", data: { requestId: "x", decision: "maybe" } }], (m) => m.type === "error"))[0].type).toBe("error");
  await shell([{ type: "sessions.hold", data: { enabled: true, seconds: 20 } }], (m) => m.type === "sessions.result");
});

test("hooks: status, preview, install with the digest, uninstall; your hooks stay", async () => {
  const file = join(home, ".claude", "settings.json");
  const original = readFileSync(file, "utf8");
  const [st] = await shell([{ type: "hooks.status" }], (m) => m.type === "hooks.status.result");
  expect(st.data.agents.find((a: any) => a.agent === "claude")).toMatchObject({ installed: false, foreignEntries: 1, fileExists: true });
  expect(CoreReply.safeParse({ type: st.type, ...st.data }).success).toBe(true);

  const [pv] = await shell([{ type: "hooks.preview", data: { agent: "claude", action: "install" } }], (m) => m.type === "hooks.preview.result");
  expect(pv.data.changed).toBe(true);
  expect(pv.data.diff).toContain("belay-managed-hook");
  expect(readFileSync(file, "utf8")).toBe(original);

  // without the digest of the preview you saw, nothing is written
  const bad = await shell([{ type: "hooks.install", data: { agent: "claude", expect: "0000" } }], (m) => m.type === "hooks.refused");
  expect(bad.at(-1).type).toBe("hooks.refused");
  expect(readFileSync(file, "utf8")).toBe(original);

  const ok = await shell([{ type: "hooks.install", data: { agent: "claude", expect: pv.data.digest } }], (m) => m.type === "hooks.changed");
  expect(ok.at(-1).data.agents.find((a: any) => a.agent === "claude").installed).toBe(true);
  expect(JSON.parse(readFileSync(file, "utf8")).hooks.Stop[0].hooks[0].command).toBe("say done");

  const [un] = await shell([{ type: "hooks.preview", data: { agent: "claude", action: "uninstall" } }], (m) => m.type === "hooks.preview.result");
  await shell([{ type: "hooks.uninstall", data: { agent: "claude", expect: un.data.digest } }], (m) => m.type === "hooks.changed");
  expect(readFileSync(file, "utf8")).toBe(original);
  expect(existsSync(join(home, ".codex"))).toBe(false); // Codex was never touched
});
