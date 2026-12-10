// Protocol v1, files subset: browse, find, search, read and write inside one workspace folder, and the dev ports its processes listen on.
// Additive within v1. Every path is relative to the workspace root; belayd refuses anything that resolves outside it.
import { z } from "zod";

const Ws = z.string().max(16);
const Rel = z.string().max(4096);

export const FileEntry = z.object({ name: z.string().max(255), dir: z.boolean(), size: z.number().int().nonnegative() });
export type FileEntry = z.infer<typeof FileEntry>;

export const SearchHit = z.object({ workspaceId: z.string(), path: z.string().max(500), line: z.number().int().positive(), text: z.string().max(300) });
export type SearchHit = z.infer<typeof SearchHit>;

export const DevPort = z.object({
  port: z.number().int().min(1).max(65535),
  pid: z.number().int().nonnegative(),
  /** The process name, as lsof reports it ("node", "bun"). */
  command: z.string().max(80),
  /** True when the repo's `.belay/config.toml` lists this port. */
  declared: z.boolean(),
});
export type DevPort = z.infer<typeof DevPort>;

export const FilesRequest = z.discriminatedUnion("type", [
  z.object({ type: z.literal("files.list"), workspaceId: Ws, dir: Rel.default("") }),
  /** Quick open: file paths matching a query, best first. */
  z.object({ type: z.literal("files.find"), workspaceId: Ws, query: z.string().max(200) }),
  /** Text search. Without workspaceId it covers every open workspace. */
  z.object({ type: z.literal("files.search"), workspaceId: Ws.optional(), query: z.string().min(1).max(200) }),
  z.object({ type: z.literal("files.read"), workspaceId: Ws, path: Rel }),
  /** `expectMtimeMs` is the modified time the editor loaded; if the file has changed since, nothing is written (files.conflict). `force` overwrites anyway. null = a new file. */
  z.object({ type: z.literal("files.write"), workspaceId: Ws, path: Rel, content: z.string().max(2_000_000), expectMtimeMs: z.number().nullable(), force: z.boolean().default(false) }),
  z.object({ type: z.literal("ports.list"), workspaceId: Ws }),
]);

export const FilesReply = z.discriminatedUnion("type", [
  z.object({ type: z.literal("files.list.result"), workspaceId: z.string(), dir: z.string(), entries: z.array(FileEntry) }),
  z.object({ type: z.literal("files.find.result"), workspaceId: z.string(), query: z.string(), paths: z.array(z.string().max(500)).max(50) }),
  z.object({ type: z.literal("files.search.result"), query: z.string(), hits: z.array(SearchHit).max(200), truncated: z.boolean() }),
  z.object({ type: z.literal("files.read.result"), workspaceId: z.string(), path: z.string(), content: z.string(), mtimeMs: z.number(), size: z.number().int(), binary: z.boolean(), truncated: z.boolean() }),
  z.object({ type: z.literal("files.write.result"), workspaceId: z.string(), path: z.string(), mtimeMs: z.number() }),
  z.object({ type: z.literal("files.conflict"), workspaceId: z.string(), path: z.string(), mtimeMs: z.number() }),
  z.object({ type: z.literal("files.refused"), workspaceId: z.string(), path: z.string(), why: z.string().max(400) }),
  z.object({ type: z.literal("ports.result"), workspaceId: z.string(), ports: z.array(DevPort).max(32) }),
]);
