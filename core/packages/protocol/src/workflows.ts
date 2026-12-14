// Protocol v1, workflows subset (ADR 0048): a durable multi-step run, and `belay orchestrate` workers. Additive within v1.
// A definition is plain data (JSON or a small Markdown file). The run keeps its own copy of the definition, a result per step and a log.
import { z } from "zod";
import { Autonomy, BuddyId } from "./crew";

export const StepId = z.string().regex(/^[a-z][a-z0-9-]{0,23}$/);

/** A buddy takes a prompt. `{{step-id}}` in the prompt is replaced by that earlier step's output. `level` can only lower the buddy's own level. */
export const BuddyStep = z.object({ id: StepId, type: z.literal("buddy"), buddy: BuddyId, prompt: z.string().min(1).max(20_000), level: Autonomy.optional(), /** A failed optional step does not fail the run; a condition can look at it. */ optional: z.boolean().default(false) });
export type BuddyStep = z.infer<typeof BuddyStep>;
/** The user answers a normal approval card. No answer, a timeout or a restart is a no, and a no ends the run. */
export const ApprovalStep = z.object({ id: StepId, type: z.literal("approval"), title: z.string().min(1).max(300), detail: z.string().max(600).optional() });
/** Look at an earlier step's result. When the test fails: `stop` ends the run as done, `skip` jumps over the next `skip` steps. */
export const ConditionStep = z.object({
  id: StepId, type: z.literal("condition"), step: StepId, test: z.enum(["contains", "equals", "ok", "failed"]), value: z.string().max(2000).optional(),
  otherwise: z.enum(["stop", "skip"]).default("stop"), skip: z.number().int().min(1).max(30).default(1),
});
export const ParallelStep = z.object({ id: StepId, type: z.literal("parallel"), steps: z.array(BuddyStep).min(1).max(8) });
export const WorkflowStep = z.discriminatedUnion("type", [BuddyStep, ApprovalStep, ConditionStep, ParallelStep]);
export type WorkflowStep = z.infer<typeof WorkflowStep>;

export const WorkflowDef = z.object({ name: z.string().min(1).max(80), steps: z.array(WorkflowStep).min(1).max(30) });
export type WorkflowDef = z.infer<typeof WorkflowDef>;

export const StepStatus = z.enum(["pending", "running", "waiting", "done", "failed", "skipped"]);
export const StepResult = z.object({
  status: StepStatus, output: z.string().max(20_000).nullable(), why: z.string().max(600).nullable(),
  startedAt: z.string().max(40).nullable(), endedAt: z.string().max(40).nullable(),
  /** Who answered an approval step: you, timeout, nobody-there, belayd-restarted. */
  by: z.string().max(40).nullable().default(null),
});
export type StepResult = z.infer<typeof StepResult>;

export const RunStatus = z.enum(["running", "waiting", "done", "failed", "cancelled"]);
export type RunStatus = z.infer<typeof RunStatus>;

export const WorkflowRun = z.object({
  id: z.string().regex(/^wf[a-z0-9]{3,12}$/), name: z.string().max(80),
  source: z.enum(["workflow", "orchestrate"]),
  def: WorkflowDef, status: RunStatus,
  /** The next top-level step to run: this is what survives a restart. */
  cursor: z.number().int().min(0).max(31),
  steps: z.record(z.string(), StepResult),
  log: z.array(z.object({ at: z.string().max(40), step: z.string().max(40).nullable(), text: z.string().max(600) })).max(500),
  startedAt: z.string().max(40), endedAt: z.string().max(40).nullable(), why: z.string().max(600).nullable(),
});
export type WorkflowRun = z.infer<typeof WorkflowRun>;

export const WorkerSpec = z.object({ buddy: BuddyId, prompt: z.string().min(1).max(20_000), level: Autonomy.optional() });

export const WorkflowRequest = z.discriminatedUnion("type", [
  /** Start a run from a definition file's text. Asks the person first. */
  z.object({ type: z.literal("workflow.start"), text: z.string().min(1).max(200_000), format: z.enum(["json", "markdown"]) }),
  z.object({ type: z.literal("workflow.list") }),
  z.object({ type: z.literal("workflow.get"), id: z.string().max(20) }),
  z.object({ type: z.literal("workflow.cancel"), id: z.string().max(20) }),
  /** Holds the reply until every run has ended (or the time is up). Never answers a card. */
  z.object({ type: z.literal("workflow.wait"), ids: z.array(z.string().max(20)).min(1).max(16), timeoutSeconds: z.number().min(1).max(86_400).default(600) }),
  /** `belay orchestrate spawn`: buddy workers, each its own run, each at its own buddy's level. Asks the person first. */
  z.object({ type: z.literal("orchestrate.spawn"), workers: z.array(WorkerSpec).min(1).max(8) }),
]);

export const WorkflowReply = z.discriminatedUnion("type", [
  z.object({ type: z.literal("workflow.started"), runs: z.array(WorkflowRun) }),
  z.object({ type: z.literal("workflow.list.result"), runs: z.array(WorkflowRun) }),
  z.object({ type: z.literal("workflow.get.result"), run: WorkflowRun }),
  z.object({ type: z.literal("workflow.wait.result"), runs: z.array(WorkflowRun), timedOut: z.boolean() }),
  /** Pushed to every shell when a run changes. */
  z.object({ type: z.literal("workflow.updated"), run: WorkflowRun }),
  z.object({ type: z.literal("workflow.refused"), code: z.enum(["denied", "invalid", "missing"]), why: z.string().max(600) }),
]);
