import Foundation

// The words and rules for the engine-only features that now have a screen: workflows, team packs, skills import, routine budgets and the
// reason a room message went to one buddy. belayd decides everything; this reads what it said and says it plainly. No UI in here, so
// scripts/autotools-selftest.sh can compile it alone.

// MARK: - workflows (T-26)

struct WorkflowStepDefDTO: Decodable, Equatable { let id: String; let type: String; let buddy: String?; let title: String?; let prompt: String? }
struct WorkflowStepResultDTO: Decodable, Equatable { let status: String; let why: String? }
struct WorkflowDefDTO: Decodable, Equatable { let name: String; let steps: [WorkflowStepDefDTO] }
struct WorkflowRunDTO: Decodable, Equatable, Identifiable {
    let id: String
    let name: String
    let source: String
    let status: String
    let cursor: Int
    let def: WorkflowDefDTO
    let steps: [String: WorkflowStepResultDTO]
    let startedAt: String
    let endedAt: String?
    let why: String?
}

enum WorkflowLogic {
    static func statusWord(_ s: String) -> String {
        switch s {
        case "running": "Running"
        case "waiting": "Waiting for you"
        case "done": "Done"
        case "failed": "Failed"
        case "cancelled": "Stopped"
        case "pending": "Not yet"
        case "skipped": "Skipped"
        default: s.capitalized
        }
    }

    /// Running or waiting: the run can still be stopped.
    static func isLive(_ r: WorkflowRunDTO) -> Bool { r.status == "running" || r.status == "waiting" }

    /// "2 of 4 steps" (steps that ended one way or another), or "Not started" before the first.
    static func progress(_ r: WorkflowRunDTO) -> String {
        let total = r.def.steps.count
        let ended = r.def.steps.filter { ["done", "failed", "skipped"].contains(r.steps[$0.id]?.status ?? "pending") }.count
        return ended == 0 && r.status == "running" ? "Starting" : "\(ended) of \(total) step\(total == 1 ? "" : "s")"
    }

    /// One calm line under a run's name.
    static func line(_ r: WorkflowRunDTO) -> String {
        var parts = [statusWord(r.status), progress(r)]
        if r.status == "waiting", let s = r.def.steps.first(where: { r.steps[$0.id]?.status == "waiting" }), s.type == "approval" {
            parts = ["Waiting for you", s.title ?? "A question is open"]
        }
        if let why = r.why, r.status == "failed" || r.status == "cancelled" { parts.append(why) }
        return parts.joined(separator: " · ")
    }

    struct StepRow: Equatable, Identifiable { let id: String; let title: String; let status: String; let symbol: String }

    static func stepRows(_ r: WorkflowRunDTO) -> [StepRow] {
        r.def.steps.map { s in
            let st = r.steps[s.id]?.status ?? "pending"
            let title: String
            switch s.type {
            case "approval": title = s.title ?? "Ask you"
            case "buddy": title = "\(s.buddy ?? "A buddy"): \(s.prompt.map { String($0.prefix(60)) } ?? "a task")"
            case "condition": title = "Check an earlier step"
            case "parallel": title = "Several buddies at once"
            default: title = s.id
            }
            let symbol: String
            switch st { case "done": symbol = "checkmark.circle"; case "failed": symbol = "xmark.circle"; case "running": symbol = "circle.dotted"
            case "waiting": symbol = "hand.raised"; case "skipped": symbol = "arrow.turn.down.right"; default: symbol = "circle" }
            return StepRow(id: s.id, title: title, status: st, symbol: symbol)
        }
    }

    /// Live runs first, then newest first; at most `limit`.
    static func ordered(_ runs: [WorkflowRunDTO], limit: Int = 20) -> [WorkflowRunDTO] {
        let sorted = runs.sorted { a, b in
            if isLive(a) != isLive(b) { return isLive(a) }
            return a.startedAt > b.startedAt
        }
        return Array(sorted.prefix(limit))
    }

    /// Which way a chosen file is read. Markdown has a small format of its own; anything else is tried as JSON.
    static func format(forFile name: String) -> String { name.lowercased().hasSuffix(".md") || name.lowercased().hasSuffix(".markdown") ? "markdown" : "json" }

    static let emptyTitle = "No workflows yet"
    static let emptyDetail = "A workflow is a short list of steps: a buddy does a job, you approve something, a check decides what comes next. Choose a file to run one. Every step asks first, and a question you don't answer is a no."
}

// MARK: - team packs (T-23)

struct TeamPreviewBuddyDTO: Decodable, Equatable, Identifiable {
    var id: String { willBeNamed }
    let name: String; let willBeNamed: String; let sprite: String; let job: String; let provider: String?; let routines: [String]; let about: Bool
}
struct TeamPreviewDTO: Decodable, Equatable {
    let hash: String; let name: String; let description: String
    let buddies: [TeamPreviewBuddyDTO]; let warnings: [String]; let diff: [String]
}

enum PackLogic {
    /// "Adds 3 buddies and 2 routines." from a preview.
    static func summary(_ p: TeamPreviewDTO) -> String {
        let r = p.buddies.reduce(0) { $0 + $1.routines.count }
        return "Adds \(plural(p.buddies.count, "buddy", "buddies"))" + (r > 0 ? " and \(plural(r, "routine", "routines"))" : "") + "."
    }

    /// What happened after install or export.
    static func done(kind: String, buddies: Int, routines: Int, notes: Int, skipped: [String]) -> String {
        var s: String
        if kind == "export" { s = "Saved \(plural(buddies, "buddy", "buddies")) and \(plural(routines, "routine", "routines")). Keys, logins and paths were left out." }
        else { s = "Added \(plural(buddies, "buddy", "buddies")), \(plural(routines, "routine", "routines")) and \(plural(notes, "suggested note", "suggested notes")). Routines start paused." }
        if !skipped.isEmpty { s += " Skipped \(skipped.count)." }
        return s
    }

    static func plural(_ n: Int, _ one: String, _ many: String) -> String { "\(n) \(n == 1 ? one : many)" }

    /// A file name for an export: the team name made safe, with the extension the engine writes.
    static func fileName(team: String) -> String {
        let slug = team.lowercased().map { $0.isLetter || $0.isNumber ? String($0) : "-" }.joined().split(separator: "-").joined(separator: "-")
        return (slug.isEmpty ? "team" : String(slug.prefix(40))) + ".md"
    }
}

// MARK: - skills import (T-35)

enum SkillsImportLogic {
    /// A folder path or a git address the person typed or chose. Trimmed; nothing else is accepted, so a stray paste doesn't become a request.
    static func source(_ typed: String) -> String? {
        let t = typed.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !t.isEmpty, !t.contains("\n"), t.count <= 1000 else { return nil }
        return t
    }

    /// What to say after one skill was written out as a SKILL.md folder.
    static func exported(path: String) -> String {
        let t = path.trimmingCharacters(in: .whitespacesAndNewlines)
        return t.isEmpty ? "Exported." : "Exported as a SKILL.md folder at \(t). It holds the skill's text only, never which buddies use it."
    }

    static func done(added: [String], skipped: [(name: String, why: String)]) -> String {
        if added.isEmpty && skipped.isEmpty { return "No skills found there. A skill is a folder with a SKILL.md file." }
        var s = added.isEmpty ? "Nothing was added." : "Added \(PackLogic.plural(added.count, "skill", "skills")), switched off for every buddy until you turn them on."
        if !skipped.isEmpty { s += " Skipped \(skipped.count): " + skipped.prefix(2).map { "\($0.name) (\($0.why))" }.joined(separator: ", ") + (skipped.count > 2 ? "…" : "") + "." }
        return s
    }
}

// MARK: - routine budgets (T-24)

enum BudgetLogic {
    enum Parsed: Equatable { case clear, value(Double), invalid }

    /// "5", "$5", "5.50" is a daily cap in dollars; empty clears it; anything else is not accepted. At most 100,000.
    static func parseDollars(_ text: String) -> Parsed {
        let t = text.trimmingCharacters(in: .whitespaces).replacingOccurrences(of: "$", with: "")
        if t.isEmpty { return .clear }
        guard let v = Double(t), v > 0, v <= 100_000, v.isFinite else { return .invalid }
        return .value((v * 100).rounded() / 100)
    }

    enum ParsedRuns: Equatable { case clear, value(Int), invalid }
    static func parseRuns(_ text: String) -> ParsedRuns {
        let t = text.trimmingCharacters(in: .whitespaces)
        if t.isEmpty { return .clear }
        guard let v = Int(t), v >= 1, v <= 10_000 else { return .invalid }
        return .value(v)
    }

    static func dollars(_ v: Double?) -> String {
        guard let v else { return "" }
        return v == v.rounded() ? String(Int(v)) : String(format: "%.2f", v)
    }

    /// The sentence under the two fields.
    static func sentence(cap: Double?, runs: Int?) -> String {
        switch (cap, runs) {
        case (nil, nil): "No limit. Add a daily spend cap or a daily run budget to keep a busy routine in check."
        case (let c?, nil): "Pauses itself for the day after about $\(dollars(c)) of spend. Agents that report no dollars (Codex) can't be capped this way."
        case (nil, let r?): "At most \(PackLogic.plural(r, "run", "runs")) a day."
        case (let c?, let r?): "At most \(PackLogic.plural(r, "run", "runs")) a day, and it pauses for the day after about $\(dollars(c)) of spend."
        }
    }
}

// MARK: - the reason a room message went to one buddy (T-24)

enum RouteLogic {
    /// "Picked by keywords: asked about tests". Short, no jargon, and it says who decided.
    static func chip(by: String, reason: String) -> String {
        let who: String
        switch by {
        case "model": who = "Picked by a quick model"
        case "keywords": who = "Picked by keywords"
        case "lead": who = "Sent to the room's lead"
        case "you": who = "You asked for them"
        default: who = "Routed"
        }
        let r = reason.trimmingCharacters(in: .whitespacesAndNewlines)
        return r.isEmpty || by == "you" ? who : "\(who): \(r)"
    }

    /// The chip is only for messages nobody was @mentioned in; a choice you made yourself needs no explaining.
    static func shows(by: String) -> Bool { by != "you" }
}
