// Checkpoints (B-070): before each of your messages, the files of a workspace are saved as a hidden commit, so you can rewind.
//
// How it stays out of your way: the checkpoint is built in a temporary copy of the index (GIT_INDEX_FILE), so your real index,
// your branch and HEAD are never touched. `git add -A` there picks up untracked files and skips ignored ones. The commit is
// kept alive by a ref under refs/belay/checkpoints/<workspace>/<turn>, which `git log`, branches and pushes never show.
//
// Restore is destructive to uncommitted work, so it only ever runs from a card the user answers (GitFlow.proposeExec, ADR 0005).
// Before it writes anything it saves the current files as an "undo" checkpoint. Only Belay's own worktrees are touched.
import { copyFileSync, existsSync, lstatSync, mkdtempSync, realpathSync, rmSync, rmdirSync, unlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, isAbsolute, join, relative, sep } from "node:path";
import type { CheckpointEntry, CheckpointFile, CheckpointPreview, PendingAction } from "@belay/protocol";
import type { Run } from "./git";
import type { GitFlow } from "./gitflow";
import { randomAlnum } from "./names";
import type { Result, Workspaces } from "./service";

const ok = <T>(value: T): Result<T> => ({ ok: true, value });
const no = (why: string): Result<never> => ({ ok: false, why });

export const DEFAULT_MAX_CHECKPOINTS = 50;
const DIFF_CAP = 400_000;
const TURN_ID = /^[0-9a-z]{9}-[0-9a-z]{3}$/;
const WS_ID = /^[a-z0-9][a-z0-9-]{0,39}$/;
const CHUNK = 200;
const IDENT = { GIT_AUTHOR_NAME: "Belay", GIT_AUTHOR_EMAIL: "belay@localhost", GIT_COMMITTER_NAME: "Belay", GIT_COMMITTER_EMAIL: "belay@localhost" };

let lastMs = 0;
/** Sorts by time as a plain string, and two made in the same millisecond still differ. */
export function newTurnId(): string {
  lastMs = Math.max(Date.now(), lastMs + 1);
  return `${lastMs.toString(36).padStart(9, "0")}-${randomAlnum(3).toLowerCase()}`;
}
const first = (s: string) => s.trim().split("\n")[0]?.slice(0, 300) || "git failed";
const oneLine = (s: string, n: number) => s.replace(/[\s\u0000-\u001f]+/g, " ").trim().slice(0, n);

export interface CheckpointOptions { ws: Workspaces; git: Run; /** Newest checkpoints kept per workspace. */ max?: number }

interface Change { status: "A" | "D" | "M" | "T"; path: string; skip: boolean }

export class Checkpoints {
  private chains = new Map<string, Promise<unknown>>();
  private max: number;
  constructor(private o: CheckpointOptions) { this.max = o.max ?? DEFAULT_MAX_CHECKPOINTS; }

  /** One operation at a time per workspace, so a take never sees a half-restored folder. */
  private lock<T>(id: string, f: () => Promise<T>): Promise<T> {
    const p = (this.chains.get(id) ?? Promise.resolve()).then(f, f);
    const tail = p.catch(() => {});
    this.chains.set(id, tail);
    void tail.then(() => { if (this.chains.get(id) === tail) this.chains.delete(id); });
    return p;
  }

  private target(id: string): Result<{ cwd: string }> {
    if (!WS_ID.test(id)) return no("no such workspace");
    const m = this.o.ws.managed(id);
    if (!m.ok) return no(`checkpoints only cover Belay's own workspace folders: ${m.why}`);
    return ok({ cwd: m.value.path });
  }
  private refOf(id: string, turnId: string) { return `refs/belay/checkpoints/${id}/${turnId}`; }
  private git(argv: string[], cwd: string, env?: Record<string, string>) { return this.o.git(argv, cwd, 60_000, env); }

  /** The files as they are now, as a git tree, built in a throwaway index. Nothing of yours is read for writing. */
  private async snapshotTree(cwd: string): Promise<Result<string>> {
    const dir = mkdtempSync(join(tmpdir(), "belay-ckpt-"));
    const idx = join(dir, "index");
    const env = { GIT_INDEX_FILE: idx };
    try {
      // Start from a copy of the real index so unchanged files are not re-read; `add -A` then makes it match the folder exactly.
      const real = await this.git(["rev-parse", "--path-format=absolute", "--git-path", "index"], cwd);
      const src = real.code === 0 ? real.stdout.trim() : "";
      if (src && existsSync(src)) copyFileSync(src, idx);
      else if ((await this.git(["rev-parse", "--verify", "--quiet", "HEAD"], cwd)).code === 0) {
        const rt = await this.git(["read-tree", "HEAD"], cwd, env);
        if (rt.code !== 0) return no(first(rt.stderr));
      }
      const add = await this.git(["add", "-A"], cwd, env);
      if (add.code !== 0) return no(first(add.stderr));
      const wt = await this.git(["write-tree"], cwd, env);
      if (wt.code !== 0) return no(first(wt.stderr));
      return ok(wt.stdout.trim());
    } finally { rmSync(dir, { recursive: true, force: true }); }
  }

  private async commitTree(id: string, cwd: string, tree: string, kind: "turn" | "undo", label: string, given?: string): Promise<Result<CheckpointEntry>> {
    const turnId = given ?? newTurnId();
    const parent = await this.git(["rev-parse", "--verify", "--quiet", "HEAD"], cwd);
    const args = ["-c", "commit.gpgsign=false", "commit-tree", tree, ...(parent.code === 0 ? ["-p", parent.stdout.trim()] : []), "-m", `belay ${kind} ${turnId} ${oneLine(label, 80)}`];
    const c = await this.git(args, cwd, IDENT);
    if (c.code !== 0) return no(first(c.stderr));
    const sha = c.stdout.trim();
    const u = await this.git(["update-ref", this.refOf(id, turnId), sha], cwd);
    if (u.code !== 0) return no(first(u.stderr));
    return ok({ turnId, kind, label: oneLine(label, 80), at: new Date().toISOString(), commit: sha.slice(0, 12) });
  }

  private async takeNow(id: string, cwd: string, label: string, kind: "turn" | "undo", turnId?: string): Promise<Result<CheckpointEntry>> {
    const tree = await this.snapshotTree(cwd);
    if (!tree.ok) return tree;
    const e = await this.commitTree(id, cwd, tree.value, kind, label, turnId);
    if (e.ok) await this.prune(id, cwd);
    return e;
  }

  /** Save the folder as it is, before a turn. Never touches your branch, HEAD or index. */
  take(id: string, label: string, kind: "turn" | "undo" = "turn", turnId?: string): Promise<Result<CheckpointEntry>> {
    const t = this.target(id);
    if (!t.ok) return Promise.resolve(t);
    if (turnId !== undefined && !TURN_ID.test(turnId)) return Promise.resolve(no("that is not a turn id"));
    return this.lock(id, () => this.takeNow(id, t.value.cwd, label, kind, turnId));
  }

  private async listNow(id: string, cwd: string): Promise<CheckpointEntry[]> {
    const r = await this.git(["for-each-ref", "--format=%(refname)%09%(objectname)%09%(creatordate:iso-strict)%09%(contents:subject)", `refs/belay/checkpoints/${id}/`], cwd);
    if (r.code !== 0) return [];
    const out: CheckpointEntry[] = [];
    for (const line of r.stdout.split("\n")) {
      const [ref, sha, at, subject = ""] = line.split("\t");
      const turnId = ref?.split("/").pop() ?? "";
      if (!TURN_ID.test(turnId) || !sha) continue;
      const m = subject.match(/^belay (turn|undo) \S+ ?(.*)$/);
      out.push({ turnId, kind: m?.[1] === "undo" ? "undo" : "turn", label: m?.[2] ?? "", at: at ?? "", commit: sha.slice(0, 12) });
    }
    return out.sort((a, b) => (a.turnId < b.turnId ? 1 : -1));
  }

  async list(id: string): Promise<Result<CheckpointEntry[]>> {
    const t = this.target(id);
    return t.ok ? ok(await this.listNow(id, t.value.cwd)) : t;
  }

  private async prune(id: string, cwd: string) {
    const all = await this.listNow(id, cwd);
    for (const old of all.slice(this.max)) await this.git(["update-ref", "-d", this.refOf(id, old.turnId)], cwd);
  }

  /** Drop every checkpoint of a workspace (when it is archived). */
  async forget(id: string): Promise<void> {
    if (!WS_ID.test(id)) return;
    const w = this.o.ws.workspace(id);
    if (!w || w.local) return;
    // The refs live in the project's repository, so this works after the worktree folder is gone.
    const cwd = this.o.ws.list().projects.find((p) => p.id === w.projectId)?.path ?? w.path;
    if (!existsSync(cwd)) return;
    await this.lock(id, async () => { for (const e of await this.listNow(id, cwd)) await this.git(["update-ref", "-d", this.refOf(id, e.turnId)], cwd); });
  }

  private async resolve(id: string, cwd: string, turnId: string): Promise<Result<{ commit: string; tree: string; entry: CheckpointEntry }>> {
    if (!TURN_ID.test(turnId)) return no("that is not a checkpoint");
    const entry = (await this.listNow(id, cwd)).find((e) => e.turnId === turnId);
    if (!entry) return no("that checkpoint is gone (only the most recent ones are kept)");
    const c = await this.git(["rev-parse", "--verify", "--quiet", `${this.refOf(id, turnId)}^{commit}`], cwd);
    const t = await this.git(["rev-parse", "--verify", "--quiet", `${this.refOf(id, turnId)}^{tree}`], cwd);
    if (c.code !== 0 || t.code !== 0) return no("that checkpoint is gone");
    return ok({ commit: c.stdout.trim(), tree: t.stdout.trim(), entry });
  }

  /** What changes going from `cur` to `target`, per file. Submodule entries are listed but never written. */
  private async changes(cwd: string, cur: string, target: string): Promise<Result<{ changes: Change[]; binary: Set<string> }>> {
    const raw = await this.git(["diff-tree", "-r", "-z", "--no-renames", cur, target], cwd);
    if (raw.code !== 0) return no(first(raw.stderr));
    const parts = raw.stdout.split("\0");
    const list: Change[] = [];
    for (let i = 0; i + 1 < parts.length; i += 2) {
      const meta = parts[i]!.match(/^:(\d+) (\d+) \S+ \S+ ([ADMT])/);
      if (!meta) continue;
      list.push({ status: meta[3] as Change["status"], path: parts[i + 1]!, skip: meta[1] === "160000" || meta[2] === "160000" });
    }
    const ns = await this.git(["diff", "--numstat", "-z", "--no-renames", "--no-ext-diff", cur, target], cwd);
    const binary = new Set<string>();
    for (const rec of ns.stdout.split("\0")) { const m = rec.match(/^-\t-\t(.+)$/s); if (m) binary.add(m[1]!); }
    return ok({ changes: list, binary });
  }

  private words(c: Change): CheckpointFile["change"] { return c.status === "A" ? "added" : c.status === "D" ? "deleted" : c.status === "T" ? "typechange" : "modified"; }

  /** What a restore would change, as files and a text diff. Changes nothing. */
  async preview(id: string, turnId: string): Promise<Result<CheckpointPreview>> {
    const t = this.target(id);
    if (!t.ok) return t;
    return this.lock(id, async () => {
      const cwd = t.value.cwd;
      const tg = await this.resolve(id, cwd, turnId);
      if (!tg.ok) return tg;
      const cur = await this.snapshotTree(cwd);
      if (!cur.ok) return cur;
      const ch = await this.changes(cwd, cur.value, tg.value.tree);
      if (!ch.ok) return ch;
      const d = await this.git(["diff", "--no-color", "--no-ext-diff", "--no-textconv", "--no-renames", cur.value, tg.value.tree], cwd);
      const truncated = d.stdout.length > DIFF_CAP;
      return ok({
        id, turnId, label: tg.value.entry.label, truncated, diff: d.stdout.slice(0, DIFF_CAP),
        files: ch.value.changes.filter((c) => !c.skip).map((c) => ({ path: c.path, change: this.words(c), binary: ch.value.binary.has(c.path) })).slice(0, 2000),
      });
    });
  }

  /** The card for a restore. Nothing is written until the card is answered; the answer re-checks that the files are as shown. */
  async propose(id: string, turnId: string, flow: GitFlow, origin: "you" | "agent", after?: () => Promise<{ ok: boolean; message: string }>): Promise<Result<PendingAction>> {
    const t = this.target(id);
    if (!t.ok) return t;
    const cwd = t.value.cwd;
    const made = await this.lock(id, async () => {
      const tg = await this.resolve(id, cwd, turnId);
      if (!tg.ok) return tg;
      const cur = await this.snapshotTree(cwd);
      if (!cur.ok) return cur;
      if (cur.value === tg.value.tree) return no("nothing to change: the files already match that point");
      const ch = await this.changes(cwd, cur.value, tg.value.tree);
      if (!ch.ok) return ch;
      return ok({ cur: cur.value, ch: ch.value, entry: tg.value.entry });
    });
    if (!made.ok) return made;
    const { cur, ch, entry } = made.value;
    const shown = ch.changes.filter((c) => !c.skip);
    const verb = (c: Change) => (c.status === "A" ? "bring back" : c.status === "D" ? "remove" : "change");
    const lines = [`Puts the files back as they were before: ${entry.label || "that message"}.`];
    for (const c of shown.slice(0, 12)) lines.push(`${verb(c)} ${c.path.slice(0, 300)}${ch.binary.has(c.path) ? " (binary)" : ""}`);
    if (shown.length > 12) lines.push(`and ${shown.length - 12} more ${shown.length - 12 === 1 ? "file" : "files"}`);
    lines.push("Uncommitted work in these files is replaced. Belay saves the current files first, so you can undo this.");
    lines.push("Your branch and commits do not move. Ignored files are left alone.");
    if (after) lines.push("Then your edited message is sent.");
    const title = `Rewind files to before "${entry.label.slice(0, 60) || "that message"}"`;
    return flow.proposeExec(id, "checkpoint.restore", origin, title, lines.slice(0, 20), async () => {
      const r = await this.restoreNow(id, turnId, cur);
      if (!r.ok) return { ok: false, message: r.why };
      if (!after) return { ok: true, message: r.value };
      const a = await after();
      return a.ok ? { ok: true, message: `${r.value} ${a.message}` } : { ok: false, message: `${r.value} The edited message was not sent: ${a.message}` };
    });
  }

  private inside(root: string, p: string) { const r = relative(root, p); return r !== "" && !r.startsWith("..") && !isAbsolute(r); }

  /** The write step. Only reached from an approved card. `expect` is the tree the card described. */
  private restoreNow(id: string, turnId: string, expect: string): Promise<Result<string>> {
    const t = this.target(id);
    if (!t.ok) return Promise.resolve(t);
    const cwd = t.value.cwd;
    return this.lock(id, async () => {
      const tg = await this.resolve(id, cwd, turnId);
      if (!tg.ok) return tg;
      const cur = await this.snapshotTree(cwd);
      if (!cur.ok) return cur;
      if (cur.value !== expect) return no("The files changed since this card was shown. Nothing was restored: ask again.");
      const ch = await this.changes(cwd, cur.value, tg.value.tree);
      if (!ch.ok) return ch;
      // The way back comes first (a failure here stops everything). `target` is held by sha, so pruning cannot lose it.
      const undo = await this.commitTree(id, cwd, cur.value, "undo", `Before rewinding to "${tg.value.entry.label.slice(0, 50)}"`);
      if (!undo.ok) return no(`Could not save the current files first, so nothing was restored (${undo.why})`);
      const todo = ch.value.changes.filter((c) => !c.skip);
      const realCwd = realpathSync(cwd);
      const safe = (p: string) => {
        if (!p || isAbsolute(p) || p.split("/").some((s) => s === ".." || s === ".git")) return null;
        const full = join(cwd, p);
        try { if (!this.inside(realCwd, join(realpathSync(dirname(full)), p.split("/").pop()!))) return null; } catch { /* a missing parent is fine: git creates it inside */ }
        return full;
      };
      // 1. remove what the checkpoint does not have, and anything that changes kind (file, link, folder)
      for (const c of todo) {
        if (c.status !== "D" && c.status !== "T") continue;
        const full = safe(c.path);
        if (!full) continue;
        try { if (lstatSync(full).isDirectory()) continue; unlinkSync(full); } catch { /* already gone */ }
        for (let d = dirname(full); this.inside(cwd, d); d = dirname(d)) { try { rmdirSync(d); } catch { break; } }
      }
      // 2. write what it has, through a throwaway index so yours is not read or changed
      const writes = todo.filter((c) => c.status !== "D" && safe(c.path)).map((c) => c.path);
      const dir = mkdtempSync(join(tmpdir(), "belay-ckpt-"));
      try {
        const env = { GIT_INDEX_FILE: join(dir, "index") };
        const rt = await this.git(["read-tree", tg.value.tree], cwd, env);
        if (rt.code !== 0) return no(`${first(rt.stderr)} (your files were saved as an undo point)`);
        for (let i = 0; i < writes.length; i += CHUNK) {
          const co = await this.git(["checkout-index", "-f", "--", ...writes.slice(i, i + CHUNK)], cwd, env);
          if (co.code !== 0) return no(`${first(co.stderr)} Some files may be half restored: use the undo point "${undo.value.label}".`);
        }
      } finally { rmSync(dir, { recursive: true, force: true }); }
      // 3. staged entries for exactly the files we changed go back to HEAD; other staged work is untouched
      const paths = todo.map((c) => c.path);
      for (let i = 0; i < paths.length; i += CHUNK) await this.git(["reset", "-q", "--", ...paths.slice(i, i + CHUNK)], cwd);
      const n = todo.length;
      return ok(`Restored ${n} ${n === 1 ? "file" : "files"}. Undo: rewind to "${undo.value.label}".`);
    });
  }
}
