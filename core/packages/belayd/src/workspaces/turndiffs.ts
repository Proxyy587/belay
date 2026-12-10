// What each agent turn changed in a workspace. At turn start and end the worktree is snapshotted into a git tree (through a
// throwaway index, so the real index, HEAD and working files are never touched); the turn's change is the diff between the two trees.
// Files git ignores are not part of it. Symlinks are stored as links, never followed. Everything runs inside the worktree.
import { chmodSync, copyFileSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { isAbsolute, join, resolve } from "node:path";
import type { TurnDiff, TurnDiffFile } from "@belay/protocol";
import { gitRunEnv } from "./git";
import { randomAlnum, validRelPath, validWorkspaceId } from "./names";

const TURN_ID = /^run-[0-9a-f]{10}$/;
const MAX_FILES = 300;

interface Snap { turnId: string; tree: string; startedAt: string; prompt: string; cwd: string }

export interface TurnDiffsDeps {
  /** Where patches are kept (one folder per workspace). */
  dir: string;
  /** The worktree of a workspace, or null when it is not one (a buddy's own folder, a gone workspace). */
  cwdOf(id: string): string | null;
  now?: () => Date;
  /** Turns kept per workspace; older ones are deleted. */
  keep?: number;
  /** A turn's stored patch is cut here (bytes of text). */
  maxPatchBytes?: number;
}

export class TurnDiffs {
  private snaps = new Map<string, Snap>();
  private keep: number;
  private maxPatch: number;
  private now: () => Date;
  constructor(private d: TurnDiffsDeps) {
    this.keep = d.keep ?? 40;
    this.maxPatch = d.maxPatchBytes ?? 400_000;
    this.now = d.now ?? (() => new Date());
  }

  /** Snapshot the worktree as the turn begins. Never throws: a failure just means this turn has no diff. */
  async begin(ws: string, turnId: string, prompt: string): Promise<void> {
    this.snaps.delete(ws);
    if (!validWorkspaceId(ws) || !TURN_ID.test(turnId)) return;
    const cwd = this.d.cwdOf(ws);
    if (!cwd || !existsSync(cwd)) return;
    const tree = await this.snapshot(cwd);
    if (!tree) return;
    this.snaps.set(ws, { turnId, tree, startedAt: this.now().toISOString(), prompt: prompt.replace(/\s+/g, " ").trim().slice(0, 300), cwd });
  }

  /** Snapshot again and keep the difference. Null when nothing changed or no snapshot was taken. */
  async end(ws: string, turnId: string): Promise<TurnDiff | null> {
    const snap = this.snaps.get(ws);
    if (!snap || snap.turnId !== turnId) return null;
    this.snaps.delete(ws);
    const after = await this.snapshot(snap.cwd);
    if (!after || after === snap.tree) return null;
    const ns = await gitRunEnv(["diff", "--numstat", "-z", "--no-renames", "--no-ext-diff", snap.tree, after], snap.cwd, {});
    if (ns.code !== 0) return null;
    const files: TurnDiffFile[] = [];
    let added = 0, removed = 0, more = false;
    for (const rec of ns.stdout.split("\0")) {
      const m = /^(-|\d+)\t(-|\d+)\t(.+)$/s.exec(rec);
      if (!m) continue;
      const binary = m[1] === "-";
      const a = binary ? 0 : Number(m[1]), r = binary ? 0 : Number(m[2]);
      added += a; removed += r;
      if (files.length >= MAX_FILES) { more = true; continue; }
      files.push({ path: m[3], added: a, removed: r, binary });
    }
    if (files.length === 0) return null;
    const p = await gitRunEnv(["diff", "--no-color", "--no-renames", "--no-ext-diff", "--no-textconv", snap.tree, after], snap.cwd, {});
    let patch = p.code === 0 ? p.stdout : "";
    let cut = more;
    if (patch.length > this.maxPatch) { patch = patch.slice(0, this.maxPatch); cut = true; }
    const turn: TurnDiff = { turnId, workspaceId: ws, prompt: snap.prompt, startedAt: snap.startedAt, endedAt: this.now().toISOString(), files, added, removed, truncated: cut };
    this.save(ws, turn, patch);
    return turn;
  }

  /** Newest first. */
  list(ws: string): TurnDiff[] {
    if (!validWorkspaceId(ws)) return [];
    return this.index(ws).slice().reverse();
  }

  /** One turn's patch, or only one file's part of it. */
  get(ws: string, turnId: string, path?: string): { turn: TurnDiff; diff: string; truncated: boolean } | null {
    if (!validWorkspaceId(ws) || !TURN_ID.test(turnId)) return null;
    if (path !== undefined && !validRelPath(path)) return null;
    const turn = this.index(ws).find((t) => t.turnId === turnId);
    if (!turn) return null;
    let patch = "";
    try { patch = readFileSync(join(this.d.dir, ws, `${turnId}.patch`), "utf8"); } catch { return null; }
    if (path === undefined) return { turn, diff: patch, truncated: turn.truncated };
    const head = `diff --git a/${path} b/${path}`;
    const parts = patch.split(/^(?=diff --git )/m);
    const hit = parts.find((x) => x.startsWith(head + "\n") || x.startsWith(head + "\r"));
    return { turn, diff: hit ?? "", truncated: turn.truncated && !hit };
  }

  private async snapshot(cwd: string): Promise<string | null> {
    const inside = await gitRunEnv(["rev-parse", "--is-inside-work-tree"], cwd, {});
    if (inside.code !== 0 || inside.stdout.trim() !== "true") return null;
    const gp = await gitRunEnv(["rev-parse", "--git-path", "index"], cwd, {});
    mkdirSync(this.d.dir, { recursive: true, mode: 0o700 });
    const tmp = join(this.d.dir, `.index-${process.pid}-${randomAlnum(8)}`);
    try {
      // Start from the real index so unchanged files are not hashed again; it is only copied, never written.
      const real = gp.code === 0 ? gp.stdout.trim() : "";
      const realPath = real ? (isAbsolute(real) ? real : resolve(cwd, real)) : "";
      if (realPath && existsSync(realPath)) copyFileSync(realPath, tmp);
      const env = { GIT_INDEX_FILE: tmp };
      const add = await gitRunEnv(["add", "-A", "--", "."], cwd, env, 60_000);
      if (add.code !== 0) return null;
      const wt = await gitRunEnv(["write-tree"], cwd, env);
      const tree = wt.stdout.trim();
      return wt.code === 0 && /^[0-9a-f]{40,64}$/.test(tree) ? tree : null;
    } finally {
      rmSync(tmp, { force: true });
    }
  }

  private index(ws: string): TurnDiff[] {
    try {
      const j = JSON.parse(readFileSync(join(this.d.dir, ws, "index.json"), "utf8"));
      return Array.isArray(j) ? j : [];
    } catch { return []; }
  }

  private save(ws: string, turn: TurnDiff, patch: string) {
    const dir = join(this.d.dir, ws);
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    const file = join(dir, `${turn.turnId}.patch`);
    writeFileSync(file, patch, { mode: 0o600 });
    const all = [...this.index(ws).filter((t) => t.turnId !== turn.turnId), turn];
    for (const old of all.splice(0, Math.max(0, all.length - this.keep))) rmSync(join(dir, `${old.turnId}.patch`), { force: true });
    const idx = join(dir, "index.json");
    const tmp = `${idx}.${process.pid}.tmp`;
    writeFileSync(tmp, JSON.stringify(all), { mode: 0o600 });
    renameSync(tmp, idx);
    chmodSync(idx, 0o600);
  }

  /** Forget a workspace's turns (it was archived). */
  forget(ws: string) {
    if (validWorkspaceId(ws)) rmSync(join(this.d.dir, ws), { recursive: true, force: true });
  }
}
