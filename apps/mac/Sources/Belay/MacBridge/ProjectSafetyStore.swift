import SwiftUI

/// Project policy (T-40) and one-click worktrees (T-41): what belayd said, and the requests that ask it. belayd decides and enforces;
/// this only holds the answers. The policy file only ever adds refusals (it never allows anything), and only this app writes it.

struct ProjectPolicyDTO: Codable, Equatable {
    var version = 1
    var denyRead: [String] = []
    var allowRead: [String] = []
    var denyCommands: [String] = []
    var protectedBranches: [String] = []
    var allowOutsideWorktree = false
    var json: [String: Any] {
        ["version": 1, "denyRead": denyRead, "allowRead": allowRead, "denyCommands": denyCommands, "protectedBranches": protectedBranches, "allowOutsideWorktree": allowOutsideWorktree]
    }
}
struct InstallPlanDTO: Decodable, Equatable { let manager: String; let command: String; let because: String }
struct EnvPlanDTO: Decodable, Equatable { let example: String?; let hasEnv: Bool }
struct WorktreePlanDTO: Equatable { let install: InstallPlanDTO?; let env: EnvPlanDTO }
struct WorktreeRowDTO: Decodable, Identifiable, Equatable {
    let workspaceId: String, title: String, branch: String, path: String
    let dirty: Int, ahead: Int
    let agent: String
    let running: Bool
    var id: String { workspaceId }
}

@MainActor
final class ProjectSafetyStore: ObservableObject {
    static let shared = ProjectSafetyStore()
    /// The newest thing the project's policy refused (one short line, and a counter so a repeat still shows).
    @Published private(set) var blocked: (n: Int, workspaceId: String, line: String)?
    @Published private(set) var policies: [String: PolicyState] = [:]
    @Published private(set) var suggestion: (projectId: String, policy: ProjectPolicyDTO, notes: [String])?
    @Published private(set) var plans: [String: WorktreePlanDTO] = [:]
    @Published private(set) var rows: [String: [WorktreeRowDTO]] = [:]
    /// The quiet line for a workspace that started under a policy.
    @Published private(set) var activeLine: [String: String] = [:]
    @Published var notice: String?
    /// A dirty worktree the user has been warned about: remove it only after they say so.
    @Published var warning: (workspaceId: String, dirty: Int, message: String)?

    struct PolicyState: Equatable { var found: Bool; var file: String?; var policy: ProjectPolicyDTO?; var error: String?; var line: String? }

    private var core: CoreLink { CoreLink.shared }
    private struct Env<T: Decodable>: Decodable { let data: T }
    private struct PolicyData: Decodable { let projectId: String; let found: Bool; let file: String?; let policy: ProjectPolicyDTO?; let error: String?; let line: String? }
    private struct SuggestData: Decodable { let projectId: String; let policy: ProjectPolicyDTO; let notes: [String] }
    private struct BlockedData: Decodable { let workspaceId: String; let line: String }
    private struct ActiveData: Decodable { let workspaceId: String; let line: String? }
    private struct PlanData: Decodable { let projectId: String; let install: InstallPlanDTO?; let env: EnvPlanDTO }
    private struct ListData: Decodable { let projectId: String; let rows: [WorktreeRowDTO] }
    private struct WarnData: Decodable { let workspaceId: String; let dirty: Int; let message: String }
    private struct RemovedData: Decodable { let workspaceId: String; let branch: String }
    private struct Why: Decodable { let why: String }
    private struct CreatedData: Decodable {
        struct Install: Decodable { let state: String; let command: String; let tail: String }
        struct EnvState: Decodable { let state: String; let note: String }
        let install: Install; let env: EnvState
    }

    // MARK: requests

    func loadPolicy(_ projectId: String) { core.request("policy.get", ["projectId": projectId]) }
    func suggestPolicy(_ projectId: String) { core.request("policy.suggest", ["projectId": projectId]) }
    func savePolicy(_ projectId: String, _ p: ProjectPolicyDTO) { notice = nil; core.request("policy.set", ["projectId": projectId, "policy": p.json]) }
    func loadPlan(_ projectId: String) { core.request("worktree.plan", ["projectId": projectId]) }
    func loadRows(_ projectId: String) { core.request("worktree.list", ["projectId": projectId]) }
    func remove(_ workspaceId: String, force: Bool) {
        if force { warning = nil }
        core.request("worktree.remove", ["workspaceId": workspaceId, "force": force])
    }
    /// The answer to "Install with `bun install`?" is the `runInstall` flag: belayd re-detects the command and runs only that.
    func createWorktree(project: String, title: String, buddy: String, base: String?, runInstall: Bool, env: String, confirmCopyEnv: Bool) {
        var d: [String: Any] = ["projectId": project, "title": title, "buddy": buddy, "runInstall": runInstall, "env": env, "confirmCopyEnv": confirmCopyEnv]
        if let base { d["base"] = base }
        notice = nil
        core.request("worktree.create", d)
    }

    // MARK: answers

    func receive(_ type: String, _ data: Data) {
        let dec = JSONDecoder()
        switch type {
        case "policy.result":
            if let r = try? dec.decode(Env<PolicyData>.self, from: data) {
                policies[r.data.projectId] = PolicyState(found: r.data.found, file: r.data.file, policy: r.data.policy, error: r.data.error, line: r.data.line)
            }
        case "policy.suggested":
            if let r = try? dec.decode(Env<SuggestData>.self, from: data) { suggestion = (r.data.projectId, r.data.policy, r.data.notes) }
        case "policy.blocked":
            if let r = try? dec.decode(Env<BlockedData>.self, from: data) { blocked = ((blocked?.n ?? 0) + 1, r.data.workspaceId, r.data.line) }
        case "policy.active":
            if let r = try? dec.decode(Env<ActiveData>.self, from: data) { activeLine[r.data.workspaceId] = r.data.line }
        case "policy.refused", "worktree.refused":
            if let r = try? dec.decode(Env<Why>.self, from: data) { notice = r.data.why }
        case "worktree.plan.result":
            if let r = try? dec.decode(Env<PlanData>.self, from: data) { plans[r.data.projectId] = WorktreePlanDTO(install: r.data.install, env: r.data.env) }
        case "worktree.list.result":
            if let r = try? dec.decode(Env<ListData>.self, from: data) { rows[r.data.projectId] = r.data.rows }
        case "worktree.remove.warning":
            if let r = try? dec.decode(Env<WarnData>.self, from: data) { warning = (r.data.workspaceId, r.data.dirty, r.data.message) }
        case "worktree.removed":
            if let r = try? dec.decode(Env<RemovedData>.self, from: data) {
                for k in rows.keys { rows[k]?.removeAll { $0.workspaceId == r.data.workspaceId } }
                warning = nil
                notice = "Removed. The branch \(r.data.branch) is kept."
                core.request("workspace.list")
            }
        case "worktree.create.result":
            if let r = try? dec.decode(Env<CreatedData>.self, from: data) { notice = Self.summary(r.data.install.state, r.data.install.command, r.data.install.tail, r.data.env.note) }
        default: break
        }
    }

    /// One calm sentence about what setup did.
    static func summary(_ state: String, _ command: String, _ tail: String, _ envNote: String) -> String? {
        var parts: [String] = []
        switch state {
        case "ran": parts.append("Ran \(command).")
        case "failed": parts.append("\(command) failed: \(tail.split(separator: "\n").last.map(String.init) ?? "see the terminal")")
        case "none": if !tail.isEmpty { parts.append(tail) }
        default: break
        }
        if !envNote.isEmpty { parts.append(envNote) }
        return parts.isEmpty ? nil : parts.joined(separator: " ")
    }
}

/// How the lists in the policy editor become text and back: one entry per line, blanks dropped.
enum PolicyText {
    static func lines(_ s: String) -> [String] { s.split(whereSeparator: \.isNewline).map { $0.trimmingCharacters(in: .whitespaces) }.filter { !$0.isEmpty } }
    static func text(_ l: [String]) -> String { l.joined(separator: "\n") }
}
