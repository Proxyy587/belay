// Reads an optional `.belay/config.toml` from a repository. The file is the repository's text, not the user's, so it is only ever
// read and shown here; nothing in it runs until the user approves exactly this text for this project (see scripts.ts).
//
//   install  = "bun install"
//   setup    = ["cp .env.example .env", "bun run db:seed"]   # a list runs one after the other
//   run      = "bun dev"
//   teardown = "docker compose down"                          # `archive` is accepted as another name for it
//   ports    = [3000, 5173]
// The same keys under a `[scripts]` table work too.
import { createHash } from "node:crypto";
import { existsSync, readFileSync, realpathSync, statSync } from "node:fs";
import { isAbsolute, join, relative } from "node:path";
import type { ProjectScripts, RepoConfig } from "@belay/protocol";

const MAX_BYTES = 64 * 1024;
const empty: ProjectScripts = { install: "", setup: "", run: "", teardown: "" };

export const noRepoConfig = (): RepoConfig => ({ found: false, scripts: { ...empty }, ports: [], hash: "", approved: false });

const asScript = (v: unknown): string => {
  if (typeof v === "string") return v.trim().slice(0, 4000);
  if (Array.isArray(v) && v.every((x) => typeof x === "string")) return v.map((x: string) => x.trim()).filter(Boolean).join("\n").slice(0, 4000);
  return "";
};

/** Fingerprint of exactly what would run. Changing one character in the file changes it, so an approval never carries over. */
export function scriptsHash(s: ProjectScripts): string {
  return createHash("sha256").update(JSON.stringify([s.install, s.setup, s.run, s.teardown])).digest("hex").slice(0, 16);
}

export function readRepoConfig(projectPath: string, approvedHash: string): RepoConfig {
  const file = join(projectPath, ".belay", "config.toml");
  if (!existsSync(file)) return noRepoConfig();
  try {
    // A symlink must not lead out of the repository (it could point at any file on the Mac).
    const real = realpathSync(file);
    const rel = relative(realpathSync(projectPath), real);
    if (rel.startsWith("..") || isAbsolute(rel)) return { ...noRepoConfig(), found: true, error: ".belay/config.toml points outside the repository, so Belay ignores it" };
    const st = statSync(real);
    if (!st.isFile()) return { ...noRepoConfig(), found: true, error: ".belay/config.toml is not a file" };
    if (st.size > MAX_BYTES) return { ...noRepoConfig(), found: true, error: ".belay/config.toml is larger than 64 KB, so Belay ignores it" };
    const doc = (Bun as unknown as { TOML: { parse(s: string): unknown } }).TOML.parse(readFileSync(real, "utf8")) as Record<string, unknown>;
    const t = (doc.scripts && typeof doc.scripts === "object" ? { ...doc, ...(doc.scripts as object) } : doc) as Record<string, unknown>;
    const scripts: ProjectScripts = { install: asScript(t.install), setup: asScript(t.setup), run: asScript(t.run), teardown: asScript(t.teardown) || asScript(t.archive) };
    const ports = (Array.isArray(t.ports) ? t.ports : []).filter((p): p is number => Number.isInteger(p) && p >= 1 && p <= 65535).slice(0, 16);
    const any = Object.values(scripts).some(Boolean);
    const hash = any ? scriptsHash(scripts) : "";
    return { found: true, scripts, ports, hash, approved: any && hash === approvedHash };
  } catch (e) {
    return { ...noRepoConfig(), found: true, error: `.belay/config.toml could not be read: ${String(e instanceof Error ? e.message : e).split("\n")[0]!.slice(0, 160)}` };
  }
}
