import Foundation

/// The Connect apps sheet's rules, with no UI in them so the self-test can compile this file alone.
enum ConnectAppsLogic {
    struct Facts { let id: String; let name: String; let blurb: String; let category: String }

    /// The ids to show, in order, for a search and a category chip.
    static func filter(_ apps: [Facts], query: String, category: String) -> [String] {
        let q = query.trimmingCharacters(in: .whitespaces).lowercased()
        return apps.filter { a in
            (category == "All" || a.category == category) && (q.isEmpty || a.name.lowercased().contains(q) || a.blurb.lowercased().contains(q))
        }.map(\.id)
    }

    /// Connectors made through the sheet carry the app's name, so "connected" is a case-insensitive name match.
    static func connected(name: String, connectorNames: [String]) -> Bool { connectorNames.contains { $0.lowercased() == name.lowercased() } }

    /// Every token field needs a visible character before Save is allowed.
    static func ready(keys: [String], values: [String: String]) -> Bool {
        !keys.isEmpty && keys.allSatisfy { !(values[$0] ?? "").trimmingCharacters(in: .whitespacesAndNewlines).isEmpty }
    }
}
