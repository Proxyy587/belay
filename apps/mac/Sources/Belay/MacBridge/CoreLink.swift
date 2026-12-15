import Foundation
import AppKit

// The shell's side of protocol v1 (docs/architecture.md §4): newline-delimited JSON over belayd's 0600 Unix socket.
// belayd decides; this file only sends requests and decodes replies. The row types below mirror
// `core/packages/protocol/src/{engines,envelope}.ts` BY HAND until the Swift codegen exists (ADR 0001): keep them in sync.

struct EngineStatusDTO: Decodable, Equatable {
    let id: String
    let name: String
    let installed: Bool
    let path: String?
    let version: String?
    let auth: String            // "signed-in" | "signed-out" | "unknown"
    let method: String?
    let plan: String?
    let verified: Bool
}

struct ConnectStepDTO: Decodable, Equatable {
    let kind: String            // "ready" | "install" | "signin"
    let command: String?
    let url: String?
    let certain: Bool?
}

struct EngineRowDTO: Decodable, Equatable, Identifiable {
    let status: EngineStatusDTO
    let step: ConnectStepDTO
    var id: String { status.id }
}

/// What an installed agent can do and how much of its plan is used (protocol `EngineInsight`). Hand-mirrored from
/// `core/packages/protocol/src/engines.ts` like the rows above. Read by asking the vendor's own CLI; no emails, no tokens.
struct UsageWindowDTO: Decodable, Equatable, Identifiable {
    let id: String
    let label: String
    let percent: Double?
    let resetsAt: String?
}
struct ModelOptionDTO: Decodable, Equatable, Identifiable {
    let id: String
    let name: String
    let provider: String?
    let efforts: [String]
}
struct ModeOptionDTO: Decodable, Equatable, Identifiable {
    let id: String
    let name: String
    let detail: String
    let flag: String?
    let verified: Bool
}
struct InsightUsageDTO: Decodable, Equatable {
    let state: String           // "ok" | "not-reported" | "failed"
    let windows: [UsageWindowDTO]
    let note: String?
}
struct InsightModelsDTO: Decodable, Equatable {
    let state: String
    let items: [ModelOptionDTO]
    let note: String?
}
struct EngineInsightDTO: Decodable, Equatable, Identifiable {
    let id: String
    let fetchedAt: String
    let usage: InsightUsageDTO
    let models: InsightModelsDTO
    let modes: [ModeOptionDTO]
    let agents: [String]
    let providers: [String]
}

/// One event from an agent working in a workspace (protocol `AgentEvent`), flattened: only the fields its `kind` uses are set.
struct AgentOptionDTO: Decodable, Equatable, Identifiable {
    let id: String
    let label: String
    let allow: Bool
}
struct AgentEventDTO: Decodable, Equatable {
    let kind: String            // started | text | thought | tool | approval | approval.resolved | done
    let engine: String?
    let model: String?
    let mode: String?
    let sessionId: String?
    let text: String?
    let id: String?
    let title: String?
    let status: String?         // running | done | failed
    let detail: String?
    let options: [AgentOptionDTO]?
    let allowed: Bool?
    let reason: String?         // end | cancelled | error
    let message: String?
    let errorKind: String?      // done with reason error: login | usage-limit | not-started | other
    let friendly: String?       // the sentence belayd wrote for that failure; shown as is
    /// queued: your place in line (0: it has started)
    let position: Int?
    // usage (what the agent reported for the turn; a nil cost is "not reported")
    let inputTokens: Int?
    let outputTokens: Int?
    let cacheReadTokens: Int?
    let cacheWriteTokens: Int?
    let costUsd: Double?
    let models: [UsageEventModelDTO]?
    // commands (the "/" menu) and context (the meter)
    let items: [SlashCommandDTO]?
    let used: Int?
    let max: Int?
    let percent: Double?
    let cost: String?
    let autoCompactAt: Int?
    // rules (what "Always allow" remembered)
    let rules: [AlwaysRuleDTO]?
    // plan (the agent's steps, whole each time)
    let entries: [PlanEntryDTO]?
    // steer (what belayd holds while the agent works, and what it handed back)
    let phase: String?          // queued | interrupting | sent | returned
    let waiting: [SteerItemDTO]?
    let returned: [SteerItemDTO]?
    let why: String?
    // subagent (a helper the agent started: its name, its state and its latest line)
    let name: String?
    let state: String?          // running | waiting | done | failed | stopped
    let last: String?
    // subagent facts for its detail pane (all optional: only what belayd saw)
    let report: String?
    let toolCalls: Int?
    let files: [String]?
    let tokens: Int?
    let startedAt: String?
    let endedAt: String?
    // resumed: set when a backup agent took the message (T-13); names who answers now
    let continuedOn: ContinuedOnDTO?
}
struct ContinuedOnDTO: Decodable, Equatable { let engine: String; let name: String }
struct SteerItemDTO: Decodable, Equatable { let id: String; let text: String }
/// A workspace made from an earlier turn of another (protocol `agent.fork.result`).
struct SubagentsData: Decodable { let workspaceId: String; let items: [SubagentDTO] }
struct SwitchResultDTO: Decodable { let workspaceId: String; let engine: String; let from: String?; let summarised: Int }
struct ForkResultDTO: Decodable, Equatable {
    let from: String; let workspace: WorkspaceDTO; let engine: String; let turn: Int
    static func == (a: ForkResultDTO, b: ForkResultDTO) -> Bool { a.workspace.id == b.workspace.id && a.from == b.from && a.turn == b.turn }
}
struct UsageEventModelDTO: Decodable, Equatable { let model: String; let inputTokens: Int; let outputTokens: Int; let cacheReadTokens: Int; let cacheWriteTokens: Int; let costUsd: Double? }
struct PlanEntryDTO: Decodable, Equatable { let text: String; let status: String }   // pending | running | done
struct AlwaysRuleDTO: Decodable, Equatable, Identifiable { let id: String; let label: String }
struct SlashCommandDTO: Decodable, Equatable, Identifiable { let name: String; let description: String; let hint: String?; var id: String { name } }
struct FileHitDTO: Decodable, Equatable, Identifiable { let path: String; let dir: Bool; var id: String { path } }
struct SessionRowDTO: Decodable, Equatable, Identifiable { let id: String; let title: String; let at: String; let current: Bool; let engine: String }
struct ContextDTO: Equatable { let used: Int; let max: Int; let percent: Double; let cost: String?; let autoCompactAt: Int? }
private struct CommandsData: Decodable { let workspaceId: String; let items: [SlashCommandDTO] }
private struct FilesData: Decodable { let workspaceId: String; let query: String; let items: [FileHitDTO] }
private struct SessionsData: Decodable { let workspaceId: String; let sessions: [SessionRowDTO] }
/// One saved line of a conversation, replayed after a restart.
struct TranscriptStepDTO: Decodable, Equatable { let id: String; let label: String; let status: String; let detail: String? }
struct TranscriptLineDTO: Decodable, Equatable { let role: String; let turnId: String?; let text: String; let steps: [TranscriptStepDTO]; let continuedOn: ContinuedOnDTO? }
private struct HistoryData: Decodable { let workspaceId: String; let lines: [TranscriptLineDTO] }

/// One login of Claude Code or Codex: the system login, or a profile folder you added (ADR 0032).
struct AccountDTO: Decodable, Equatable, Identifiable {
    let id: String
    let agent: String
    let name: String
    let label: String?
    let isDefault: Bool
    let auth: String            // signed-in | signed-out | unknown
    let plan: String?
    let method: String?
}
struct FoundProfileDTO: Decodable, Equatable, Identifiable {
    let agent: String
    let dir: String
    let label: String
    var id: String { dir }
}
private struct AccountsData: Decodable { let accounts: [AccountDTO]; let found: [FoundProfileDTO] }
private struct AccountLoginData: Decodable { let account: AccountDTO; let command: String }
private struct AccountInsightData: Decodable { let id: String; let insight: EngineInsightDTO }

/// An agent you added by command, with the models and modes it said it has.
struct CustomOptionDTO: Decodable, Equatable, Identifiable { let id: String; let name: String }
struct CustomAgentDTO: Decodable, Equatable, Identifiable {
    let id: String
    let name: String
    let command: [String]
    let resume: Bool
    let models: [CustomOptionDTO]
    let modes: [CustomOptionDTO]
    let checkedAt: String
}
private struct CustomData: Decodable { let agents: [CustomAgentDTO] }
/// One agent in the official ACP registry. `display` is the exact command Belay would run (nil when it is a download only).
struct RegistryAgentDTO: Decodable, Equatable, Identifiable {
    let id: String
    let name: String
    let version: String
    let description: String
    let website: String?
    let runner: String
    let command: [String]?
    let display: String?
}
/// ok: fresh list. stale: offline, an older saved list. unavailable: nothing to show.
struct RegistryStateDTO: Decodable, Equatable {
    let state: String
    let fetchedAt: String?
    let why: String?
    let agents: [RegistryAgentDTO]
}
/// A model reached by address (Ollama, LM Studio, an OpenAI-compatible endpoint). The key is never sent here: only whether one is saved.
struct ProviderDTO: Decodable, Equatable, Identifiable { let id: String; let name: String; let baseUrl: String; let models: [String]; let hasKey: Bool; let checkedAt: String }
private struct ProvidersData: Decodable { let providers: [ProviderDTO] }
private struct AgentEventData: Decodable { let workspaceId: String; let event: AgentEventDTO; let seq: Int?; let epoch: String? }
private struct ReplayData: Decodable { struct Item: Decodable { let seq: Int; let event: AgentEventDTO }; let workspaceId: String; let epoch: String; let latest: Int; let reset: Bool; let events: [Item] }
private struct ComputerIntentData: Decodable { let workspaceId: String; let id: String; let phase: String; let kind: String; let label: String; let x: Double?; let y: Double? }
private struct CardsData: Decodable { let cards: [AgentEventData] }
private struct AgentRefusedData: Decodable { let workspaceId: String; let why: String }

/// Crew and task shapes, hand-mirrored from core/packages/protocol/src/crew.ts and tasks.ts until codegen.
struct BuddyDTO: Decodable, Equatable, Identifiable {
    let id: String
    let name: String
    let sprite: String
    let job: String
    let tiers: [String]
    let autonomy: String
    let createdBy: String
    /// The job description in full, the agent and model that answer for this buddy and the folder it works in (T-05). All optional: older cores omit them.
    let description: String?
    let provider: String?
    let model: String?
    let folder: String?
    /// Your marks on the list (T-21). Absent means off.
    let pinned: Bool?
    let unread: Bool?
    let hidden: Bool?
}
/// One line of the safety floor in plain words: what always asks, at every level (T-07F). The core owns the list.
struct FloorLineDTO: Decodable, Equatable, Identifiable { let id: String; let plain: String }
private struct FloorData: Decodable { let lines: [FloorLineDTO] }
struct StepDTO: Decodable, Equatable, Identifiable {
    let id: String
    let label: String
    let kind: String
    let status: String
    let amount: Double?
}
struct LimitsDTO: Decodable, Equatable {
    let maxSteps: Int
    let maxMinutes: Int
    let maxMoney: Double?
    let currency: String?
}
struct TaskDTO: Decodable, Equatable, Identifiable {
    let id: String
    let buddy: String
    let goal: String
    let status: String
    let steps: [StepDTO]
    let limits: LimitsDTO
    let moved: Double
    let note: String?
}
/// A routine as the core reports it, with its schedule already in words and its next run already worked out.
struct RoutineDTO: Equatable, Identifiable {
    let id: String
    let buddy: String
    let goal: String
    let paused: Bool
    let when: String
    let next: Date?
    /// "continue" (the buddy's own chat) or "fresh" (a new chat every run); "skip" or "queue" when a run is still going (T-08).
    var mode: String = "continue"
    var overlap: String = "skip"
    /// Budgets (T-24): spend cap in US dollars per day, runs per day, and why the core paused it when one was spent.
    var costCapUsd: Double? = nil
    var maxRunsPerDay: Int? = nil
    var pausedWhy: String? = nil
}
private struct RoutineWire: Decodable { let id: String; let buddy: String; let goal: String; let paused: Bool; let mode: String?; let overlap: String?; let costCapUsd: Double?; let maxRunsPerDay: Int?; let pausedWhy: String? }
/// One run of a routine as the core recorded it (T-08).
struct RoutineRunDTO: Decodable, Equatable, Identifiable {
    let id: String
    let routineId: String
    let buddy: String
    let goal: String
    let trigger: String
    let scheduledFor: String?
    let startedAt: String
    let endedAt: String?
    let result: String
    let why: String?
    let message: String?
    let cost: String?
    /// The cost in US dollars the agent reported (T-24); counts toward the routine's cap.
    var costUsd: Double? = nil
    let thread: String
    let sessionId: String?
    let lineStart: Int
    let lineEnd: Int?
}
private struct RoutineRunsData: Decodable { let id: String?; let runs: [RoutineRunDTO] }
private struct RoutineRunData: Decodable { let run: RoutineRunDTO }
private struct RoutineParsedData: Decodable { let text: String; let ok: Bool; let next: [String]; let say: String?; let why: String? }
/// Whether belayd is busy or about to be, so the app can keep the Mac awake (T-19F).
struct RoutineActivityDTO: Decodable, Equatable { let busy: Bool; let running: Int; let nextRunAt: String?; let soon: Bool }
private struct RoutinesData: Decodable {
    let routines: [RoutineWire]
    let nextRun: [String: String?]
    let when: [String: String]
    let activity: RoutineActivityDTO?
}
private struct AutomationStateData: Decodable { let automations: [AutomationDTO]; let socket: String }
private struct AutomationRunData: Decodable { let run: AutoRunDTO }
private struct AutomationDeliveriesData: Decodable { let id: String; let deliveries: [AutoDeliveryDTO] }
private struct AutomationRunsData: Decodable { let id: String; let runs: [AutoRunDTO] }
private struct NotifySettingsData: Decodable { let settings: NotifySettingsDTO }
private struct NotifyShowData: Decodable { let notice: NotifyShowDTO }
private struct RosterData: Decodable { let buddies: [BuddyDTO] }
private struct TaskData: Decodable { let task: TaskDTO }
private struct CreatedData: Decodable { let buddy: BuddyDTO; let by: String }
/// An earlier job description of a buddy (protocol `DescriptionVersion`).
struct DescriptionVersionDTO: Decodable, Equatable, Identifiable { let at: String; let text: String; var id: String { at } }
private struct DescriptionHistoryData: Decodable { let id: String; let versions: [DescriptionVersionDTO] }
private struct RefusedData: Decodable { let why: String }
private struct SkillsData: Decodable { let skills: [SkillDTO] }
private struct SkillRevisionsData: Decodable { let id: String; let revisions: [SkillRevisionDTO] }
private struct SkillTemplatesData: Decodable { let templates: [SkillTemplateDTO] }
private struct VaultData: Decodable { let entries: [VaultEntryDTO] }
private struct BackupDoneData: Decodable { let kind: String; let files: Int; let bytes: Int; let restartNeeded: Bool; let undoDir: String? }
private struct ImportDoneData: Decodable { let proposed: Int; let skipped: Int }
struct RoleTemplateDTO: Decodable, Equatable, Identifiable { let id: String; let name: String; let job: String; let blurb: String; let sprite: String; let skills: Int; let description: String? }
private struct TemplatesReply: Decodable { let templates: [RoleTemplateDTO] }
private struct PackDoneData: Decodable { let kind: String; let buddy: String; let name: String; let notes: Int; let skills: Int }
private struct RemindersData: Decodable { let reminders: [ReminderDTO] }
private struct ReminderFiredData: Decodable { let reminder: ReminderDTO }
private struct RouterData: Decodable { let policy: RoutePolicyDTO }
private struct RouterPreviewData: Decodable { let text: String; let preview: RoutePreviewDTO }
private struct RunsData: Decodable { let runs: [RunDTO] }
private struct ReportsData: Decodable { let reports: [ReportDTO]; let dir: String }
private struct ReportReadData: Decodable { let name: String; let text: String; let truncated: Bool }
private struct ReportPathData: Decodable { let name: String; let path: String }
private struct CliApprovalData: Decodable { let id: String; let title: String; let detail: String? }
private struct IssueSourcesData: Decodable { let sources: [IssueSourceDTO]; let repos: [String]; let linearProjects: [String] }
private struct IssueListData: Decodable { let issues: [IssueDTO]; let sources: [IssueSourceDTO] }
private struct IssueDetailData: Decodable { let detail: IssueDetailDTO }
private struct IssueLinksData: Decodable { let links: [IssueLinkDTO] }
private struct WorkspaceListData: Decodable { let projects: [ProjectDTO]; let workspaces: [WorkspaceDTO] }
private struct WorkspaceOneData: Decodable { let workspace: WorkspaceDTO }
private struct WorkspaceStatusData: Decodable { let status: WorkspaceStatusDTO }
private struct WorkspaceDiffData: Decodable { let id: String; let diff: String }
private struct WorkspaceCommitData: Decodable { let id: String; let sha: String; let status: WorkspaceStatusDTO }
private struct LiveSessionsData: Decodable { let sessions: [SessionDTO]; let attention: Int }
private struct SessionOneData: Decodable { let session: SessionDTO; let attention: Int }
private struct SessionGoneData: Decodable { let id: String; let attention: Int }
private struct HooksStatusData: Decodable { let agents: [HookStateDTO]; let shim: String }
private struct HooksChangedData: Decodable { let agents: [HookStateDTO] }
private struct RaceOneData: Decodable { let race: RaceDTO }
private struct RaceListData: Decodable { let races: [RaceDTO] }
private struct RaceCompareData: Decodable { let compare: RaceCompareDTO }
private struct RaceDiffData: Decodable { let id: String; let workspaceId: String; let path: String; let diff: String }
private struct RacePickData: Decodable { let race: RaceDTO; let kept: [RaceKept] }
struct RaceKept: Decodable, Equatable { let workspaceId: String; let why: String }
private struct StageData: Decodable { let id: String; let status: WorkspaceStatusDTO }
private struct PendingData: Decodable { let action: PendingActionEntry }
private struct CheckpointListData: Decodable { let id: String; let checkpoints: [CheckpointEntryDTO] }
private struct CheckpointPreviewData: Decodable { let preview: CheckpointPreviewDTO }
private struct ActionDoneData: Decodable { let actionId: String; let workspaceId: String; let kind: String; let ok: Bool; let message: String; let url: String? }
private struct PrStatusData: Decodable { let id: String; let gh: GhStateEntry; let pr: PrEntry?; let compareUrl: String?; let note: String?; let host: String? }
private struct HostStateData: Decodable { let hosts: [GitHostEntry] }
private struct PullsData: Decodable { let items: [PullEntry]; let problem: String; let note: String?; let at: String }
private struct PullOpenedData: Decodable { let workspaceId: String; let created: Bool }
private struct ImportPreviewData: Decodable { let projectId: String; let preview: ImportPreviewEntry }
private struct PortsData: Decodable { let id: String; let ports: [PortEntry] }
private struct OpenedData: Decodable { struct W: Decodable { let id: String }; let workspace: W; let created: Bool }
private struct ScriptRunData: Decodable { let id: String; let terminalId: String }
private struct BranchesData: Decodable { let id: String; let current: String; let branches: [BranchEntry] }
private struct PullData: Decodable { let id: String; let message: String; let status: WorkspaceStatusDTO }
private struct LogData: Decodable { let id: String; let upstream: String?; let commits: [LogCommitEntry] }
private struct SuggestData: Decodable { let id: String; let message: String }
private struct ScriptsData: Decodable { let id: String; let scripts: [ScriptChoiceEntry] }
private struct CiResultData: Decodable { let id: String; let prNumber: Int; let check: String; let text: String; let truncated: Bool }
private struct PrNotifyData: Decodable { let ids: [String] }
private struct FixSentData: Decodable { let id: String; let checks: [String]; let skipped: [String] }
private struct ThreadsData: Decodable { let id: String; let prNumber: Int; let threads: [PrThreadEntry] }
private struct ThreadsSentData: Decodable { let id: String; let count: Int }
private struct CiSentData: Decodable { let id: String; let check: String }
private struct ReviewData: Decodable { let id: String; let comments: [ReviewCommentEntry] }
private struct ReviewSentData: Decodable { let id: String; let count: Int; let queued: Bool? }
private struct TurnListData: Decodable { let id: String; let turns: [TurnDiffEntry] }
private struct CommitsData: Decodable { let id: String; let base: String; let commits: [CommitEntry]; let truncated: Bool }
private struct CommitDiffData: Decodable { let id: String; let sha: String; let diff: String; let truncated: Bool }
private struct TurnGetData: Decodable { let id: String; let turnId: String; let path: String; let diff: String; let truncated: Bool }
private struct TurnUpdatedData: Decodable { let id: String; let turn: TurnDiffEntry }
private struct EnginesData: Decodable { let engines: [EngineRowDTO] }
private struct SignInData: Decodable { let row: EngineRowDTO; let watching: Bool }
private struct InsightData: Decodable { let insight: EngineInsightDTO }
private struct ProviderSetupData: Decodable { let providers: [ProviderSetupDTO] }
private struct ProviderTestData: Decodable { let test: ProviderTestDTO }
private struct Reply<T: Decodable>: Decodable { let id: String; let type: String; let data: T }
private struct Head: Decodable { let id: String; let type: String }

/// A blocking-read Unix socket on its own queues. Lines in, lines out.
private final class LineSocket: @unchecked Sendable {
    private var fd: Int32 = -1
    private let writeQueue = DispatchQueue(label: "app.belay.core.write")
    var onLine: (@Sendable (String) -> Void)?
    var onClose: (@Sendable () -> Void)?

    func open(path: String) -> Bool {
        let s = socket(AF_UNIX, SOCK_STREAM, 0)
        guard s >= 0 else { return false }
        var addr = sockaddr_un()
        addr.sun_family = sa_family_t(AF_UNIX)
        let bytes = Array(path.utf8)
        guard bytes.count < MemoryLayout.size(ofValue: addr.sun_path) else { Darwin.close(s); return false }
        withUnsafeMutableBytes(of: &addr.sun_path) { $0.copyBytes(from: bytes + [0]) }
        let ok = withUnsafePointer(to: &addr) {
            $0.withMemoryRebound(to: sockaddr.self, capacity: 1) { connect(s, $0, socklen_t(MemoryLayout<sockaddr_un>.size)) }
        }
        guard ok == 0 else { Darwin.close(s); return false }
        fd = s
        DispatchQueue.global(qos: .utility).async { [weak self] in self?.readLoop(s) }
        return true
    }

    private func readLoop(_ s: Int32) {
        var pending = Data()
        var chunk = [UInt8](repeating: 0, count: 65_536)
        while true {
            let n = read(s, &chunk, chunk.count)
            if n <= 0 { break }
            pending.append(chunk, count: n)
            while let nl = pending.firstIndex(of: 0x0A) {
                let line = String(decoding: pending[pending.startIndex..<nl], as: UTF8.self)
                pending.removeSubrange(pending.startIndex...nl)
                if !line.isEmpty { onLine?(line) }
            }
        }
        onClose?()
    }

    func send(_ line: String) {
        let s = fd
        guard s >= 0 else { return }
        writeQueue.async {
            let data = Array((line + "\n").utf8)
            var off = 0
            while off < data.count {
                let n = data.withUnsafeBytes { write(s, $0.baseAddress! + off, data.count - off) }
                if n <= 0 { return }
                off += n
            }
        }
    }

    func close() { if fd >= 0 { Darwin.close(fd); fd = -1 } }
}

/// Workspace shapes, hand-mirrored from core/packages/protocol/src/workspaces.ts until codegen.
struct ProjectScriptsDTO: Codable, Equatable { var install = ""; var setup = ""; var run = ""; var teardown = "" }
struct ProjectSettingsDTO: Codable { var icon = ""; var baseBranch = ""; var agent = ""; var branchPrefix = "belay/"; var scripts = ProjectScriptsDTO() }
struct RepoConfigDTO: Decodable {
    let found: Bool
    let error: String?
    let scripts: ProjectScriptsDTO
    let ports: [Int]
    let hash: String
    let approved: Bool
    /// "imported" when the scripts come from a Paradev import; absent for `.belay/config.toml`.
    let source: String?
    let sources: [String]?
}
struct ProjectDTO: Decodable {
    let id: String
    let name: String
    let path: String
    let defaultBranch: String
    let branches: [String]
    let settings: ProjectSettingsDTO?
    let repo: RepoConfigDTO?
}
struct WorkspaceDTO: Decodable {
    let id: String
    let projectId: String
    let title: String
    let branch: String
    let base: String
    let path: String
    let buddy: String
    let createdAt: String
    let archived: Bool
    let local: Bool?
    /// The workspace whose agent started this one as a helper.
    let parent: String?
}
struct FileChangeDTO: Decodable {
    let path: String
    let status: String
    let additions: Int
    let deletions: Int
    let staged: Bool?
    let unstaged: Bool?
}
struct WorkspaceStatusDTO: Decodable {
    let workspaceId: String
    let branch: String
    let head: String
    let files: [FileChangeDTO]
    let additions: Int
    let deletions: Int
    let ahead: Int
    let behind: Int
}
// Tools lent to agents (core/packages/protocol/src/agents.ts): what they did, the terminals they opened, the browser tab they drive.
struct ToolActivityDTO: Decodable { let workspaceId: String; let kind: String; let title: String; let detail: String? }
struct TerminalDTO: Decodable, Identifiable, Equatable { let id: String; let workspaceId: String; let name: String; let cwd: String; let exit: Int? }
private struct Why: Decodable { let why: String }
struct BrowserViewDTO: Decodable, Equatable { let workspaceId: String; let url: String?; let title: String?; let png: String? }
struct ActivityLine: Identifiable, Equatable { let id = UUID(); let kind: String; let title: String; let detail: String?; let at: Date }
private struct ToolsConfigData: Decodable { let reaches: [String: Bool] }
private struct TerminalListData: Decodable { let terminals: [TerminalDTO] }
private struct TerminalReadData: Decodable { let id: String; let text: String; let exit: Int? }
private struct TerminalReplayData: Decodable { let id: String; let data: String; let exit: Int? }
private struct TerminalDataData: Decodable { let id: String; let data: String }
private struct TerminalOpenedData: Decodable { let id: String; let workspaceId: String }
private struct TerminalLayoutData: Decodable { let workspaceId: String; let layout: String? }

/// A view that draws one terminal's bytes (TerminalView). CoreLink holds it weakly, so a closed view needs no cleanup.
@MainActor protocol TerminalSink: AnyObject {
    func terminalReplay(_ data: String, exit: Int?)
    func terminalData(_ data: String)
}
private final class WeakSink { weak var sink: TerminalSink?; init(_ s: TerminalSink) { sink = s } }

struct WorkspaceState { var projects: [ProjectEntry]; var workspaces: [WorkspaceEntry] }

/// The link to belayd. Started only when asked (`--core-dir`), so a build without the core runs exactly as before.
@MainActor
final class CoreLink: ObservableObject {
    static let shared = CoreLink()
    enum State { case off, connecting, ready }

    @Published private(set) var state: State = .off
    /// Why the core is not running, when Belay knows (shown on the pages that need it, with Retry).
    @Published private(set) var startFailure: String?
    @Published private(set) var engines: [EngineRowDTO] = []
    /// Every provider with its state and the command to fix it (T-04), the last Test answer for each, and which Tests are running now.
    @Published private(set) var providerSetup: [ProviderSetupDTO] = []
    @Published private(set) var doctor: DoctorResultDTO?
    @Published private(set) var doctorRunning = false
    @Published private(set) var failover = FailoverStateDTO(config: .empty, paused: [], limits: [])
    @Published private(set) var descriptionHistory: [String: [DescriptionVersionDTO]] = [:]
    @Published private(set) var providerTests: [String: ProviderTestDTO] = [:]
    @Published private(set) var providerTesting: Set<String> = []
    /// The engine whose sign-in is open in Terminal, until the CLI reports it signed in (or the user cancels).
    @Published private(set) var signingIn: String?
    /// What each agent said when asked for its models, modes and plan usage, and which are being asked now.
    /// An agent's events and refusals go to whoever shows the conversation (the chat store); the link only decodes and forwards.
    var onAgentEvent: ((String, AgentEventDTO) -> Void)?
    private var cursors = EventCursors<AgentEventDTO>()
    /// Called each time the connection to belayd is (re)established.
    var onConnected: (() -> Void)?
    /// Every `agent.load.result`: what belayd says is really running (the store drops a "working" it missed the end of).
    var onAgentLoad: ((AgentLoadDTO) -> Void)?
    var onAgentRefused: ((String, String) -> Void)?
    /// A thread now answers with another agent (its box should show that agent).
    var onAgentSwitched: ((String, String) -> Void)?
    /// A thread's saved conversation, to put back when the app starts again.
    var onAgentHistory: ((String, [TranscriptLineDTO]) -> Void)?
    /// A workspace's saved points changed: the chat asks for its history again to learn which message is which.
    var onCheckpoints: ((String) -> Void)?
    /// An approved rewind finished: the chat takes belayd's words for the thread (they may have been cut back).
    var onRewound: ((String) -> Void)?
    /// Replies this file does not know (rooms, notes, connectors): the type and the whole line.
    var onOther: ((String, Data) -> Void)?
    /// Called each time the socket opens, so a store can ask for what it shows.
    var onReady: (() -> Void)?
    /// Agents you added by command (Settings → Agents), why the last add failed, and whether one is being checked now.
    @Published private(set) var customAgents: [CustomAgentDTO] = []
    @Published private(set) var providers: [ProviderDTO] = []
    @Published var providerNotice: String?
    @Published private(set) var providerBusy = false
    @Published var customNotice: String?
    /// The official ACP registry as the core last reported it (nil until asked), and whether a request is out.
    @Published private(set) var registry: RegistryStateDTO?
    @Published private(set) var registryBusy = false
    /// Every login of Claude Code and Codex, folders that look like profiles made earlier, each account's own usage, and why the last change failed.
    @Published private(set) var accounts: [AccountDTO] = []
    @Published private(set) var foundProfiles: [FoundProfileDTO] = []
    @Published private(set) var accountInsights: [String: EngineInsightDTO] = [:]
    @Published private(set) var accountLoading: Set<String> = []
    @Published var accountNotice: String?
    @Published private(set) var customBusy = false
    @Published private(set) var insights: [String: EngineInsightDTO] = [:]
    @Published private(set) var insightLoading: Set<String> = []
    /// The crew as the core last reported it (beepo alone until you make a buddy), and the tasks it holds.
    @Published private(set) var buddies: [BuddyDTO] = []
    @Published private(set) var tasks: [TaskDTO] = []
    /// Why the core last said no (a full crew, a limit, a rule), shown once and cleared by the view that showed it.
    @Published private(set) var routines: [RoutineDTO] = []
    @Published private(set) var floorLines: [FloorLineDTO] = []
    /// Runs of each routine, newest first; the answer to the schedule field; belayd's busy / next-run-soon state.
    @Published private(set) var routineRuns: [String: [RoutineRunDTO]] = [:]
    @Published private(set) var scheduleReply: ScheduleReply?
    /// The schedule the core understood for `scheduleReply`, kept as it came so Create can send it back unchanged.
    private(set) var scheduleReplySchedule: [String: Any]?
    @Published private(set) var routineActivity: RoutineActivityDTO?
    @Published var refusal: String?
    /// Automations (B-043): the list as the core last said it, each one's run history once asked for, the webhook socket, and the last refusal.
    @Published private(set) var automations: [AutomationDTO] = []
    @Published private(set) var automationRuns: [String: [AutoRunDTO]] = [:]
    @Published private(set) var automationDeliveries: [String: [AutoDeliveryDTO]] = [:]
    @Published private(set) var automationSocket = ""
    @Published var automationNotice: String?
    /// The notification policy as the core last said it (quiet hours, mutes, tell and never lists). The core decides; Settings edits it.
    @Published private(set) var notifySettings = NotifySettingsDTO.initial
    /// The webhook address and secret, only while one is being shown (the core never puts it in the list).
    @Published var automationSecret: AutomationSecretDTO?
    @Published private(set) var automationParse: AutoParseDTO?
    /// Projects and workspaces as the core last reported them, with each workspace's status and diff as last read.
    @Published private(set) var workspaceState: WorkspaceState?
    @Published private(set) var workspaceStatuses: [String: WorkspaceStatusEntry] = [:]
    @Published private(set) var workspaceDiffs: [String: [DiffFile]] = [:]
    @Published var workspaceNotice: String?
    /// The board's pins and group names (belayd keeps them), the bulk preview being looked at, and the last bulk answer.
    @Published private(set) var boardPinned: Set<String> = []
    @Published private(set) var boardGroups: [String: String] = [:]
    @Published private(set) var bulkPreview: BulkPreviewData?
    @Published private(set) var bulkResult: BulkResultData?
    @Published private(set) var races: [RaceDTO] = []
    @Published private(set) var raceCompares: [String: RaceCompareDTO] = [:]
    /// One contender's diff of one file against the shared base, keyed "raceId|workspaceId|path".
    @Published private(set) var raceDiffs: [String: [DiffFile]] = [:]
    @Published var raceNotice: String?
    /// Contenders that could not be removed safely after a pick, in the core's words.
    @Published private(set) var raceKept: [RaceKept] = []
    /// Library (B-062): saved reports, the one being read, and reminders.
    @Published private(set) var reports: [ReportDTO] = []
    @Published private(set) var reportsDir = ""
    @Published private(set) var reportText: ReportTextDTO?
    @Published private(set) var reminders: [ReminderDTO] = []
    @Published var libraryNotice: String?
    /// The run inspector's list, newest first (the core keeps it; N-25).
    @Published var runs: [RunDTO] = []
    /// Model routing (N-26): the policy the core keeps, and what it said about the last message tried on the Models page.
    @Published var routePolicy: RoutePolicyDTO?
    @Published var routePreview: RoutePreviewDTO?
    /// Data settings: saved logins (never their values), and the last answer to a backup or import.
    @Published private(set) var vault: [VaultEntryDTO] = []
    @Published var vaultNotice: String?
    @Published var backupNotice: String?
    @Published var importNotice: String?
    @Published var packNotice: String?
    @Published private(set) var roleTemplates: [RoleTemplateDTO] = []
    /// Skills (B-057): the user's how-to instructions, starter templates, saved versions per skill, the last refusal.
    @Published private(set) var skills: [SkillDTO] = []
    @Published private(set) var skillTemplates: [SkillTemplateDTO] = []
    @Published private(set) var skillRevisions: [String: [SkillRevisionDTO]] = [:]
    @Published var skillNotice: String?
    /// Issues (B-055): the list for the current filter, each source's health, the filter choices, the open issue, links to workspaces, the last refusal.
    @Published private(set) var issues: [IssueDTO] = []
    @Published private(set) var issueSources: [IssueSourceDTO] = []
    @Published private(set) var issueRepos: [String] = []
    @Published private(set) var issueLinearProjects: [String] = []
    @Published private(set) var issueDetail: IssueDetailDTO?
    @Published private(set) var issueLinks: [IssueLinkDTO] = []
    @Published private(set) var issuesLoading = false
    @Published private(set) var issuesLoaded = false
    @Published var issueNotice: String?
    /// The workspace an issue just made, so the page can send its first prompt and open it.
    @Published private(set) var issueStarted: IssueStartedDTO?
    /// How busy the agents are, what they reported using, and a fork the core just made (consumed by whoever opens it).
    @Published private(set) var agentLoad = AgentLoadDTO(running: 0, limit: 6, queued: [], autoResume: true, turns: [])
    @Published private(set) var usageReport: UsageReportDTO?
    @Published private(set) var forkCreated: ForkResultDTO?
    /// The race just made, so the new-workspace screen can open it.
    @Published private(set) var raceCreated: String?
    /// Outward steps waiting for your answer, the last result per workspace, each watched workspace's pull request, and review comments.
    @Published private(set) var pendingActions: [PendingActionEntry] = []
    @Published private(set) var actionResults: [String: ActionResultEntry] = [:]
    /// Saved points per workspace (newest first) and the last preview of a rewind, by turn id.
    @Published private(set) var checkpoints: [String: [CheckpointEntryDTO]] = [:]
    @Published private(set) var checkpointPreviews: [String: CheckpointPreviewDTO] = [:]
    @Published private(set) var prStates: [String: PrStateEntry] = [:]
    @Published private(set) var reviews: [String: [ReviewCommentEntry]] = [:]
    /// The failing check's log tail belayd prepared for a workspace (shown before anything is sent), and the check last sent.
    @Published private(set) var ciLogs: [String: CiLogEntry] = [:]
    @Published private(set) var ciSent: [String: String] = [:]
    /// Review threads per workspace, and the last notice from "Fix failing checks" / "Address comments" (cleared when dismissed).
    /// Git hosts besides GitHub: stored tokens (names only) and the hosts your projects need.
    @Published private(set) var gitHosts: [GitHostEntry] = []
    @Published private(set) var prThreads: [String: PrThreadsEntry] = [:]
    @Published private(set) var fixNotice: [String: String] = [:]
    /// Workspaces whose pull request is watched for notices (failed checks, requested changes, merged).
    @Published private(set) var prWatching: Set<String> = []
    /// What each agent turn changed, per workspace (newest first), and a turn's parsed patch once opened (keyed by turn id).
    @Published private(set) var turnDiffs: [String: [TurnDiffEntry]] = [:]
    @Published private(set) var turnPatches: [String: [DiffFile]] = [:]
    /// What fills each workspace's context window, as its agent reported it (nil: not asked yet).
    @Published private(set) var contextBreakdowns: [String: ContextBreakdownDTO] = [:]
    /// The last answer to an Undo that was refused, by "turnId/path", in belayd's words.
    @Published private(set) var undoNotes: [String: String] = [:]
    @Published private(set) var undoing: Set<String> = []
    /// The commits of a workspace's branch since its base, with the base's name, and a commit's parsed patch (keyed by sha).
    @Published private(set) var commitLists: [String: (base: String, commits: [CommitEntry])] = [:]
    @Published private(set) var commitPatches: [String: [DiffFile]] = [:]
    /// What belayd said about the last "send comments", per workspace.
    @Published private(set) var reviewNotice: [String: String] = [:]
    /// The pull requests page: what belayd last listed, whether it is asking now, and the workspace a pull request was just opened into.
    @Published private(set) var pulls = PullsList()
    @Published private(set) var pullsBusy = false
    @Published private(set) var pullOpened: String?
    @Published private(set) var openingPull: String?
    /// What belayd read from a project's Paradev files (nothing stored yet), and each workspace's listening ports.
    @Published private(set) var importPreviews: [String: ImportPreviewEntry] = [:]
    @Published private(set) var workspacePorts: [String: [PortEntry]] = [:]
    /// The right panel's git (T-44): local branches, the recent log, the folder's own scripts, and the plain-words result of the last
    /// branch change or pull (a refusal or a success), until the next try.
    @Published private(set) var workspaceBranches: [String: BranchesEntry] = [:]
    @Published private(set) var workspaceLog: [String: LogEntry] = [:]
    @Published private(set) var workspaceScripts: [String: [ScriptChoiceEntry]] = [:]
    @Published private(set) var branchProblem: [String: String] = [:]
    @Published private(set) var pullNote: [String: (text: String, ok: Bool)] = [:]
    @Published private(set) var pulling: Set<String> = []
    /// Why reading a project's Paradev files failed (a file that does not parse, say), until the next look.
    @Published private(set) var importProblem: [String: String] = [:]
    /// Why a workspace's port look failed, until the next look works.
    @Published private(set) var portsProblem: [String: String] = [:]
    /// "Open a PR or branch as a workspace": one request at a time, answered by the workspace or by one calm line.
    @Published private(set) var openRef = OpenRefState.idle
    /// The Run button: which workspace is starting its run script, and the last refusal in words.
    @Published private(set) var runningScript: String?
    @Published private(set) var scriptProblem: [String: String] = [:]
    /// The workspace to land on its Changes tab (set when a pull request is opened into review).
    @Published var reviewFocus: String?
    /// Which reaches agents may use, what their tools did per thread, their terminals (with the text last read) and browser tabs.
    @Published private(set) var toolReaches: [String: Bool] = [:]
    @Published private(set) var activity: [String: [ActivityLine]] = [:]
    @Published private(set) var terminals: [TerminalDTO] = []
    @Published private(set) var terminalText: [String: String] = [:]
    /// True once belayd has answered a terminal list, so "no shells" can be told from "not asked yet".
    @Published private(set) var terminalsListed = false
    /// A shell you asked for is open (`terminal.opened`): the terminals view places it in the arrangement. The arrangement a workspace had comes back
    /// through `onTerminalLayout` (nil: none saved).
    var onTerminalOpened: ((_ workspace: String, _ id: String) -> Void)?
    var onTerminalLayout: ((_ workspace: String, _ layout: String?) -> Void)?
    private var terminalSinks: [String: WeakSink] = [:]
    private var closedTerminals: Set<String> = []
    @Published private(set) var browserViews: [String: BrowserViewDTO] = [:]
    @Published private(set) var browserNotice: String?
    /// Per thread: the "/" menu, the last "@" search, the sessions kept, and how full the context is.
    @Published private(set) var slashCommands: [String: [SlashCommandDTO]] = [:]
    @Published private(set) var fileHits: [String: (query: String, items: [FileHitDTO])] = [:]
    @Published private(set) var sessions: [String: [SessionRowDTO]] = [:]
    /// What the user said "always allow" to, per thread.
    @Published private(set) var alwaysRules: [String: [AlwaysRuleDTO]] = [:]
    /// The sub-agents each thread's agent started (B-092), and the last answer to a switch of agent.
    @Published private(set) var subagents: [String: [SubagentDTO]] = [:]
    @Published private(set) var switchNotice: [String: String] = [:]
    /// What each working thread's agent is doing right now, in one plain sentence from belayd (B-090). Cleared when the turn ends.
    @Published private(set) var narration: [String: String] = [:]
    @Published private(set) var contexts: [String: ContextDTO] = [:]
    /// Threads that hold a Mac lease right now.
    @Published private(set) var macLeases: Set<String> = []
    /// Who made the buddy that appeared last, when a buddy made it (you are shown it, never surprised by it).
    @Published private(set) var madeByBuddy: (buddy: String, by: String)?

    private var socket: LineSocket?
    private var process: Process?
    private var nextId = 0
    private var inFlight: [String: (String) -> Void] = [:]
    private var socketPath = ""

    /// A dev build takes `--core-dir <path to core/>` (starts belayd from source), `--core-socket <path>` (joins one already running) or `--no-core`.
    func startIfRequested() {
        guard state == .off else { return }
        let home = FileManager.default.homeDirectoryForCurrentUser.path
        socketPath = "\(home)/Library/Application Support/Belay/belayd.sock"
        #if DEBUG
        let a = CommandLine.arguments
        if let s = a.firstIndex(of: "--core-socket").flatMap({ a.indices.contains($0 + 1) ? a[$0 + 1] : nil }) { socketPath = s }
        if a.contains("--no-core") { return }
        if let i = a.firstIndex(of: "--core-dir"), a.indices.contains(i + 1) { launch(coreDir: a[i + 1], home: home); state = .connecting; connect(attempt: 0); return }
        if a.contains("--core-socket") { state = .connecting; connect(attempt: 0); return }
        #endif
        // Installed from the DMG: belayd ships inside the app as one compiled program, so Belay needs nothing else installed.
        if let bundled = Bundle.main.url(forResource: "belayd", withExtension: nil), FileManager.default.isExecutableFile(atPath: bundled.path) { launch(executable: bundled.path, arguments: [], home: home) }
        // A dev build opened by hand: run.sh recorded where core/ is, so the core still starts without launch arguments.
        else if let dir = Bundle.main.object(forInfoDictionaryKey: "BelayCoreDir") as? String, FileManager.default.fileExists(atPath: dir + "/packages/belayd/src/main.ts") { launch(coreDir: dir, home: home) }
        else { startFailure = "Engine not available."; return }
        state = .connecting
        connect(attempt: 0)
    }

    func stop() {
        socket?.close()
        process?.terminate()
        process = nil
    }

    private func launch(coreDir: String, home: String) {
        guard let bun = ["\(home)/.bun/bin/bun", "/opt/homebrew/bin/bun", "/usr/local/bin/bun"].first(where: { FileManager.default.isExecutableFile(atPath: $0) }) else { startFailure = "Bun isn't installed, and a dev build needs it to start Belay's engine."; return }
        launch(executable: bun, arguments: ["\(coreDir)/packages/belayd/src/main.ts"], home: home)
    }

    private func launch(executable: String, arguments: [String], home: String) {
        let p = Process()
        p.executableURL = URL(fileURLWithPath: executable)
        p.arguments = arguments + ["--socket", socketPath, "--exit-with-parent"]
        // Our stdin is the lifeline: when the app quits or dies the pipe closes and belayd exits (no orphan daemon).
        p.standardInput = Pipe()
        p.standardOutput = FileHandle.nullDevice
        p.standardError = FileHandle.nullDevice
        // The app's own environment, as the user's session gave it: the vendors' CLIs need it to reach their own sign-in
        // store. belayd removes the API-key variables itself before it runs any engine (ADR 0025).
        var env = ProcessInfo.processInfo.environment
        env["PATH"] = (env["PATH"] ?? "/usr/bin:/bin") + ":/opt/homebrew/bin:/usr/local/bin"
        p.environment = env
        try? p.run()
        process = p
    }

    private func connect(attempt: Int) {
        let s = LineSocket()
        s.onLine = { [weak self] line in Task { @MainActor in self?.handle(line) } }
        s.onClose = { [weak self] in Task { @MainActor in self?.state = .off; self?.signingIn = nil; self?.insightLoading = [] } }
        if s.open(path: socketPath) {
            socket = s
            state = .ready
            startFailure = nil
            refresh()
            request("crew.list")
            request("workspace.list")
            request("workspace.board.get")
            request("agents.custom.list")
            request("race.list")
            request("issues.links")
            request("reminders.list")
            request("providers.list")
            request("skills.list")
            request("skills.templates")
            request("vault.list")
            request("reports.list")
            request("accounts.list")
            onReady?()
            request("automation.list")
            BelayNotifier.shared.coreReady()
            setAgentLimit(AppSettings.shared.effectiveAgentLimit)
            setAutoResume(AppSettings.shared.autoResume)
            request("agent.load")
            for a in cursors.reconnected() { requestReplay(a.workspaceId, after: a.after, epoch: a.epoch) }   // events missed while disconnected (T-46)
            request("agent.cards")   // approval cards still open from before this connection (a late or reconnected app would never see them)
            LiveSessions.shared.connected()
            onConnected?()
            // A core that came back (restart) forgets who was watching: ask again for every terminal still on screen.
            for (id, w) in terminalSinks { if w.sink == nil { terminalSinks[id] = nil } else { request("terminal.attach", ["id": id]) } }
        } else if attempt < 20 {
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.25) { [weak self] in self?.connect(attempt: attempt + 1) }
        } else {
            state = .off
            startFailure = "Belay's engine started but didn't answer."
        }
    }

    /// Try to start the core again (the Retry button).
    func retry() {
        startFailure = nil
        process?.terminate()
        process = nil
        state = .off
        startIfRequested()
    }

    // MARK: requests

    // MARK: event cursors (T-46)

    private func applyCursorOutcome(_ o: EventCursors<AgentEventDTO>.Outcome, _ ws: String) {
        for e in o.apply { applyAgentEvent(e, ws) }
        if let after = o.replayAfter { requestReplay(ws, after: after, epoch: cursors.epoch) }
        if o.reload { request("agent.history", ["workspaceId": ws]) }
    }

    private func requestReplay(_ ws: String, after: Int, epoch: String?) {
        var d: [String: Any] = ["workspaceId": ws, "afterSeq": after]
        if let epoch { d["epoch"] = epoch }   // an empty epoch would read as a different run and force a reload
        request("agent.replay", d)
    }

    private func applyAgentEvent(_ e: AgentEventDTO, _ ws: String) {
        if e.kind == "commands", let items = e.items { slashCommands[ws] = items }
        if e.kind == "context", let u = e.used, let m = e.max { contexts[ws] = ContextDTO(used: u, max: m, percent: e.percent ?? 0, cost: e.cost, autoCompactAt: e.autoCompactAt) }
        if e.kind == "rules" { alwaysRules[ws] = e.rules ?? [] }
        if e.kind == "compacted" { loadContext(ws) }
        if e.kind == "subagent", let id = e.id, let state = e.state {
            subagents[ws] = SubagentsLogic.apply(subagents[ws] ?? [], id: id, name: e.name ?? "", state: state, last: e.last,
                facts: SubagentFactsDTO(report: e.report, toolCalls: e.toolCalls, files: e.files, tokens: e.tokens, startedAt: e.startedAt, endedAt: e.endedAt))
        }
        if e.kind == "narration", let t = e.text { narration[ws] = t }
        if e.kind == "done" {
            narration[ws] = nil
            loadSessions(ws)
            if let list = subagents[ws] { subagents[ws] = SubagentsLogic.endTurn(list, reason: e.reason ?? "end") }
        }
        onAgentEvent?(ws, e)
    }

    func request(_ type: String, _ data: [String: Any] = [:], reply: ((String) -> Void)? = nil) {
        guard let socket else { return }
        nextId += 1
        let id = String(nextId)
        if let reply { inFlight[id] = reply }
        let env: [String: Any] = ["v": 1, "id": id, "type": type, "data": data]
        if let json = try? JSONSerialization.data(withJSONObject: env), let line = String(data: json, encoding: .utf8) { socket.send(line) }
    }

    func refresh() {
        request("engines.list")
        request("providers.setup")
    }

    /// One tiny prompt to the provider's cheapest model, only when the person presses Test (belayd's `providers.test`, T-04).
    func testProvider(_ id: String) {
        guard state == .ready, !providerTesting.contains(id) else { return }
        providerTesting.insert(id)
        providerTests[id] = nil
        request("providers.test", ["id": id])
        // belayd stops a test at 30 s; if no answer ever arrives, the button must not stay stuck.
        DispatchQueue.main.asyncAfter(deadline: .now() + 45) { [weak self] in self?.providerTesting.remove(id) }
    }

    /// Ask belayd to ask the agent's own CLI for its models, modes and usage. The core keeps an answer for 30 s; `refresh` asks again.
    /// It never reaches a model and never opens a credential file (docs/agent-integration.md §8).
    func loadInsight(_ id: String, refresh: Bool = false) {
        guard state == .ready, !insightLoading.contains(id) else { return }
        insightLoading.insert(id)
        request("engines.insight", ["id": id, "refresh": refresh])
        // A probe that never answers must not leave the page spinning.
        DispatchQueue.main.asyncAfter(deadline: .now() + 30) { [weak self] in self?.insightLoading.remove(id) }
    }

    /// Ask the core what signing in takes, open the vendor's own command in a visible Terminal window, and let the core
    /// watch for the result. Belay never sees the code, the password or the token (ADR 0025).
    func signIn(_ id: String) {
        request("engines.signin", ["id": id])
    }

    // MARK: crew and tasks (the core decides; these only ask)

    /// Changes a buddy's job description, agent, model or folder. Only the given keys change; an empty string clears one. The core checks and answers with the roster.
    func runDoctor() { doctorRunning = true; request("doctor.run", [:]) }
    func loadFailover() { request("failover.get", [:]) }
    func setFailover(_ c: FailoverConfigDTO) { request("failover.set", ["config": c.json]) }
    func cancelHeld(_ workspaceId: String) { request("failover.cancel", ["workspaceId": workspaceId]) }
    func loadDescriptionHistory(_ id: String) { request("crew.description.history", ["id": id]) }
    func restoreDescription(_ id: String, at: String) { request("crew.description.restore", ["id": id, "at": at]) }
    func updateBuddy(_ id: String, patch: [String: String]) { request("crew.buddy.update", ["id": id, "patch": patch]) }
    /// Pin, mark unread or hide a buddy in your list. Only the given marks change; the core keeps them and answers with the roster.
    func markBuddy(_ id: String, pinned: Bool? = nil, unread: Bool? = nil, hidden: Bool? = nil) {
        var body: [String: Any] = ["id": id]
        if let pinned { body["pinned"] = pinned }
        if let unread { body["unread"] = unread }
        if let hidden { body["hidden"] = hidden }
        request("crew.buddy.mark", body)
    }
    func duplicateBuddy(_ id: String) { request("crew.buddy.duplicate", ["id": id]) }
    func createBuddy(name: String, sprite: String, job: String, tiers: [String], provider: String = "") {
        var spec: [String: Any] = ["name": name, "sprite": sprite, "job": job, "tiers": tiers]
        if !provider.isEmpty { spec["provider"] = provider }
        request("crew.buddy.create", ["by": "you", "spec": spec])
    }
    /// `schedule` is the protocol's Schedule: {"kind": "daily", "time": "08:30", "days": [1,2,3,4,5]} or {"kind": "every", "minutes": 60}.
    /// Ask the core to read a schedule typed in plain words; the answer (the next 3 run times, or why not) lands in `scheduleReply`.
    func parseSchedule(_ text: String) { request("crew.routine.parse", ["text": text]) }
    func loadRoutineRuns(_ id: String? = nil) { request("crew.routine.history", id.map { ["id": $0, "limit": 50] } ?? ["limit": 200]) }
    func updateRoutine(_ id: String, _ patch: [String: Any]) { var d = patch; d["id"] = id; request("crew.routine.update", d) }
    func createRoutine(buddy: String, goal: String, schedule: [String: Any], mode: String, overlap: String) {
        request("crew.routine.create", ["buddy": buddy, "goal": goal, "schedule": schedule, "mode": mode, "overlap": overlap])
    }
    func createRoutine(buddy: String, goal: String, schedule: [String: Any]) {
        request("crew.routine.create", ["buddy": buddy, "goal": goal, "schedule": schedule])
    }
    func pauseRoutine(_ id: String, paused: Bool) { request("crew.routine.pause", ["id": id, "paused": paused]) }
    /// How much a buddy may do without asking: "ask", "edits" or "full". Only you can change it.
    func setAutonomy(_ id: String, _ level: ApprovalLevel) { request("crew.buddy.autonomy", ["id": id, "autonomy": level.rawValue]) }
    func loadFloor() { request("crew.floor") }
    func removeRoutine(_ id: String) { request("crew.routine.remove", ["id": id]) }
    func runRoutineNow(_ id: String) { request("crew.routine.runNow", ["id": id]) }
    // MARK: sessions and hooks (belayd reads the agents' hooks; these only ask)

    func sessionsList() { request("sessions.list") }
    func sessionSeen(_ id: String) { request("sessions.seen", ["id": id]) }
    func sessionDismiss(_ id: String) { request("sessions.dismiss", ["id": id]) }
    func sessionAnswer(requestId: String, allow: Bool) { request("sessions.answer", ["requestId": requestId, "decision": allow ? "allow" : "deny"]) }
    func sessionsHold(enabled: Bool) { request("sessions.hold", ["enabled": enabled]) }
    func hooksStatus() { request("hooks.status") }
    func hooksPreview(agent: String, action: String) { request("hooks.preview", ["agent": agent, "action": action]) }
    func hooksApply(agent: String, action: String, digest: String) { request(action == "install" ? "hooks.install" : "hooks.uninstall", ["agent": agent, "expect": digest]) }

    // MARK: automations (the core decides; these only ask)

    func automationCreate(_ spec: [String: Any]) { automationNotice = nil; request("automation.create", ["spec": spec]) }
    func automationUpdate(_ id: String, _ spec: [String: Any]) { automationNotice = nil; request("automation.update", ["id": id, "spec": spec]) }
    func automationRemove(_ id: String) { request("automation.remove", ["id": id]) }
    func automationEnable(_ id: String, _ on: Bool) { automationNotice = nil; request("automation.enable", ["id": id, "enabled": on]) }
    func automationRun(_ id: String) { automationNotice = nil; request("automation.run", ["id": id]) }
    func automationStop(_ runId: String) { request("automation.stop", ["runId": runId]) }
    func automationLoadRuns(_ id: String) { request("automation.runs", ["id": id]) }
    func automationLoadDeliveries(_ id: String) { request("automation.deliveries", ["id": id]) }
    func automationShowSecret(_ id: String) { request("automation.secret", ["id": id]) }
    func automationRotate(_ id: String) { request("automation.rotate", ["id": id]) }
    func automationParse(_ text: String) { request("automation.parse", ["text": text]) }
    func automationClearParse() { automationParse = nil }

    // MARK: notification policy (the core decides; these only ask)
    func notifySave(_ s: NotifySettingsDTO) { notifySettings = s; request("notify.set", ["settings": s.json]) }
    func notifyNever(_ text: String) { request("notify.never", ["text": text]) }
    func notifyTell(_ text: String) { request("notify.tell", ["text": text]) }

    // MARK: workspaces (git runs in the core; these only ask)

    func listWorkspaces() { request("workspace.list") }
    func addProject(path: String) { request("workspace.project.add", ["path": path]) }
    func saveProjectSettings(_ id: String, _ s: ProjectSettingsEntry) {
        request("workspace.project.settings", ["id": id, "settings": [
            "icon": s.icon, "baseBranch": s.baseBranch, "agent": s.agent, "branchPrefix": s.branchPrefix,
            "scripts": ["install": s.install, "setup": s.setup, "run": s.run, "teardown": s.teardown]]])
    }
    func trustProject(_ id: String, hash: String) { request("workspace.project.trust", ["id": id, "hash": hash]) }
    func createWorkspace(project: String, title: String, buddy: String, base: String?, local: Bool = false) {
        var d: [String: Any] = ["projectId": project, "title": title, "buddy": buddy, "local": local]
        if let base { d["base"] = base }
        request("workspace.create", d)
    }
    // MARK: races (the core decides; these only ask)

    func createRace(project: String, title: String, prompt: String, base: String?, contenders: [[String: Any]], verify: String?, verifyTimeoutSec: Int = 120) {
        raceNotice = nil
        var d: [String: Any] = ["projectId": project, "title": title, "prompt": prompt, "contenders": contenders, "verifyTimeoutSec": verifyTimeoutSec]
        if let base { d["base"] = base }
        if let verify, !verify.trimmingCharacters(in: .whitespaces).isEmpty { d["verify"] = verify }
        request("race.create", d)
    }
    func loadRaceCompare(_ id: String) { request("race.compare", ["id": id]) }
    func loadRaceDiff(_ id: String, workspace: String, path: String) { request("race.diff", ["id": id, "workspaceId": workspace, "path": path]) }
    func pickRace(_ id: String, winner: String, files: [(from: String, path: String)]) {
        raceNotice = nil; raceKept = []
        request("race.pick", ["id": id, "winner": winner, "files": files.map { ["from": $0.from, "path": $0.path] }])
    }
    func stopRace(_ id: String) { request("race.stop", ["id": id]) }
    func race(_ id: String) -> RaceDTO? { races.first { $0.id == id } }
    func consumeRaceCreated() { raceCreated = nil }

    func backup(_ type: String, path: String, password: String) { backupNotice = nil; request(type, ["path": path, "password": password]) }

    // MARK: library (the core keeps reports and reminders; these only ask)
    func libraryLoad() { request("reports.list"); request("reminders.list") }
    func routerLoad() { request("router.get") }
    func routerSet(enabled: Bool, rules: [String: RouteChoiceDTO?]) {
        var r: [String: Any] = [:]
        for (k, c) in rules { r[k] = c.map { ["engine": $0.engine, "model": $0.model as Any? ?? NSNull()] as [String: Any] } ?? NSNull() }
        request("router.set", ["policy": ["enabled": enabled, "rules": r]])
    }
    func routerPreview(_ text: String) { request("router.preview", ["text": text]) }
    func runsLoad() { request("runs.list") }
    func runDelete(_ id: String) { request("runs.delete", ["id": id]) }
    func runsClear() { request("runs.clear") }
    func reportOpen(_ name: String) { request("reports.read", ["name": name]) }
    func reportDelete(_ name: String) { request("reports.delete", ["name": name]) }
    func reportReveal(_ name: String) { request("reports.path", ["name": name]) }
    func reminderAdd(_ text: String, when: String) { libraryNotice = nil; request("reminders.add", ["text": text, "when": when]) }
    func reminderDelete(_ id: String) { request("reminders.delete", ["id": id]) }
    func reminderSnooze(_ id: String, minutes: Int) { request("reminders.snooze", ["id": id, "minutes": minutes]) }

    // MARK: issues (the core decides; these only ask)
    func issuesSources() { request("issues.sources") }
    func issuesLoad(_ f: IssueFilterState) { issuesLoading = true; issueNotice = nil; request("issues.list", ["filter": f.json]) }
    func issueOpen(_ ref: String) { issueNotice = nil; request("issues.get", ["ref": ref]) }
    func issueClose() { issueDetail = nil }
    func issueLinearConnect(_ key: String) { request("issues.linear.connect", ["key": key]) }
    func issueLinearDisconnect() { request("issues.linear.disconnect") }
    func issueStart(ref: String, project: String, buddy: String, base: String?, local: Bool, mode: String?) {
        issueNotice = nil
        var d: [String: Any] = ["ref": ref, "projectId": project, "buddy": buddy, "local": local]
        if let base { d["base"] = base }
        if let mode { d["mode"] = mode }
        request("issues.start", d)
    }
    func issueLink(for workspace: String) -> IssueLinkDTO? { issueLinks.first { $0.workspaceId == workspace } }
    func consumeIssueStarted() { issueStarted = nil }

    private func upsert(race r: RaceDTO) {
        if let i = races.firstIndex(where: { $0.id == r.id }) { if races[i] != r { races[i] = r } } else { races.insert(r, at: 0) }
    }

    // MARK: agents (the core runs them; these only ask)

    func loadCommands(_ thread: String) { request("agent.commands", ["workspaceId": thread]) }
    func searchFiles(_ thread: String, query: String) { request("agent.files", ["workspaceId": thread, "query": query]) }
    func loadSessions(_ thread: String) { request("agent.sessions", ["workspaceId": thread]) }
    func useSession(_ thread: String, id: String?) { request("agent.session.use", ["workspaceId": thread, "sessionId": id as Any? ?? NSNull()]) }
    func loadSubagents(_ thread: String) { request("agent.subagents", ["workspaceId": thread]) }
    /// Carry this thread on with another agent: belayd starts a fresh session there with a bounded summary of the conversation.
    func switchAgent(_ thread: String, to engine: String) { request("agent.switch", ["workspaceId": thread, "engine": engine]) }
    func clearSwitchNotice(_ thread: String) { switchNotice[thread] = nil }
    func loadRules(_ thread: String) { request("agent.rules", ["workspaceId": thread]) }
    func addExactRule(_ thread: String, command: String) { request("agent.rule.add", ["workspaceId": thread, "command": command]) }
    func removeRule(_ thread: String, id: String) { request("agent.rule.remove", ["workspaceId": thread, "ruleId": id]) }
    func loadContext(_ thread: String) { request("agent.context", ["workspaceId": thread]) }

    func agentSend(workspace: String, engine: String, text: String, model: String?, mode: String?, effort: String? = nil, account: String? = nil, attachments: [[String: Any]] = [], auto: Bool = false) {
        var d: [String: Any] = ["workspaceId": workspace, "engine": engine, "text": text]
        if auto { d["auto"] = true }
        if !attachments.isEmpty { d["attachments"] = attachments }
        if let model { d["model"] = model }
        if let mode { d["mode"] = mode }
        if let effort { d["effort"] = effort }
        if let account { d["account"] = account }
        request("agent.send", d)
    }
    /// The saved conversation of a thread (a workspace's id or a buddy's), so it is there after a restart.
    func agentHistory(_ thread: String) { request("agent.history", ["workspaceId": thread]) }
    func setAgentLimit(_ n: Int) { request("agent.limit", ["max": max(1, n)]) }
    func setAutoResume(_ on: Bool) { request("agent.resume.set", ["on": on]) }
    func loadUsage(days: Int) { request("usage.report", ["days": min(90, max(1, days))]) }
    /// Start a workspace from an earlier turn of this one. `expect` is the start of that message, so the right turn is found even if the lists drifted.
    func forkWorkspace(_ id: String, turn: Int, expect: String, engine: String?) {
        var d: [String: Any] = ["workspaceId": id, "turn": turn, "expect": String(expect.prefix(200))]
        if let engine { d["engine"] = engine }
        request("agent.fork", d)
    }
    func consumeFork() { forkCreated = nil }

    func addCustomAgent(name: String, command: String) {
        customNotice = nil
        customBusy = true
        request("agents.custom.add", ["name": name, "command": command])
        DispatchQueue.main.asyncAfter(deadline: .now() + 25) { [weak self] in self?.customBusy = false }
    }
    /// Ask for the registry list. Nothing is started by this.
    func loadRegistry(refresh: Bool = false) {
        guard !registryBusy else { return }
        registryBusy = true
        request("agents.registry.get", ["refresh": refresh])
        DispatchQueue.main.asyncAfter(deadline: .now() + 20) { [weak self] in self?.registryBusy = false }
    }
    /// Add one registry agent. `command` is the line that was on screen; the core refuses it if it no longer matches.
    func addRegistryAgent(_ a: RegistryAgentDTO) {
        guard let command = a.display else { return }
        customNotice = nil
        customBusy = true
        request("agents.registry.add", ["id": a.id, "command": command])
        DispatchQueue.main.asyncAfter(deadline: .now() + 60) { [weak self] in self?.customBusy = false }
    }
    func refreshCustomAgent(_ id: String) {
        customNotice = nil
        customBusy = true
        request("agents.custom.refresh", ["id": id])
        DispatchQueue.main.asyncAfter(deadline: .now() + 25) { [weak self] in self?.customBusy = false }
    }
    // MARK: accounts (the core asks each agent's own CLI; these only ask)

    func loadAccounts() { request("accounts.list") }
    func loadAccountInsight(_ id: String, refresh: Bool = false) {
        guard !accountLoading.contains(id) else { return }
        accountLoading.insert(id)
        request("accounts.insight", ["id": id, "refresh": refresh])
        DispatchQueue.main.asyncAfter(deadline: .now() + 30) { [weak self] in self?.accountLoading.remove(id) }
    }
    /// A new profile folder (or an existing one from `foundProfiles`), then the agent's own sign-in in a visible Terminal.
    func addAccount(agent: String, name: String, dir: String? = nil) {
        accountNotice = nil
        var d: [String: Any] = ["agent": agent, "name": name]
        if let dir { d["dir"] = dir }
        request("accounts.add", d)
    }
    func signInAccount(_ id: String) { accountNotice = nil; request("accounts.signin", ["id": id]) }
    func removeAccount(_ id: String) { request("accounts.remove", ["id": id]) }
    func setDefaultAccount(_ id: String) { request("accounts.default", ["id": id]) }
    func renameAccount(_ id: String, to name: String) { request("accounts.rename", ["id": id, "name": name]) }

    func removeCustomAgent(_ id: String) { request("agents.custom.remove", ["id": id]) }
    func addProvider(name: String, kind: String, baseUrl: String, apiKey: String) {
        providerNotice = nil; providerBusy = true
        var d: [String: Any] = ["name": name, "kind": kind]
        if kind == "custom" { d["baseUrl"] = baseUrl }
        if !apiKey.isEmpty { d["apiKey"] = apiKey }
        request("providers.add", d)
    }
    func refreshProvider(_ id: String) { providerNotice = nil; providerBusy = true; request("providers.refresh", ["id": id]) }
    func removeProvider(_ id: String) { request("providers.remove", ["id": id]) }
    func loadToolReaches() { request("tools.config.get") }
    func setToolReach(_ reach: String, on: Bool) { toolReaches[reach] = on; request("tools.config.set", ["reach": reach, "on": on]) }
    func loadTerminals() { request("terminal.list") }
    func readTerminal(_ id: String) { request("terminal.read", ["id": id, "lines": 60]) }
    func openTerminal(_ thread: String) { request("terminal.open", ["workspaceId": thread, "name": "shell"]) }
    /// Watch one terminal: the core answers with `terminal.replay` (what the shell has shown so far), then pushes `terminal.data`.
    func attachTerminal(_ id: String, sink: TerminalSink) { terminalSinks[id] = WeakSink(sink); request("terminal.attach", ["id": id]) }
    func detachTerminal(_ id: String) { terminalSinks[id] = nil; request("terminal.detach", ["id": id]) }
    func resizeTerminal(_ id: String, cols: Int, rows: Int) { request("terminal.resize", ["id": id, "cols": cols, "rows": rows]) }
    func writeTerminal(_ id: String, _ data: String) { request("terminal.write", ["id": id, "data": data]) }
    func closeTerminal(_ id: String) { closedTerminals.insert(id); request("terminal.close", ["id": id]); terminals.removeAll { $0.id == id } }
    func loadTerminalLayout(_ workspace: String) { request("terminal.layout.get", ["workspaceId": workspace]) }
    func saveTerminalLayout(_ workspace: String, _ layout: String) { request("terminal.layout.set", ["workspaceId": workspace, "layout": layout]) }
    func loadBrowser(_ thread: String) { request("browser.view", ["workspaceId": thread]) }
    /// Back, forward, reload, or go to an address you typed. The core only opens http and https pages.
    func browserNav(_ thread: String, _ action: String, url: String? = nil) {
        browserNotice = nil
        var d: [String: Any] = ["workspaceId": thread, "action": action]
        if let url { d["url"] = url }
        request("browser.nav", d)
    }
    /// Take the browser pane from the agent ("user") or hand it back ("agent"). The core is told first, so the agent's next action waits.
    func paneControl(_ workspace: String, _ mode: String) {
        request("pane.control", ["workspaceId": workspace, "mode": mode])
    }
    /// End one thread's Mac lease, or every lease (nil).
    func takeBackMac(_ thread: String?) {
        if let thread { request("computer.revoke", ["workspaceId": thread]); macLeases.remove(thread) }
        else { request("computer.revoke"); macLeases = [] }
    }
    /// Take the wheel from an agent that holds a Mac lease (every action it tries is refused) or hand it back. belayd reports it in the feed.
    func computerControl(_ thread: String, take: Bool) { request("computer.control", ["workspaceId": thread, "take": take]) }
    /// Say something to an agent that is working: `queue` goes after the turn, `interrupt` cancels it and goes first. belayd decides the rest.
    func agentSteer(workspace: String, mode: String, engine: String, text: String, model: String?, permission: String?, effort: String? = nil, account: String? = nil, attachments: [[String: Any]] = [], auto: Bool = false) {
        var d: [String: Any] = ["workspaceId": workspace, "engine": engine, "text": text, "mode": mode]
        if auto { d["auto"] = true }
        if !attachments.isEmpty { d["attachments"] = attachments }
        if let model { d["model"] = model }
        if let permission { d["permission"] = permission }
        if let effort { d["effort"] = effort }
        if let account { d["account"] = account }
        request("agent.steer", d)
    }
    func agentSteerDrop(workspace: String, id: String) { request("agent.steer.drop", ["workspaceId": workspace, "id": id]) }
    func agentStopAll() { request("agent.stopAll") }
    /// Buddies with a turn running right now (belayd narrates each working thread), for the quit question (T-19F).
    var workingNames: [String] { narration.keys.sorted().compactMap { id in buddies.first(where: { $0.id == id })?.name } }
    func agentStop(workspace: String) { request("agent.stop", ["workspaceId": workspace]) }
    func agentApprove(workspace: String, approval: String, option: String) { request("agent.approve", ["workspaceId": workspace, "approvalId": approval, "optionId": option]) }

    func workspaceStatus(_ id: String) { request("workspace.status", ["id": id]) }
    func workspaceDiff(_ id: String) { request("workspace.diff", ["id": id]) }
    /// `then`: "push" or "pr" asks belayd for the push card right after the commit (still only your answer pushes).
    func commitWorkspace(_ id: String, message: String, onlyStaged: Bool = false, then: String? = nil) {
        var d: [String: Any] = ["id": id, "message": message, "onlyStaged": onlyStaged]
        if let then { d["then"] = then }
        request("workspace.commit", d)
    }

    // MARK: git flow (the core describes each outward step as a card; only `answerAction` runs one)

    func stageFiles(_ id: String, paths: [String], staged: Bool) { request("workspace.stage", ["id": id, "paths": paths, "staged": staged]) }
    func proposeAction(_ id: String, action: String, title: String? = nil, body: String? = nil, draft: Bool? = nil, method: String? = nil) {
        var d: [String: Any] = ["id": id, "action": action]
        if let title { d["title"] = title }
        if let body { d["body"] = body }
        if let draft { d["draft"] = draft }
        if let method { d["method"] = method }
        request("workspace.action.propose", d)
    }
    // Rewind. Each of these only asks: the files change when you allow the card belayd makes (ADR 0005).
    /// A workspace without checkpoints (your own folder, an adopted one) refuses quietly: no shared notice.
    func listCheckpoints(_ id: String) { request("checkpoint.list", ["id": id]) { _ in } }
    /// `done` gets belayd's reason when it refuses (nothing to change, the agent is working), else nil.
    func previewCheckpoint(_ id: String, turnId: String, done: @escaping (String?) -> Void) {
        checkpointPreviews[turnId] = nil
        request("checkpoint.preview", ["id": id, "turnId": turnId]) { line in done(Self.refusal(line)) }
    }
    func restoreCheckpoint(_ id: String, turnId: String, done: @escaping (String?) -> Void) {
        request("checkpoint.restore", ["id": id, "turnId": turnId]) { line in done(Self.refusal(line)) }
    }
    func editCheckpoint(_ id: String, turnId: String, text: String, pick: AgentPick, done: @escaping (String?) -> Void) {
        var d: [String: Any] = ["id": id, "turnId": turnId, "text": text, "engine": pick.engine]
        if let m = pick.model { d["model"] = m }
        if let m = pick.mode { d["mode"] = m }
        if let e = pick.effort { d["effort"] = e }
        if let a = pick.account { d["account"] = a }
        request("checkpoint.edit", d) { line in done(Self.refusal(line)) }
    }
    private static func refusal(_ line: String) -> String? {
        guard line.contains("\"workspace.refused\"") else { return nil }
        return OpenRefLogic.calm((try? JSONDecoder().decode(Reply<RefusedData>.self, from: Data(line.utf8)))?.data.why ?? "")
    }
    func answerAction(_ actionId: String, allow: Bool) {
        pendingActions.removeAll { $0.id == actionId }
        request("workspace.action.answer", ["actionId": actionId, "allow": allow])
    }
    /// Asks the core to poll this workspace's pull request: `open: true` when the pane appears, `false` when it goes.
    func watchPR(_ id: String, open: Bool) { request("workspace.pr.watch", ["id": id, "open": open]) }
    func listReview(_ id: String) { request("workspace.review.list", ["id": id]) }
    func addReviewComment(_ id: String, path: String, line: Int, side: String, text: String, lineText: String, turnId: String? = nil) {
        var d: [String: Any] = ["id": id, "path": path, "line": line, "side": side, "text": text, "lineText": lineText]
        if let turnId { d["turnId"] = turnId }
        request("workspace.review.add", d)
    }
    func listTurnDiffs(_ id: String) { request("turn.diff.list", ["id": id]) }
    #if DEBUG
    /// `--workbench-demo`: sample turn changes, a sub-agent with a report and a context breakdown for the demo workspace, in memory only.
    func loadWorkbenchDemo(_ ws: String) {
        turnDiffs[ws] = [TurnDiffEntry(turnId: "run-0000000001", workspaceId: ws, prompt: "move the theme controls into their own tab", startedAt: "2026-12-15T10:00:00Z", endedAt: "2026-12-15T10:02:00Z",
            files: [TurnDiffFileEntry(path: "Sources/Belay/Settings/ThemeTab.swift", added: 15, removed: 0, binary: false), TurnDiffFileEntry(path: "docs/tickets.md", added: 1, removed: 1, binary: false), TurnDiffFileEntry(path: "Sources/Belay/Settings/SettingsWindow.swift", added: 86, removed: 31, binary: false, undone: true)],
            added: 102, removed: 32, truncated: false)]
        subagents[ws] = [
            SubagentDTO(id: "t1", name: "reviewer", state: "done", last: "Found two problems.", report: "Found two problems in the new tab.\n\n- `Sources/Belay/Settings/ThemeTab.swift` builds its rows twice on every redraw.\n- docs/tickets.md still lists the old tab name.\n\nNothing else needs changing.",
                        toolCalls: 12, files: ["Sources/Belay/Settings/ThemeTab.swift", "docs/tickets.md"], tokens: 4300, startedAt: "2026-12-15T10:00:00Z", endedAt: "2026-12-15T10:01:20Z"),
            SubagentDTO(id: "t2", name: "builder", state: "running", last: "Edit Sources/Belay/Settings/AppSettings.swift", report: nil, toolCalls: 4, files: ["Sources/Belay/Settings/AppSettings.swift"], tokens: nil, startedAt: "2026-12-15T10:01:00Z", endedAt: nil),
        ]
        func c(_ id: String, _ t: Int?, _ l: String? = nil) -> ContextCategoryDTO { ContextCategoryDTO(id: id, label: l, tokens: t) }
        contextBreakdowns[ws] = ContextBreakdownDTO(id: ws, engine: "claude", model: "claude-opus-5", windowTokens: 200_000, usedTokens: 52_000, percent: 26,
            autoCompact: ContextAutoCompactDTO(enabled: true, atTokens: 167_000), source: "agent",
            categories: [c("messages", 31_500), c("systemTools", 9_800), c("systemPrompt", 3_100), c("mcpTools", 4_200), c("memoryFiles", 2_300), c("skills", 700), c("customAgents", 400), c("free", 113_000), c("buffer", 35_000)],
            mcpTools: [ContextItemDTO(name: "screenshot", detail: "browser", tokens: 640), ContextItemDTO(name: "click", detail: "browser", tokens: 310), ContextItemDTO(name: "write_report", detail: "belay", tokens: nil)],
            memoryFiles: [ContextItemDTO(name: "/Users/me/Developer/belay/CLAUDE.md", detail: "Project", tokens: 1_900), ContextItemDTO(name: "/Users/me/.claude/CLAUDE.md", detail: "User", tokens: 400)],
            customAgents: [ContextItemDTO(name: "reviewer", detail: "project", tokens: 220)],
            skills: [ContextItemDTO(name: "belay-design", detail: "project", tokens: 400), ContextItemDTO(name: "work-habits", detail: "user", tokens: 300)])
    }
    #endif

    func loadContextBreakdown(_ id: String) { request("context.breakdown", ["id": id]) }
    /// Put one file of one turn back. belayd refuses (and writes nothing) unless the file is exactly as the turn left it; its words come back in `undoNotes`.
    func undoTurnFile(_ id: String, turnId: String, path: String) {
        let key = turnId + "/" + path
        undoNotes[key] = nil; undoing.insert(key)
        request("turn.file.undo", ["id": id, "turnId": turnId, "path": path]) { [weak self] line in
            guard let self else { return }
            self.undoing.remove(key)
            if line.contains("\"workspace.refused\""), let r = try? JSONDecoder().decode(Reply<RefusedData>.self, from: Data(line.utf8)) { self.undoNotes[key] = r.data.why }
        }
    }
    func clearUndoNote(_ key: String) { undoNotes[key] = nil }
    func loadTurnPatch(_ id: String, turnId: String) { request("turn.diff.get", ["id": id, "turnId": turnId]) }
    func listCommits(_ id: String) { request("workspace.commits", ["id": id]) }
    func loadCommitPatch(_ id: String, sha: String) { request("workspace.commits.diff", ["id": id, "sha": sha]) }
    func clearReviewNotice(_ id: String) { reviewNotice[id] = nil }
    func updateReviewComment(_ id: String, commentId: String, text: String? = nil, resolved: Bool? = nil) {
        var d: [String: Any] = ["id": id, "commentId": commentId]
        if let text { d["text"] = text }
        if let resolved { d["resolved"] = resolved }
        request("workspace.review.update", d)
    }
    func deleteReviewComment(_ id: String, commentId: String) { request("workspace.review.delete", ["id": id, "commentId": commentId]) }
    /// CI watch: ask for the failing check's log tail. It only shows it; nothing is sent until `sendCI`.
    func prepareCI(_ id: String, check: String? = nil) {
        ciSent[id] = nil
        var d: [String: Any] = ["id": id]
        if let check { d["check"] = check }
        request("workspace.pr.ci.prepare", d)
    }
    func dismissCI(_ id: String) { ciLogs[id] = nil }
    func dismissFixNotice(_ id: String) { fixNotice[id] = nil }
    func listGitHosts() { request("host.list", [:]) }
    /// The token goes to belayd once and is never shown again; the reply only says the host is connected. The pull request list is asked again.
    func saveHostToken(kind: String, hostname: String, token: String) {
        request("host.token.set", ["kind": kind, "hostname": hostname, "token": token]) { [weak self] _ in self?.listPulls() }
    }
    func clearHostToken(kind: String, hostname: String) {
        request("host.token.clear", ["kind": kind, "hostname": hostname]) { [weak self] _ in self?.listPulls() }
    }
    private static func pickData(_ id: String, _ pick: AgentPick) -> [String: Any] {
        var d: [String: Any] = ["id": id, "engine": pick.engine]
        if let m = pick.model { d["model"] = m }
        if let m = pick.mode { d["mode"] = m }
        if let e = pick.effort { d["effort"] = e }
        if let a = pick.account { d["account"] = a }
        return d
    }
    /// One tap: belayd reads every failing check's log and sends one prompt to the workspace's agent. `done` gets its reason when it refuses.
    func fixChecks(_ id: String, pick: AgentPick, done: @escaping (String?) -> Void) {
        request("pr.fixchecks", Self.pickData(id, pick)) { done(Self.refusal($0)) }
    }
    /// Read the review threads (read only). `done` gets belayd's reason when it cannot (offline, signed out, no pull request).
    func loadThreads(_ id: String, done: @escaping (String?) -> Void = { _ in }) {
        request("pr.threads.list", ["id": id]) { done(Self.refusal($0)) }
    }
    func addressThreads(_ id: String, pick: AgentPick, done: @escaping (String?) -> Void) {
        request("pr.threads.address", Self.pickData(id, pick)) { done(Self.refusal($0)) }
    }
    /// Asks for a card; nothing is posted until you allow it.
    func replyToThread(_ id: String, threadId: String, body: String, done: @escaping (String?) -> Void) {
        request("pr.thread.reply", ["id": id, "threadId": threadId, "body": body]) { done(Self.refusal($0)) }
    }
    func resolveThread(_ id: String, threadId: String, done: @escaping (String?) -> Void) {
        request("pr.thread.resolve", ["id": id, "threadId": threadId]) { done(Self.refusal($0)) }
    }
    /// Watch this workspace's pull request: belayd keeps looking (slowly in the background) and offers a notice through your notification settings.
    func watchPRForNotices(_ id: String, on: Bool) { request("workspace.pr.notify", ["id": id, "on": on]) }
    func listPRWatches() { request("workspace.pr.notify.list", [:]) }
    func sendCI(_ id: String, check: String, pick: AgentPick) {
        var d: [String: Any] = ["id": id, "check": check, "engine": pick.engine]
        if let m = pick.model { d["model"] = m }
        if let m = pick.mode { d["mode"] = m }
        if let e = pick.effort { d["effort"] = e }
        if let a = pick.account { d["account"] = a }
        request("workspace.pr.ci.send", d)
    }
    func sendReview(_ id: String, pick: AgentPick) {
        var d: [String: Any] = ["id": id, "engine": pick.engine]
        if let m = pick.model { d["model"] = m }
        if let m = pick.mode { d["mode"] = m }
        if let e = pick.effort { d["effort"] = e }
        if let a = pick.account { d["account"] = a }
        request("workspace.review.send", d)
    }
    // MARK: pull requests page (belayd asks the user's own gh; opening one fetches its head and makes a review workspace)

    func listPulls() { pullsBusy = true; request("pr.list", [:]) }
    func openPullReview(_ p: PullEntry) { openingPull = p.id; request("pr.review.open", ["projectId": p.projectId, "number": p.number]) }
    func consumePullOpened() { pullOpened = nil }

    // MARK: migrate (belayd reads the Paradev files and the ports; nothing runs because of either)

    func previewImport(_ projectId: String) {
        importProblem[projectId] = nil
        request("workspace.import.preview", ["projectId": projectId]) { [weak self] line in
            guard let self, line.contains("\"workspace.refused\"") else { return }
            let why = (try? JSONDecoder().decode(Reply<RefusedData>.self, from: Data(line.utf8)))?.data.why ?? ""
            self.importProblem[projectId] = "Could not read the Paradev setup. " + OpenRefLogic.calm(why)
        }
    }
    func applyImport(_ projectId: String, hash: String) { request("workspace.import.apply", ["projectId": projectId, "hash": hash]) }
    func dropImportPreview(_ projectId: String) { importPreviews[projectId] = nil }
    // MARK: right panel git (T-44)

    func loadBranches(_ id: String, then done: (() -> Void)? = nil) {
        request("workspace.branches", ["id": id]) { [weak self] _ in
            if self?.workspaceBranches[id] != nil { done?() }
        }
    }
    /// create / switch / rename: belayd decides (a dirty tree refuses a switch) and answers in plain words, shown under the branch row.
    func changeBranch(_ id: String, _ kind: String, name: String, done: @escaping (Bool) -> Void = { _ in }) {
        branchProblem[id] = nil
        request("workspace.branch.\(kind)", ["id": id, "name": name]) { [weak self] line in
            guard let self else { return }
            if line.contains("\"workspace.refused\""), let r = try? JSONDecoder().decode(Reply<RefusedData>.self, from: Data(line.utf8)) {
                self.branchProblem[id] = r.data.why; done(false)
            } else { done(true) }
        }
        request("workspace.status", ["id": id])
    }
    func clearBranchProblem(_ id: String) { branchProblem[id] = nil }
    func pullWorkspace(_ id: String) {
        pulling.insert(id); pullNote[id] = nil
        request("workspace.pull", ["id": id]) { [weak self] line in
            guard let self else { return }
            self.pulling.remove(id)
            if line.contains("\"workspace.refused\""), let r = try? JSONDecoder().decode(Reply<RefusedData>.self, from: Data(line.utf8)) { self.pullNote[id] = (r.data.why, false) }
            else if let r = try? JSONDecoder().decode(Reply<PullData>.self, from: Data(line.utf8)) { self.pullNote[id] = (r.data.message, true); self.request("workspace.log", ["id": id]) }
        }
    }
    func clearPullNote(_ id: String) { pullNote[id] = nil }
    func loadLog(_ id: String) { request("workspace.log", ["id": id]) { _ in } }
    func loadScripts(_ id: String) { request("workspace.scripts", ["id": id]) { _ in } }
    /// A plain summary of what is staged (or of everything): no model is called. A refusal arrives as `nil` and says why in the shared notice.
    func suggestCommit(_ id: String, onlyStaged: Bool, done: @escaping (String?) -> Void) {
        request("workspace.commit.suggest", ["id": id, "onlyStaged": onlyStaged]) { line in
            if let r = try? JSONDecoder().decode(Reply<SuggestData>.self, from: Data(line.utf8)), r.type == "workspace.commit.suggest.result" { done(r.data.message) } else { done(nil) }
        }
    }

    func loadPorts(_ id: String) {
        request("workspace.ports", ["id": id]) { [weak self] line in
            guard let self else { return }
            let refused = line.contains("\"workspace.refused\"")
            if refused {
                self.portsProblem[id] = "Belay could not look for dev servers just now."
                // Never keep showing ports from an earlier scan that this one could not repeat (belayd also sends an empty list).
                if !(self.workspacePorts[id] ?? []).isEmpty { self.workspacePorts[id] = [] }
            }
            else if self.portsProblem[id] != nil { self.portsProblem[id] = nil }
        }
    }

    /// Open a PR (number or address) or a branch as a workspace. `OpenRefLogic` picks the request; belayd does the rest.
    func openPullOrBranch(_ raw: String, projectId: String?) {
        switch OpenRefLogic.classify(raw) {
        case .invalid(let why): openRef = .failed(why)
        case .pr(let ref):
            openRef = .busy
            var d: [String: Any] = ["ref": ref]
            if let projectId { d["projectId"] = projectId }
            request("workspace.open.pr", d) { [weak self] line in self?.openRefAnswered(line) }
        case .branch(let b):
            guard let projectId else { openRef = .failed("Choose a project first."); return }
            openRef = .busy
            request("workspace.open.branch", ["projectId": projectId, "branch": b]) { [weak self] line in self?.openRefAnswered(line) }
        }
    }
    func resetOpenRef() { openRef = .idle }
    private func openRefAnswered(_ line: String) {
        let data = Data(line.utf8)
        if let r = try? JSONDecoder().decode(Reply<OpenedData>.self, from: data), r.type == "workspace.open.result" { openRef = .opened(r.data.workspace.id) }
        else if let r = try? JSONDecoder().decode(Reply<RefusedData>.self, from: data) { openRef = .failed(OpenRefLogic.calm(r.data.why)) }
        else { openRef = .failed("That did not open.") }
    }

    /// Start the project's run script in a terminal of this workspace. belayd refuses a repository script nobody has allowed.
    func runScript(_ id: String, script: String? = nil, then show: @escaping (String) -> Void = { _ in }) {
        runningScript = id; scriptProblem[id] = nil
        var d: [String: Any] = ["id": id]
        if let script, script != "run" { d["script"] = script }
        request("workspace.script.run", d) { [weak self] line in
            guard let self else { return }
            self.runningScript = nil
            let data = Data(line.utf8)
            if let r = try? JSONDecoder().decode(Reply<ScriptRunData>.self, from: data), r.type == "workspace.script.run.result" { show(r.data.terminalId) }
            else if let r = try? JSONDecoder().decode(Reply<RefusedData>.self, from: data) { self.scriptProblem[id] = OpenRefLogic.calm(r.data.why) }
        }
    }
    /// Only asks: belayd answers with a card, and the process is stopped by your answer to it.
    func askToStopPort(_ id: String, _ p: PortEntry) { request("workspace.ports.kill", ["id": id, "pid": p.pid, "port": p.port]) }
    #if DEBUG
    /// `--demo-pulls [problem]`: sample rows (or one problem) so the page can be looked at without a GitHub account. Screenshots only.
    func demoPulls(problem: String) {
        func p(_ n: Int, _ title: String, _ who: String, mine: Bool, ask: Bool, draft: Bool = false, review: String, checks: [(String, String)], ago: Int, ws: String? = nil) -> PullEntry {
            let cs = checks.map { PrCheckEntry(name: $0.0, state: $0.1) }
            let st = cs.isEmpty ? "none" : cs.contains { $0.state == "fail" } ? "fail" : cs.contains { $0.state == "pending" } ? "pending" : "pass"
            let t = ISO8601DateFormatter().string(from: Date().addingTimeInterval(-Double(ago) * 60))
            return PullEntry(projectId: "belay", projectName: "belay", repo: "acme/belay", number: n, url: "https://github.com/acme/belay/pull/\(n)", title: title, author: who, headBranch: "b\(n)", baseBranch: "main", draft: draft, review: review, mergeable: "yes", checks: cs, checksState: st, updatedAt: t, mine: mine, reviewRequested: ask, workspaceId: ws)
        }
        let rows = [
            p(142, "Move the theme controls into their own tab", "me", mine: true, ask: false, review: "review-required", checks: [("build", "pass"), ("lint", "pass"), ("tests", "pending")], ago: 12, ws: "ws-demo01"),
            p(139, "Fix the flaky checkout test that fails when the clock crosses midnight in a time zone with a half hour offset", "me", mine: true, ask: false, review: "approved", checks: [("build", "pass"), ("tests", "pass")], ago: 190),
            p(131, "Sketch the onboarding flow", "me", mine: true, ask: false, draft: true, review: "none", checks: [], ago: 60 * 30),
            p(144, "Add retry to the sync worker", "sam", mine: false, ask: true, review: "review-required", checks: [("build", "pass"), ("tests", "fail"), ("lint", "fail")], ago: 45),
            p(140, "Bump the SDK", "robin", mine: false, ask: true, review: "changes-requested", checks: [("build", "pass")], ago: 60 * 26),
        ]
        pulls = problem.isEmpty ? PullsList(items: rows, problem: "none", note: nil, at: Date(), loaded: true) : PullsList(items: [], problem: problem, note: nil, at: Date(), loaded: true)
    }
    #endif

    func archiveWorkspace(_ id: String) { request("workspace.archive", ["id": id, "removeWorktree": true]) }

    // The board (B-109). A bulk action is two requests: the preview changes nothing; the confirm carries the preview's token.
    /// A new title, kept by belayd: every window and the chat header read it back from `workspace.updated`.
    func renameWorkspace(_ id: String, _ title: String) { request("workspace.rename", ["id": id, "title": title]) }
    func pinWorkspace(_ id: String, _ pinned: Bool) { request("workspace.pin", ["id": id, "pinned": pinned]) }
    func groupWorkspaces(_ ids: [String], _ group: String) { request("workspace.group", ["ids": ids, "group": group]) }
    func bulkPreview(_ action: String, _ ids: [String]) { bulkResult = nil; request("workspace.bulk", ["action": action, "ids": ids]) }
    func bulkConfirm(_ preview: BulkPreviewData) { request("workspace.bulk", ["action": preview.action, "ids": preview.items.map(\.id), "token": preview.token]) }
    func bulkDismiss() { bulkPreview = nil; bulkResult = nil }

    func removeBuddy(_ id: String) { request("crew.buddy.remove", ["by": "you", "id": id]) }
    func createTask(buddy: String, goal: String, maxMoney: Double?) {
        var data: [String: Any] = ["buddy": buddy, "goal": goal]
        if let maxMoney { data["limits"] = ["maxSteps": 30, "maxMinutes": 60, "maxMoney": maxMoney] }
        request("task.create", data)
    }
    func taskAction(_ id: String, _ action: String, paused: Bool? = nil) {
        var data: [String: Any] = ["id": id]
        if let paused { data["paused"] = paused }
        request("task.\(action)", data)
    }

    func cancelSignIn(_ id: String) {
        request("engines.cancel", ["id": id])
        if signingIn == id { signingIn = nil }
    }

    // MARK: replies

    private func handle(_ line: String) {
        guard let data = line.data(using: .utf8), let head = try? JSONDecoder().decode(Head.self, from: data) else { return }
        let dec = JSONDecoder()
        switch head.type {
        case "engines.list.result", "engines.updated":
            if let r = try? dec.decode(Reply<EnginesData>.self, from: data) {
                engines = r.data.engines
                #if DEBUG
                if CommandLine.arguments.contains("--core-probe") {
                    for e in engines { print("core-probe", e.id, e.status.installed, e.status.auth, e.status.method ?? "-", e.status.plan ?? "-", e.step.kind) }
                    fflush(stdout)
                    NSApp.terminate(nil)
                }
                #endif
                if head.type == "engines.updated" { request("providers.setup") }   // a sign-in finished: the rows' states may have changed
                if head.type == "engines.updated", let s = signingIn, engines.first(where: { $0.id == s })?.status.auth == "signed-in" { signingIn = nil }
            }
        case "agent.event":
            if let r = try? dec.decode(Reply<AgentEventData>.self, from: data) {
                // T-46: numbered events are applied once, in order; a gap asks belayd for the missed ones (EventCursor.swift).
                let o = cursors.live(r.data.workspaceId, seq: r.data.seq, epoch: r.data.epoch, event: r.data.event)
                applyCursorOutcome(o, r.data.workspaceId)
            }
        case "agent.replay.result":
            if let r = try? dec.decode(Reply<ReplayData>.self, from: data) {
                let o = cursors.replayed(r.data.workspaceId, epoch: r.data.epoch, latest: r.data.latest, reset: r.data.reset, events: r.data.events.map { ($0.seq, $0.event) })
                applyCursorOutcome(o, r.data.workspaceId)
            }
        case "computer.intent":
            if let r = try? dec.decode(Reply<ComputerIntentData>.self, from: data),
               let i = PointerLogic.intent(id: r.data.id, phase: r.data.phase, kind: r.data.kind, label: r.data.label, x: r.data.x, y: r.data.y) { AgentPointer.shared.handle(i) }
        case "pane.command":
            if let r = try? dec.decode(Reply<PaneCommandDTO>.self, from: data) { PaneDriver.shared.run(r.data) }
        case "pane.status":
            if let r = try? dec.decode(Reply<PaneStatusDTO>.self, from: data) { PaneRegistry.shared.status[r.data.workspaceId] = r.data }
        case "agent.load.result":
            if let r = try? dec.decode(Reply<AgentLoadDTO>.self, from: data) {
                if r.data != agentLoad { agentLoad = r.data }
                onAgentLoad?(r.data)
            }
        case "usage.report.result":
            if let r = try? dec.decode(Reply<UsageReportData>.self, from: data) { usageReport = r.data.report }
        case "agent.subagents.result":
            if let r = try? dec.decode(Reply<SubagentsData>.self, from: data) { subagents[r.data.workspaceId] = r.data.items }
        case "agent.switch.result":
            if let r = try? dec.decode(Reply<SwitchResultDTO>.self, from: data) {
                func nice(_ id: String) -> String { engines.first { $0.id == id }?.status.name ?? customAgents.first { $0.id == id }?.name ?? id }
                switchNotice[r.data.workspaceId] = SubagentsLogic.switchNote(from: r.data.from.map(nice), to: nice(r.data.engine), turns: r.data.summarised)
                onAgentSwitched?(r.data.workspaceId, r.data.engine)
            }
        case "agent.fork.result":
            if let r = try? dec.decode(Reply<ForkResultDTO>.self, from: data) { forkCreated = r.data }
        case "agent.commands.result":
            if let r = try? dec.decode(Reply<CommandsData>.self, from: data), !r.data.items.isEmpty { slashCommands[r.data.workspaceId] = r.data.items }
        case "agent.files.result":
            if let r = try? dec.decode(Reply<FilesData>.self, from: data) { fileHits[r.data.workspaceId] = (r.data.query, r.data.items) }
        case "agent.sessions.result":
            if let r = try? dec.decode(Reply<SessionsData>.self, from: data) { sessions[r.data.workspaceId] = r.data.sessions }
        case "tools.config.result":
            if let r = try? dec.decode(Reply<ToolsConfigData>.self, from: data) { toolReaches = r.data.reaches }
        case "tools.activity":
            if let r = try? dec.decode(Reply<ToolActivityDTO>.self, from: data) {
                let a = r.data
                if a.kind == "computer" { if a.title.contains("started") { macLeases.insert(a.workspaceId) } else if a.title.contains("ended") { macLeases.remove(a.workspaceId) } }
                var list = activity[a.workspaceId, default: []]
                list.append(ActivityLine(kind: a.kind, title: a.title, detail: a.detail, at: Date()))
                activity[a.workspaceId] = Array(list.suffix(40))
            }
        case "terminal.list.result":
            if let r = try? dec.decode(Reply<TerminalListData>.self, from: data) {
                let live = r.data.terminals.filter { !closedTerminals.contains($0.id) }
                if live != terminals { terminals = live }   // an unchanged list redraws nothing
                terminalsListed = true
            }
        case "terminal.opened":
            if let r = try? dec.decode(Reply<TerminalOpenedData>.self, from: data) {
                if !terminals.contains(where: { $0.id == r.data.id }) { terminals.append(TerminalDTO(id: r.data.id, workspaceId: r.data.workspaceId, name: "shell", cwd: "", exit: nil)) }
                onTerminalOpened?(r.data.workspaceId, r.data.id)
            }
        case "terminal.layout.result":
            if let r = try? dec.decode(Reply<TerminalLayoutData>.self, from: data) { onTerminalLayout?(r.data.workspaceId, r.data.layout) }
        case "terminal.read.result":
            if let r = try? dec.decode(Reply<TerminalReadData>.self, from: data) { terminalText[r.data.id] = r.data.text }
        case "terminal.replay":
            if let r = try? dec.decode(Reply<TerminalReplayData>.self, from: data) { terminalSinks[r.data.id]?.sink?.terminalReplay(r.data.data, exit: r.data.exit) }
        case "terminal.data":
            if let r = try? dec.decode(Reply<TerminalDataData>.self, from: data) { terminalSinks[r.data.id]?.sink?.terminalData(r.data.data) }
        case "browser.refused":
            if let r = try? dec.decode(Reply<Why>.self, from: data) { browserNotice = r.data.why }
        case "browser.view.result":
            if let r = try? dec.decode(Reply<BrowserViewDTO>.self, from: data) { browserViews[r.data.workspaceId] = r.data }
        case "agent.refused":
            if let r = try? dec.decode(Reply<AgentRefusedData>.self, from: data) { onAgentRefused?(r.data.workspaceId, r.data.why) }
        case "agent.cards.result":
            // Open approval cards, replayed as if they had just arrived: the chat shows them and the notch asks.
            if let r = try? dec.decode(Reply<CardsData>.self, from: data) { for c in r.data.cards { onAgentEvent?(c.workspaceId, c.event) } }
        case "agent.history.result":
            if let r = try? dec.decode(Reply<HistoryData>.self, from: data) { onAgentHistory?(r.data.workspaceId, r.data.lines) }
        case "accounts.result":
            if let r = try? dec.decode(Reply<AccountsData>.self, from: data) {
                accounts = r.data.accounts
                foundProfiles = r.data.found
                // A login that just finished: its usage is asked for again.
                accountInsights = accountInsights.filter { k, _ in r.data.accounts.contains { $0.id == k && $0.auth == "signed-in" } }
            }
        case "accounts.login":
            if let r = try? dec.decode(Reply<AccountLoginData>.self, from: data) { Self.openInTerminal(r.data.command, engine: r.data.account.id) }
        case "accounts.insight.result":
            if let r = try? dec.decode(Reply<AccountInsightData>.self, from: data) { accountInsights[r.data.id] = r.data.insight; accountLoading.remove(r.data.id) }
        case "accounts.refused":
            if let r = try? dec.decode(Reply<RefusedData>.self, from: data) { accountNotice = r.data.why }
        case "agents.custom.result":
            if let r = try? dec.decode(Reply<CustomData>.self, from: data) { customAgents = r.data.agents; customBusy = false }
        case "agents.registry.result":
            if let r = try? dec.decode(Reply<RegistryStateDTO>.self, from: data) { registry = r.data; registryBusy = false }
        case "agents.custom.refused":
            if let r = try? dec.decode(Reply<RefusedData>.self, from: data) { customNotice = r.data.why; customBusy = false }
        case "providers.setup.result":
            if let r = try? dec.decode(Reply<ProviderSetupData>.self, from: data) { providerSetup = r.data.providers }
        case "providers.test.result":
            if let r = try? dec.decode(Reply<ProviderTestData>.self, from: data) {
                providerTests[r.data.test.id] = r.data.test
                providerTesting.remove(r.data.test.id)
            }
        case "engines.insight.result":
            if let r = try? dec.decode(Reply<InsightData>.self, from: data) {
                insights[r.data.insight.id] = r.data.insight
                insightLoading.remove(r.data.insight.id)
                #if DEBUG
                if CommandLine.arguments.contains("--insight-probe") {
                    let i = r.data.insight
                    print("insight-probe", i.id, i.usage.state, i.usage.windows.map { "\($0.label) \($0.percent ?? -1)" }, i.models.items.count, i.modes.count)
                    fflush(stdout)
                }
                #endif
            }
        case "engines.signin.result":
            if let r = try? dec.decode(Reply<SignInData>.self, from: data) {
                upsert(r.data.row)
                if r.data.watching, let cmd = r.data.row.step.command {
                    signingIn = r.data.row.id
                    Self.openInTerminal(cmd, engine: r.data.row.id)
                }
            }
        case "crew.routine.parsed":
            if let r = try? dec.decode(Reply<RoutineParsedData>.self, from: data) {
                scheduleReply = ScheduleReply(text: r.data.text, ok: r.data.ok, next: r.data.next, say: r.data.say, why: r.data.why)
                scheduleReplySchedule = ((try? JSONSerialization.jsonObject(with: data)) as? [String: Any]).flatMap { ($0["data"] as? [String: Any])?["schedule"] as? [String: Any] }
            }
        case "crew.routine.runs":
            if let r = try? dec.decode(Reply<RoutineRunsData>.self, from: data) {
                if let id = r.data.id { routineRuns[id] = r.data.runs }
                else { routineRuns = Dictionary(grouping: r.data.runs, by: \.routineId) }
            }
        case "crew.routine.run":
            if let r = try? dec.decode(Reply<RoutineRunData>.self, from: data) {
                var list = routineRuns[r.data.run.routineId] ?? []
                if let i = list.firstIndex(where: { $0.id == r.data.run.id }) { list[i] = r.data.run } else { list.insert(r.data.run, at: 0) }
                routineRuns[r.data.run.routineId] = list
            }
        case "crew.floor.result":
            if let r = try? dec.decode(Reply<FloorData>.self, from: data) { floorLines = r.data.lines }
        case "crew.roster":
            if let r = try? dec.decode(Reply<RosterData>.self, from: data) { buddies = r.data.buddies }
        case "crew.routines":
            if let r = try? dec.decode(Reply<RoutinesData>.self, from: data) {
                routineActivity = r.data.activity
                let iso = ISO8601DateFormatter(); iso.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
                routines = r.data.routines.map { w in
                    let next = (r.data.nextRun[w.id] ?? nil).flatMap { iso.date(from: $0) }
                    return RoutineDTO(id: w.id, buddy: w.buddy, goal: w.goal, paused: w.paused, when: r.data.when[w.id] ?? "", next: next, mode: w.mode ?? "continue", overlap: w.overlap ?? "skip", costCapUsd: w.costCapUsd, maxRunsPerDay: w.maxRunsPerDay, pausedWhy: w.pausedWhy)
                }
            }
        case "providers.result":
            if let r = try? dec.decode(Reply<ProvidersData>.self, from: data) { providers = r.data.providers; providerBusy = false; providerNotice = nil }
        case "providers.refused":
            if let r = try? dec.decode(Reply<RefusedData>.self, from: data) { providerNotice = r.data.why; providerBusy = false }
        case "skills.result":
            if let r = try? dec.decode(Reply<SkillsData>.self, from: data) { skills = r.data.skills; skillNotice = nil }
        case "skills.templates.result":
            if let r = try? dec.decode(Reply<SkillTemplatesData>.self, from: data) { skillTemplates = r.data.templates }
        case "skills.revisions.result":
            if let r = try? dec.decode(Reply<SkillRevisionsData>.self, from: data) { skillRevisions[r.data.id] = r.data.revisions }
        case "skills.refused":
            if let r = try? dec.decode(Reply<RefusedData>.self, from: data) { skillNotice = r.data.why }
        case "vault.result":
            if let r = try? dec.decode(Reply<VaultData>.self, from: data) { vault = r.data.entries; vaultNotice = nil }
        case "vault.refused":
            if let r = try? dec.decode(Reply<RefusedData>.self, from: data) { vaultNotice = r.data.why }
        case "backup.refused":
            if let r = try? dec.decode(Reply<RefusedData>.self, from: data) { backupNotice = r.data.why }
        case "backup.done":
            if let r = try? dec.decode(Reply<BackupDoneData>.self, from: data) {
                backupNotice = r.data.kind == "export" ? "Saved \(r.data.files) files." : "Restored \(r.data.files) files. Quit and reopen Belay to load them." + (r.data.undoDir.map { " What they replaced is in \($0)." } ?? "")
            }
        case "buddy.template.result":
            if let r = try? dec.decode(Reply<TemplatesReply>.self, from: data) { roleTemplates = r.data.templates }
        case "buddy.pack.refused":
            if let r = try? dec.decode(Reply<RefusedData>.self, from: data) { packNotice = r.data.why }
        case "buddy.pack.done":
            if let r = try? dec.decode(Reply<PackDoneData>.self, from: data) {
                packNotice = r.data.kind == "export"
                    ? "Saved \(r.data.name) with \(r.data.notes) note\(r.data.notes == 1 ? "" : "s") and \(r.data.skills) skill\(r.data.skills == 1 ? "" : "s")."
                    : "Added \(r.data.name). \(r.data.notes) note suggestion\(r.data.notes == 1 ? "" : "s") wait in its Notes tab, and \(r.data.skills) skill\(r.data.skills == 1 ? " is" : "s are") in Settings, Skills, switched off until you turn them on."
            }
        case "notes.import.result":
            if let r = try? dec.decode(Reply<ImportDoneData>.self, from: data) {
                importNotice = r.data.proposed == 0 ? "Nothing new to suggest." : "\(r.data.proposed) suggestions are waiting in the Crew buddy's Notes tab" + (r.data.skipped > 0 ? " (\(r.data.skipped) skipped)." : ".")
            }
        case "reminders.result":
            if let r = try? dec.decode(Reply<RemindersData>.self, from: data) { reminders = r.data.reminders; libraryNotice = nil }
        case "reminders.fired":
            if let r = try? dec.decode(Reply<ReminderFiredData>.self, from: data) { ReminderNotifier.fire(r.data.reminder) }
        case "reminders.refused", "reports.refused":
            if let r = try? dec.decode(Reply<RefusedData>.self, from: data) { libraryNotice = r.data.why }
        case "router.result":
            if let r = try? dec.decode(Reply<RouterData>.self, from: data) { routePolicy = r.data.policy }
        case "router.preview.result":
            if let r = try? dec.decode(Reply<RouterPreviewData>.self, from: data) { routePreview = r.data.preview }
        case "runs.result":
            if let r = try? dec.decode(Reply<RunsData>.self, from: data) { runs = r.data.runs }
        case "reports.result":
            if let r = try? dec.decode(Reply<ReportsData>.self, from: data) { reports = r.data.reports; reportsDir = r.data.dir }
        case "reports.read.result":
            if let r = try? dec.decode(Reply<ReportReadData>.self, from: data) { reportText = ReportTextDTO(name: r.data.name, text: r.data.text, truncated: r.data.truncated) }
        case "reports.path.result":
            if let r = try? dec.decode(Reply<ReportPathData>.self, from: data) { NSWorkspace.shared.activateFileViewerSelecting([URL(fileURLWithPath: r.data.path)]) }
        case "issues.sources.result":
            if let r = try? dec.decode(Reply<IssueSourcesData>.self, from: data) { issueSources = r.data.sources; issueRepos = r.data.repos; issueLinearProjects = r.data.linearProjects }
        case "issues.list.result":
            if let r = try? dec.decode(Reply<IssueListData>.self, from: data) { issues = r.data.issues; issueSources = r.data.sources; issuesLoading = false; issuesLoaded = true }
        case "issues.get.result":
            if let r = try? dec.decode(Reply<IssueDetailData>.self, from: data) { issueDetail = r.data.detail }
        case "issues.links.result":
            if let r = try? dec.decode(Reply<IssueLinksData>.self, from: data) { issueLinks = r.data.links }
        case "issues.start.result":
            if let r = try? dec.decode(Reply<IssueStartedDTO>.self, from: data) { issueStarted = r.data }
        case "issues.refused":
            if let r = try? dec.decode(Reply<RefusedData>.self, from: data) { issueNotice = r.data.why; issuesLoading = false }
        case "notify.settings":
            if let r = try? dec.decode(Reply<NotifySettingsData>.self, from: data) { notifySettings = r.data.settings }
        case "notify.show":
            if let r = try? dec.decode(Reply<NotifyShowData>.self, from: data) { BelayNotifier.shared.show(r.data.notice) }
        case "automation.state":
            if let r = try? dec.decode(Reply<AutomationStateData>.self, from: data) { automations = r.data.automations; automationSocket = r.data.socket }
        case "automation.run.updated":
            if let r = try? dec.decode(Reply<AutomationRunData>.self, from: data) {
                var list = automationRuns[r.data.run.automationId] ?? []
                if let i = list.firstIndex(where: { $0.id == r.data.run.id }) { list[i] = r.data.run } else { list.insert(r.data.run, at: 0) }
                automationRuns[r.data.run.automationId] = list
            }
        case "automation.runs.result":
            if let r = try? dec.decode(Reply<AutomationRunsData>.self, from: data) { automationRuns[r.data.id] = r.data.runs }
        case "automation.deliveries.result":
            if let r = try? dec.decode(Reply<AutomationDeliveriesData>.self, from: data) { automationDeliveries[r.data.id] = r.data.deliveries }
        case "automation.refused":
            if let r = try? dec.decode(Reply<RefusedData>.self, from: data) { automationNotice = r.data.why }
        case "automation.secret.result":
            if let r = try? dec.decode(Reply<AutomationSecretDTO>.self, from: data) { automationSecret = r.data }
        case "automation.parse.result":
            if let r = try? dec.decode(Reply<AutoParseDTO>.self, from: data) { automationParse = r.data }
        case "crew.created":
            if let r = try? dec.decode(Reply<CreatedData>.self, from: data), r.data.by != "you" { madeByBuddy = (r.data.buddy.name, r.data.by) }
        case "doctor.result":
            doctorRunning = false
            if let r = try? dec.decode(Reply<DoctorResultDTO>.self, from: data) { doctor = r.data }
        case "failover.state":
            if let r = try? dec.decode(Reply<FailoverStateDTO>.self, from: data), r.data != failover { failover = r.data }
        case "crew.description.history.result":
            if let r = try? dec.decode(Reply<DescriptionHistoryData>.self, from: data) { descriptionHistory[r.data.id] = r.data.versions }
        case "crew.refused":
            if let r = try? dec.decode(Reply<RefusedData>.self, from: data) { refusal = r.data.why }
        case "workspace.list.result":
            if let r = try? dec.decode(Reply<WorkspaceListData>.self, from: data) {
                workspaceState = WorkspaceState(projects: r.data.projects.map(Self.entry),
                                                workspaces: r.data.workspaces.map(Self.entry))
            }
        case "workspace.project.add.result", "workspace.create.result", "workspace.archive.result", "workspace.updated", "workspace.project.remove.result", "workspace.project.settings.result", "workspace.project.trust.result", "workspace.import.apply.result":
            if head.type == "workspace.import.apply.result" { importPreviews.removeAll() }
            request("workspace.list")
            if head.type == "workspace.create.result", let r = try? dec.decode(Reply<WorkspaceOneData>.self, from: data) { request("workspace.status", ["id": r.data.workspace.id]) }
        case "workspace.board.result":
            if let r = try? dec.decode(Reply<BoardStateData>.self, from: data) { boardPinned = Set(r.data.pinned); boardGroups = r.data.groups }
        case "workspace.bulk.preview":
            if let r = try? dec.decode(Reply<BulkPreviewData>.self, from: data) { bulkResult = nil; bulkPreview = r.data }
        case "workspace.bulk.result":
            if let r = try? dec.decode(Reply<BulkResultData>.self, from: data) { bulkPreview = nil; bulkResult = r.data; request("workspace.list") }
        case "workspace.status.result":
            if let r = try? dec.decode(Reply<WorkspaceStatusData>.self, from: data) { workspaceStatuses[r.data.status.workspaceId] = Self.entry(r.data.status) }
        case "workspace.diff.result":
            if let r = try? dec.decode(Reply<WorkspaceDiffData>.self, from: data) { workspaceDiffs[r.data.id] = DiffLogic.parse(r.data.diff) }
        case "workspace.commit.result":
            if let r = try? dec.decode(Reply<WorkspaceCommitData>.self, from: data) {
                workspaceStatuses[r.data.id] = Self.entry(r.data.status)
                workspaceDiffs[r.data.id] = []
            }
        case "workspace.stage.result":
            if let r = try? dec.decode(Reply<StageData>.self, from: data) { workspaceStatuses[r.data.id] = Self.entry(r.data.status) }
        case "workspace.action.pending":
            if let r = try? dec.decode(Reply<PendingData>.self, from: data) {
                pendingActions.removeAll { ($0.workspaceId == r.data.action.workspaceId && $0.kind == r.data.action.kind) || $0.id == r.data.action.id }
                pendingActions.append(r.data.action)
            }
        case "workspace.action.done":
            if let r = try? dec.decode(Reply<ActionDoneData>.self, from: data) {
                pendingActions.removeAll { $0.id == r.data.actionId }
                actionResults[r.data.workspaceId] = ActionResultEntry(actionId: r.data.actionId, workspaceId: r.data.workspaceId, kind: r.data.kind, ok: r.data.ok, message: r.data.message)
                // The compare page opens only after you said yes, and only if it is a GitHub address.
                if r.data.ok, r.data.kind == "pr.compare", let s = r.data.url, let url = GitFlowLogic.safeURL(s) { NSWorkspace.shared.open(url) }
                request("workspace.status", ["id": r.data.workspaceId])
                if r.data.kind == "checkpoint.restore" { onRewound?(r.data.workspaceId) }
            }
        case "checkpoint.list.result":
            if let r = try? dec.decode(Reply<CheckpointListData>.self, from: data) { checkpoints[r.data.id] = r.data.checkpoints; onCheckpoints?(r.data.id) }
        case "checkpoint.preview.result":
            if let r = try? dec.decode(Reply<CheckpointPreviewData>.self, from: data) { checkpointPreviews[r.data.preview.turnId] = r.data.preview }
        case "workspace.pr.status.result":
            if let r = try? dec.decode(Reply<PrStatusData>.self, from: data) { prStates[r.data.id] = PrStateEntry(gh: r.data.gh, host: r.data.host, pr: r.data.pr, compareUrl: r.data.compareUrl, note: r.data.note) }
        case "workspace.pr.notify.state":
            if let r = try? dec.decode(Reply<PrNotifyData>.self, from: data) { prWatching = Set(r.data.ids) }
        case "workspace.pr.ci.result":
            if let r = try? dec.decode(Reply<CiResultData>.self, from: data) { ciLogs[r.data.id] = CiLogEntry(prNumber: r.data.prNumber, check: r.data.check, text: r.data.text, truncated: r.data.truncated) }
        case "host.state":
            if let r = try? dec.decode(Reply<HostStateData>.self, from: data) { gitHosts = r.data.hosts }
        case "pr.fixchecks.sent":
            if let r = try? dec.decode(Reply<FixSentData>.self, from: data) { fixNotice[r.data.id] = GitFlowLogic.fixSentNotice(checks: r.data.checks, skipped: r.data.skipped); ciLogs[r.data.id] = nil }
        case "pr.threads.result":
            if let r = try? dec.decode(Reply<ThreadsData>.self, from: data) { prThreads[r.data.id] = PrThreadsEntry(prNumber: r.data.prNumber, threads: r.data.threads) }
        case "pr.threads.sent":
            break // the request's own closure shows the answer (the count is in the event for later use)
        case "workspace.pr.ci.sent":
            if let r = try? dec.decode(Reply<CiSentData>.self, from: data) { ciSent[r.data.id] = r.data.check; ciLogs[r.data.id] = nil }
        case "workspace.review.result":
            if let r = try? dec.decode(Reply<ReviewData>.self, from: data) { reviews[r.data.id] = r.data.comments }
        case "workspace.review.sent":
            if let r = try? dec.decode(Reply<ReviewSentData>.self, from: data) { reviewNotice[r.data.id] = TurnDiffLogic.sentNotice(count: r.data.count, queued: r.data.queued ?? false) }
        case "turn.diff.list.result":
            if let r = try? dec.decode(Reply<TurnListData>.self, from: data) { turnDiffs[r.data.id] = r.data.turns }
        case "turn.file.undo.result":
            if let r = try? dec.decode(Reply<TurnUpdatedData>.self, from: data) { turnDiffs[r.data.id] = (turnDiffs[r.data.id] ?? []).map { $0.turnId == r.data.turn.turnId ? r.data.turn : $0 } }
        case "context.breakdown.result":
            if let r = try? dec.decode(Reply<ContextBreakdownData>.self, from: data) { contextBreakdowns[r.data.breakdown.id] = r.data.breakdown }
        case "turn.diff.updated":
            if let r = try? dec.decode(Reply<TurnUpdatedData>.self, from: data) { turnDiffs[r.data.id] = [r.data.turn] + (turnDiffs[r.data.id] ?? []).filter { $0.turnId != r.data.turn.turnId } }
        case "turn.diff.get.result":
            if let r = try? dec.decode(Reply<TurnGetData>.self, from: data) { turnPatches[r.data.turnId] = DiffLogic.parse(r.data.diff) }
        case "workspace.commits.result":
            if let r = try? dec.decode(Reply<CommitsData>.self, from: data) { commitLists[r.data.id] = (r.data.base, r.data.commits) }
        case "workspace.commits.diff.result":
            if let r = try? dec.decode(Reply<CommitDiffData>.self, from: data) { commitPatches[r.data.sha] = DiffLogic.parse(r.data.diff) }
        case "cli.approval":
            // A command-line request (docs/cli.md) with no conversation to sit in: ask here. "Don't allow" is the default button; closing it is a no too.
            if let r = try? dec.decode(Reply<CliApprovalData>.self, from: data) {
                let id = r.data.id, title = r.data.title, detail = r.data.detail
                Task { @MainActor in
                    let alert = NSAlert()
                    alert.messageText = title
                    alert.informativeText = (detail.map { $0 + "\n\n" } ?? "") + "It was started from a terminal or another agent. Nothing happens unless you allow it."
                    alert.addButton(withTitle: "Don't allow")
                    alert.addButton(withTitle: "Allow")
                    NSApp.activate(ignoringOtherApps: true)
                    let allow = alert.runModal() == .alertSecondButtonReturn
                    self.request("cli.answer", ["id": id, "allow": allow])
                }
            }
        case "workspace.import.preview.result":
            if let r = try? dec.decode(Reply<ImportPreviewData>.self, from: data) { importPreviews[r.data.projectId] = r.data.preview }
        case "workspace.branches.result":
            if let r = try? dec.decode(Reply<BranchesData>.self, from: data) { workspaceBranches[r.data.id] = BranchesEntry(current: r.data.current, branches: r.data.branches) }
        case "workspace.log.result":
            if let r = try? dec.decode(Reply<LogData>.self, from: data) { workspaceLog[r.data.id] = LogEntry(upstream: r.data.upstream, commits: r.data.commits) }
        case "workspace.scripts.result":
            if let r = try? dec.decode(Reply<ScriptsData>.self, from: data) { workspaceScripts[r.data.id] = r.data.scripts }
        case "workspace.pull.result":
            if let r = try? dec.decode(Reply<PullData>.self, from: data) { workspaceStatuses[r.data.id] = Self.entry(r.data.status) }
        case "workspace.ports.result":
            if let r = try? dec.decode(Reply<PortsData>.self, from: data), workspacePorts[r.data.id] != r.data.ports { workspacePorts[r.data.id] = r.data.ports }
        case "pr.list.result":
            if let r = try? dec.decode(Reply<PullsData>.self, from: data) {
                pulls = PullsList(items: r.data.items, problem: r.data.problem, note: r.data.note, at: ISO8601DateFormatter().date(from: r.data.at), loaded: true)
            }
            pullsBusy = false
        case "pr.review.open.result":
            if let r = try? dec.decode(Reply<PullOpenedData>.self, from: data) { pullOpened = r.data.workspaceId; request("pr.list", [:]) }
            openingPull = nil
        case "files.list.result", "files.find.result", "files.search.result", "files.read.result", "files.write.result", "files.conflict", "files.refused", "ports.result":
            FilesStore.shared.receive(head.type, data)
        case "workspace.refused":
            openingPull = nil
            pullsBusy = false
            // A request that asked for its own answer (open a PR, Run, ports) says it in its own place, not in the shared notice.
            if inFlight[head.id] == nil, let r = try? dec.decode(Reply<RefusedData>.self, from: data) { workspaceNotice = r.data.why }
        case "sessions.result":
            if let r = try? dec.decode(Reply<LiveSessionsData>.self, from: data) { LiveSessions.shared.reset(r.data.sessions, attention: r.data.attention) }
        case "session.updated":
            if let r = try? dec.decode(Reply<SessionOneData>.self, from: data) { LiveSessions.shared.update(r.data.session, attention: r.data.attention) }
        case "session.removed":
            if let r = try? dec.decode(Reply<SessionGoneData>.self, from: data) { LiveSessions.shared.remove(r.data.id, attention: r.data.attention) }
        case "hooks.status.result":
            if let r = try? dec.decode(Reply<HooksStatusData>.self, from: data) { LiveSessions.shared.hooksState(r.data.agents, shim: r.data.shim) }
        case "hooks.changed":
            if let r = try? dec.decode(Reply<HooksChangedData>.self, from: data) { LiveSessions.shared.hooksState(r.data.agents) }
        case "hooks.preview.result":
            if let r = try? dec.decode(Reply<HookPreviewDTO>.self, from: data) { LiveSessions.shared.previewed(r.data) }
        case "hooks.refused":
            if let r = try? dec.decode(Reply<RefusedData>.self, from: data) { LiveSessions.shared.refused(r.data.why) }
        case "race.list.result":
            if let r = try? dec.decode(Reply<RaceListData>.self, from: data) { races = r.data.races.reversed() }
        case "race.create.result":
            if let r = try? dec.decode(Reply<RaceOneData>.self, from: data) { upsert(race: r.data.race); raceCreated = r.data.race.id; request("workspace.list") }
        case "race.updated", "race.status.result":
            if let r = try? dec.decode(Reply<RaceOneData>.self, from: data) { upsert(race: r.data.race) }
        case "race.pick.result":
            if let r = try? dec.decode(Reply<RacePickData>.self, from: data) { upsert(race: r.data.race); raceKept = r.data.kept; request("workspace.list") }
        case "race.compare.result":
            if let r = try? dec.decode(Reply<RaceCompareData>.self, from: data) { raceCompares[r.data.compare.raceId] = r.data.compare }
        case "race.diff.result":
            if let r = try? dec.decode(Reply<RaceDiffData>.self, from: data) { raceDiffs["\(r.data.id)|\(r.data.workspaceId)|\(r.data.path)"] = DiffLogic.parse(r.data.diff) }
        case "race.refused":
            if let r = try? dec.decode(Reply<RefusedData>.self, from: data) { raceNotice = r.data.why }
        case "task.updated":
            if let r = try? dec.decode(Reply<TaskData>.self, from: data) {
                if let i = tasks.firstIndex(where: { $0.id == r.data.task.id }) { tasks[i] = r.data.task } else { tasks.append(r.data.task) }
            }
        default:
            // Rooms, notes and connectors (CampExtras.swift) decode their own replies.
            onOther?(head.type, data)
        }
        inFlight.removeValue(forKey: head.id)?(line)
    }

    private static func entry(_ p: ProjectDTO) -> ProjectEntry {
        var e = ProjectEntry(id: p.id, name: p.name, path: p.path, defaultBranch: p.defaultBranch, branches: p.branches)
        if let s = p.settings {
            e.settings = ProjectSettingsEntry(icon: s.icon, baseBranch: s.baseBranch, agent: s.agent, branchPrefix: s.branchPrefix,
                                              install: s.scripts.install, setup: s.scripts.setup, run: s.scripts.run, teardown: s.scripts.teardown)
        }
        if let r = p.repo {
            e.repo = RepoConfigEntry(found: r.found, error: r.error, install: r.scripts.install, setup: r.scripts.setup, run: r.scripts.run,
                                     teardown: r.scripts.teardown, ports: r.ports, hash: r.hash, approved: r.approved,
                                     imported: r.source == "imported", sources: r.sources ?? [])
        }
        return e
    }

    private static func entry(_ w: WorkspaceDTO) -> WorkspaceEntry {
        let plain = ISO8601DateFormatter()
        let frac = ISO8601DateFormatter(); frac.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        let date = frac.date(from: w.createdAt) ?? plain.date(from: w.createdAt) ?? Date()
        return WorkspaceEntry(id: w.id, projectId: w.projectId, title: w.title, branch: w.branch, base: w.base, path: w.path, buddy: w.buddy, createdAt: date, archived: w.archived, local: w.local ?? false, parent: w.parent)
    }

    private static func entry(_ s: WorkspaceStatusDTO) -> WorkspaceStatusEntry {
        WorkspaceStatusEntry(branch: s.branch, head: s.head, files: s.files.map { FileChangeEntry(path: $0.path, status: $0.status, additions: $0.additions, deletions: $0.deletions, staged: $0.staged ?? false, unstaged: $0.unstaged ?? true) },
                             additions: s.additions, deletions: s.deletions, ahead: s.ahead, behind: s.behind)
    }

    private func upsert(_ row: EngineRowDTO) {
        if let i = engines.firstIndex(where: { $0.id == row.id }) { engines[i] = row } else { engines.append(row) }
    }

    /// A `.command` file opens in Terminal: the user sees exactly what runs and types into the vendor's own prompt.
    private static func openInTerminal(_ command: String, engine: String) {
        let dir = FileManager.default.homeDirectoryForCurrentUser.appendingPathComponent("Library/Application Support/Belay", isDirectory: true)
        try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true, attributes: [.posixPermissions: 0o700])
        let file = dir.appendingPathComponent("signin-\(engine).command")
        let script = "#!/bin/zsh\nclear\n\(command)\necho\necho \"Belay will notice when you are signed in. You can close this window.\"\n"
        do {
            try script.write(to: file, atomically: true, encoding: .utf8)
            try FileManager.default.setAttributes([.posixPermissions: 0o700], ofItemAtPath: file.path)
            NSWorkspace.shared.open(file)
        } catch {}
    }
}
