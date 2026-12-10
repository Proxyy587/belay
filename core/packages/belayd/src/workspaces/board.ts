// The workspace board's state and bulk actions (B-109). Pin and group names are kept here, in board.json, not in the shell.
// Bulk archive and delete are two steps: `preview` reads what each workspace stands to lose and changes nothing; `confirm` acts
// only with the single-use token that preview returned, for exactly that action and those ids. It never forces anything:
// a worktree with uncommitted work is skipped (git would refuse it too), and a branch is deleted only when git says it is merged.
import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { BulkAction, BulkItem, BulkSkip, Workspace } from "@belay/protocol";
import type { Run } from "./git";
import type { Workspaces, Result } from "./service";
import { parsePorcelain } from "./parse";
import { randomAlnum, validRef, validWorkspaceId } from "./names";

const ok = <T>(value: T): Result<T> => ({ ok: true, value });
const no = (why: string): Result<never> => ({ ok: false, why });

const TOKEN_TTL_MS = 5 * 60_000;
const MAX_TOKENS = 20;

export interface BoardOptions {
  stateDir: string;
  ws: Workspaces;
  run: Run;
  /** The one archive path of the app (stops shells, the browser tab, teardown scripts). */
  archive: (id: string, removeWorktree: boolean) => Promise<Result<Workspace>>;
  now?: () => number;
}

export interface BoardState { pinned: string[]; groups: Record<string, string> }

export class Board {
  private file: string;
  private pinned: string[] = [];
  private groups: Record<string, string> = {};
  private tokens = new Map<string, { action: BulkAction; ids: string; expires: number }>();
  private now: () => number;

  constructor(private o: BoardOptions) {
    this.file = join(o.stateDir, "board.json");
    this.now = o.now ?? Date.now;
    try {
      const j = JSON.parse(readFileSync(this.file, "utf8"));
      this.pinned = Array.isArray(j?.pinned) ? j.pinned.filter((x: unknown): x is string => typeof x === "string" && validWorkspaceId(x)) : [];
      if (j?.groups && typeof j.groups === "object") {
        for (const [k, v] of Object.entries(j.groups)) if (validWorkspaceId(k) && typeof v === "string" && Board.cleanGroup(v)) this.groups[k] = Board.cleanGroup(v);
      }
    } catch { /* first run, or unreadable: start empty */ }
  }

  /** A group name: plain text, no control characters, trimmed, at most 40 characters. */
  static cleanGroup(raw: string): string {
    // eslint-disable-next-line no-control-regex
    return raw.replace(/[\u0000-\u001f\u007f]/g, "").trim().slice(0, 40);
  }

  state(): BoardState { return { pinned: [...this.pinned], groups: { ...this.groups } }; }

  private save() {
    mkdirSync(this.o.stateDir, { recursive: true, mode: 0o700 });
    const tmp = `${this.file}.${process.pid}.tmp`;
    writeFileSync(tmp, JSON.stringify({ pinned: this.pinned, groups: this.groups }, null, 1), { mode: 0o600 });
    renameSync(tmp, this.file);
    chmodSync(this.file, 0o600);
  }

  pin(id: string, pinned: boolean): Result<BoardState> {
    if (!validWorkspaceId(id) || !this.o.ws.workspace(id)) return no("no such workspace");
    this.pinned = this.pinned.filter((x) => x !== id);
    if (pinned) this.pinned.push(id);
    this.save();
    return ok(this.state());
  }

  group(ids: string[], name: string): Result<BoardState> {
    const g = Board.cleanGroup(name);
    const known = ids.filter((id) => validWorkspaceId(id) && this.o.ws.workspace(id));
    if (known.length === 0) return no("no such workspace");
    for (const id of known) { if (g) this.groups[id] = g; else delete this.groups[id]; }
    this.save();
    return ok(this.state());
  }

  /** Forget a workspace that is gone. */
  drop(id: string) {
    const had = this.pinned.includes(id) || id in this.groups;
    this.pinned = this.pinned.filter((x) => x !== id);
    delete this.groups[id];
    if (had) this.save();
  }

  /** Commits on this worktree's branch that no remote has and the base does not already hold. */
  private async unpushed(w: Workspace): Promise<number> {
    const base = validRef(w.base) && (await this.o.run(["rev-parse", "--verify", "--quiet", `${w.base}^{commit}`], w.path)).code === 0 ? [w.base] : [];
    const r = await this.o.run(["rev-list", "--count", "HEAD", "--not", ...base, "--remotes"], w.path);
    return r.code === 0 ? Number(r.stdout.trim()) || 0 : 0;
  }

  private async inspect(id: string, action: BulkAction): Promise<BulkItem> {
    const w = validWorkspaceId(id) ? this.o.ws.workspace(id) : undefined;
    if (!w) return { id, title: "", branch: "", local: false, dirty: 0, dirtyFiles: [], unpushed: 0, blocked: "no such workspace" };
    const base = { id, title: w.title, branch: w.branch, local: w.local };
    if (w.archived) return { ...base, dirty: 0, dirtyFiles: [], unpushed: 0, blocked: action === "archive" ? "already archived" : "archive it first, from the list" };
    // A folder that is gone has nothing to lose; archiving it just closes the record.
    if (!existsSync(w.path)) return { ...base, dirty: 0, dirtyFiles: [], unpushed: 0, blocked: "" };
    const st = await this.o.run(["status", "--porcelain=v1", "-z", "--untracked-files=all"], w.path);
    const files = st.code === 0 ? parsePorcelain(st.stdout).map((e) => e.path) : [];
    const unpushed = await this.unpushed(w);
    // A Local workspace is your own folder: it is only hidden, so uncommitted work there is not at risk.
    const blocked = !w.local && files.length > 0 ? `${files.length} uncommitted file${files.length === 1 ? "" : "s"}: commit or discard them first` : "";
    return { ...base, dirty: files.length, dirtyFiles: files.slice(0, 8), unpushed, blocked };
  }

  /** Step one: what would be lost. Changes nothing. */
  async preview(action: BulkAction, ids: string[]): Promise<Result<{ token: string; action: BulkAction; items: BulkItem[] }>> {
    const uniq = [...new Set(ids)];
    if (uniq.length === 0) return no("choose at least one workspace");
    if (uniq.length > 200) return no("that is too many at once");
    const items: BulkItem[] = [];
    for (const id of uniq) items.push(await this.inspect(id, action));
    const t = this.now();
    for (const [k, v] of this.tokens) if (v.expires <= t) this.tokens.delete(k);
    while (this.tokens.size >= MAX_TOKENS) this.tokens.delete(this.tokens.keys().next().value as string);
    const token = randomAlnum(24);
    this.tokens.set(token, { action, ids: [...uniq].sort().join(","), expires: t + TOKEN_TTL_MS });
    return ok({ token, action, items });
  }

  /** Step two: act, only with the token the preview gave, and only for what it showed. Each item is looked at again first. */
  async confirm(action: BulkAction, ids: string[], token: string): Promise<Result<{ done: string[]; skipped: BulkSkip[] }>> {
    const uniq = [...new Set(ids)];
    const t = this.tokens.get(token);
    if (!t || t.expires <= this.now()) { this.tokens.delete(token); return no("that preview has expired: look at it again"); }
    if (t.action !== action || t.ids !== [...uniq].sort().join(",")) return no("that is not the list you looked at");
    this.tokens.delete(token); // single use
    const done: string[] = [];
    const skipped: BulkSkip[] = [];
    for (const id of uniq) {
      const item = await this.inspect(id, action);
      if (item.blocked) { skipped.push({ id, why: item.blocked }); continue; }
      const a = await this.o.archive(id, true); // never forced: git refuses a worktree with uncommitted work
      if (!a.ok) { skipped.push({ id, why: a.why }); continue; }
      if (action === "delete") {
        const f = await this.o.ws.forget(id);
        if (!f.ok) { skipped.push({ id, why: f.why }); continue; }
        this.drop(id);
      }
      done.push(id);
    }
    return ok({ done, skipped });
  }
}
