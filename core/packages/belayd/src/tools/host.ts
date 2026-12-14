// The tools Belay lends to the agents it starts. Paradev gives agents its whole app through a CLI and an MCP server; Belay does the same
// with one small MCP server per agent session, and puts the rope inside every tool: a reach that touches the Mac or the outside world
// asks you first, with a card that says exactly what it will do (ADR 0005, 0011).
import type { AgentId } from "@belay/protocol";
import { check as floorCheck, floorAsk } from "../agents/floor";

/** Who is calling: the conversation the agent belongs to. A tool only ever acts for its own thread. */
export interface ToolCtx {
  thread: string;
  engine: AgentId;
  /** The agent's current permission mode, so a helper it starts never gets more than it has. */
  mode?: string;
  /** Ask the user. Resolves true only when the user allowed it (never on a timer). `grant` names a reach the user may allow for the whole chat. */
  ask(q: { title: string; detail?: string; grant?: string; always?: boolean }): Promise<boolean>;
  /**
   * Like `ask`, with one extra choice on the card (for example "Allow the next 5 steps"). Resolves to "once", the extra choice's id, or null
   * when refused. Never saved as a standing grant. Absent when the host cannot offer it: fall back to `ask`.
   */
  askChoice?(q: { title: string; detail?: string; extra?: { id: string; label: string } }): Promise<string | null>;
  /** Tell the shell what just happened, as a line in the activity feed. */
  note(kind: Reach, title: string, detail?: string): void;
}

export type Reach = "helpers" | "terminal" | "browser" | "computer" | "git" | "web" | "reports" | "reminders" | "vault" | "skills";
export const REACHES: Reach[] = ["helpers", "terminal", "browser", "computer", "git", "web", "reports", "reminders", "vault", "skills"];

/** What a tool hands back: text, and optionally one picture (a screenshot). */
export type ToolResult = { text: string; image?: { mime: string; data: string }; /** More pictures after `image` (a check at several widths). */ images?: { mime: string; data: string }[] };
export class ToolError extends Error {}

export interface Prop { type: "string" | "number" | "boolean"; description: string; enum?: string[] }
export interface ToolDef {
  name: string;
  reach: Reach;
  description: string;
  props: Record<string, Prop>;
  required?: string[];
  run(args: Record<string, unknown>, ctx: ToolCtx): Promise<ToolResult>;
}

export const str = (a: Record<string, unknown>, k: string, max = 20_000): string | undefined => {
  const v = a[k];
  return typeof v === "string" ? v.slice(0, max) : undefined;
};
export const num = (a: Record<string, unknown>, k: string, lo: number, hi: number): number | undefined => {
  const v = a[k];
  return typeof v === "number" && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : undefined;
};
export const bool = (a: Record<string, unknown>, k: string): boolean | undefined => (typeof a[k] === "boolean" ? (a[k] as boolean) : undefined);
export const need = (a: Record<string, unknown>, k: string, max = 20_000): string => {
  const v = str(a, k, max);
  if (!v || !v.trim()) throw new ToolError(`${k} is required`);
  return v;
};

/** Output goes back into the agent's context: keep it bounded and say when it was cut. */
export function clip(s: string, max = 12_000): string {
  return s.length <= max ? s : `${s.slice(0, max)}\n… (${s.length - max} more characters cut)`;
}

export class ToolHost {
  private defs = new Map<string, ToolDef>();
  /** Scrubs every tool result before it reaches an agent (the vault sets it: a saved secret never leaves in text). */
  redact: (s: string) => string = (s) => s;
  /** Which reaches are switched on (Settings). Off means the tool is not even listed. */
  private on: Record<Reach, boolean>;
  constructor(enabled?: Partial<Record<Reach, boolean>>) {
    this.on = { helpers: true, terminal: true, browser: true, git: true, web: true, reports: true, reminders: true, vault: true, skills: true, computer: false, ...enabled };
  }

  add(...defs: ToolDef[]) { for (const d of defs) this.defs.set(d.name, d); }
  enabled(): Record<Reach, boolean> { return { ...this.on }; }
  setEnabled(r: Reach, v: boolean) { this.on[r] = v; }

  /** Narrows what one thread sees (tool selection per buddy). Only ever removes tools. */
  visible: (thread: string, name: string) => boolean = () => true;

  list(thread?: string): { name: string; description: string; inputSchema: object }[] {
    return [...this.defs.values()].filter((d) => this.on[d.reach] && (thread === undefined || this.visible(thread, d.name))).map((d) => ({
      name: d.name,
      description: d.description,
      inputSchema: {
        type: "object",
        properties: Object.fromEntries(Object.entries(d.props).map(([k, p]) => [k, { type: p.type, description: p.description, ...(p.enum ? { enum: p.enum } : {}) }])),
        required: d.required ?? [],
      },
    }));
  }

  async call(name: string, args: unknown, ctx: ToolCtx): Promise<{ result: ToolResult; error: boolean }> {
    const d = this.defs.get(name);
    if (!d) return { result: { text: `There is no tool called ${name}.` }, error: true };
    if (!this.visible(ctx.thread, name)) return { result: { text: `${name} is not among the tools picked for this Crew buddy.` }, error: true };
    if (!this.on[d.reach]) return { result: { text: `The ${d.reach} reach is switched off in Belay's settings.` }, error: true };
    const a = args && typeof args === "object" && !Array.isArray(args) ? (args as Record<string, unknown>) : {};
    try {
      // The money and message floor: a tool that pays or sends needs a tap at every approval level (T-34, ADR 0050).
      const v = floorCheck({ tool: name });
      if (v) await floorAsk(ctx, v);
      const r = await d.run(a, ctx);
      return { result: { ...r, text: this.redact(r.text) }, error: false };
    } catch (e) {
      return { result: { text: this.redact(e instanceof ToolError ? e.message : `That failed: ${e instanceof Error ? e.message.slice(0, 300) : "unknown error"}`) }, error: true };
    }
  }
}
