import Foundation

// How much a buddy may do without asking (T-07F). Pure words and picks, so they can be checked without a window.
// The core owns the rules (belayd agents/floor.ts); this file only names the three steps and picks the buttons.

/// The three steps on a buddy's profile. The raw value is the core's own word (`autonomy`).
enum ApprovalLevel: String, CaseIterable, Equatable {
    case ask, edits, full

    /// What the core says (a saved buddy may still carry the old word "routine", read as the narrower Auto edits: never wider).
    static func from(_ raw: String) -> ApprovalLevel {
        if let l = ApprovalLevel(rawValue: raw) { return l }
        return raw == "routine" ? .edits : .ask
    }

    var title: String {
        switch self {
        case .ask: "Ask first"
        case .edits: "Auto edits"
        case .full: "Full access"
        }
    }

    /// One plain sentence under the step.
    var sentence: String {
        switch self {
        case .ask: "Asks before every edit or command."
        case .edits: "Edits its own folder freely. Asks for the rest."
        case .full: "Asks only for the list below."
        }
    }

    /// Shown only on Full access.
    var warning: String? {
        self == .full ? "Runs commands and uses connected apps on its own. Still asks for the list below." : nil
    }
}

/// One button of an approval card, as the agent offered it.
struct ApprovalOption: Equatable { let id: String; let allow: Bool; let label: String }

/// The Allow and Deny of the notch's needs-you bar, taken from the card's own options (the same ones the chat card shows).
enum ApprovalPick {
    /// The plain yes: the first option that allows and is not an "Always" or "for this session" rule; failing that, the first yes.
    static func allow(_ options: [ApprovalOption]) -> ApprovalOption? {
        let yes = options.filter(\.allow)
        return yes.first { !broad($0) } ?? yes.first
    }
    static func deny(_ options: [ApprovalOption]) -> ApprovalOption? { options.first { !$0.allow } }

    private static func broad(_ o: ApprovalOption) -> Bool {
        let t = (o.id + " " + o.label).lowercased()
        return t.contains("always") || t.contains("session") || t.contains("chat")
    }

    /// "Pip: Run sudo ls · +2 more", cut so it fits one line.
    static func line(buddy: String, title: String, more: Int) -> String {
        let tail = more > 0 ? " · +\(more) more" : ""
        let head = "\(buddy): "
        let room = max(10, 88 - head.count - tail.count)
        let t = title.count > room ? String(title.prefix(room - 1)) + "…" : title
        return head + t + tail
    }
}
