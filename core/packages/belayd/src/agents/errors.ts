// What kind of failure an agent's words describe. One place, so every driver (Claude, Codex, ACP, API key) reports the same kinds
// and the rest of Belay can offer the right next step (sign in, wait for the reset, try again) without reading text.
import type { AgentEvent } from "@belay/protocol";
import type { Sink } from "./process";

export type ErrorKind = NonNullable<Extract<AgentEvent, { kind: "done" }>["errorKind"]>;

// A limit message can also say "sign in", so limits are checked first.
const LIMIT = /usage limit|rate.?limit|limit reached|\b429\b|too many requests|quota|out of (usage|credits|messages)|exceeded your/i;
const LOGIN = /not (logged|signed) in|log ?in required|please (run )?\/?(login|sign in)|sign in|\/login|authenticat|unauthori[sz]ed|\b40[13]\b|refused the key|invalid api key|invalid x-api-key/i;
const NOT_STARTED = /could not reach|ECONNREFUSED|connection refused|stopped unexpectedly|could not start|failed to start|ENOENT|no such file|command not found|exited \(exit|exit \d+/i;

export function classifyError(text: string | null | undefined): ErrorKind {
  const t = text ?? "";
  if (LIMIT.test(t)) return "usage-limit";
  if (LOGIN.test(t)) return "login";
  if (NOT_STARTED.test(t)) return "not-started";
  return "other";
}

/** Wraps a sink so every `done` that failed carries its kind. Other events pass through untouched. */
export function typedSink(sink: Sink): Sink {
  return (e) => sink(e.kind === "done" && e.reason === "error" && !e.errorKind ? { ...e, errorKind: classifyError(e.message) } : e);
}

/** The plain sentence the chat shows for a failed turn. One place, so the screen and the saved conversation say the same thing.
 *  `message` is the agent's own words; they follow the sentence when they add something. */
export function friendlyError(kind: ErrorKind | undefined, message: string | null | undefined): string {
  const k = kind ?? classifyError(message);
  const own = (message ?? "").trim();
  const tail = own ? ` (${own.slice(0, 300)})` : "";
  switch (k) {
    case "login": return `I'm not signed in. Sign in to this agent in Settings > Agents, then send your message again.${tail}`;
    case "usage-limit": return `This agent has hit its usage limit for now. Wait for it to reset, or switch to another agent, then send your message again.${tail}`;
    case "not-started": return `I couldn't start the agent. Check that it is installed in Settings > Agents, then try again.${tail}`;
    default: return "I couldn't finish. " + (own || "The agent stopped.");
  }
}
