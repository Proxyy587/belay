import Foundation

// Automations as the core reports them (protocol `automations.ts`), hand-mirrored like the other DTOs until codegen exists (ADR 0001).
// The core decides everything (what a schedule means, whether a run may start); these only hold what it said and build what the
// editor sends back.

struct AutoTargetDTO: Decodable, Equatable { let kind: String; let projectId: String?; let workspaceId: String? }
struct AutoAgentDTO: Decodable, Equatable { let engine: String; let model: String?; let mode: String? }
struct AutoScheduleDTO: Decodable, Equatable {
    let kind: String; let minutes: Int?; let time: String?; let days: [Int]?; let at: String?
    var json: [String: Any] {
        switch kind {
        case "every": return ["kind": "every", "minutes": minutes ?? 60]
        case "once": return ["kind": "once", "at": at ?? ""]
        default: return ["kind": "daily", "time": time ?? "09:00", "days": days ?? []]
        }
    }
}
struct AutoFilterDTO: Decodable, Equatable { let path: String; let equals: String?; let contains: String? }
struct AutoTriggerDTO: Decodable, Equatable {
    let kind: String
    let schedule: AutoScheduleDTO?
    let cron: String?
    let catchUp: String?
    let source: String?
    let event: String?
    let filters: [AutoFilterDTO]?
    let path: String?
    let debounceMs: Int?
    let repo: String?
    let on: String?
    let branch: String?
}
struct AutoLimitsDTO: Decodable, Equatable { let maxRunsPerDay: Int; let overlap: String }

struct AutoRunDTO: Decodable, Equatable, Identifiable {
    let id: String
    let automationId: String
    let status: String          // queued | running | needs-you | done | failed | stopped | skipped | missed | interrupted
    let source: String          // manual | schedule | catch-up | webhook | files | git
    let at: String
    let startedAt: String?
    let endedAt: String?
    let workspaceId: String?
    let outcome: String?
    let files: [String]
    let waiting: String?
    let note: String?
    let cause: String?
    let repeats: Int
    enum CodingKeys: String, CodingKey { case id, automationId, status, source, at, startedAt, endedAt, workspaceId, outcome, files, waiting, note, cause, repeats = "repeat" }

    var isActive: Bool { ["queued", "running", "needs-you"].contains(status) }
    var date: Date? { AutoDates.parse(at) }
}

struct AutomationDTO: Decodable, Equatable, Identifiable {
    let id: String
    let name: String
    let prompt: String
    let target: AutoTargetDTO
    let agent: AutoAgentDTO
    let trigger: AutoTriggerDTO
    let enabled: Bool
    let limits: AutoLimitsDTO
    let when: String
    let next: String?
    let active: AutoRunDTO?
    let last: AutoRunDTO?
    let runsToday: Int
    let issue: String?
}

struct AutomationSecretDTO: Decodable, Equatable { let id: String; let secret: String; let socket: String; let path: String; let curl: String; let cli: String }
struct AutoParseDTO: Decodable, Equatable {
    let text: String; let ok: Bool; let schedule: AutoScheduleDTO?; let cron: String?; let words: String?; let next: String?; let why: String?
}

enum AutoDates {
    static func parse(_ s: String?) -> Date? {
        guard let s else { return nil }
        let frac = ISO8601DateFormatter(); frac.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        return frac.date(from: s) ?? ISO8601DateFormatter().date(from: s)
    }
}

/// What the create/edit sheet holds while you type, and the request it becomes. No decisions here: the core refuses what is wrong.
struct AutoDraft: Equatable {
    var id: String?
    var name = ""
    var prompt = ""
    var targetKind = "project"            // project | workspace
    var projectId = ""
    var workspaceId = ""
    var engine = ""
    var model = ""
    /// "manual" (Ask first) or "plan". An automation is never offered a mode that skips questions.
    var mode = "manual"
    var triggerKind = "schedule"          // manual | schedule | webhook | files | git
    var whenText = "weekdays at 8:30"
    var parsed: AutoParseDTO?
    var catchUp = "once"
    var source = "webhook"
    var event = ""
    var filterPath = ""
    var filterValue = ""
    var folder = ""
    var debounceSeconds = 2
    var repo = ""
    var gitOn = "commit"
    var branch = ""
    var maxRunsPerDay = 20
    var overlap = "skip"
    var enabled = true

    init() {}

    init(_ a: AutomationDTO) {
        id = a.id; name = a.name; prompt = a.prompt
        targetKind = a.target.kind; projectId = a.target.projectId ?? ""; workspaceId = a.target.workspaceId ?? ""
        engine = a.agent.engine; model = a.agent.model ?? ""; mode = a.agent.mode == "plan" ? "plan" : "manual"
        triggerKind = a.trigger.kind
        let t = a.trigger
        whenText = t.cron.map { $0 } ?? a.when
        catchUp = t.catchUp ?? "once"
        source = t.source ?? "webhook"; event = t.event ?? ""
        filterPath = t.filters?.first?.path ?? ""; filterValue = t.filters?.first.map { $0.equals ?? $0.contains ?? "" } ?? ""
        folder = t.path ?? ""; debounceSeconds = max(1, (t.debounceMs ?? 2000) / 1000)
        repo = t.repo ?? ""; gitOn = t.on ?? "commit"; branch = t.branch ?? ""
        maxRunsPerDay = a.limits.maxRunsPerDay; overlap = a.limits.overlap; enabled = a.enabled
        if t.kind == "schedule" { parsed = AutoParseDTO(text: whenText, ok: true, schedule: t.schedule, cron: t.cron, words: a.when, next: a.next, why: nil) }
    }

    /// Enough filled in to ask the core (it still checks everything).
    var complete: Bool {
        guard !name.trimmingCharacters(in: .whitespaces).isEmpty, !prompt.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty, !engine.isEmpty else { return false }
        if targetKind == "project" ? projectId.isEmpty : workspaceId.isEmpty { return false }
        switch triggerKind {
        case "schedule": return parsed?.ok == true
        case "files": return !folder.isEmpty
        case "git": return !repo.isEmpty
        default: return true
        }
    }

    var spec: [String: Any] {
        var agent: [String: Any] = ["engine": engine, "mode": mode]
        if !model.isEmpty { agent["model"] = model }
        var trigger: [String: Any] = ["kind": triggerKind]
        switch triggerKind {
        case "schedule":
            trigger["catchUp"] = catchUp
            if let c = parsed?.cron { trigger["cron"] = c } else if let s = parsed?.schedule { trigger["schedule"] = s.json }
        case "webhook":
            trigger["source"] = source
            if !event.trimmingCharacters(in: .whitespaces).isEmpty { trigger["event"] = event.trimmingCharacters(in: .whitespaces) }
            if !filterPath.isEmpty, !filterValue.isEmpty { trigger["filters"] = [["path": filterPath, "equals": filterValue]] }
        case "files": trigger["path"] = folder; trigger["debounceMs"] = max(1, debounceSeconds) * 1000
        case "git":
            trigger["repo"] = repo; trigger["on"] = gitOn
            if gitOn == "commit", !branch.isEmpty { trigger["branch"] = branch }
        default: break
        }
        let target: [String: Any] = targetKind == "project" ? ["kind": "project", "projectId": projectId] : ["kind": "workspace", "workspaceId": workspaceId]
        return ["name": name, "prompt": prompt, "target": target, "agent": agent, "trigger": trigger, "enabled": enabled,
                "limits": ["maxRunsPerDay": maxRunsPerDay, "overlap": overlap]]
    }
}

enum AutoWords {
    static func status(_ s: String) -> String {
        switch s {
        case "needs-you": "Waiting for you"
        case "running": "Running"
        case "queued": "Waiting its turn"
        case "done": "Done"
        case "failed": "Failed"
        case "stopped": "Stopped"
        case "skipped": "Skipped"
        case "missed": "Missed"
        case "interrupted": "Interrupted"
        default: s
        }
    }
    static func source(_ s: String) -> String {
        switch s {
        case "manual": "Run now"
        case "schedule": "On schedule"
        case "catch-up": "Catch-up"
        case "webhook": "Webhook"
        case "files": "Files changed"
        case "git": "Git"
        default: s
        }
    }
}
