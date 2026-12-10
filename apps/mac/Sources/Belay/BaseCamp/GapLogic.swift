import Foundation

// Small pure helpers for the screens that show what belayd already does: open a PR or branch, run a project's script, per-day quiet
// hours. Foundation only, so scripts/gap-selftest.sh can check them without a window. belayd still decides everything; these only
// pick which request to send and word what comes back (ADR 0001).

// MARK: open a PR or branch

enum OpenRefLogic {
    enum Kind: Equatable {
        /// A pull request number or GitHub address; belayd works out the rest (`workspace.open.pr`).
        case pr(String)
        /// An existing branch of the chosen project (`workspace.open.branch`).
        case branch(String)
        /// Not worth sending; the words say why.
        case invalid(String)
    }

    static func classify(_ raw: String) -> Kind {
        let t = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        if t.isEmpty { return .invalid("Type a PR number, a PR link or a branch name.") }
        let digits = t.hasPrefix("#") ? String(t.dropFirst()) : t
        if !digits.isEmpty, digits.allSatisfy(\.isASCII), digits.allSatisfy(\.isNumber) { return .pr(digits) }
        if t.lowercased().hasPrefix("http"), t.contains("/pull/") { return .pr(t) }
        if t.contains(where: \.isWhitespace) { return .invalid("A branch name has no spaces.") }
        return .branch(t)
    }

    /// One calm line from whatever belayd said: its first line, no more than 120 characters, ending in a full stop.
    static func calm(_ why: String) -> String {
        let first = why.split(whereSeparator: \.isNewline).first.map(String.init)?.trimmingCharacters(in: .whitespaces) ?? ""
        let s = first.isEmpty ? "That did not open." : first
        if s.count > 120 { return String(s.prefix(119)) + "…" }
        return s.hasSuffix(".") ? s : s + "."
    }
}

enum OpenRefState: Equatable {
    case idle
    case busy
    case opened(String)
    case failed(String)
}

// MARK: run a project's script

enum ScriptRunLogic {
    enum Availability: Equatable {
        case ready
        /// The only run script is the repository's (or an import's) and has not been allowed yet. The approval card comes first.
        case needsApproval(imported: Bool)
        case none
    }

    /// Mirrors what belayd does: a script you wrote replaces the repository's; the repository's runs only once allowed.
    static func run(own: String, repoRun: String, repoApproved: Bool, imported: Bool) -> Availability {
        if !own.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty { return .ready }
        if repoRun.isEmpty { return .none }
        return repoApproved ? .ready : .needsApproval(imported: imported)
    }

    static func hint(_ a: Availability) -> String {
        switch a {
        case .ready: return "Starts in a terminal you can watch."
        case .needsApproval(let imported): return imported ? "Allow the imported scripts first." : "Allow the repository's scripts first."
        case .none: return "This project has no run script."
        }
    }
}

// MARK: quiet hours, per day

enum QuietDayLogic {
    enum Mode: String { case same, off, custom }

    static func mode(_ s: NotifySettingsDTO, day: Int) -> Mode {
        guard let entry = s.quietDays[String(day)] else { return .same }
        return entry == nil ? .off : .custom
    }

    /// Switching to custom starts from the all-days range so the pickers show something sensible.
    static func set(_ mode: Mode, day: Int, in s: inout NotifySettingsDTO) {
        switch mode {
        case .same: s.quietDays[String(day)] = nil
        case .off: s.quietDays[String(day)] = .some(nil)
        case .custom:
            if case .some(.some) = s.quietDays[String(day)] { return }
            s.quietDays[String(day)] = .some(s.quietRange)
        }
    }

    static func range(_ s: NotifySettingsDTO, day: Int) -> QuietRangeDTO {
        if case .some(.some(let r)) = s.quietDays[String(day)] { return r }
        return s.quietRange
    }

    static func setRange(_ r: QuietRangeDTO, day: Int, in s: inout NotifySettingsDTO) { s.quietDays[String(day)] = .some(r) }
}
