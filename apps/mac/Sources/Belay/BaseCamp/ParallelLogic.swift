import Foundation

// The words and the small decisions behind the Checks tab and the parallel-work sheet (T-42, T-47). Pure, so the self-test can run them.

enum CheckOverall: Equatable { case idle, running, pass, fail }

enum ChecksLogic {
    static func overall(_ rows: [CheckRowDTO]) -> CheckOverall {
        if rows.contains(where: { $0.state == "running" }) { return .running }
        if rows.contains(where: { $0.state == "fail" }) { return .fail }
        if rows.isEmpty || rows.allSatisfy({ $0.state == "idle" || $0.state == "blocked" }) { return .idle }
        return .pass
    }

    /// One calm line over the list.
    static func summary(_ rows: [CheckRowDTO]) -> String {
        switch overall(rows) {
        case .running: return "Running…"
        case .idle: return rows.isEmpty ? "No checks found" : "Not run yet"
        case .pass: return rows.count == 1 ? "Passing" : "All \(rows.count) passing"
        case .fail:
            let bad = rows.filter { $0.state == "fail" }.count
            return "\(bad) of \(rows.count) failing"
        }
    }

    /// "1.2 s", "340 ms", "2 min 5 s".
    static func duration(_ ms: Int) -> String {
        if ms < 1000 { return "\(ms) ms" }
        let s = Double(ms) / 1000
        if s < 60 { return String(format: "%.1f s", s) }
        return "\(Int(s) / 60) min \(Int(s) % 60) s"
    }

    struct Group: Equatable { let title: String; let failures: [CheckFailureDTO] }

    /// Errors thrown between tests come first (they stop whole files from running), then failing tests, then plain errors.
    static func groups(_ failures: [CheckFailureDTO]) -> [Group] {
        let order: [(String, String)] = [("unhandled", "Unhandled error between tests"), ("test", "Failing tests"), ("error", "Errors")]
        return order.compactMap { kind, title in
            let f = failures.filter { $0.kind == kind }
            return f.isEmpty ? nil : Group(title: f.count > 1 ? "\(title) (\(f.count))" : title, failures: f)
        }
    }

    /// "src/a.ts:12", "src/a.ts", or "" when the failure has nothing to open.
    static func place(_ f: CheckFailureDTO) -> String {
        guard let file = f.file else { return "" }
        return f.line.map { "\(file):\($0)" } ?? file
    }

    static func stateWord(_ r: CheckRowDTO) -> String {
        switch r.state {
        case "running": return "Running"
        case "pass": return "Passed"
        case "fail": return r.failures.isEmpty ? "Failed" : "\(r.failures.count + r.more) \(r.failures.count + r.more == 1 ? "failure" : "failures")"
        case "blocked": return "Not run"
        default: return "Not run yet"
        }
    }
}

enum FanoutLogic {
    static let cap = 12

    struct Finding: Equatable { let title: String; let file: String?; let line: Int? }

    /// A pasted list: one finding per line. `path/to/file.ts:12 words` carries its place; blank lines and bullets are dropped.
    static func parseList(_ text: String) -> [Finding] {
        var seen = Set<String>()
        var out: [Finding] = []
        for raw in text.split(whereSeparator: \.isNewline) {
            var line = raw.trimmingCharacters(in: .whitespaces)
            for bullet in ["- ", "* ", "• "] where line.hasPrefix(bullet) { line = String(line.dropFirst(bullet.count)).trimmingCharacters(in: .whitespaces) }
            if let n = line.firstIndex(of: "."), line[line.startIndex..<n].allSatisfy(\.isNumber), !line[line.startIndex..<n].isEmpty { line = String(line[line.index(after: n)...]).trimmingCharacters(in: .whitespaces) }
            guard !line.isEmpty else { continue }
            var f = Finding(title: String(line.prefix(200)), file: nil, line: nil)
            let parts = line.split(separator: " ", maxSplits: 1, omittingEmptySubsequences: true)
            if let head = parts.first, parts.count == 2, !head.contains("://"), head.contains("/") || head.contains("."), let colon = head.lastIndex(of: ":"), let n = Int(head[head.index(after: colon)...]), n > 0 {
                f = Finding(title: String(parts[1].prefix(200)), file: String(head[head.startIndex..<colon]), line: n)
            }
            if seen.insert("\(f.title)|\(f.file ?? "")|\(f.line ?? 0)").inserted { out.append(f) }
        }
        return out
    }

    static func startLabel(_ n: Int) -> String { n == 1 ? "Fix 1 in its own worktree" : "Fix \(min(n, cap)) in parallel" }

    static func overCap(_ n: Int) -> String? { n > cap ? "That is \(n). Belay starts the first \(cap) at a time." : nil }

    static func stateWord(_ i: FanoutItemDTO) -> String {
        if i.archived { return "Removed" }
        switch i.state {
        case "blocked": return "Waiting for you"
        case "working": return "Working"
        default: return i.ahead > 0 ? "Done" : "Idle"
        }
    }

    static func queueLine(_ g: FanoutGroupDTO) -> String {
        let live = g.items.filter { !$0.archived }
        if g.waiting > 0 { return "\(g.waiting) of \(live.count) waiting for you" }
        let working = live.filter { $0.state == "working" }.count
        return working > 0 ? "\(working) of \(live.count) working" : "\(live.count) finished or idle"
    }

    static func alarmLine(_ a: ScopeAlarmDTO) -> String { "\(a.access == "write" ? "Wrote" : "Read") \(a.path)" }

    static func alarmSummary(_ alarms: [ScopeAlarmDTO]) -> String? {
        guard let last = alarms.last else { return nil }
        let more = alarms.count - 1
        return "Reached outside its worktree: \(alarmLine(last))" + (more > 0 ? " and \(more) more" : "")
    }

    static func mergeHeadline(_ p: MergePlanDTO) -> String {
        "\(p.commits.count) \(p.commits.count == 1 ? "commit" : "commits") from \(p.branch) into \(p.base), \(p.files) \(p.files == 1 ? "file" : "files")"
    }
}
