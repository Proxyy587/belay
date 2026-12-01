// Helper agents: one agent starts others, each in its own copy of the project, then waits for them or reads what they did. This is what
// Paradev's orchestrate skill does through its CLI; here it is a typed tool, and a helper's state is the real session state, not text
// a worker was asked to print. Limits (ADR 0026 in spirit): a helper may start only one more level, and only so many at once.
import type { AgentId } from "@belay/protocol";
import type { AgentManager } from "../agents/manager";
import type { Workspaces } from "../workspaces/service";
import { ToolError, clip, need, num, str, type ToolDef } from "./host";

export const MAX_HELPERS = 5;
export const MAX_DEPTH = 2;

const MODES_ABOVE_ASK = new Set(["bypassPermissions", "dontAsk"]);

export function helperTools(d: { agents: AgentManager; workspaces: Workspaces; engineOf?: (thread: string) => AgentId | null; created?: (ws: import("@belay/protocol").Workspace) => void }): ToolDef[] {
  const own = (parent: string, id: string) => {
    const w = d.workspaces.workspace(id);
    if (!w || w.parent !== parent) throw new ToolError(`${id} is not one of your helpers. list_agents shows them.`);
    return w;
  };
  const summary = async (id: string) => {
    const st = d.agents.state(id);
    const files = await d.workspaces.status(id);
    const changed = files.ok ? files.value.files.length : 0;
    const names = files.ok ? files.value.files.slice(0, 20).map((f) => `${f.status} ${f.path}`) : [];
    return { id, state: st.state, waiting: st.waiting, changed, names };
  };

  return [
    {
      name: "spawn_agent", reach: "helpers",
      description: "Start a helper agent on an independent part of the task. It gets its own git worktree and branch of the same project and works in parallel while you carry on. Give it a self-contained prompt: the goal, the files it may touch, and how to check its work. Returns its id; use wait_agent to join it. You may have 5 helpers at once and a helper may start helpers of its own only one level down. The user is asked before it starts.",
      props: {
        title: { type: "string", description: "A short name for the helper's task (also its branch name)." },
        prompt: { type: "string", description: "What the helper should do, with everything it needs: it cannot see this conversation." },
        project: { type: "string", description: "Project id, only needed when you are not working inside a project already (see list_agents)." },
        base: { type: "string", description: "Branch to start from. Default: your own branch, so the helper sees your work." },
      },
      required: ["title", "prompt"],
      async run(a, ctx) {
        const title = need(a, "title", 120);
        const prompt = need(a, "prompt", 20_000);
        const me = d.workspaces.workspace(ctx.thread);
        const projectId = me?.projectId ?? str(a, "project", 80);
        if (!projectId || !d.workspaces.project(projectId)) throw new ToolError("Say which project (project: id). You are not inside one.");
        if (me && d.workspaces.depth(me.id) + 1 > MAX_DEPTH) throw new ToolError("This is as deep as helpers go: do the work yourself.");
        if (me && d.workspaces.childrenOf(me.id).length >= MAX_HELPERS) throw new ToolError(`You already have ${MAX_HELPERS} helpers. Wait for one, or stop one.`);
        if (!(await ctx.ask({ title: `Start a helper: ${title}`, detail: prompt.slice(0, 500), grant: "helpers" }))) throw new ToolError("The user did not allow starting a helper.");
        const base = str(a, "base", 200) || (me && !me.local ? me.branch : undefined);
        const made = await d.workspaces.createWorkspace(projectId, title, me?.buddy ?? "", base, false, me?.id);
        if (!made.ok) throw new ToolError(`Could not make a workspace: ${made.why}`);
        const ws = made.value;
        d.created?.(ws);
        // A helper starts at the parent's permission mode and never above it: a mode that skips questions is not handed down.
        const mode = ctx.mode && !MODES_ABOVE_ASK.has(ctx.mode) ? ctx.mode : undefined;
        const sent = await d.agents.send({ workspaceId: ws.id, engine: ctx.engine, text: prompt, mode });
        if (!sent.ok) {
          await d.workspaces.archive(ws.id, true);
          throw new ToolError(`The helper could not start: ${sent.why}`);
        }
        ctx.note("helpers", `Helper started: ${title}`, ws.id);
        return { text: `Started helper ${ws.id} on branch ${ws.branch}. It is working now. Call wait_agent with id "${ws.id}" to join it.` };
      },
    },
    {
      name: "wait_agent", reach: "helpers",
      description: "Wait for one of your helpers to finish its turn, or to need the user's answer to a question. Returns its state (idle = finished, blocked = waiting on the user, working = still going after the timeout) and its last reply. Prefer this to polling.",
      props: { id: { type: "string", description: "The helper's id." }, timeout_seconds: { type: "number", description: "How long to wait, 1 to 600. Default 120." } },
      required: ["id"],
      async run(a, ctx) {
        const w = own(ctx.thread, need(a, "id", 20));
        const secs = num(a, "timeout_seconds", 1, 600) ?? 120;
        await d.agents.settled(w.id, secs * 1000);
        const s = await summary(w.id);
        const reply = d.agents.lastReply(w.id, 5000);
        const head = s.state === "idle" ? `${w.id} finished.` : s.state === "blocked" ? `${w.id} is waiting for the user to answer: ${s.waiting}` : `${w.id} is still working.`;
        return { text: clip(`${head}\nFiles changed: ${s.changed}${s.names.length ? `\n${s.names.join("\n")}` : ""}\n\nLast reply:\n${reply || "(nothing yet)"}`) };
      },
    },
    {
      name: "read_agent", reach: "helpers",
      description: "Read what a helper has said and done so far without waiting: the last messages and its tool steps.",
      props: { id: { type: "string", description: "The helper's id." } },
      required: ["id"],
      async run(a, ctx) {
        const w = own(ctx.thread, need(a, "id", 20));
        const lines = d.agents.transcripts.lines(w.id).slice(-6);
        const text = lines.map((l) => `${l.role === "you" ? "[you told it]" : "[helper]"} ${l.text.slice(0, 1500)}${l.steps.length ? `\n  steps: ${l.steps.slice(-8).map((s) => s.label).join("; ")}` : ""}`).join("\n\n");
        return { text: clip(`${w.id} is ${d.agents.state(w.id).state}.\n\n${text || "(nothing yet)"}`) };
      },
    },
    {
      name: "message_agent", reach: "helpers",
      description: "Send a follow-up to a helper that has finished its turn (new instructions, review feedback, or results from another helper). It must be idle: use wait_agent first.",
      props: { id: { type: "string", description: "The helper's id." }, text: { type: "string", description: "The message." } },
      required: ["id", "text"],
      async run(a, ctx) {
        const w = own(ctx.thread, need(a, "id", 20));
        const st = d.engineOf?.(w.id);
        const sent = await d.agents.send({ workspaceId: w.id, engine: st ?? d.agents.state(w.id).engine ?? ctx.engine, text: need(a, "text"), mode: ctx.mode && !MODES_ABOVE_ASK.has(ctx.mode) ? ctx.mode : undefined });
        if (!sent.ok) throw new ToolError(sent.why);
        return { text: `Sent. ${w.id} is working on it; wait_agent to join.` };
      },
    },
    {
      name: "stop_agent", reach: "helpers",
      description: "Stop a helper's current turn. Its work so far stays in its branch.",
      props: { id: { type: "string", description: "The helper's id." } },
      required: ["id"],
      async run(a, ctx) {
        const w = own(ctx.thread, need(a, "id", 20));
        return { text: d.agents.stop(w.id) ? `Stopped ${w.id}.` : `${w.id} was not running.` };
      },
    },
    {
      name: "list_agents", reach: "helpers",
      description: "List your helpers with their state, and the projects Belay knows (needed for spawn_agent when you are not inside a project).",
      props: {}, 
      async run(_a, ctx) {
        const kids = await Promise.all(d.workspaces.childrenOf(ctx.thread).map(async (w) => ({ w, s: await summary(w.id) })));
        const projects = d.workspaces.list().projects.map((p) => `${p.id} (${p.name})`).join(", ") || "none";
        const rows = kids.map(({ w, s }) => `${w.id}  ${w.title}  [${s.state}${s.waiting ? `: ${s.waiting}` : ""}]  ${s.changed} file(s) changed  branch ${w.branch}`).join("\n");
        return { text: `Your helpers:\n${rows || "(none)"}\n\nProjects: ${projects}` };
      },
    },
  ];
}
