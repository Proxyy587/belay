import { dialBun } from "../transport";
// T-05: buddies as contacts. A buddy has a job description, an agent, a model and a folder; they are kept across restarts, and
// templates start with a real job description. The registry rules, then the same over the real socket.
import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Buddy, CoreReply } from "@belay/protocol";
import type { Deps } from "../engines/detect";
import { ROLE_TEMPLATES } from "../packs/templates";
import { startServer } from "../server";
import { personaFor } from "./persona";
import { Registry } from "./registry";

const spec = (name: string, extra = {}) => ({ name, sprite: "pip", job: "does a thing", ...extra });

test("persona: the description is framed with the name and job; beepo and empty jobs add nothing", () => {
  const b = (o: object) => ({ id: "cap", name: "Cap", job: "ships", description: "", ...o });
  expect(personaFor(b({ description: "Be brief." }))).toContain("Be brief.");
  expect(personaFor(b({ description: "Be brief." }))).toContain("You are Cap");
  expect(personaFor(b({}))).toContain("Your job in one line: ships");
  expect(personaFor(b({ job: "" }))).toBeNull();
  expect(personaFor({ id: "beepo", name: "beepo", job: "routes what you ask", description: "" })).toBeNull();
  expect(personaFor(undefined)).toBeNull();
});

test("a buddy is made with a description, agent, model and folder", () => {
  const r = new Registry();
  const made = r.create("you", spec("Cap", { description: "  Be brief.  ", provider: "codex", model: "gpt-5", folder: "/tmp" }));
  expect(made.ok && made.value).toMatchObject({ description: "Be brief.", provider: "codex", model: "gpt-5", folder: "/tmp" });
});

test("bad extras are refused in words: unknown agent, relative folder, too long a description", () => {
  const r = new Registry();
  expect(r.create("you", spec("A1", { provider: "chatgpt" }))).toMatchObject({ ok: false });
  expect(r.create("you", spec("A2", { folder: "relative/dir" }))).toMatchObject({ ok: false });
  expect(r.create("you", spec("A3", { folder: "/a/../etc" }))).toMatchObject({ ok: false });
  expect(r.create("you", spec("A4", { description: "x".repeat(4001) }))).toMatchObject({ ok: false });
});

test("update changes only what is given; an empty string clears; reach and approval level are untouched", () => {
  const r = new Registry();
  r.create("you", spec("Cap", { tiers: ["observe", "errands"], autonomy: "edits", provider: "claude", model: "opus" }));
  const u = r.update("cap", { description: "New job", model: "" });
  expect(u.ok && u.value).toMatchObject({ description: "New job", provider: "claude", tiers: ["observe", "errands"], autonomy: "edits" });
  expect(u.ok && "model" in u.value).toBe(false);
  expect(r.update("nobody", { job: "x" })).toMatchObject({ ok: false });
  expect(r.update("cap", { provider: "bogus" })).toMatchObject({ ok: false });
});

test("the roster survives a restart, and an unreadable file starts clean", () => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "roster-")));
  const file = join(dir, "crew.json");
  const a = new Registry(file);
  a.create("you", spec("Cap", { description: "Be brief.", provider: "claude" }));
  a.update("beepo", { description: "Route kindly." });
  expect((statSync(file).mode & 0o777).toString(8)).toBe("600");
  const b = new Registry(file);
  expect(b.get("cap")).toMatchObject({ description: "Be brief.", provider: "claude" });
  expect(b.get("beepo")).toMatchObject({ description: "Route kindly.", tiers: ["observe"] });
  expect(b.buddies[0]!.id).toBe("beepo");
  b.remove("you", "cap");
  expect(new Registry(file).get("cap")).toBeUndefined();
  writeFileSync(file, "{not json");
  expect(new Registry(file).buddies.map((x) => x.id)).toEqual(["beepo"]);
});

test("an old roster file with no description still loads", () => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "roster-")));
  const file = join(dir, "crew.json");
  writeFileSync(file, JSON.stringify([{ id: "old", name: "Old", sprite: "pip", job: "j", engine: "rules", tiers: ["observe"], autonomy: "ask", createdBy: "you" }]));
  expect(new Registry(file).get("old")?.description).toBe("");
});

test("every starting role carries a real job description that names its job", () => {
  for (const t of ROLE_TEMPLATES) {
    const d = t.pack.buddy.description ?? "";
    expect(d.length).toBeGreaterThan(40);
    expect(d).toContain(t.pack.buddy.job);
  }
});

// ---- over the socket
const tmp = realpathSync(mkdtempSync(join(tmpdir(), "belayd-contacts-")));
const sock = join(tmp, "run", "b.sock");
const state = join(tmp, "state");
const deps: Deps = { env: { PATH: "/bin", USER: "u" }, home: "/h", isExecutable: () => false, exec: async () => ({ code: 1, stdout: "", stderr: "" }) };
let server: ReturnType<typeof startServer>;
const boot = () => startServer({ socketPath: sock, deps, stateDir: state, worktreeRoot: join(tmp, "wt"), maxAgents: 2 });
beforeAll(() => { server = boot(); });
afterAll(() => server.stop());

async function connect() {
  const got: any[] = []; let buf = "";
  const s = await dialBun(sock, { data(_s, c) { buf += c.toString(); let nl; while ((nl = buf.indexOf("\n")) >= 0) { got.push(JSON.parse(buf.slice(0, nl))); buf = buf.slice(nl + 1); } } });
  let n = 0;
  const call = async (type: string, data: object, replyType: string) => {
    const from = got.length; s.write(JSON.stringify({ v: 1, id: String(++n), type, data }) + "\n");
    const t = Date.now();
    for (;;) { const m = got.slice(from).find((x) => x.type === replyType); if (m) return m.data; if (Date.now() - t > 4000) throw new Error(`no ${replyType}: ` + JSON.stringify(got.slice(from).map((g) => g.type))); await new Promise((r) => setTimeout(r, 5)); }
  };
  return { got, call, close: () => s.end() };
}

test("socket: a template makes a buddy that already has its job description; update, refusal and restart", async () => {
  const c = await connect();
  const list = await c.call("buddy.template.list", {}, "buddy.template.result");
  expect(list.templates.every((t: any) => t.description.length > 40)).toBe(true);
  await c.call("buddy.template.use", { id: "reviewer" }, "crew.roster");
  const roster = await c.call("crew.list", {}, "crew.roster");
  const rev = roster.buddies.find((b: any) => b.id === "reviewer");
  expect(rev.description).toContain("Reviews code changes");
  expect(Buddy.safeParse(rev).success).toBe(true);

  const folder = join(tmp, "work");
  mkdirSync(folder);
  const after = await c.call("crew.buddy.update", { id: "reviewer", patch: { description: "Only review security.", provider: "claude", model: "sonnet", folder } }, "crew.roster");
  expect(after.buddies.find((b: any) => b.id === "reviewer")).toMatchObject({ description: "Only review security.", provider: "claude", model: "sonnet", folder });
  const renamed = await c.call("crew.buddy.update", { id: "reviewer", patch: { name: "Captain" } }, "crew.roster");
  expect(renamed.buddies.find((b: any) => b.id === "reviewer")).toMatchObject({ name: "Captain", description: "Only review security.", provider: "claude" });
  const refused = await c.call("crew.buddy.update", { id: "reviewer", patch: { folder: join(tmp, "nope") } }, "crew.refused");
  expect(refused.why).toContain("does not exist");
  for (const m of c.got) if (m.type !== "error" && m.data?.type) expect(CoreReply.safeParse(m.data).success).toBe(true);
  c.close();

  server.stop();
  server = boot();
  const c2 = await connect();
  const again = await c2.call("crew.list", {}, "crew.roster");
  expect(again.buddies.find((b: any) => b.id === "reviewer")).toMatchObject({ name: "Captain", description: "Only review security.", provider: "claude", model: "sonnet", folder });
  expect(readFileSync(join(state, "crew.json"), "utf8")).toContain("Only review security.");
  c2.close();
});

test("T-05: every starting role makes a careful buddy, and no skill is switched on for it", async () => {
  expect(ROLE_TEMPLATES.map((t) => t.id)).toEqual(expect.arrayContaining(["inbox", "planner", "reviewer"]));
  expect(ROLE_TEMPLATES.find((t) => t.id === "inbox")!.pack.buddy.name).toBe("Inbox helper");
  expect(ROLE_TEMPLATES.find((t) => t.id === "planner")!.pack.buddy.name).toBe("Daily planner");
  const c = await connect();
  let known = new Set((await c.call("crew.list", {}, "crew.roster")).buddies.map((x: any) => x.id));
  for (const t of ROLE_TEMPLATES) {
    const roster = await c.call("buddy.template.use", { id: t.id }, "crew.roster");
    const b = roster.buddies.find((x: any) => !known.has(x.id));   // the one that was just made (an earlier test may hold the plain name)
    known = new Set(roster.buddies.map((x: any) => x.id));
    expect(b, t.id).toBeTruthy();
    expect(b).toMatchObject({ autonomy: "ask", tiers: ["observe"], createdBy: "you" });
    expect(b.description.length).toBeGreaterThan(40);
    expect(b.provider).toBeUndefined();   // the shell's choice until the person picks one
    expect(b.folder).toBeUndefined();
  }
  const skills = await c.call("skills.list", {}, "skills.result");
  for (const sk of skills.skills) expect(sk.buddies, `skill ${sk.name} must start switched off`).toEqual([]);
  c.close();
});
