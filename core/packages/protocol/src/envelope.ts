// Protocol v1 envelope (docs/architecture.md §4): one JSON object per line over a 0600 Unix socket.
import { z } from "zod";
import { BuddyState, Buddy, BuddyId, CrewRequest, CrewEvent } from "./crew";
import { ConnectStep, EngineId, EngineInsight, EngineStatus, ProviderSetup, ProviderTest } from "./engines";
import { AccountReply, AccountRequest } from "./accounts";
import { AgentReply, AgentRequest } from "./agents";
import { RegistryReply, RegistryRequest } from "./registry";
import { AutomationReply, AutomationRequest } from "./automations";
import { RoomReply, RoomRequest } from "./rooms";
import { WorkflowReply, WorkflowRequest } from "./workflows";
import { NotesReply, NotesRequest } from "./notes";
import { SuggestionReply, SuggestionRequest } from "./suggestions";
import { ConnectorReply, ConnectorRequest } from "./connectors";
import { LoginReply, LoginRequest } from "./logins";
import { IssueReply, IssueRequest } from "./issues";
import { ToolkitReply, ToolkitRequest } from "./toolkit";
import { RunsReply, RunsRequest } from "./runs";
import { RouterReply, RouterRequest } from "./router";
import { DataReply, DataRequest } from "./data";
import { SkillsReply, SkillsRequest } from "./skills";
import { ProvidersReply, ProvidersRequest } from "./providers";
import { Task, TaskEvent, TaskRequest } from "./tasks";
import { RaceEvent, RaceRequest } from "./races";
import { GitFlowEvent, GitFlowRequest, PullsEvent, PullsRequest, TurnDiffEvent, TurnDiffRequest } from "./gitflow";
import { CheckpointEvent, CheckpointRequest } from "./checkpoints";
import { PolicyEvent, PolicyRequest } from "./policy";
import { WorktreeEvent, WorktreeRequest } from "./worktrees";
import { CheckEvent, CheckRequest } from "./checks";
import { FanoutEvent, FanoutRequest } from "./fanout";
import { CliReply, CliRequest } from "./cli";
import { WorkspaceEvent, WorkspaceRequest } from "./workspaces";
import { BoardEvent, BoardRequest } from "./board";
import { NotifyReply, NotifyRequest } from "./notify";
import { MigrateEvent, MigrateRequest } from "./migrate";
import { FilesReply, FilesRequest } from "./files";
import { RemoteReply, RemoteRequest } from "./remote";
import { BridgesReply, BridgesRequest } from "./bridges";
import { PluginReply, PluginRequest } from "./plugins";
import { UsageReply, UsageRequest } from "./usage";
import { ContextReply, ContextRequest } from "./context";
import { FailoverReply, FailoverRequest } from "./failover";
import { SessionEvent, SessionRequest } from "./sessions";
import { PaneReply, PaneRequest } from "./browser";

export const Envelope = z.object({ v: z.literal(1), id: z.string().max(64), type: z.string().max(64), data: z.unknown().optional() });
export type Envelope = z.infer<typeof Envelope>;

/** Shell to core. */
export const ShellRequest = z.discriminatedUnion("type", [
  z.object({ type: z.literal("ping") }),
  z.object({ type: z.literal("engines.list") }),
  z.object({ type: z.literal("engines.signin"), id: EngineId }),
  z.object({ type: z.literal("engines.cancel"), id: EngineId }),
  /** Every provider (CLIs, your own ACP agents, API-key and local ones) with its state and the command to fix it. Runs no install or sign-in. */
  z.object({ type: z.literal("providers.setup") }),
  /** One tiny prompt to the cheapest model of that provider. `id` is a ProviderSetup id. */
  z.object({ type: z.literal("providers.test"), id: z.string().max(64) }),
  /** Ask the agent's own CLI for its models, modes and plan usage. `refresh` skips the short cache. */
  z.object({ type: z.literal("engines.insight"), id: EngineId, refresh: z.boolean().optional() }),
  ...CrewRequest.options,
  ...AgentRequest.options,
  ...RegistryRequest.options,
  ...AccountRequest.options,
  ...AutomationRequest.options,
  ...RoomRequest.options,
  ...WorkflowRequest.options,
  ...NotesRequest.options,
  ...SuggestionRequest.options,
  ...ConnectorRequest.options,
  ...LoginRequest.options,
  ...IssueRequest.options,
  ...ToolkitRequest.options,
  ...RunsRequest.options,
  ...RouterRequest.options,
  ...DataRequest.options,
  ...SkillsRequest.options,
  ...ProvidersRequest.options,
  ...TaskRequest.options,
  ...WorkspaceRequest.options,
  ...BoardRequest.options,
  ...MigrateRequest.options,
  ...CliRequest.options,
  ...RaceRequest.options,
  ...GitFlowRequest.options,
  ...TurnDiffRequest.options,
  ...CheckpointRequest.options,
  ...PolicyRequest.options,
  ...WorktreeRequest.options,
  ...CheckRequest.options,
  ...FanoutRequest.options,
  ...PullsRequest.options,
  ...SessionRequest.options,
  ...NotifyRequest.options,
  ...FilesRequest.options,
  ...RemoteRequest.options,
  ...BridgesRequest.options,
  ...PluginRequest.options,
  ...UsageRequest.options,
  ...ContextRequest.options,
  ...FailoverRequest.options,
  ...PaneRequest.options,
]);

export const EngineRow = z.object({ status: EngineStatus, step: ConnectStep });
export type EngineRow = z.infer<typeof EngineRow>;

/** Core to shell. */
export const CoreReply = z.discriminatedUnion("type", [
  z.object({ type: z.literal("pong") }),
  z.object({ type: z.literal("engines.list.result"), engines: z.array(EngineRow) }),
  z.object({ type: z.literal("engines.signin.result"), row: EngineRow, watching: z.boolean() }),
  z.object({ type: z.literal("engines.updated"), engines: z.array(EngineRow) }),
  z.object({ type: z.literal("providers.setup.result"), providers: z.array(ProviderSetup) }),
  z.object({ type: z.literal("providers.test.result"), test: ProviderTest }),
  z.object({ type: z.literal("engines.insight.result"), insight: EngineInsight }),
  z.object({ type: z.literal("crew.roster"), buddies: z.array(Buddy), states: z.record(BuddyId, BuddyState), notes: z.array(z.object({ key: z.string(), by: z.string(), text: z.string() })) }),
  ...CrewEvent.options.filter((o) => o.shape.type.value !== "crew.roster"),
  ...TaskEvent.options,
  ...AgentReply.options,
  ...RegistryReply.options,
  ...AccountReply.options,
  ...AutomationReply.options,
  ...RoomReply.options,
  ...WorkflowReply.options,
  ...NotesReply.options,
  ...SuggestionReply.options,
  ...ConnectorReply.options,
  ...LoginReply.options,
  ...IssueReply.options,
  ...ToolkitReply.options,
  ...RunsReply.options,
  ...RouterReply.options,
  ...DataReply.options,
  ...SkillsReply.options,
  ...ProvidersReply.options,
  ...WorkspaceEvent.options,
  ...BoardEvent.options,
  ...MigrateEvent.options,
  ...CliReply.options,
  ...RaceEvent.options,
  ...GitFlowEvent.options,
  ...TurnDiffEvent.options,
  ...CheckpointEvent.options,
  ...PolicyEvent.options,
  ...WorktreeEvent.options,
  ...CheckEvent.options,
  ...FanoutEvent.options,
  ...PullsEvent.options,
  ...SessionEvent.options,
  ...NotifyReply.options,
  ...FilesReply.options,
  ...RemoteReply.options,
  ...BridgesReply.options,
  ...PluginReply.options,
  ...UsageReply.options,
  ...ContextReply.options,
  ...FailoverReply.options,
  ...PaneReply.options,
  z.object({ type: z.literal("error"), message: z.string() }),
]);
