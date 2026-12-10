import Foundation

// Checkpoints and rewind (protocol v1, core/packages/protocol/src/checkpoints.ts). Hand-mirrored; swiftdrift.test.ts checks the field names.
// Foundation only, so scripts/checkpoint-selftest.sh compiles it alone. belayd saves, previews and restores; this words what it says.

/// A saved point: the files before one of your messages ("turn"), or just before a rewind ("undo").
struct CheckpointEntryDTO: Decodable, Equatable, Identifiable {
    let turnId: String
    /// turn, undo
    let kind: String
    let label: String
    let at: String
    let commit: String
    var id: String { turnId }
}

struct CheckpointFileDTO: Decodable, Equatable, Identifiable {
    let path: String
    /// added, deleted, modified, typechange (from your side: "added" comes back, "deleted" goes away)
    let change: String
    let binary: Bool
    var id: String { path }
}

struct CheckpointPreviewDTO: Decodable, Equatable {
    let id: String
    let turnId: String
    let label: String
    let files: [CheckpointFileDTO]
    let diff: String
    let truncated: Bool
}

enum CheckpointLogic {
    /// What a rewind does to one file, in plain words.
    static func changeWord(_ change: String) -> String {
        switch change {
        case "added": "comes back"
        case "deleted": "is removed"
        case "typechange": "changes kind"
        default: "changes"
        }
    }

    /// One line over the file list.
    static func summary(_ files: [CheckpointFileDTO]) -> String {
        switch files.count {
        case 0: "Nothing would change."
        case 1: "1 file would change."
        default: "\(files.count) files would change."
        }
    }

    /// The most recent undo point (the list is newest first), for the "Undo" after a rewind.
    static func latestUndo(_ list: [CheckpointEntryDTO]) -> CheckpointEntryDTO? { list.first { $0.kind == "undo" } }

    /// Rewind is offered on a message only when its checkpoint exists and the agent is not working.
    static func canRewind(turnId: String?, in list: [CheckpointEntryDTO], running: Bool) -> Bool {
        guard !running, let turnId else { return false }
        return list.contains { $0.turnId == turnId && $0.kind == "turn" }
    }

    /// Lines you sent in this app have no turn id until belayd says which is which. Lines line up from the end (the newest is surest):
    /// `localCount` is how many of your lines are on screen, `remote` the turn ids belayd keeps, oldest first. Returns local index -> turn id.
    static func align(localCount: Int, remote: [String?]) -> [Int: String] {
        var out: [Int: String] = [:]
        var l = localCount - 1, r = remote.count - 1
        while l >= 0, r >= 0 {
            if let t = remote[r] { out[l] = t }
            l -= 1; r -= 1
        }
        return out
    }

    /// The edited text can be sent when it is not blank.
    static func canSend(_ edited: String) -> Bool { !edited.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty }

    /// What to say after a rewind: belayd's message without its "Undo: ..." hint (the Undo button says it).
    static func resultLine(_ message: String) -> String {
        if let r = message.range(of: " Undo: ") { return calm(String(message[..<r.lowerBound])) }
        return calm(message)
    }

    /// The line under a finished rewind, from belayd's own message, never empty and never long.
    static func calm(_ message: String) -> String {
        let t = message.trimmingCharacters(in: .whitespacesAndNewlines)
        if t.isEmpty { return "Done." }
        return t.count > 240 ? String(t.prefix(239)) + "…" : t
    }
}
