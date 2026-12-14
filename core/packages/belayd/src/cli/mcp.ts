// `belay mcp`: the same abilities as the `belay` command, offered to another agent as an MCP server on stdio (docs/cli.md).
// Each tool runs the command with --json and returns its output, so the two can never disagree, and the same rules hold: it
// speaks protocol v1 over the 0600 socket, prints no secrets or message text, and anything that changes something (create,
// archive, send) raises a card in the Belay app and goes ahead only when a person allows it. No answer is a no.
import type { Io } from "./run";
import { run } from "./run";

interface Tool { name: string; description: string; props: Record<string, { type: "string" | "number" | "boolean"; description: string; enum?: string[] }>; required: string[]; argv(a: Record<string, unknown>): string[] | null }

const s = (a: Record<string, unknown>, k: string) => (typeof a[k] === "string" && (a[k] as string).trim() ? (a[k] as string) : null);
const TOOLS: Tool[] = [
  { name: "belay_status", description: "Is Belay running, and how busy is it.", props: {}, required: [], argv: () => ["status"] },
  { name: "belay_agents", description: "Agents installed on this Mac and the sessions in them.", props: {}, required: [], argv: () => ["agents", "list"] },
  { name: "belay_workspaces", description: "List Belay's workspaces (a task in its own copy of a project).", props: { archived: { type: "boolean", description: "Include archived ones." } }, required: [], argv: (a) => ["workspaces", "list", ...(a.archived === true ? ["--archived"] : [])] },
  {
    name: "belay_create_workspace", description: "Start a workspace in a project. The person is asked in the Belay app first.",
    props: { project: { type: "string", description: "Project id, name or path." }, title: { type: "string", description: "A short title." }, base: { type: "string", description: "Base branch." } }, required: ["project", "title"],
    argv: (a) => (s(a, "project") && s(a, "title") ? ["workspaces", "create", ...(s(a, "base") ? ["--base", s(a, "base")!] : []), "--", s(a, "project")!, s(a, "title")!] : null),
  },
  {
    name: "belay_send", description: "Send a message to a workspace's agent. The person is asked in the Belay app first.",
    props: { workspace: { type: "string", description: "Workspace id or exact title." }, text: { type: "string", description: "The message." }, agent: { type: "string", description: "Which agent answers, if not the default." } }, required: ["workspace", "text"],
    argv: (a) => (s(a, "workspace") && s(a, "text") ? ["send", ...(s(a, "agent") ? ["--agent", s(a, "agent")!] : []), "--", s(a, "workspace")!, s(a, "text")!] : null),
  },
  {
    name: "belay_wait", description: "Wait until a workspace's agent finishes its turn (settled) or needs a person (blocked). Never answers a card.",
    props: { workspace: { type: "string", description: "Workspace id or exact title." }, until: { type: "string", description: "What to wait for.", enum: ["settled", "blocked"] }, timeout_seconds: { type: "number", description: "1 to 3600. Default 600." } }, required: ["workspace", "until"],
    argv: (a) => (s(a, "workspace") && (a.until === "settled" || a.until === "blocked") ? ["wait", s(a, "workspace")!, "--until", a.until as string, "--timeout", String(Math.min(3600, Math.max(1, Number(a.timeout_seconds) || 600)))] : null),
  },
  { name: "belay_replies", description: "The agent's last reply text in a workspace.", props: { workspace: { type: "string", description: "Workspace id or exact title." }, last: { type: "number", description: "How many replies, 1 to 50. Default 1." } }, required: ["workspace"], argv: (a) => (s(a, "workspace") ? ["replies", "--last", String(Math.min(50, Math.max(1, Math.floor(Number(a.last)) || 1))), "--", s(a, "workspace")!] : null) },
  { name: "belay_ports", description: "Dev servers a workspace has running.", props: { workspace: { type: "string", description: "Workspace id or exact title." } }, required: ["workspace"], argv: (a) => (s(a, "workspace") ? ["ports", "--", s(a, "workspace")!] : null) },
  { name: "belay_terminals", description: "Terminals open in a workspace. With `terminal`, what that terminal shows now (read only).", props: { workspace: { type: "string", description: "Workspace id or exact title." }, terminal: { type: "string", description: "A terminal id to read." } }, required: ["workspace"], argv: (a) => (s(a, "workspace") ? (s(a, "terminal") ? ["terminals", "read", "--", s(a, "workspace")!, s(a, "terminal")!] : ["terminals", "list", "--", s(a, "workspace")!]) : null) },
  { name: "belay_archive_workspace", description: "Archive a workspace. The person is asked in the Belay app first.", props: { workspace: { type: "string", description: "Workspace id." }, remove_worktree: { type: "boolean", description: "Also delete its copy of the files." } }, required: ["workspace"], argv: (a) => (s(a, "workspace") ? ["workspaces", "archive", s(a, "workspace")!, ...(a.remove_worktree === true ? ["--remove-worktree"] : [])] : null) },
  {
    name: "belay_orchestrate_spawn", description: "Start a buddy worker on a job. It runs at its buddy's own approval level (never yours, never higher); `level` can only lower it. The person is asked in the Belay app first. Returns a run id.",
    props: { buddy: { type: "string", description: "A crew buddy's id." }, prompt: { type: "string", description: "The job." }, level: { type: "string", description: "Lower the worker's level for this job.", enum: ["ask", "edits", "full"] } }, required: ["buddy", "prompt"],
    argv: (a) => (s(a, "buddy") && s(a, "prompt") ? ["orchestrate", "spawn", ...(s(a, "level") ? ["--level", s(a, "level")!] : []), "--", s(a, "buddy")!, s(a, "prompt")!] : null),
  },
  {
    name: "belay_orchestrate_wait", description: "Wait until worker runs end. Never answers a card; a worker that needs a person keeps waiting for them.",
    props: { runs: { type: "string", description: "Run ids, separated by spaces or commas." }, timeout_seconds: { type: "number", description: "1 to 3600. Default 600." } }, required: ["runs"],
    argv: (a) => { const ids = (s(a, "runs") ?? "").split(/[\s,]+/).filter((x) => /^wf[a-z0-9]{3,12}$/.test(x)).slice(0, 16); return ids.length ? ["orchestrate", "wait", "--timeout", String(Math.min(3600, Math.max(1, Number(a.timeout_seconds) || 600))), "--", ...ids] : null; },
  },
  { name: "belay_orchestrate_result", description: "A worker's output once its run has ended.", props: { run: { type: "string", description: "A run id." } }, required: ["run"], argv: (a) => (s(a, "run") ? ["orchestrate", "result", "--", s(a, "run")!] : null) },
  { name: "belay_workflow_run", description: "Run a multi-step workflow file (JSON or Markdown). The person is asked in the Belay app first.", props: { file: { type: "string", description: "Path to the workflow file." } }, required: ["file"], argv: (a) => (s(a, "file") ? ["workflow", "run", "--", s(a, "file")!] : null) },
  { name: "belay_workflow_status", description: "Steps and log of a workflow run, or the list of runs when no id is given.", props: { run: { type: "string", description: "A run id." } }, required: [], argv: (a) => (s(a, "run") ? ["workflow", "status", "--", s(a, "run")!] : ["workflow", "list"]) },
];

export const MCP_VERSION = "2024-11-05";

type Msg = { jsonrpc?: string; id?: number | string; method?: string; params?: { name?: string; arguments?: Record<string, unknown>; protocolVersion?: string } };

/** One JSON-RPC message in, zero or one out. `exec` runs the CLI (injected so tests need no socket). */
export async function handle(m: Msg, exec: (argv: string[]) => Promise<{ code: number; text: string }>): Promise<object | null> {
  if (m.id === undefined) return null; // a notification
  const ok = (result: object) => ({ jsonrpc: "2.0", id: m.id, result });
  const no = (code: number, message: string) => ({ jsonrpc: "2.0", id: m.id, error: { code, message } });
  switch (m.method) {
    case "initialize": return ok({ protocolVersion: m.params?.protocolVersion ?? MCP_VERSION, capabilities: { tools: {} }, serverInfo: { name: "belay", version: "0.1.0" } });
    case "ping": return ok({});
    case "tools/list": return ok({ tools: TOOLS.map((t) => ({ name: t.name, description: t.description, inputSchema: { type: "object", properties: t.props, required: t.required } })) });
    case "tools/call": {
      const t = TOOLS.find((x) => x.name === m.params?.name);
      if (!t) return no(-32602, `no tool called ${String(m.params?.name).slice(0, 60)}`);
      const argv = t.argv(m.params?.arguments ?? {});
      if (!argv) return ok({ isError: true, content: [{ type: "text", text: `missing or invalid arguments for ${t.name}` }] });
      const r = await exec(argv);
      return ok({ isError: r.code !== 0 && !((t.name === "belay_wait" && (r.code === 3 || r.code === 4)) || (t.name === "belay_orchestrate_wait" && r.code === 4)), content: [{ type: "text", text: r.text }] });
    }
    default: return no(-32601, "method not found");
  }
}

/** Serve over stdin and stdout until stdin closes. */
export async function serve(io: Io & { input: AsyncIterable<string | Uint8Array>; write(s: string): void }): Promise<void> {
  const exec = async (argv: string[]) => {
    let text = "";
    const code = await run(["--json", ...argv], { ...io, out: (x) => { text += x; }, err: (x) => { text += x; }, readStdin: async () => "" });
    return { code, text: text || "(no output)" };
  };
  let buf = "";
  const dec = new TextDecoder();
  for await (const chunk of io.input) {
    buf += typeof chunk === "string" ? chunk : dec.decode(chunk, { stream: true });
    let nl: number;
    while ((nl = buf.indexOf("\n")) >= 0) {
      const line = buf.slice(0, nl).trim(); buf = buf.slice(nl + 1);
      if (!line) continue;
      let msg: Msg;
      try { msg = JSON.parse(line); } catch { io.write(JSON.stringify({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "parse error" } }) + "\n"); continue; }
      // One at a time keeps the order of answers simple; a wait blocks the next call, which is what an agent waiting expects.
      const out = await handle(msg, exec);
      if (out) io.write(JSON.stringify(out) + "\n");
    }
  }
}
