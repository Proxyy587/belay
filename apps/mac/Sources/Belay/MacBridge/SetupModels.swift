import Foundation

// Provider setup (T-04F): the rows `providers.setup` sends and the answer to `providers.test`, plus the small rules the Settings page and the
// first-run welcome share. Hand-mirrored from `core/packages/protocol/src/engines.ts` like the other DTOs (ADR 0001); `swiftdrift.test.ts`
// fails when a field name drifts. belayd decides what each state means; this file only words it and picks a dot. Foundation only, so the
// self-test (`scripts/setup-selftest.sh`) can compile it alone.

struct ProviderSetupDTO: Decodable, Equatable, Identifiable {
    struct Install: Decodable, Equatable { let command: String; let url: String }
    struct Signin: Decodable, Equatable { let command: String }
    let id: String
    let kind: String            // "cli" | "acp-custom" | "api-key"
    let name: String
    let state: String           // "ready" | "needs-signin" | "not-installed" | "error"
    let version: String?
    let path: String?
    let install: Install?
    let signin: Signin?
    let detail: String?
}

struct ProviderTestDTO: Decodable, Equatable {
    let id: String
    let ok: Bool
    let errorKind: String?
    let message: String
    let model: String?
    let ms: Int
}

enum SetupLogic {
    enum Dot: Equatable { case ready, attention, off, error }

    /// Green, amber, grey, red. A state this app does not know is red, never green.
    static func dot(_ p: ProviderSetupDTO) -> Dot {
        switch p.state {
        case "ready": return .ready
        case "needs-signin": return .attention
        case "not-installed": return .off
        default: return .error
        }
    }

    static func stateWord(_ p: ProviderSetupDTO) -> String {
        switch p.state {
        case "ready": return "Ready"
        case "needs-signin": return "Needs sign-in"
        case "not-installed": return "Not installed"
        case "error": return "Error"
        default: return "Unknown"
        }
    }

    /// The exact command to copy: the install command when it is missing, the sign-in command when it is signed out. Belay never runs either.
    static func command(_ p: ProviderSetupDTO) -> String? {
        let c: String?
        switch p.state {
        case "not-installed": c = p.install?.command
        case "needs-signin", "error": c = p.signin?.command
        default: c = nil
        }
        guard let c = c?.trimmingCharacters(in: .whitespaces), !c.isEmpty, !c.hasPrefix("See ") else { return nil }
        return c
    }

    /// Where to read about installing it, for a missing provider that has no command to copy.
    static func page(_ p: ProviderSetupDTO) -> URL? {
        guard p.state == "not-installed", let u = p.install?.url, u.hasPrefix("https://") else { return nil }
        return URL(string: u)
    }

    /// "2.1.326 (Claude Code)" reads as "2.1.326".
    static func version(_ p: ProviderSetupDTO) -> String? {
        guard let v = p.version, let r = v.range(of: #"\d+\.\d+(\.\d+)?"#, options: .regularExpression) else { return nil }
        return String(v[r])
    }

    /// The line under the row after Test: "Working", or belayd's own plain sentence.
    static func testLine(_ t: ProviderTestDTO) -> String {
        if t.ok { return "Working" }
        let m = t.message.trimmingCharacters(in: .whitespacesAndNewlines)
        return m.isEmpty ? "The check failed." : m
    }

    /// Everything that is on this Mac or set up, whether or not it works yet.
    static func found(_ all: [ProviderSetupDTO]) -> [ProviderSetupDTO] { all.filter { $0.state != "not-installed" } }
    static func readyCount(_ all: [ProviderSetupDTO]) -> Int { all.filter { $0.state == "ready" }.count }
    /// The welcome lets the person continue once one provider is Ready.
    static func canContinue(_ all: [ProviderSetupDTO]) -> Bool { readyCount(all) > 0 }

    /// The agents a buddy can be set to: Ready ones only. The others are listed with `whyNot`.
    static func pickable(_ all: [ProviderSetupDTO]) -> [ProviderSetupDTO] { all.filter { $0.state == "ready" } }
    static func unavailable(_ all: [ProviderSetupDTO]) -> [ProviderSetupDTO] { all.filter { $0.state != "ready" } }
    /// Why a provider cannot be picked, in one short line; nil when it can.
    static func whyNot(_ p: ProviderSetupDTO) -> String? {
        switch p.state {
        case "ready": return nil
        case "needs-signin": return "\(p.name) needs sign-in"
        case "not-installed": return "\(p.name) is not installed"
        default: return "\(p.name) has a problem"
        }
    }
    /// The unavailable providers in one line per reason, so a long list stays short.
    static func unavailableLines(_ all: [ProviderSetupDTO]) -> [String] {
        let out = unavailable(all)
        var lines: [String] = []
        let signin = out.filter { $0.state == "needs-signin" }.map(\.name)
        let missing = out.filter { $0.state == "not-installed" }.map(\.name)
        let broken = out.filter { $0.state != "needs-signin" && $0.state != "not-installed" }.map(\.name)
        if !signin.isEmpty { lines.append("Needs sign-in: " + signin.joined(separator: ", ")) }
        if !missing.isEmpty { lines.append("Not installed: " + missing.joined(separator: ", ")) }
        if !broken.isEmpty { lines.append("Has a problem: " + broken.joined(separator: ", ")) }
        return lines
    }
}
