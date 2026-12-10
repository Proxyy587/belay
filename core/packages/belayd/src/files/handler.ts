// Turns a files.* / ports.* request into its reply. The server only routes; every path decision is in files.ts.
import type { z } from "zod";
import type { FilesRequest } from "@belay/protocol";
import type { Workspace, Project } from "@belay/protocol";
import * as F from "./files";
import { devPorts } from "./ports";

type Req = z.infer<typeof FilesRequest>;
export interface FilesDeps {
  workspace(id: string): Workspace | undefined;
  workspaces(): Workspace[];
  /** Ports the repository's `.belay/config.toml` lists for this workspace's project. */
  declaredPorts(w: Workspace): number[];
}

export async function handleFiles(req: Req, d: FilesDeps): Promise<{ type: string; data: object }> {
  const refused = (workspaceId: string, path: string, why: string) => ({ type: "files.refused", data: { type: "files.refused", workspaceId, path, why } });
  if (req.type === "files.search") {
    const list = req.workspaceId ? [d.workspace(req.workspaceId)].filter((w): w is Workspace => !!w) : d.workspaces().filter((w) => !w.archived);
    const hits = (await Promise.all(list.map((w) => F.search(w.path, w.id, req.query, 60)))).flat();
    return { type: "files.search.result", data: { type: "files.search.result", query: req.query, hits: hits.slice(0, 200), truncated: hits.length > 200 } };
  }
  const w = d.workspace(req.workspaceId);
  const path = "path" in req ? req.path : "";
  if (!w || w.archived) return refused(req.workspaceId, path, "that workspace is gone");
  switch (req.type) {
    case "files.list": {
      const r = F.list(w.path, req.dir);
      return r.ok ? { type: "files.list.result", data: { type: "files.list.result", workspaceId: w.id, dir: req.dir, entries: r.value } } : refused(w.id, req.dir, r.why);
    }
    case "files.find": return { type: "files.find.result", data: { type: "files.find.result", workspaceId: w.id, query: req.query, paths: await F.find(w.path, req.query) } };
    case "files.read": {
      const r = F.read(w.path, req.path);
      return r.ok ? { type: "files.read.result", data: { type: "files.read.result", workspaceId: w.id, path: req.path, ...r.value } } : refused(w.id, req.path, r.why);
    }
    case "files.write": {
      const r = F.write(w.path, req.path, req.content, req.expectMtimeMs, req.force);
      if (!r.ok) return refused(w.id, req.path, r.why);
      if ("conflict" in r.value) return { type: "files.conflict", data: { type: "files.conflict", workspaceId: w.id, path: req.path, mtimeMs: r.value.conflict } };
      return { type: "files.write.result", data: { type: "files.write.result", workspaceId: w.id, path: req.path, mtimeMs: r.value.mtimeMs } };
    }
    case "ports.list": return { type: "ports.result", data: { type: "ports.result", workspaceId: w.id, ports: await devPorts(w.path, d.declaredPorts(w)) } };
  }
}
export type { Project };
