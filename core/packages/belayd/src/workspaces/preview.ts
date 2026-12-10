// The preview deployment chip (B-097). When the branch has a pull request and the repo's host reports a successful deployment for its
// head commit (Vercel, Netlify and the like post one through GitHub's deployments API), its address shows in the browser pane as a
// chip. Read-only, through the user's own `gh` (ADR 0004), only when the pane asks, and only https addresses are ever returned.
import type { Run } from "./git";
import type { Result, Workspaces } from "./service";

export interface Preview { url: string; label: string }

const ok = <T>(value: T): Result<T> => ({ ok: true, value });

export function parseDeployments(text: string): { id: number; environment: string }[] {
  try {
    const rows = JSON.parse(text);
    if (!Array.isArray(rows)) return [];
    return rows.flatMap((r) => (r && Number.isInteger(r.id) && r.id > 0 ? [{ id: r.id as number, environment: typeof r.environment === "string" ? r.environment.slice(0, 80) : "" }] : []));
  } catch { return []; }
}

/** The address of the newest status when it says success, and only when it is https. */
export function parseStatusUrl(text: string): string | null {
  try {
    const rows = JSON.parse(text);
    const s = Array.isArray(rows) ? rows[0] : null;
    if (!s || s.state !== "success" || typeof s.environment_url !== "string") return null;
    const u = new URL(s.environment_url);
    return u.protocol === "https:" ? u.href : null;
  } catch { return null; }
}

export class PreviewUrl {
  private cache = new Map<string, { at: number; value: Preview | null }>();
  constructor(private o: { ws: Workspaces; gh: Run; ttlMs?: number }) {}

  async find(id: string, refresh = false): Promise<Result<Preview | null>> {
    const w = this.o.ws.live(id);
    if (!w.ok) return w;
    const hit = this.cache.get(id);
    if (!refresh && hit && Date.now() - hit.at < (this.o.ttlMs ?? 60_000)) return ok(hit.value);
    const value = await this.look(w.value.path);
    this.cache.set(id, { at: Date.now(), value });
    return ok(value);
  }

  private async look(cwd: string): Promise<Preview | null> {
    const pr = await this.o.gh(["pr", "view", "--json", "headRefOid,state"], cwd);
    if (pr.code !== 0) return null;
    let sha = "";
    try { sha = String(JSON.parse(pr.stdout).headRefOid ?? ""); } catch { return null; }
    if (!/^[0-9a-f]{40}$/.test(sha)) return null;
    const list = await this.o.gh(["api", `repos/{owner}/{repo}/deployments?sha=${sha}&per_page=10`], cwd);
    if (list.code !== 0) return null;
    // Newest first; a production deployment is never the preview of a branch unless nothing else is.
    const rows = parseDeployments(list.stdout).filter((d) => !/prod/i.test(d.environment)).slice(0, 5);
    for (const d of rows) {
      const st = await this.o.gh(["api", `repos/{owner}/{repo}/deployments/${d.id}/statuses?per_page=1`], cwd);
      const url = st.code === 0 ? parseStatusUrl(st.stdout) : null;
      if (url) return { url, label: d.environment || "Preview" };
    }
    return null;
  }
}
