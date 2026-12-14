import Foundation

// Pure rules for the buddy list marks (pin, unread, hide, duplicate) and the line a failover leaves in the chat (T-21).
// belayd keeps the marks (crew.buddy.mark); this only orders and words them. No UI, so the self-test can run it.

enum RosterAction: Hashable { case pin, unread, duplicate, hide, unhide }

struct RosterMenuItem: Equatable { let action: RosterAction }

enum RosterLogic {
    /// What stays in the list: hidden buddies leave it, in the order they were.
    static func visible<T>(_ items: [T], hidden: (T) -> Bool) -> [T] { items.filter { !hidden($0) } }
    /// The ones set aside, so the list can offer to bring them back.
    static func hiddenOnes<T>(_ items: [T], hidden: (T) -> Bool) -> [T] { items.filter(hidden) }
    /// Pinned buddies first; everyone keeps the order they had within their group.
    static func pinnedFirst<T>(_ items: [T], pinned: (T) -> Bool) -> [T] { items.filter(pinned) + items.filter { !pinned($0) } }

    /// The quiet row under the list, or nil when nothing is hidden.
    static func hiddenLabel(_ n: Int) -> String? { n > 0 ? "\(n) hidden" : nil }
    static func pinTitle(pinned: Bool) -> String { pinned ? "Unpin" : "Pin" }
    static func unreadTitle(unread: Bool) -> String { unread ? "Mark as read" : "Mark as unread" }

    /// The right-click menu. beepo is the front door: it can be pinned or marked, never hidden or copied. A hidden buddy shows only Unhide.
    static func menu(id: String, hidden: Bool) -> [RosterMenuItem] {
        if hidden { return [RosterMenuItem(action: .unhide)] }
        if id == "beepo" { return [RosterMenuItem(action: .pin), RosterMenuItem(action: .unread)] }
        return [.pin, .unread, .duplicate, .hide].map(RosterMenuItem.init)
    }
}

enum FailoverLogic {
    /// The quiet line in the transcript when a backup agent took the message.
    static func marker(_ name: String) -> String {
        let n = name.trimmingCharacters(in: .whitespacesAndNewlines)
        return "continued on " + (n.isEmpty ? "another agent" : String(n.prefix(40)))
    }
}
