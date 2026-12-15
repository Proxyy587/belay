// Drift guard (B-083): the Swift DTOs are hand-mirrored from the zod schemas (ADR 0001, until codegen). This fails when a field name
// exists on one side and not the other, so a schema change cannot silently break decoding in the app.
import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { ZodObject, ZodRawShape } from "zod";
import { BoardEvent, BoardRequest, BulkItem, BulkSkip } from "@belay/protocol";
import { AgentEvent, AgentReply, AgentRequest, SteerItem, GitFlowEvent, PrCheck, PrInfo, PrThread, PrThreadComment, GitHostEntry, PrListItem, CheckpointEntry, CheckpointFile, CheckpointPreview, TranscriptLine, ReviewComment, TurnDiff, TurnDiffFile, TurnDiffEvent, EnvAlias, ImportedPort, NotifyLink, NotifySettings, NotifyShow, ParadevImport, PortEntry, QuietRange, RepoConfig, UsageFigures, UsageModelRow, UsageWorkspaceRow, UsageDayRow, UsageReport, FileEntry, SearchHit, DevPort, PluginFile, PluginPlan, InstalledPlugin, RemoteDevice, RemoteState, BridgeRow, BridgeLogRow, BridgesState, SubagentRow, CommitInfo, ProviderSetup, ProviderTest, WebhookDelivery, FailoverConfig, PausedTurn, LimitRow, DoctorCheck, CheckRow, CheckFailure, FanoutItem, FanoutGroup, Recipe, RecipeFinding, ScopeAlarm, MergePlan, MergeResult, MergeCommit, ContextBreakdown, ContextCategory, ContextItem } from "@belay/protocol";

const mac = join(import.meta.dir, "../../../../apps/mac/Sources/Belay/MacBridge");
const src = (f: string) => readFileSync(join(mac, f), "utf8");
const gitflow = readFileSync(join(mac, "../BaseCamp/GitFlowModels.swift"), "utf8");
const turnModels = readFileSync(join(mac, "../BaseCamp/TurnDiffModels.swift"), "utf8"), flowModels = gitflow;
const checkpoint = readFileSync(join(mac, "CheckpointModels.swift"), "utf8");
const usageModels = readFileSync(join(mac, "../BaseCamp/UsageLogic.swift"), "utf8");
const contextModels = readFileSync(join(mac, "../BaseCamp/ContextLogic.swift"), "utf8");
const pullsModels = readFileSync(join(mac, "../BaseCamp/PullsModels.swift"), "utf8");
const migrate = readFileSync(join(mac, "../BaseCamp/MigrateModels.swift"), "utf8"), notify = src("NotifyModels.swift"), link = src("CoreLink.swift");

/** The stored properties of `struct <name>`: `let`/`var` lines at depth 1, minus computed (`{`) and static ones. */
function swiftFields(text: string, name: string): string[] {
  const m = text.match(new RegExp(`struct ${name}\\b[^\\n{]*\\{`));
  if (!m) throw new Error(`struct ${name} not found`);
  let depth = 0, i = m.index! + m[0].length - 1, body = "";
  for (; i < text.length; i++) {
    const c = text[i]!;
    if (c === "{") { depth++; if (depth > 1) body += "{"; continue; }
    if (c === "}" && --depth === 0) break;
    body += depth === 1 || c === "\n" ? c : "";
  }
  const out: string[] = [];
  // Inline structs like `struct A: Decodable { let x: Int; let y: Int }` keep their fields on one depth-1 line.
  for (const stmt of body.split(/[\n;]/)) {
    const f = stmt.trim().match(/^(?:private\s+)?(?:let|var)\s+([A-Za-z_]\w*)\s*(?::|=)/);
    if (f && !/^static\b/.test(stmt.trim()) && !stmt.includes("{")) out.push(f[1]!);
  }
  return out;
}
const keys = (s: ZodObject<ZodRawShape>) => Object.keys(s.shape);
const same = (swift: string[], zod: string[], ignore: { swiftOnly?: string[]; zodOnly?: string[] } = {}) => {
  const s = swift.filter((x) => !ignore.swiftOnly?.includes(x)).sort(), z = zod.filter((x) => !ignore.zodOnly?.includes(x)).sort();
  expect(s).toEqual(z);
};

test("migrate DTOs match their zod schemas", () => {
  same(swiftFields(migrate, "ImportPreviewEntry"), keys(ParadevImport));
  same(swiftFields(migrate, "PortEntry"), keys(PortEntry), { swiftOnly: ["id"] });
  same(swiftFields(migrate, "ImportedPortEntry"), keys(ImportedPort));
  same(swiftFields(migrate, "EnvAliasEntry"), keys(EnvAlias));
});

test("notify DTOs match their zod schemas", () => {
  same(swiftFields(notify, "QuietRangeDTO"), keys(QuietRange));
  same(swiftFields(notify, "NotifyLinkDTO"), keys(NotifyLink));
  same(swiftFields(notify, "NotifyShowDTO"), keys(NotifyShow));
  // NotifySettingsDTO flattens `quiet`; its CodingKeys name the wire fields.
  const keysEnum = notify.match(/enum CodingKeys: String, CodingKey \{ case ([^}]+) \}/)![1]!.split(",").map((s) => s.trim());
  same(keysEnum, keys(NotifySettings));
  const quietStruct = swiftFields(notify, "Quiet");
  same(quietStruct, keys(NotifySettings.shape.quiet._def.innerType as ZodObject<ZodRawShape>));
});

test("repo config and the notify/migrate reply wrappers match", () => {
  same(swiftFields(link, "RepoConfigDTO"), keys(RepoConfig));
  same(swiftFields(link, "NotifySettingsData"), ["settings"]);
  same(swiftFields(link, "NotifyShowData"), ["notice"]);
  same(swiftFields(link, "ImportPreviewData"), ["projectId", "preview"]);
  same(swiftFields(link, "PortsData"), ["id", "ports"]);
});

test("agent events and the steer request match their zod schemas", () => {
  // AgentEventDTO is one flat struct for every `kind`: it must carry every field any kind has.
  const all = new Set<string>();
  for (const o of AgentEvent.options) for (const k of Object.keys(o.shape)) all.add(k);
  same(swiftFields(link, "AgentEventDTO"), [...all]);
  same(swiftFields(link, "SteerItemDTO"), keys(SteerItem));
  const steer = AgentRequest.options.find((o) => o.shape.type.value === "agent.steer")!;
  const fn = link.match(/func agentSteer\([\s\S]*?\n    \}\n/)![0];
  for (const k of Object.keys(steer.shape)) if (k !== "type") expect(fn).toContain(`"${k}"`);
  const drop = AgentRequest.options.find((o) => o.shape.type.value === "agent.steer.drop")!;
  const dropFn = link.match(/func agentSteerDrop.*/)![0];
  for (const k of Object.keys(drop.shape)) if (k !== "type") expect(dropFn).toContain(`"${k}"`);
});

test("sub-agent and switch DTOs match their zod schemas (B-092)", () => {
  const subModels = readFileSync(join(mac, "../BaseCamp/SubagentsLogic.swift"), "utf8");
  same(swiftFields(subModels, "SubagentDTO"), keys(SubagentRow));
  const list = AgentReply.options.find((o) => o.shape.type.value === "agent.subagents.result")!;
  same(swiftFields(link, "SubagentsData"), keys(list), { zodOnly: ["type"] });
  const sw = AgentReply.options.find((o) => o.shape.type.value === "agent.switch.result")!;
  same(swiftFields(link, "SwitchResultDTO"), keys(sw), { zodOnly: ["type"] });
  for (const [t, fn] of [["agent.subagents", "loadSubagents"], ["agent.switch", "switchAgent"]] as const) {
    const req = AgentRequest.options.find((o) => o.shape.type.value === t)!;
    const body = link.match(new RegExp(`func ${fn}\\(.*`))![0];
    for (const k of Object.keys(req.shape)) if (k !== "type") expect(body).toContain(`"${k}"`);
  }
});

test("PR status DTOs match their zod schemas", () => {
  same(swiftFields(gitflow, "PrCheckEntry"), keys(PrCheck), { swiftOnly: ["id"] });
  same(swiftFields(gitflow, "PrEntry"), keys(PrInfo));
  const ev = (t: string) => GitFlowEvent.options.find((o) => o.shape.type.value === t)!;
  same(swiftFields(link, "CiResultData"), keys(ev("workspace.pr.ci.result")), { zodOnly: ["type"] });
  same(swiftFields(link, "CiSentData"), keys(ev("workspace.pr.ci.sent")), { zodOnly: ["type"] });
  same(swiftFields(link, "PrNotifyData"), keys(ev("workspace.pr.notify.state")), { zodOnly: ["type"] });
  same(swiftFields(gitflow, "CiLogEntry"), ["prNumber", "check", "text", "truncated"]);
  // B-088: fix checks and review threads
  same(swiftFields(link, "FixSentData"), keys(ev("pr.fixchecks.sent")), { zodOnly: ["type"] });
  same(swiftFields(link, "ThreadsData"), keys(ev("pr.threads.result")), { zodOnly: ["type"] });
  same(swiftFields(link, "ThreadsSentData"), keys(ev("pr.threads.sent")), { zodOnly: ["type"] });
  same(swiftFields(gitflow, "PrThreadEntry"), keys(PrThread));
  same(swiftFields(gitflow, "PrThreadComment"), keys(PrThreadComment));
  // B-085: git hosts
  same(swiftFields(gitflow, "GitHostEntry"), keys(GitHostEntry), { swiftOnly: ["id"] });
  same(swiftFields(link, "HostStateData"), keys(ev("host.state")), { zodOnly: ["type"] });
  same(swiftFields(link, "PrStatusData"), keys(ev("workspace.pr.status.result")), { zodOnly: ["type"] });
  same(swiftFields(pullsModels, "PullEntry"), keys(PrListItem), { swiftOnly: ["id"] });
});

test("turn diff and review comment DTOs match their zod schemas", () => {
  same(swiftFields(turnModels, "TurnDiffFileEntry"), keys(TurnDiffFile));
  same(swiftFields(contextModels, "ContextBreakdownDTO"), keys(ContextBreakdown), { zodOnly: [] });
  same(swiftFields(contextModels, "ContextCategoryDTO"), keys(ContextCategory));
  same(swiftFields(contextModels, "ContextItemDTO"), keys(ContextItem));
  same(swiftFields(turnModels, "CommitEntry"), keys(CommitInfo), { swiftOnly: ["id"] });
  same(swiftFields(turnModels, "TurnDiffEntry"), keys(TurnDiff));
  same(swiftFields(flowModels, "ReviewCommentEntry"), keys(ReviewComment), { zodOnly: ["createdAt"] });
  // The reply wrappers in CoreLink carry the fields the schema's events do.
  const ev = (t: string) => Object.keys((TurnDiffEvent.options.find((o) => o.shape.type.value === t)!).shape).filter((k) => k !== "type");
  same(swiftFields(link, "TurnListData"), ev("turn.diff.list.result"));
  same(swiftFields(link, "TurnGetData"), ev("turn.diff.get.result"));
  same(swiftFields(link, "TurnUpdatedData"), ev("turn.diff.updated"));
});

test("checkpoint DTOs and the transcript line match their zod schemas", () => {
  same(swiftFields(checkpoint, "CheckpointEntryDTO"), keys(CheckpointEntry));
  same(swiftFields(checkpoint, "CheckpointFileDTO"), keys(CheckpointFile));
  same(swiftFields(checkpoint, "CheckpointPreviewDTO"), keys(CheckpointPreview));
  same(swiftFields(link, "TranscriptLineDTO"), keys(TranscriptLine));
  same(swiftFields(link, "CheckpointListData"), ["id", "checkpoints"]);
  same(swiftFields(link, "CheckpointPreviewData"), ["preview"]);
});

test("usage DTOs, the usage event models and the load reply match their zod schemas", () => {
  same(swiftFields(usageModels, "UsageFiguresDTO"), keys(UsageFigures));
  same(swiftFields(usageModels, "UsageModelRowDTO"), keys(UsageModelRow), { swiftOnly: ["id"] });
  same(swiftFields(usageModels, "UsageWorkspaceRowDTO"), keys(UsageWorkspaceRow), { swiftOnly: ["id"] });
  same(swiftFields(usageModels, "UsageDayRowDTO"), keys(UsageDayRow), { swiftOnly: ["id"] });
  same(swiftFields(usageModels, "UsageReportDTO"), keys(UsageReport));
  same(swiftFields(usageModels, "UsageReportData"), ["report"]);
  const usageEvent = AgentEvent.options.find((o) => o.shape.kind.value === "usage")!;
  const model = (usageEvent.shape.models as unknown as { _def: { innerType: { element: ZodObject<ZodRawShape> } } })._def.innerType.element;
  same(swiftFields(link, "UsageEventModelDTO"), keys(model));
  const load = AgentReply.options.find((o) => o.shape.type.value === "agent.load.result")!;
  same(swiftFields(usageModels, "AgentLoadDTO"), keys(load), { zodOnly: ["type"] });
  const fork = AgentReply.options.find((o) => o.shape.type.value === "agent.fork.result")!;
  same(swiftFields(link, "ForkResultDTO"), keys(fork), { zodOnly: ["type"] });
  const forkReq = AgentRequest.options.find((o) => o.shape.type.value === "agent.fork")!;
  const fn = link.match(/func forkWorkspace\([\s\S]*?\n    \}\n/)![0];
  for (const k of Object.keys(forkReq.shape)) if (k !== "type" && k !== "title") expect(fn).toContain(`"${k}"`);
});

import { PaneReply, PaneRequest } from "@belay/protocol";
const paneSwift = src("PaneBridge.swift");

test("browser pane DTOs match their zod schemas (B-094)", () => {
  const cmd = PaneReply.options.find((o) => o.shape.type.value === "pane.command")!;
  same(swiftFields(paneSwift, "PaneCommandDTO"), keys(cmd), { zodOnly: ["type"] });
  const status = PaneReply.options.find((o) => o.shape.type.value === "pane.status")!;
  same(swiftFields(paneSwift, "PaneStatusDTO"), keys(status), { zodOnly: ["type"] });
  // The answer is built as a dictionary: every field the schema allows must be one the Swift side sets.
  const result = PaneRequest.options.find((o) => o.shape.type.value === "pane.result")!;
  for (const k of Object.keys(result.shape)) if (k !== "type") expect(paneSwift.includes(`d["${k}"]`) || paneSwift.includes(`"${k}": `)).toBe(true);
  const ctl = PaneRequest.options.find((o) => o.shape.type.value === "pane.control")!;
  const fn = link.match(/func paneControl\([\s\S]*?\n    \}\n/)![0];
  for (const k of Object.keys(ctl.shape)) if (k !== "type") expect(fn).toContain(`"${k}"`);
});

const filesModels = readFileSync(join(mac, "../BaseCamp/FilesStore.swift"), "utf8"), camp = src("CampExtras.swift");

test("files, plugin and remote DTOs match their zod schemas", () => {
  same(swiftFields(filesModels, "FileEntryDTO"), keys(FileEntry));
  same(swiftFields(filesModels, "SearchHitDTO"), keys(SearchHit), { swiftOnly: ["id"] });
  same(swiftFields(filesModels, "DevPortDTO"), keys(DevPort), { swiftOnly: ["id"] });
  same(swiftFields(camp, "PluginFileDTO"), keys(PluginFile));
  const skill = (PluginPlan.shape.skills as unknown as { element: ZodObject<ZodRawShape> }).element;
  same(swiftFields(camp, "PluginSkillDTO"), keys(skill));
  const target = (PluginPlan.shape.targets as unknown as { element: ZodObject<ZodRawShape> }).element;
  same(swiftFields(camp, "PluginTargetDTO"), keys(target));
  same(swiftFields(camp, "PluginPlanDTO"), keys(PluginPlan));
  same(swiftFields(camp, "InstalledPluginDTO"), keys(InstalledPlugin), { zodOnly: ["installedAt"] });
  same(swiftFields(camp, "PluginAgentsDTO"), keys(InstalledPlugin.shape.agents));
  same(swiftFields(camp, "RemoteDeviceDTO"), keys(RemoteDevice));
  same(swiftFields(camp, "RemoteStateDTO"), keys(RemoteState), { zodOnly: ["type"] });
});

test("chat bridge DTOs match their zod schemas (B-101)", () => {
  const bridges = readFileSync(join(mac, "BridgesModels.swift"), "utf8");
  same(swiftFields(bridges, "BridgeRowDTO"), keys(BridgeRow), { swiftOnly: ["id"] });
  same(swiftFields(bridges, "BridgeLogDTO"), keys(BridgeLogRow), { swiftOnly: ["id"] });
  same(swiftFields(bridges, "BridgesStateDTO"), keys(BridgesState), { zodOnly: ["type"] });
});

test("board DTOs (B-109) match their zod schemas", () => {
  const board = readFileSync(join(mac, "../BaseCamp/BoardLogic.swift"), "utf8");
  same(swiftFields(board, "BulkItemDTO"), keys(BulkItem));
  same(swiftFields(board, "BulkSkipDTO"), keys(BulkSkip));
  const ev = (t: string) => BoardEvent.options.find((o) => o.shape.type.value === t)!;
  same(swiftFields(board, "BoardStateData"), keys(ev("workspace.board.result")), { zodOnly: ["type"] });
  same(swiftFields(board, "BulkPreviewData"), keys(ev("workspace.bulk.preview")), { zodOnly: ["type"] });
  same(swiftFields(board, "BulkResultData"), keys(ev("workspace.bulk.result")), { zodOnly: ["type"] });
  // The requests the shell sends carry every field the schema has.
  const core = readFileSync(join(mac, "CoreLink.swift"), "utf8");
  for (const [fn, type] of [["pinWorkspace", "workspace.pin"], ["groupWorkspaces", "workspace.group"], ["bulkConfirm", "workspace.bulk"]] as const) {
    const line = core.match(new RegExp(`func ${fn}\\(.*`))![0];
    for (const k of Object.keys(BoardRequest.options.find((o) => o.shape.type.value === type)!.shape)) if (k !== "type") expect(line).toContain(`"${k}"`);
  }
});

test("provider setup DTOs match their zod schemas (T-04F)", () => {
  const setupModels = src("SetupModels.swift");
  same(swiftFields(setupModels, "ProviderSetupDTO"), keys(ProviderSetup));
  same(swiftFields(setupModels, "ProviderTestDTO"), keys(ProviderTest));
});

test("event cursor and pointer DTOs match their zod schemas (T-43, T-46)", () => {
  const find = (t: string) => AgentReply.options.find((o) => o.shape.type.value === t)!;
  same(swiftFields(link, "AgentEventData"), keys(find("agent.event")), { zodOnly: ["type"] });
  same(swiftFields(link, "ReplayData"), keys(find("agent.replay.result")), { zodOnly: ["type"] });
  // The app reads only the point and the words from `computer.intent`; the rest (window, shot, picture) is for tools and logs.
  same(swiftFields(link, "ComputerIntentData"), keys(find("computer.intent")), { zodOnly: ["type", "window", "shot", "picture"] });
  const req = AgentRequest.options.find((o) => o.shape.type.value === "agent.replay")!;
  expect(keys(req).sort()).toEqual(["afterSeq", "epoch", "type", "workspaceId"]);
  expect(link).toContain('"afterSeq": after');
});

test("webhook delivery DTO matches its zod schema", () => {
  const auto = readFileSync(join(mac, "../BaseCamp/AutomationModels.swift"), "utf8");
  same(swiftFields(auto, "AutoDeliveryDTO"), keys(WebhookDelivery), { swiftOnly: ["id"] });
});

test("failover DTOs match their zod schemas", () => {
  const fo = readFileSync(join(mac, "FailoverModels.swift"), "utf8");
  same(swiftFields(fo, "FailoverConfigDTO"), keys(FailoverConfig));
  same(swiftFields(fo, "PausedTurnDTO"), keys(PausedTurn), { swiftOnly: ["id"] });
  same(swiftFields(fo, "LimitRowDTO"), keys(LimitRow), { swiftOnly: ["id"] });
});

test("doctor DTO matches its zod schema", () => {
  same(swiftFields(readFileSync(join(mac, "FailoverModels.swift"), "utf8"), "DoctorCheckDTO"), keys(DoctorCheck), { swiftOnly: ["id"] });
});

test("checks and parallel-work DTOs match their zod schemas (T-42, T-47)", () => {
  const m = readFileSync(join(mac, "../BaseCamp/ParallelModels.swift"), "utf8");
  same(swiftFields(m, "CheckFailureDTO"), keys(CheckFailure));
  same(swiftFields(m, "CheckRowDTO"), keys(CheckRow));
  same(swiftFields(m, "FanoutItemDTO"), keys(FanoutItem));
  same(swiftFields(m, "FanoutGroupDTO"), keys(FanoutGroup));
  same(swiftFields(m, "RecipeDTO"), keys(Recipe));
  same(swiftFields(m, "RecipeFindingDTO"), keys(RecipeFinding));
  same(swiftFields(m, "ScopeAlarmDTO"), keys(ScopeAlarm));
  same(swiftFields(m, "MergePlanDTO"), keys(MergePlan));
  same(swiftFields(m, "MergeResultDTO"), keys(MergeResult));
  same(swiftFields(m, "MergeCommitDTO"), keys(MergeCommit));
});
