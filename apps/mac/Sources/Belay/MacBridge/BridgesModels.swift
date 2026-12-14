import Foundation

// Chat bridges (protocol v1: core/packages/protocol/src/bridges.ts, ADR 0044). belayd decides who may answer and keeps the token;
// the app only shows the state and sends the user's choices. The token goes out once, in `bridges.configure`, and never comes back.

struct BridgeRowDTO: Decodable, Identifiable, Equatable {
    let kind: String; let enabled: Bool; let hasToken: Bool; let allow: [String]; let running: Bool; let botName: String?; let error: String?
    var id: String { kind }
}
struct BridgeLogDTO: Decodable, Identifiable, Equatable {
    let at: Double; let kind: String; let what: String; let note: String
    var id: String { "\(at)-\(kind)-\(note)" }
}
struct BridgesStateDTO: Decodable, Equatable {
    let bridges: [BridgeRowDTO]; let offBuddies: [String]; let log: [BridgeLogDTO]
}

/// Pure helpers, so the words and the checks can be tested without a window.
enum BridgesLogic {
    /// Chat ids as typed ("12345, 67890" or one per line). Digits only (Telegram group ids may start with a minus); at most 10; no duplicates.
    static func parseAllow(_ text: String) -> [String]? {
        let parts = text.split(whereSeparator: { ", \n\t;".contains($0) }).map(String.init)
        var seen = Set<String>(); var out: [String] = []
        for p in parts {
            // Telegram and Discord ids are digits (Telegram groups may start with a minus); a Slack member id is U or W and then letters and digits.
            guard p.range(of: #"^(-?\d{1,20}|[UW][A-Z0-9]{2,20})$"#, options: .regularExpression) != nil else { return nil }
            if seen.insert(p).inserted { out.append(p) }
        }
        return out.count <= 10 ? out : nil
    }

    static func title(_ kind: String) -> String { kind == "telegram" ? "Telegram" : kind == "slack" ? "Slack" : "Discord" }

    /// One calm line for the status row.
    static func status(_ r: BridgeRowDTO) -> String {
        if !r.enabled { return "Off" }
        if !r.hasToken { return "Needs a bot token" }
        if let e = r.error { return e }
        if r.running { return r.botName.map { "Connected as \($0)" } ?? "Connected" }
        return "Connecting"
    }

    static func idHint(_ kind: String) -> String {
        switch kind {
        case "telegram": "Your own chat id (digits). Message your bot once: the refused message below shows the id to add. Only private chats work."
        case "slack": "Your Slack member id (starts with U: open your profile, More, Copy member ID). A card arrives as a direct message and you answer with a number reaction. Needs the scopes chat:write, im:write, im:history, reactions:read and reactions:write. Slack never sends text to an agent."
        default: "Your Discord user id (digits; turn on Developer Mode and copy it). You must share a server with the bot."
        }
    }

    static func logLine(_ l: BridgeLogDTO) -> String {
        let t = title(l.kind)
        switch l.what {
        case "answered": return "\(t): answered \(l.note)"
        case "refused": return "\(t): refused. \(l.note)"
        case "error": return "\(t): \(l.note)"
        default: return "\(t): sent \(l.note)"
        }
    }
}

@MainActor
final class BridgesStore: ObservableObject {
    static let shared = BridgesStore()
    @Published private(set) var state: BridgesStateDTO?
    private var core: CoreLink { CoreLink.shared }
    private struct Env: Decodable { let data: BridgesStateDTO }

    func reload() { core.request("bridges.state.get") }
    func apply(_ data: Data) { if let e = try? JSONDecoder().decode(Env.self, from: data) { state = e.data } }

    func row(_ kind: String) -> BridgeRowDTO? { state?.bridges.first { $0.kind == kind } }

    /// `token` is nil to keep the saved one.
    func configure(kind: String, enabled: Bool, token: String?, allow: [String]) {
        var d: [String: Any] = ["kind": kind, "enabled": enabled, "allow": allow]
        if let token, !token.isEmpty { d["token"] = token }
        core.request("bridges.configure", d)
    }
    func clearToken(_ kind: String) { core.request("bridges.token.clear", ["kind": kind]) }
    func setBuddy(_ buddy: String, off: Bool) { core.request("bridges.buddy.set", ["buddy": buddy, "off": off]) }
    func test(_ kind: String) { core.request("bridges.test", ["kind": kind]) }
}
