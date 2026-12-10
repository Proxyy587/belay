import Foundation

// Wording and checks for the secret and sign-in cards, kept apart from the view so a self-test can run them (scripts/secretcards-selftest.sh).

/// Pure wording and checks for the cards, so a self-test can cover them without a window.
enum SecretCardLogic {
    static func host(of url: String?) -> String { url.flatMap { URL(string: $0)?.host } ?? "the site" }
    /// Save needs a value that is not only spaces.
    static func canSave(_ value: String) -> Bool { !value.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty }
    static func footnote(site: String?, replaces: Bool) -> String {
        var s = "Goes into your Vault, encrypted on this Mac. The agent never sees it."
        if let site { s += " Only for \(site)." }
        if replaces { s += " Replaces the saved item with this name." }
        return s
    }
    static func signInNote(_ host: String) -> String { "You sign in on \(host) yourself. The agent does not see what you type." }
}

/// What a Vault row says under its name.
enum VaultRowText {
    static func detail(site: String, username: String, reference: Bool) -> String {
        var parts: [String] = [site.isEmpty ? "Secret, not tied to a website" : site]
        if !username.isEmpty { parts.append(username) }
        if reference { parts.append("1Password reference") }
        return parts.joined(separator: " · ")
    }
}
