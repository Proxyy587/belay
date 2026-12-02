// Adapted from Paradev (MIT), packages/host-service/src/events/map-event-type.ts @ d58c017. See third_party/paradev/.
// Changes for Belay: only the spellings Claude Code and Codex send are kept; `Notification` and `PreToolUse` are
// decided by their payload (Paradev's installed matchers did that job), not by the name alone.

/** Normalised lifecycle events. `Attached`/`Detached` are the session's life, not its working state. */
export type Lifecycle = "Start" | "Stop" | "PermissionRequest" | "Failed" | "Attached" | "Detached";

/** Notification kinds where the agent is blocked on you. Others (idle prompts, auth notices) are not "needs you". UNVERIFIED list for Claude Code. */
const BLOCKING_NOTIFICATIONS = new Set(["permission_prompt", "elicitation_dialog", "elicitation_url_dialog"]);
/** Tools that ask you a question (Claude's bypass mode asks through PreToolUse; Codex's planning question). */
const QUESTION_TOOLS = new Set(["AskUserQuestion", "request_user_input"]);

const MAP: Record<string, Lifecycle> = {
  SessionStart: "Attached", Attached: "Attached",
  SessionEnd: "Detached", Detached: "Detached",
  UserPromptSubmit: "Start", Start: "Start", PostToolUse: "Start", PostToolUseFailure: "Start",
  PermissionResult: "Start", ElicitationResult: "Start", task_started: "Start",
  PermissionRequest: "PermissionRequest", Elicitation: "PermissionRequest",
  exec_approval_request: "PermissionRequest", apply_patch_approval_request: "PermissionRequest", request_user_input: "PermissionRequest",
  StopFailure: "Failed", stop_failure: "Failed", Failed: "Failed",
  Stop: "Stop", Interrupt: "Stop", "agent-turn-complete": "Stop", task_complete: "Stop",
};

export interface HookPayload { [k: string]: unknown }

/** What the agent said happened, in Belay's words; null means "this event says nothing about status". */
export function mapEvent(event: string, payload: HookPayload): Lifecycle | null {
  if (event === "Notification") {
    const t = payload.notification_type ?? payload.notificationType;
    return typeof t === "string" && BLOCKING_NOTIFICATIONS.has(t) ? "PermissionRequest" : null;
  }
  if (event === "PreToolUse") {
    // A question to you is a wait; any other tool about to run is the agent working.
    return QUESTION_TOOLS.has(String(payload.tool_name ?? "")) ? "PermissionRequest" : "Start";
  }
  return MAP[event] ?? null;
}

/** Hook events that only adjust the sub-agent count (they never drive the session's status). */
export const SUBAGENT_EVENTS = new Set(["SubagentStart", "SubagentStop"]);
