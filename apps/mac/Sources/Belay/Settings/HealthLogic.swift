import Foundation

/// The health check's verdicts, with no system calls in them so the self-test can compile this file alone. The page gathers the facts
/// (read only, nothing is changed or sent anywhere) and this decides what each one means in plain words.
enum HealthLogic {
    enum Level: Int, Comparable, Sendable { case ok, note, problem; static func < (a: Level, b: Level) -> Bool { a.rawValue < b.rawValue } }
    struct Item: Equatable, Sendable { let title: String; let level: Level; let detail: String }
    struct Facts: Sendable {
        var engineReady: Bool
        var agentsInstalled: Int
        var agentsSignedIn: Int
        var connectors: Int
        var freeGB: Double
        var micAllowed: Bool?        // nil: not asked yet
        var speechAllowed: Bool?
        var notificationsAllowed: Bool?
    }

    static func check(_ f: Facts) -> [Item] {
        var out: [Item] = []
        out.append(f.engineReady ? Item(title: "Engine", level: .ok, detail: "Running.")
                                 : Item(title: "Engine", level: .problem, detail: "Belay's engine is not running, so chats, tasks and routines cannot start. Quit and reopen Belay."))
        if f.agentsInstalled == 0 { out.append(Item(title: "Agents", level: .problem, detail: "No agent is installed. Install Claude Code or OpenCode, then see Settings, Agents.")) }
        else if f.agentsSignedIn == 0 { out.append(Item(title: "Agents", level: .problem, detail: "\(f.agentsInstalled) installed, none signed in. Sign in under Settings, Agents.")) }
        else { out.append(Item(title: "Agents", level: .ok, detail: "\(f.agentsSignedIn) of \(f.agentsInstalled) signed in.")) }
        out.append(f.connectors == 0 ? Item(title: "Connected apps", level: .note, detail: "None yet. Connect apps lets Crew buddies reach GitHub, Slack and more.")
                                     : Item(title: "Connected apps", level: .ok, detail: "\(f.connectors) connected."))
        if f.freeGB < 1 { out.append(Item(title: "Disk space", level: .problem, detail: String(format: "%.1f GB free. Worktrees and reports need room.", f.freeGB))) }
        else if f.freeGB < 5 { out.append(Item(title: "Disk space", level: .note, detail: String(format: "%.1f GB free. Getting low for worktrees.", f.freeGB))) }
        else { out.append(Item(title: "Disk space", level: .ok, detail: String(format: "%.0f GB free.", f.freeGB))) }
        out.append(permission("Microphone", f.micAllowed, why: "Needed for voice and calls."))
        out.append(permission("Speech recognition", f.speechAllowed, why: "Needed for voice and calls."))
        out.append(permission("Notifications", f.notificationsAllowed, why: "Needed to hear when a Crew buddy finishes."))
        return out
    }

    private static func permission(_ name: String, _ allowed: Bool?, why: String) -> Item {
        switch allowed {
        case true?: Item(title: name, level: .ok, detail: "Allowed.")
        case false?: Item(title: name, level: .note, detail: "Off. \(why) Turn it on in System Settings, Privacy & Security.")
        case nil: Item(title: name, level: .note, detail: "Not asked yet. macOS asks the first time a feature needs it.")
        }
    }

    /// The headline over the list: the worst thing found.
    static func summary(_ items: [Item]) -> String {
        let worst = items.map(\.level).max() ?? .ok
        let p = items.filter { $0.level == .problem }.count, n = items.filter { $0.level == .note }.count
        switch worst {
        case .ok: return "Everything checks out."
        case .note: return n == 1 ? "One thing to look at." : "\(n) things to look at."
        case .problem: return p == 1 ? "One problem needs fixing." : "\(p) problems need fixing."
        }
    }
}
