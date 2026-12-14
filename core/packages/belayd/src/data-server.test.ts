// The new messages over the real socket: reminders, reports, vault, backup, buddy packs, skills, notes import, providers. No model, no network.
import { afterAll, beforeAll, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { CoreReply } from "@belay/protocol";
import type { Deps } from "./engines/detect";
import { startServer } from "./server";
import { dialBun } from "./transport";

const tmp = realpathSync(mkdtempSync(join(tmpdir(), "belayd-data-")));
const sock = join(tmp, "run", "b.sock");
const state = join(tmp, "state");
const deps: Deps = { env: { PATH: "/bin", USER: "u" }, home: "/h", isExecutable: () => false, exec: async () => ({ code: 1, stdout: "", stderr: "" }) };
let server: ReturnType<typeof startServer>;
beforeAll(() => { server = startServer({ socketPath: sock, deps, stateDir: state, worktreeRoot: join(tmp, "wt"), maxAgents: 2 }); });
afterAll(() => server.stop());

async function connect() {
  const got: any[] = []; let buf = "";
  const s = await dialBun(sock, { data(_s, c) { buf += c.toString(); let nl; while ((nl = buf.indexOf("\n")) >= 0) { got.push(JSON.parse(buf.slice(0, nl))); buf = buf.slice(nl + 1); } } });
  let n = 0;
  const ask = (type: string, data: object = {}) => s.write(JSON.stringify({ v: 1, id: String(++n), type, data }) + "\n");
  const until = async (f: (m: any) => boolean, ms = 4000) => { const t = Date.now(); while (!got.some(f)) { if (Date.now() - t > ms) throw new Error("timeout: " + JSON.stringify(got.map((g) => g.type))); await new Promise((r) => setTimeout(r, 5)); } return got.find(f); };
  /** Ask and wait for the next message of this type that arrives after the question. */
  const call = async (type: string, data: object, replyType: string) => { const from = got.length; ask(type, data); const t = Date.now(); for (;;) { const m = got.slice(from).find((x) => x.type === replyType); if (m) return m.data; if (Date.now() - t > 4000) throw new Error(`no ${replyType}: ` + JSON.stringify(got.slice(from).map((g) => g.type))); await new Promise((r) => setTimeout(r, 5)); } };
  return { got, ask, until, call, close: () => s.end() };
}

test("every reply the server sends for the new messages is valid protocol", async () => {
  const c = await connect();
  await c.call("reminders.add", { text: "stretch", when: "in 20 minutes" }, "reminders.result");
  await c.call("reports.list", {}, "reports.result");
  await c.call("vault.save", { name: "gh", site: "github.com", username: "me", secret: "pw-secret-value" }, "vault.result");
  await c.call("providers.list", {}, "providers.result");
  await c.call("skills.templates", {}, "skills.templates.result");
  for (const m of c.got) if (m.type !== "error" && m.data?.type) expect(CoreReply.safeParse(m.data).success).toBe(true);
  c.close();
});

test("reminders: add, list, snooze, delete, and a refusal in words", async () => {
  const c = await connect();
  const added = await c.call("reminders.add", { text: "call mum", when: "tomorrow at 9" }, "reminders.result");
  const r = added.reminders.find((x: any) => x.text === "call mum");
  expect(r.next).toBeTruthy();
  const bad = await c.call("reminders.add", { text: "x", when: "whenever you like" }, "reminders.refused");
  expect(bad.why).toContain("in 20 minutes");
  const snoozed = await c.call("reminders.snooze", { id: r.id, minutes: 30 }, "reminders.result");
  expect(new Date(snoozed.reminders.find((x: any) => x.id === r.id).next).getTime()).toBeGreaterThan(Date.now() + 25 * 60_000);
  const gone = await c.call("reminders.delete", { id: r.id }, "reminders.result");
  expect(gone.reminders.some((x: any) => x.id === r.id)).toBe(false);
  expect(existsSync(join(state, "reminders.json"))).toBe(true);
  c.close();
});

test("reports: listed, read, located and deleted by name; traversal is refused", async () => {
  mkdirSync(join(state, "reports"), { recursive: true });
  writeFileSync(join(state, "reports", "2026-12-07-mugs.csv"), "a,b\n1,2");
  const c = await connect();
  const list = await c.call("reports.list", {}, "reports.result");
  expect(list.reports.map((x: any) => x.name)).toContain("2026-12-07-mugs.csv");
  expect((await c.call("reports.read", { name: "2026-12-07-mugs.csv" }, "reports.read.result")).text).toBe("a,b\n1,2");
  expect((await c.call("reports.path", { name: "2026-12-07-mugs.csv" }, "reports.path.result")).path).toBe(join(state, "reports", "2026-12-07-mugs.csv"));
  expect((await c.call("reports.read", { name: "../vault.key" }, "reports.refused")).why).toBeTruthy();
  const after = await c.call("reports.delete", { name: "2026-12-07-mugs.csv" }, "reports.result");
  expect(after.reports.length).toBe(0);
  c.close();
});

test("vault: the listing never carries the secret, and the file is encrypted", async () => {
  const c = await connect();
  await c.call("vault.save", { name: "mail", site: "https://mail.example.com/login", username: "me@x.com", secret: "correct-horse-vault" }, "vault.result");
  const listed = await c.call("vault.list", {}, "vault.result");
  expect(JSON.stringify(listed)).not.toContain("correct-horse-vault");
  expect(listed.entries.find((e: any) => e.name === "mail").site).toBe("mail.example.com");
  expect(readFileSync(join(state, "vault.json"), "utf8")).not.toContain("correct-horse-vault");
  expect(statSync(join(state, "vault.key")).mode & 0o777).toBe(0o600);
  expect((await c.call("vault.save", { name: "bad", site: "!!!", username: "", secret: "x" }, "vault.refused")).why).toBeTruthy();
  c.close();
});

test("backup: export, then restore after the data changed; wrong password and short password are refused", async () => {
  const c = await connect();
  const file = join(tmp, "b.belaybackup");
  await c.call("notes.add", { buddy: "beepo", kind: "fact", text: "kept in the backup" }, "notes.result");
  const out = await c.call("backup.export", { path: file, password: "a long enough password" }, "backup.done");
  expect(out.files).toBeGreaterThan(0);
  expect(statSync(file).mode & 0o777).toBe(0o600);
  expect(readFileSync(file).toString("utf8")).not.toContain("kept in the backup");
  const notesJson = join(state, "notes.json");
  writeFileSync(notesJson, "{}");
  expect((await c.call("backup.import", { path: file, password: "not the right password" }, "backup.refused")).why).toContain("wrong password");
  const back = await c.call("backup.import", { path: file, password: "a long enough password" }, "backup.done");
  expect(back.restartNeeded).toBe(true);
  expect(back.undoDir).toBeTruthy();
  expect(readFileSync(notesJson, "utf8")).toContain("kept in the backup");
  expect(CoreReply.safeParse({ type: "backup.refused", why: "x" }).success).toBe(true);
  c.close();
});

test("buddy pack: export one, import it as a new careful buddy with suggestions and skills that are off", async () => {
  const c = await connect();
  await c.call("crew.buddy.create", { by: "you", spec: { name: "Nova", sprite: "pip", job: "research", tiers: ["observe", "errands"], autonomy: "edits" } }, "crew.roster");
  await c.call("notes.add", { buddy: "nova", kind: "preference", text: "Likes short answers" }, "notes.result");
  const sk = await c.call("skills.save", { name: "Brief", description: "when asked for a brief", body: "write it short" }, "skills.result");
  await c.call("skills.enable", { id: sk.skills[0].id, buddy: "nova", on: true }, "skills.result");
  const file = join(tmp, "nova.belaybuddy");
  const out = await c.call("buddy.pack.export", { buddy: "nova", path: file }, "buddy.pack.done");
  expect(out).toEqual(expect.objectContaining({ notes: 1, skills: 1 }));
  const text = readFileSync(file, "utf8");
  expect(text).not.toContain("errands");
  const imp = await c.call("buddy.pack.import", { path: file }, "buddy.pack.done");
  expect(imp.name).toBe("Nova 2");
  const roster = c.got.filter((m) => m.type === "crew.roster").at(-1).data.buddies.find((b: any) => b.id === "nova-2");
  expect(roster.tiers).toEqual(["observe"]);
  expect(roster.autonomy).toBe("ask");
  const skills = await c.call("skills.list", {}, "skills.result");
  expect(skills.skills.some((x: any) => x.name === "Brief 2" && x.buddies.length === 0)).toBe(true);
  expect(c.got.some((m) => m.type === "notes.proposal" && m.data.proposal.buddy === "nova-2")).toBe(true);
  writeFileSync(join(tmp, "junk.belaybuddy"), '{"format":"belay-buddy","v":1,"buddy":{"name":"x","sprite":"pip","job":""},"notes":"no"}');
  expect((await c.call("buddy.pack.import", { path: join(tmp, "junk.belaybuddy") }, "buddy.pack.refused")).why).toContain("not a Crew buddy file");
  c.close();
});

test("a starting role makes a careful buddy; an unknown role is refused", async () => {
  const c = await connect();
  const list = await c.call("buddy.template.list", {}, "buddy.template.result");
  expect(list.templates.length).toBeGreaterThanOrEqual(5);
  const made = await c.call("buddy.template.use", { id: "reviewer" }, "buddy.pack.done");
  expect(made.name).toBe("Reviewer");
  const roster = c.got.filter((m) => m.type === "crew.roster").at(-1).data.buddies.find((b: any) => b.id === "reviewer");
  expect(roster.tiers).toEqual(["observe"]);
  expect(roster.autonomy).toBe("ask");
  expect((await c.call("buddy.template.use", { id: "nope" }, "buddy.pack.refused")).why).toContain("does not exist");
  c.close();
});

test("notes import makes suggestions only; skills and providers answer; a provider that is not there is refused with a reason", async () => {
  const c = await connect();
  const r = await c.call("notes.import", { buddy: "beepo", text: "- User prefers dark mode\n- Wife is named Ana" }, "notes.import.result");
  expect(r.proposed).toBe(2);
  const notes = await c.call("notes.list", { buddy: "beepo" }, "notes.result");
  expect(notes.notes.some((n: any) => n.text.includes("dark mode"))).toBe(false);
  expect(notes.proposals.length).toBeGreaterThanOrEqual(2);
  const refused = await c.call("providers.add", { name: "Nothing here", kind: "custom", baseUrl: "http://127.0.0.1:9/v1" }, "providers.refused");
  expect(refused.why).toContain("nothing answered");
  const rev = await c.call("skills.revisions", { id: (await c.call("skills.list", {}, "skills.result")).skills[0].id }, "skills.revisions.result");
  expect(rev.revisions).toEqual([]);
  c.close();
});

test("skills: import a SKILL.md folder over the socket (off for every buddy), export it back out (T-35)", async () => {
  const c = await connect();
  const src = join(tmp, "public-skills");
  mkdirSync(join(src, "pdf-tools"), { recursive: true });
  writeFileSync(join(src, "pdf-tools", "SKILL.md"), "---\nname: pdf-tools\ndescription: Use when working with PDFs\n---\n\n1. read it\n");
  const imp = await c.call("skills.import", { source: src }, "skills.imported");
  expect(imp.added).toEqual(["pdf-tools"]);
  const list = await c.call("skills.list", {}, "skills.result");
  const sk = list.skills.find((s: any) => s.name === "pdf-tools");
  expect(sk.buddies).toEqual([]);
  const out = join(tmp, "exported");
  const ex = await c.call("skills.export", { id: sk.id, folder: out }, "skills.exported");
  expect(readFileSync(join(ex.path, "SKILL.md"), "utf8")).toContain("read it");
  const bad = await c.call("skills.import", { source: join(tmp, "nope") }, "skills.refused");
  expect(bad.why).toContain("does not exist");
  expect(existsSync(join(state, "skills", "pdf-tools", "SKILL.md"))).toBe(true);
  c.close();
});

const TEAM = `---
format: belay-team
v: 1
name: Launch crew
---
## Zed
- sprite: sprout
- job: finds papers
- provider: claude-cli
- autonomy: routine
- apiKey: sk-ant-abcdefghijklmnopqrstuvwxyz123456

Keeps notes short.

### Routines
- daily 08:30 mon-fri: summarize new papers
`;

test("team pack: preview changes nothing, install needs the previewed hash, imported buddy starts careful, export strips paths", async () => {
  const c = await connect();
  const file = join(tmp, "team.md");
  writeFileSync(file, TEAM);
  const pv = await c.call("team.pack.preview", { path: file }, "team.pack.preview.result");
  expect(pv.diff[0]).toStartWith("+ buddy Zed");
  expect(pv.warnings.join("\n")).toMatch(/apiKey/);
  expect(JSON.stringify(pv)).not.toContain("sk-ant");
  const before = (await c.call("crew.list", {}, "crew.roster")).buddies.length;
  expect(before).toBe((await c.call("crew.list", {}, "crew.roster")).buddies.length);
  expect(c.got.some((m) => m.type === "crew.roster" && m.data.buddies.some((b: any) => b.id === "zed"))).toBe(false);

  expect((await c.call("team.pack.install", { path: file, hash: "0".repeat(64) }, "team.pack.refused")).why).toContain("changed");
  const done = await c.call("team.pack.install", { path: file, hash: pv.hash }, "team.pack.done");
  expect(done).toEqual(expect.objectContaining({ kind: "install", buddies: 1, routines: 1, notes: 1 }));
  const roster = await c.call("crew.list", {}, "crew.roster");
  const zed = roster.buddies.find((b: any) => b.id === "zed");
  expect(zed.tiers).toEqual(["observe"]);
  expect(zed.autonomy).toBe("ask");
  const rt = await c.call("crew.list", {}, "crew.routines");
  expect(rt.routines.some((r: any) => r.buddy === "zed" && r.goal === "summarize new papers" && !r.paused)).toBe(true);
  expect(c.got.some((m) => m.type === "notes.proposal" && m.data.proposal.buddy === "zed")).toBe(true);
  // a second install of the same file renames, never overwrites
  const pv2 = await c.call("team.pack.preview", { path: file }, "team.pack.preview.result");
  expect(pv2.buddies[0].willBeNamed).toBe("Zed 2");

  const out = join(tmp, "out.md");
  await c.call("crew.buddy.create", { by: "you", spec: { name: "Pathy", sprite: "pip", job: "opens /Users/me/proj" } }, "crew.roster");
  const ex = await c.call("team.pack.export", { path: out, buddies: ["pathy", "zed"] }, "team.pack.done");
  expect(ex).toEqual(expect.objectContaining({ kind: "export", buddies: 2, routines: 1 }));
  const md = readFileSync(out, "utf8");
  expect(md).toContain("## Pathy");
  expect(md).not.toContain("/Users/me");
  expect(statSync(out).mode & 0o077).toBe(0);
  expect((await c.call("team.pack.export", { path: out, buddies: ["nobody"] }, "team.pack.refused")).why).toContain("nobody");
  writeFileSync(join(tmp, "bad.md"), "just words");
  expect((await c.call("team.pack.preview", { path: join(tmp, "bad.md") }, "team.pack.refused")).why).toContain("not a Crew team file");
  for (const m of c.got) if (m.type !== "error" && m.data?.type) expect(CoreReply.safeParse(m.data).success).toBe(true);
  c.close();
});
