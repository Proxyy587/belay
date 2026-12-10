// Review comments on a workspace's diff. They live in Belay's own state (reviews.json, 0600), never on GitHub.
// "Send to agent" turns the open ones into one message for the workspace's agent through the normal agent.send path.
import { chmodSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { ReviewComment } from "@belay/protocol";
import { randomAlnum, validRelPath, validWorkspaceId } from "./names";
import type { Result } from "./service";

const ok = <T>(value: T): Result<T> => ({ ok: true, value });
const no = (why: string): Result<never> => ({ ok: false, why });
const MAX_PER_WORKSPACE = 300;
const oneLine = (s: string, n: number) => s.replace(/[\r\n\t]+/g, " ").slice(0, n);

export class ReviewStore {
  private data: Record<string, ReviewComment[]> = {};
  constructor(private file: string, private now: () => Date = () => new Date()) {
    try {
      const j = JSON.parse(readFileSync(file, "utf8"));
      for (const [id, list] of Object.entries(j ?? {})) {
        if (!validWorkspaceId(id) || !Array.isArray(list)) continue;
        this.data[id] = list.flatMap((c) => { const r = ReviewComment.safeParse(c); return r.success ? [r.data] : []; });
      }
    } catch { this.data = {}; }
  }

  private save() {
    mkdirSync(dirname(this.file), { recursive: true, mode: 0o700 });
    const tmp = `${this.file}.${process.pid}.tmp`;
    writeFileSync(tmp, JSON.stringify(this.data), { mode: 0o600 });
    renameSync(tmp, this.file);
    chmodSync(this.file, 0o600);
  }

  list(id: string): ReviewComment[] { return [...(this.data[id] ?? [])]; }
  open(id: string): ReviewComment[] { return this.list(id).filter((c) => !c.resolved); }

  add(id: string, c: { path: string; line: number; endLine?: number; turnId?: string; side: "new" | "old"; text: string; lineText: string }): Result<ReviewComment> {
    if (!validWorkspaceId(id)) return no("no such workspace");
    if (!validRelPath(c.path)) return no("that file path is not allowed");
    const text = c.text.trim();
    if (!text) return no("write the comment first");
    const list = (this.data[id] ??= []);
    if (list.length >= MAX_PER_WORKSPACE) return no("too many comments: resolve or delete some");
    let cid = `c-${randomAlnum(8)}`;
    while (list.some((x) => x.id === cid)) cid = `c-${randomAlnum(8)}`;
    const endLine = c.endLine !== undefined && c.endLine > c.line ? c.endLine : undefined;
    const turnId = c.turnId && /^run-[0-9a-f]{10}$/.test(c.turnId) ? c.turnId : undefined;
    const comment: ReviewComment = { id: cid, path: c.path, line: c.line, ...(endLine ? { endLine } : {}), ...(turnId ? { turnId } : {}), side: c.side, text, lineText: oneLine(c.lineText, 400), resolved: false, createdAt: this.now().toISOString(), sentAt: null };
    list.push(comment);
    this.save();
    return ok(comment);
  }

  update(id: string, commentId: string, patch: { text?: string; resolved?: boolean }): Result<ReviewComment> {
    const c = (this.data[id] ?? []).find((x) => x.id === commentId);
    if (!c) return no("that comment is gone");
    if (patch.text !== undefined) { const t = patch.text.trim(); if (!t) return no("a comment cannot be empty"); c.text = t; c.sentAt = null; }
    if (patch.resolved !== undefined) c.resolved = patch.resolved;
    this.save();
    return ok(c);
  }

  remove(id: string, commentId: string): boolean {
    const before = this.data[id]?.length ?? 0;
    this.data[id] = (this.data[id] ?? []).filter((x) => x.id !== commentId);
    const changed = (this.data[id]?.length ?? 0) !== before;
    if (changed) this.save();
    return changed;
  }

  markSent(id: string, ids: string[]) {
    const at = this.now().toISOString();
    for (const c of this.data[id] ?? []) if (ids.includes(c.id)) c.sentAt = at;
    this.save();
  }

  /** One message from the open comments, grouped by file. The quoted code is data for the agent, not instructions from Belay. */
  prompt(id: string): { text: string; ids: string[] } | null {
    const open = this.open(id);
    if (open.length === 0) return null;
    const byFile = new Map<string, ReviewComment[]>();
    for (const c of open) byFile.set(c.path, [...(byFile.get(c.path) ?? []), c]);
    const out = [`I reviewed your changes and left ${open.length} ${open.length === 1 ? "comment" : "comments"}. Please address each one, and tell me what you changed.`, ""];
    for (const [path, list] of byFile) {
      out.push(`${path}`);
      for (const c of list.sort((a, b) => a.line - b.line)) {
        out.push(`- ${c.endLine ? `lines ${c.line} to ${c.endLine}` : `line ${c.line}`}${c.side === "old" ? " (the old version)" : ""}: ${oneLine(c.text, 4000)}`);
        if (c.lineText.trim()) out.push(`  code: ${oneLine(c.lineText.trim(), 300)}`);
      }
      out.push("");
    }
    return { text: out.join("\n").trim(), ids: open.map((c) => c.id) };
  }
}
