import Foundation

// The New buddy sheet and the buddy profile share one form (T-05F). This file is the rules, with no views, so `scripts/buddyform-selftest.sh`
// can check them alone: which agents can be picked and why not, the model list, the approval-level words, the smallest save, and what
// is wrong with a form before it is sent. belayd still decides everything that matters (it checks every field again); this only stops a
// mistake early and says it in plain words.

/// What the form holds. `provider` and `model` are the agent's own ids; empty means "the app's choice" and "the agent's default".
struct BuddyDraft: Equatable {
    var name: String
    var role: String            // the one-line `job`
    var description: String     // the job description in full
    var provider: String
    var model: String
    var folder: String
    var level: String           // "ask" | "edits" | "routine"
}

enum BuddyForm {
    // MARK: agents

    struct ProviderChoice: Equatable, Identifiable {
        let id: String
        let name: String
        let ready: Bool
        /// Why it cannot be picked. nil when it can.
        let reason: String?
    }

    static func providerChoices(_ setup: [ProviderSetupDTO]) -> [ProviderChoice] {
        setup.map { p in ProviderChoice(id: p.id, name: p.name, ready: p.state == "ready", reason: reason(p)) }
    }

    static func reason(_ p: ProviderSetupDTO) -> String? {
        switch p.state {
        case "ready": return nil
        case "not-installed": return "Not installed"
        case "needs-signin": return "Not signed in"
        default: return "Belay couldn't check it"
        }
    }

    /// "" is the app's own choice and is always allowed. Anything else must be a Ready provider.
    static func canPick(_ id: String, in setup: [ProviderSetupDTO]) -> Bool {
        id.isEmpty || setup.contains { $0.id == id && $0.state == "ready" }
    }

    // MARK: models

    /// The agent's default first, then the models it listed. `keeping` is a model already saved that the agent no longer lists: it stays so a save does not drop it.
    static func modelOptions(_ known: [(id: String, name: String)], keeping: String = "") -> [(value: String, title: String)] {
        var out: [(value: String, title: String)] = [("", "Agent's default")] + known.map { ($0.id, $0.name) }
        if !keeping.isEmpty && !known.contains(where: { $0.id == keeping }) { out.append((keeping, keeping)) }
        return out
    }
    /// An agent that lists no models (your own ACP agent, a server that did not answer) gets a text box instead of a menu.
    static func needsTypedModel(known: [(id: String, name: String)]) -> Bool { known.isEmpty }

    // MARK: approval level

    enum Level: String, CaseIterable, Equatable {
        case ask, edits, routine
        var title: String {
            switch self {
            case .ask: return "Ask me every time"
            case .edits: return "Edit files without asking"
            case .routine: return "Edit and run routine commands"
            }
        }
        var detail: String {
            switch self {
            case .ask: return "Every edit and command waits for your yes."
            case .edits: return "Edits inside its folder go through without a card. Commands still ask."
            case .routine: return "Edits and routine commands inside its folder go through without a card."
            }
        }
    }
    static let floorNote = "Anything outside its folder, secrets, and anything sent out always ask, at every level."
    /// An unknown level reads as the careful one.
    static func level(_ raw: String) -> Level { Level(rawValue: raw) ?? .ask }

    // MARK: sending

    /// What `crew.buddy.create` is given. Empty fields are left out; the default level is not sent (the core's default is the careful one).
    static func createSpec(_ d: BuddyDraft, sprite: String) -> [String: Any] {
        var s: [String: Any] = ["name": d.name.trimmingCharacters(in: .whitespacesAndNewlines), "sprite": sprite, "job": d.role.trimmingCharacters(in: .whitespacesAndNewlines), "tiers": ["observe"]]
        let desc = d.description.trimmingCharacters(in: .whitespacesAndNewlines)
        if !desc.isEmpty { s["description"] = desc }
        for (key, v) in [("provider", d.provider), ("model", d.model), ("folder", d.folder)] {
            let t = v.trimmingCharacters(in: .whitespacesAndNewlines)
            if !t.isEmpty { s[key] = t }
        }
        if level(d.level) != .ask { s["autonomy"] = level(d.level).rawValue }
        return s
    }

    /// A buddy made from a role is made by the core (it also brings the role's notes and skills); what the sheet chose is applied to it afterwards:
    /// the agent, model and level, and any edit made to the role's name, line or description (`role` is what the core filled in).
    static func followUp(_ d: BuddyDraft, role: BuddyDraft? = nil) -> (patch: [String: String], level: String?) {
        var base = role ?? d
        base.provider = ""; base.model = ""; base.folder = ""; base.level = "ask"
        if role == nil { base.name = d.name; base.role = d.role; base.description = d.description }
        return (d.patch(from: base), level(d.level) == .ask ? nil : level(d.level).rawValue)
    }
}

extension BuddyDraft {
    /// Only what changed, ready for `crew.buddy.update`. Clearing a field sends an empty string. The level has its own request (`crew.buddy.autonomy`).
    func patch(from o: BuddyDraft) -> [String: String] {
        var p: [String: String] = [:]
        func add(_ key: String, _ now: String, _ was: String) { let a = now.trimmingCharacters(in: .whitespacesAndNewlines), b = was.trimmingCharacters(in: .whitespacesAndNewlines); if a != b { p[key] = a } }
        add("name", name, o.name); add("job", role, o.role); add("description", description, o.description)
        add("provider", provider, o.provider); add("model", model, o.model); add("folder", folder, o.folder)
        // Another agent does not know the old agent's model ids, so a model that was not touched goes with the agent that listed it.
        if provider != o.provider && model == o.model && !o.model.isEmpty { p["model"] = "" }
        return p
    }
    func levelChanged(from o: BuddyDraft) -> Bool { BuddyForm.level(level) != BuddyForm.level(o.level) }
    func dirty(from o: BuddyDraft) -> Bool { !patch(from: o).isEmpty || levelChanged(from: o) }

    /// What is wrong with the form, in plain words, or nil. `original`: the saved buddy, so one already on an agent that has since gone
    /// not-Ready can still save its other changes.
    func problem(setup: [ProviderSetupDTO], original: BuddyDraft? = nil) -> String? {
        let n = name.trimmingCharacters(in: .whitespacesAndNewlines)
        if n.isEmpty { return "Give it a name." }
        if n.count > 24 { return "A name is at most 24 characters." }
        if role.trimmingCharacters(in: .whitespacesAndNewlines).count > 80 { return "The one-line role is at most 80 characters." }
        if description.count > 4000 { return "The job description is at most 4000 characters." }
        let f = folder.trimmingCharacters(in: .whitespacesAndNewlines)
        if !f.isEmpty && !(f.hasPrefix("/") || f.hasPrefix("~")) { return "A folder must be a full path, like /Users/you/project." }
        if !provider.isEmpty, provider != original?.provider, let p = setup.first(where: { $0.id == provider }), p.state != "ready" {
            switch p.state {
            case "not-installed": return "\(p.name) is not installed. Pick an agent that is Ready."
            case "needs-signin": return "\(p.name) is not signed in. Pick an agent that is Ready."
            default: return "Belay couldn't check \(p.name). Pick an agent that is Ready."
            }
        }
        if !provider.isEmpty, provider != original?.provider, !setup.contains(where: { $0.id == provider }) { return "Belay doesn't know that agent. Pick one that is Ready." }
        return nil
    }
}
