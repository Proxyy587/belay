// Protocol v1, automations subset (B-043): "every morning do X", "when a push lands do X". Additive within v1.
// An automation is a prompt for the user's own agent plus a trigger. It never runs anything itself: a run is a workspace and an
// agent turn that asks like any other (ADR 0005), and whatever arrives with the trigger is untrusted data (ADR 0011, ADR 0034).
import { z } from "zod";
import { AgentId, ThreadKey } from "./agents";
import { Schedule } from "./crew";

export const AutomationId = z.string().regex(/^au-[a-z0-9]{6}$/);
export const RunId = z.string().regex(/^run-[a-z0-9]{8}$/);

/** Where a run works: a fresh worktree of a project each time, or a workspace that already exists. */
export const AutomationTarget = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("project"), projectId: z.string().regex(/^[a-z0-9][a-z0-9-]{0,62}$/) }),
  z.object({ kind: z.literal("workspace"), workspaceId: ThreadKey }),
]);
export type AutomationTarget = z.infer<typeof AutomationTarget>;

/** Which agent answers. `mode` is only ever one that asks (core refuses the rest): omitted means the agent's asking default. */
export const AutomationAgent = z.object({ engine: AgentId, model: z.string().max(200).optional(), mode: z.string().max(64).optional() });
export type AutomationAgent = z.infer<typeof AutomationAgent>;

/** A condition on the JSON an event carries: a dotted path ("pull_request.base.ref") that must equal or contain a value. */
export const EventFilter = z.object({
  path: z.string().min(1).max(200).regex(/^[A-Za-z0-9_$-]+(\.[A-Za-z0-9_$-]+)*$/),
  equals: z.string().max(500).optional(),
  contains: z.string().max(500).optional(),
}).refine((f) => (f.equals === undefined) !== (f.contains === undefined), "give equals or contains");
export type EventFilter = z.infer<typeof EventFilter>;

/** The sources a webhook can speak for. `webhook` is any JSON; the rest are provider-based and only name event types and shapes. */
export const TriggerSourceId = z.enum(["webhook", "github", "slack", "linear", "sentry", "email"]);
export type TriggerSourceId = z.infer<typeof TriggerSourceId>;

export const Trigger = z.discriminatedUnion("kind", [
  /** Only "Run now". */
  z.object({ kind: z.literal("manual") }),
  /** A clock. Exactly one of `schedule` (every, daily, once) or `cron` (five fields). `catchUp`: what a Mac that slept through a run does. */
  z.object({ kind: z.literal("schedule"), schedule: Schedule.optional(), cron: z.string().max(100).optional(), catchUp: z.enum(["once", "skip"]).default("once") }),
  /** An event posted to this automation's webhook (a 0600 Unix socket, `belay-trigger`). `event` may end in `.*`; empty means any. */
  z.object({ kind: z.literal("webhook"), source: TriggerSourceId.default("webhook"), event: z.string().max(100).optional(), filters: z.array(EventFilter).max(8).default([]) }),
  /** A folder (or file) changed. Debounced; `.git` and `node_modules` are ignored. */
  z.object({ kind: z.literal("files"), path: z.string().min(1).max(1000), debounceMs: z.number().int().min(200).max(600_000).default(2000) }),
  /** A new commit on a branch, or a new tag, in a repository, found by polling its refs. */
  z.object({ kind: z.literal("git"), repo: z.string().min(1).max(1000), on: z.enum(["commit", "tag"]), branch: z.string().max(200).optional() }),
]);
export type Trigger = z.infer<typeof Trigger>;

export const AutomationLimits = z.object({
  maxRunsPerDay: z.number().int().min(1).max(200).default(20),
  /** What a trigger does while a run is still going: `skip` drops it (and says so), `queue` keeps a few for after. */
  overlap: z.enum(["skip", "queue"]).default("skip"),
});
export type AutomationLimits = z.infer<typeof AutomationLimits>;

/** What you edit. */
export const AutomationSpec = z.object({
  name: z.string().min(1).max(80),
  prompt: z.string().min(1).max(20_000),
  target: AutomationTarget,
  agent: AutomationAgent,
  trigger: Trigger,
  enabled: z.boolean().default(true),
  limits: AutomationLimits.default({}),
  /** A cheap pre-check, run before the agent each time a trigger fires (not for "Run now"): the program and its arguments, no shell. Exit 0 runs; anything else skips the run and says so. */
  gate: z.string().max(1000).optional(),
});
export type AutomationSpec = z.infer<typeof AutomationSpec>;

export const Automation = AutomationSpec.extend({ id: AutomationId, createdAt: z.string().datetime() });
export type Automation = z.infer<typeof Automation>;

/** `missed`: its time passed while the Mac was off or asleep and catch-up is off, so it did not run (with catch-up on, one run starts on wake, source `catch-up`). */
export const RunStatus = z.enum(["queued", "running", "needs-you", "done", "failed", "stopped", "skipped", "missed", "interrupted"]);
export type RunStatus = z.infer<typeof RunStatus>;
export const RunSource = z.enum(["manual", "schedule", "catch-up", "webhook", "files", "git"]);
export type RunSource = z.infer<typeof RunSource>;

export const AutomationRun = z.object({
  id: RunId,
  automationId: AutomationId,
  status: RunStatus,
  source: RunSource,
  /** When it was asked for, and when it began and ended (null until then). */
  at: z.string().datetime(),
  startedAt: z.string().datetime().nullable(),
  endedAt: z.string().datetime().nullable(),
  /** The workspace the run made (or used), so you can open it. */
  workspaceId: z.string().nullable(),
  /** The agent's final message. */
  outcome: z.string().max(4000).nullable(),
  /** Files the run changed in its workspace. */
  files: z.array(z.string().max(300)).max(100),
  /** The question it is blocked on, while status is needs-you. */
  waiting: z.string().max(300).nullable(),
  /** Why it was skipped, failed or was interrupted, in words. */
  note: z.string().max(400).nullable(),
  /** One line saying what started it ("push to main"), never the raw payload. */
  cause: z.string().max(200).nullable(),
  /** How many identical skipped triggers this row stands for. */
  repeat: z.number().int().min(1).max(100_000),
});
export type AutomationRun = z.infer<typeof AutomationRun>;

/** One webhook delivery as the log shows it: what arrived and what Belay did with it. */
export const WebhookDelivery = z.object({
  at: z.string().datetime(),
  /** The HTTP status Belay answered with. */
  status: z.number().int(),
  event: z.string().max(100).nullable(),
  /** In words: "started a run", "no filter matched", "bad or missing secret". */
  note: z.string().max(200),
  runId: RunId.nullable(),
});
export type WebhookDelivery = z.infer<typeof WebhookDelivery>;

/** An automation as the shell shows it: the words and the numbers are worked out by the core. */
export const AutomationRow = Automation.extend({
  /** The trigger in words ("weekdays 08:30", "when github pull_request.opened"). */
  when: z.string().max(200),
  next: z.string().datetime().nullable(),
  /** The run in progress (running, needs-you or queued), if any. */
  active: AutomationRun.nullable(),
  last: AutomationRun.nullable(),
  runsToday: z.number().int().nonnegative(),
  /** Something wrong with the trigger (a missing folder, a bad expression), or null. */
  issue: z.string().max(300).nullable(),
});
export type AutomationRow = z.infer<typeof AutomationRow>;

export const AutomationRequest = z.discriminatedUnion("type", [
  z.object({ type: z.literal("automation.list") }),
  z.object({ type: z.literal("automation.create"), spec: AutomationSpec }),
  z.object({ type: z.literal("automation.update"), id: AutomationId, spec: AutomationSpec }),
  z.object({ type: z.literal("automation.remove"), id: AutomationId }),
  z.object({ type: z.literal("automation.enable"), id: AutomationId, enabled: z.boolean() }),
  /** "Run now": works even when the automation is switched off. */
  z.object({ type: z.literal("automation.run"), id: AutomationId }),
  z.object({ type: z.literal("automation.stop"), runId: RunId }),
  z.object({ type: z.literal("automation.runs"), id: AutomationId }),
  /** Show this automation's webhook address and secret. The secret is never in the list. */
  z.object({ type: z.literal("automation.secret"), id: AutomationId }),
  z.object({ type: z.literal("automation.rotate"), id: AutomationId }),
  /** The last webhook deliveries to this automation, newest first, refused ones included. */
  z.object({ type: z.literal("automation.deliveries"), id: AutomationId }),
  /** Understand "weekdays at 8:30" or a cron line. The core decides; the shell only shows the answer. */
  z.object({ type: z.literal("automation.parse"), text: z.string().max(200) }),
]);

export const AutomationReply = z.discriminatedUnion("type", [
  z.object({ type: z.literal("automation.state"), automations: z.array(AutomationRow), socket: z.string() }),
  z.object({ type: z.literal("automation.run.updated"), run: AutomationRun }),
  z.object({ type: z.literal("automation.runs.result"), id: AutomationId, runs: z.array(AutomationRun) }),
  z.object({ type: z.literal("automation.deliveries.result"), id: AutomationId, deliveries: z.array(WebhookDelivery) }),
  z.object({ type: z.literal("automation.refused"), why: z.string().max(400) }),
  z.object({
    type: z.literal("automation.secret.result"), id: AutomationId, secret: z.string(), socket: z.string(), path: z.string(), curl: z.string(), cli: z.string(),
  }),
  z.object({
    type: z.literal("automation.parse.result"), text: z.string(), ok: z.boolean(),
    schedule: Schedule.optional(), cron: z.string().optional(), words: z.string().optional(), next: z.string().datetime().nullable().optional(), why: z.string().max(300).optional(),
  }),
]);
