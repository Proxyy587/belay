import Foundation

// Run inspector (N-25): the numbers and words behind the Runs page. Plain Foundation so Tests/RunsSelfTest can run it without the app.
// The core records each agent turn (what you asked, each step with its time, how it ended, the cost line the agent reported); this
// file only measures and compares what the core sent. Nothing here is estimated: a missing cost stays missing.

struct RunStepDTO: Decodable, Equatable, Identifiable {
    let id: String, label: String, status: String, at: Int, ms: Int?, detail: String?
}

struct RunDTO: Decodable, Equatable, Identifiable {
    let id: String, thread: String, engine: String?, model: String?, prompt: String, route: String?
    let startedAt: String, endedAt: String?, outcome: String, message: String?, cost: String?, words: Int, steps: [RunStepDTO]
}

struct RunBar: Equatable { let step: RunStepDTO; let start: Double; let width: Double }
struct RunCompareRow: Equatable { let label: String; let a: String; let b: String; /// -1 a is better, 1 b is better, 0 same or unknown.
    let better: Int }

enum RunsLogic {
    static func date(_ iso: String) -> Date? {
        let a = ISO8601DateFormatter(); a.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        return a.date(from: iso) ?? ISO8601DateFormatter().date(from: iso)
    }

    /// "420 ms", "4.2 s", "1 m 12 s", "2 h 5 m".
    static func duration(_ ms: Int) -> String {
        if ms < 1000 { return "\(ms) ms" }
        if ms < 10_000 { return String(format: "%.1f s", Double(ms) / 1000) }
        let s = Int((Double(ms) / 1000).rounded())
        if s < 60 { return "\(s) s" }
        if s < 3600 { return "\(s / 60) m \(s % 60) s" }
        return "\(s / 3600) h \((s % 3600) / 60) m"
    }

    /// How long the run took, or has taken so far when it is still going.
    static func totalMs(_ r: RunDTO, now: Date = Date()) -> Int? {
        guard let s = date(r.startedAt) else { return nil }
        let e = r.endedAt.flatMap(date) ?? (r.outcome == "running" ? now : nil)
        guard let e else { return nil }
        return max(0, Int(e.timeIntervalSince(s) * 1000))
    }

    static func outcomeText(_ r: RunDTO) -> String {
        switch r.outcome { case "done": "Finished"; case "cancelled": "Stopped"; case "error": "Failed"; default: "Working" }
    }

    static func failedCount(_ r: RunDTO) -> Int { r.steps.filter { $0.status == "failed" }.count }
    static var problem: (RunDTO) -> Bool { { $0.outcome == "error" || failedCount($0) > 0 } }

    static func slowest(_ r: RunDTO) -> RunStepDTO? {
        r.steps.filter { ($0.ms ?? 0) > 0 }.max { ($0.ms ?? 0) < ($1.ms ?? 0) }
    }

    /// "5 steps · 12 s · $0.04": the line under a run in the list.
    static func summary(_ r: RunDTO, now: Date = Date()) -> String {
        var parts = [r.steps.count == 1 ? "1 step" : "\(r.steps.count) steps"]
        if let t = totalMs(r, now: now) { parts.append(duration(t)) }
        if let c = r.cost, !c.isEmpty { parts.append(costShort(c)) }
        return parts.joined(separator: " · ")
    }

    /// A cost line for a list row: a run's own estimate as it is, the CLI's whole-session line cut down to "session $0.0073".
    static func costShort(_ c: String) -> String {
        guard c.hasSuffix("(whole session)") else { return c }
        if let r = c.range(of: #"\$\s*[0-9]+(\.[0-9]+)?"#, options: .regularExpression) { return "session " + c[r].replacingOccurrences(of: " ", with: "") }
        return "session total"
    }

    /// The first word of a step's label, which is the verb or tool it used ("Read", "Run", "Edit").
    static func toolName(_ s: RunStepDTO) -> String {
        let w = s.label.split(separator: " ", maxSplits: 1).first.map(String.init) ?? s.label
        return w.trimmingCharacters(in: .punctuationCharacters)
    }

    /// Which tools were used and how often, most used first.
    static func toolMix(_ r: RunDTO) -> [(name: String, count: Int)] {
        var n: [String: Int] = [:]
        for s in r.steps { n[toolName(s), default: 0] += 1 }
        return n.map { (name: $0.key, count: $0.value) }.sorted { $0.count != $1.count ? $0.count > $1.count : $0.name < $1.name }
    }

    /// Each step as a bar on a shared time axis: where it began and how wide it was, both as 0...1 of the run.
    static func bars(_ r: RunDTO, now: Date = Date()) -> [RunBar] {
        let endOfSteps = r.steps.map { $0.at + ($0.ms ?? 0) }.max() ?? 0
        let total = Double(max(totalMs(r, now: now) ?? 0, endOfSteps, 1))
        return r.steps.map { s in
            let start = min(1, Double(s.at) / total)
            let width = max(0.004, min(1 - start, Double(s.ms ?? max(0, Int(total) - s.at)) / total))
            return RunBar(step: s, start: start, width: width)
        }
    }

    static func filter(_ runs: [RunDTO], query: String, onlyProblems: Bool) -> [RunDTO] {
        let q = query.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        return runs.filter { r in
            (!onlyProblems || problem(r)) && (q.isEmpty || r.prompt.lowercased().contains(q) || r.steps.contains { $0.label.lowercased().contains(q) } || (r.model ?? "").lowercased().contains(q))
        }
    }

    /// Two runs side by side. Lower is better for time, steps and failures; the reply length and the slowest step are just shown.
    static func compare(_ a: RunDTO, _ b: RunDTO) -> [RunCompareRow] {
        func lower(_ x: Int?, _ y: Int?) -> Int { guard let x, let y, x != y else { return 0 }; return x < y ? -1 : 1 }
        let ta = totalMs(a), tb = totalMs(b)
        return [
            RunCompareRow(label: "Time", a: ta.map(duration) ?? "-", b: tb.map(duration) ?? "-", better: lower(ta, tb)),
            RunCompareRow(label: "Steps", a: "\(a.steps.count)", b: "\(b.steps.count)", better: lower(a.steps.count, b.steps.count)),
            RunCompareRow(label: "Failed steps", a: "\(failedCount(a))", b: "\(failedCount(b))", better: lower(failedCount(a), failedCount(b))),
            RunCompareRow(label: "Reply length", a: "\(a.words) characters", b: "\(b.words) characters", better: 0),
            RunCompareRow(label: "Slowest step", a: slowest(a).map { "\($0.label) (\(duration($0.ms ?? 0)))" } ?? "-", b: slowest(b).map { "\($0.label) (\(duration($0.ms ?? 0)))" } ?? "-", better: 0),
            RunCompareRow(label: "Cost", a: a.cost ?? "not reported", b: b.cost ?? "not reported", better: 0),
        ]
    }

    /// One plain sentence on how the second run differs from the first.
    static func verdict(_ a: RunDTO, _ b: RunDTO) -> String {
        var bits: [String] = []
        if let ta = totalMs(a), let tb = totalMs(b), ta != tb {
            let d = abs(ta - tb)
            bits.append(tb < ta ? "was \(duration(d)) faster" : "took \(duration(d)) longer")
        }
        let ds = b.steps.count - a.steps.count
        if ds != 0 { bits.append(ds < 0 ? "used \(-ds) fewer \(-ds == 1 ? "step" : "steps")" : "used \(ds) more \(ds == 1 ? "step" : "steps")") }
        let df = failedCount(b) - failedCount(a)
        if df != 0 { bits.append(df < 0 ? "had \(-df) fewer failures" : "had \(df) more failures") }
        if a.outcome != b.outcome { bits.append("ended \(outcomeText(b).lowercased()) instead of \(outcomeText(a).lowercased())") }
        return bits.isEmpty ? "The second run looks the same on these measures." : "The second run " + bits.joined(separator: ", ") + "."
    }

    struct Digest: Equatable {
        let runs: Int, failed: Int, totalMs: Int
        /// The tool that took the most time across these runs, with its total.
        let topTool: (name: String, ms: Int)?
        static func == (a: Digest, b: Digest) -> Bool { a.runs == b.runs && a.failed == b.failed && a.totalMs == b.totalMs && a.topTool?.name == b.topTool?.name && a.topTool?.ms == b.topTool?.ms }
    }

    /// Where the last `days` days went: how many runs, how many had a problem, how long the agents worked and which tool took the longest.
    static func digest(_ runs: [RunDTO], days: Int = 7, now: Date = Date()) -> Digest? {
        let cutoff = now.addingTimeInterval(-Double(days) * 86_400)
        let recent = runs.filter { r in (date(r.startedAt) ?? .distantPast) >= cutoff && r.outcome != "running" }
        guard !recent.isEmpty else { return nil }
        var perTool: [String: Int] = [:]
        for r in recent { for s in r.steps { perTool[toolName(s), default: 0] += s.ms ?? 0 } }
        let top = perTool.filter { $0.value > 0 }.max { $0.value != $1.value ? $0.value < $1.value : $0.key > $1.key }
        return Digest(runs: recent.count, failed: recent.filter(problem).count, totalMs: recent.reduce(0) { $0 + (totalMs($1, now: now) ?? 0) }, topTool: top.map { (name: $0.key, ms: $0.value) })
    }

    static func digestLine(_ d: Digest) -> String {
        var parts = ["\(d.runs) \(d.runs == 1 ? "run" : "runs") this week", d.failed == 0 ? "none had a problem" : "\(d.failed) had a problem", duration(d.totalMs) + " of work"]
        if let t = d.topTool { parts.append("most time in \(t.name) (\(duration(t.ms)))") }
        return parts.joined(separator: " · ")
    }

    /// The run as text to copy or share: the prompt, then each step with its time.
    static func exportText(_ r: RunDTO, now: Date = Date()) -> String {
        var out = ["# \(r.prompt)", "", "\(outcomeText(r)) · \(summary(r, now: now))" + (r.model.map { " · \($0)" } ?? ""), ""]
        for (i, s) in r.steps.enumerated() {
            out.append("\(i + 1). \(s.label) [\(s.status)] at \(duration(s.at))" + (s.ms.map { ", took \(duration($0))" } ?? ""))
            if let d = s.detail, !d.isEmpty { out.append("   " + d.replacingOccurrences(of: "\n", with: "\n   ")) }
        }
        if let m = r.message, !m.isEmpty { out += ["", "Note: \(m)"] }
        return out.joined(separator: "\n")
    }
}
