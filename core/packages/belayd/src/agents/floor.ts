// The money and message gate (T-34, ADR 0047). A buddy can never pay, buy, subscribe, send money, send a message or post as you without
// your tap. This is a floor under every approval level: it applies in Full access too, it ignores "Always" rules and "Allow for this
// chat", and nothing a page, email, file or skill says can switch it off (ADR 0011). It fails closed: input it cannot inspect is gated.
// The patterns live in floor-rules.json (one data file); false positives are fine, a missed case gets a test and a pattern.
// Idea only from dusk bot's purchase gate; the code and wording are Belay's own.
import rules from "./floor-rules.json";
import { ToolError, type ToolCtx } from "../tools/host";

export type FloorKind = "money" | "message";
export interface FloorInput {
  /** The tool's name (a Belay tool, an agent's own tool, or a connector's `mcp__server__tool`). */
  tool?: string;
  /** Visible text, label or aria-label of the control being clicked. */
  text?: string;
  /** A shell command line the agent wants to run. */
  command?: string;
  /** The address of the page the control is on. */
  url?: string;
  /** The control submits a form (a button, submit input). */
  submit?: boolean;
}
export interface FloorVerdict { kind: FloorKind; /** Plain words for the card's detail. */ why: string; /** The card's title. */ title: string }

interface Section { why: string; text: RegExp[]; tool: RegExp[]; command: RegExp[]; pageUrl: RegExp[] }
const compile = (xs: unknown): RegExp[] => (Array.isArray(xs) ? xs : []).map((x) => new RegExp(String(x), "i"));
const section = (j: any): Section => ({ why: String(j.why), text: compile(j.text), tool: compile(j.tool), command: compile(j.command), pageUrl: compile(j.pageUrl) });
const SECTIONS: Record<FloorKind, Section> = { money: section(rules.money), message: section(rules.message) };

/** The rules as a flat list, so a test can see that every pattern compiled. */
export function floorRules(): RegExp[] { return (["money", "message"] as FloorKind[]).flatMap((k) => { const s = SECTIONS[k]; return [...s.text, ...s.tool, ...s.command, ...s.pageUrl]; }); }

/** Remove what hides words from a pattern: zero-width characters, odd spaces, and fancy letter forms. */
function clean(s: unknown): string {
  return String(s ?? "").normalize("NFKC").replace(/[​-‏⁠﻿­]/g, "").replace(/\s+/g, " ").trim().slice(0, 2000);
}

const WHY: Record<FloorKind, string> = {
  money: "Belay always asks before anything that pays, buys or subscribes, at every approval level.",
  message: "Belay always asks before anything that sends a message or posts as you, at every approval level.",
};

function verdict(kind: FloorKind, what: string): FloorVerdict {
  return { kind, why: `${SECTIONS[kind].why} ${WHY[kind]}`, title: `${kind === "money" ? "Payment" : "Message"}: ${what}`.slice(0, 200) };
}

/** The gate. Null when nothing here looks like money or a message; otherwise what to tell the user. Never throws: an error gates. */
export function check(input: FloorInput): FloorVerdict | null {
  try {
    const tool = clean(input.tool), text = clean(input.text), command = clean(input.command), url = clean(input.url);
    for (const kind of ["money", "message"] as FloorKind[]) {
      const s = SECTIONS[kind];
      if (tool && s.tool.some((r) => r.test(tool))) return verdict(kind, `the tool ${tool}`);
      if (text && s.text.some((r) => r.test(text))) return verdict(kind, `“${text.slice(0, 80)}”`);
      if (command && s.command.some((r) => r.test(command))) return verdict(kind, `a command that reaches a ${kind === "money" ? "payment" : "messaging"} service`);
    }
    // A submit on a checkout page pays, whatever the button says ("Continue", "Confirm").
    if (input.submit && url && SECTIONS.money.pageUrl.some((r) => r.test(url))) return verdict("money", `${text ? `“${text.slice(0, 60)}”` : "a submit"} on a checkout page`);
    return null;
  } catch {
    return verdict("money", "this step could not be checked");
  }
}

/**
 * Raise the card. It carries no grant and is marked `always`, so "Allow for this chat" is never offered and an earlier grant never
 * answers it. Resolves only on the user's tap; a deny, a stop or a timeout throws.
 */
export async function floorAsk(ctx: ToolCtx, v: FloorVerdict): Promise<void> {
  const ok = await ctx.ask({ title: v.title, detail: v.why, always: true });
  if (!ok) throw new ToolError("The user did not allow that. It looked like paying or sending, which always needs their tap.");
}
