import Foundation

// What belayd says about checks (T-42) and about parallel work (T-47): hand-mirrored from core/packages/protocol/src/checks.ts and
// fanout.ts, and held to them by the drift test (swiftdrift.test.ts). Foundation only, so the self-test can compile it on its own.

struct CheckFailureDTO: Decodable, Identifiable, Equatable {
    let kind: String            // error, test, unhandled
    let title: String
    let message: String
    let file: String?
    let line: Int?
    let col: Int?
    let stack: [String]
    var id: String { "\(kind)|\(file ?? "")|\(line ?? 0)|\(title)" }
}

struct CheckRowDTO: Decodable, Identifiable, Equatable {
    let id: String
    let kind: String            // typecheck, lint, test, build
    let name: String
    let command: String
    let dir: String
    let state: String           // idle, running, pass, fail, blocked
    let startedAt: Double?
    let durationMs: Int?
    let failures: [CheckFailureDTO]
    let more: Int
    let tail: String
    let note: String?
}

struct FanoutItemDTO: Decodable, Identifiable, Equatable {
    let workspaceId: String
    let title: String
    let branch: String
    let file: String?
    let line: Int?
    let state: String           // idle, working, blocked
    let waiting: String?
    let dirty: Int
    let ahead: Int
    let alarms: Int
    let archived: Bool
    var id: String { workspaceId }
}

struct FanoutGroupDTO: Decodable, Identifiable, Equatable {
    let id: String
    let projectId: String
    let createdAt: String
    let engine: String
    let items: [FanoutItemDTO]
    let waiting: Int
}

struct RecipeDTO: Decodable, Identifiable, Equatable {
    let id: String
    let name: String
    let kind: String            // grep, check
    let pattern: String
    let globs: [String]
    let check: String?
    let fix: String
}

struct RecipeFindingDTO: Decodable, Identifiable, Equatable {
    let key: String
    let file: String
    let line: Int
    let text: String
    var decision: String        // pending, accept, dismiss
    var id: String { key }
}

struct ScopeAlarmDTO: Decodable, Identifiable, Equatable {
    let workspaceId: String
    let at: Double
    let access: String          // read, write
    let tool: String
    let path: String
    var id: String { "\(at)|\(path)" }
}

struct MergeCommitDTO: Decodable, Equatable { let sha: String; let subject: String }

struct MergePlanDTO: Decodable, Equatable {
    let workspaceId: String
    let branch: String
    let base: String
    let commits: [MergeCommitDTO]
    let files: Int
    let dirty: Int
    let blocked: String?
}

struct MergeResultDTO: Decodable, Equatable {
    let workspaceId: String
    let outcome: String         // merged, conflict, checks-failed, refused
    let sha: String?
    let message: String
    let checks: [CheckRowDTO]
    let conflicts: [String]
}
