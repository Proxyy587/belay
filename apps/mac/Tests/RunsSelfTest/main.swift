import Foundation

nonisolated(unsafe) var failed = 0
func check(_ ok: Bool, _ what: String) { if ok { print("ok    \(what)") } else { print("FAIL  \(what)"); failed += 1 } }

func step(_ id: String, _ label: String, _ status: String = "done", at: Int, ms: Int?) -> RunStepDTO { RunStepDTO(id: id, label: label, status: status, at: at, ms: ms, detail: nil) }
func run(_ id: String, steps: [RunStepDTO], outcome: String = "done", seconds: Int = 10, cost: String? = nil, words: Int = 100) -> RunDTO {
    RunDTO(id: id, thread: "ws-aaaaaa", engine: "claude", model: "sonnet", prompt: "fix login " + id, route: nil, startedAt: "2026-12-07T10:00:00.000Z",
           endedAt: outcome == "running" ? nil : "2026-12-07T10:00:\(String(format: "%02d", seconds)).000Z", outcome: outcome, message: nil, cost: cost, words: words, steps: steps)
}

check(RunsLogic.duration(420) == "420 ms", "ms")
check(RunsLogic.duration(4200) == "4.2 s", "seconds with a decimal")
check(RunsLogic.duration(12_400) == "12 s", "whole seconds past ten")
check(RunsLogic.duration(72_000) == "1 m 12 s", "minutes")
check(RunsLogic.duration(7_500_000) == "2 h 5 m", "hours")

let a = run("a", steps: [step("1", "Read auth.ts", at: 500, ms: 1200), step("2", "Run tests", "failed", at: 2000, ms: 6000), step("3", "Read auth.ts", at: 8000, ms: 300)], seconds: 10, cost: "$0.04")
let b = run("b", steps: [step("1", "Read auth.ts", at: 400, ms: 900), step("2", "Run tests", at: 1500, ms: 2000)], seconds: 5)
check(RunsLogic.totalMs(a) == 10_000, "total from start and end")
check(RunsLogic.summary(a) == "3 steps · 10 s · $0.04", "summary line with cost")
check(RunsLogic.summary(b) == "2 steps · 5.0 s", "summary without cost shows none, never a guess")
check(RunsLogic.slowest(a)?.label == "Run tests", "slowest step")
check(RunsLogic.failedCount(a) == 1 && RunsLogic.problem(a) && !RunsLogic.problem(b), "problem runs have a failed step or an error")
check(RunsLogic.toolMix(a).first?.name == "Read" && RunsLogic.toolMix(a).first?.count == 2, "tool mix counts the first word")

let bars = RunsLogic.bars(a)
check(bars.count == 3 && bars[1].start == 0.2 && abs(bars[1].width - 0.6) < 0.0001, "bars sit on a shared time axis")
check(bars.allSatisfy { $0.start >= 0 && $0.start + $0.width <= 1.0001 }, "bars never leave the track")

let live = run("c", steps: [step("1", "Slow thing", "running", at: 1000, ms: nil)], outcome: "running")
let now = RunsLogic.date("2026-12-07T10:00:04.000Z")!
check(RunsLogic.totalMs(live, now: now) == 4000, "a running run measures to now")
check(RunsLogic.bars(live, now: now)[0].width == 0.75, "an open step runs to the end of the track so far")
check(RunsLogic.outcomeText(live) == "Working" && RunsLogic.outcomeText(a) == "Finished", "outcome words")

let rows = RunsLogic.compare(a, b)
check(rows[0].label == "Time" && rows[0].better == 1, "faster run is marked better")
check(rows[2].better == 1, "fewer failures is better")
check(rows[5].b == "not reported", "missing cost says so")
check(RunsLogic.verdict(a, b) == "The second run was 5.0 s faster, used 1 fewer step, had 1 fewer failures.", "verdict sentence")
check(RunsLogic.verdict(a, a).contains("looks the same"), "same run, same verdict")

check(RunsLogic.filter([a, b], query: "", onlyProblems: true).map(\.id) == ["a"], "problems only")
check(RunsLogic.filter([a, b], query: "RUN TESTS", onlyProblems: false).count == 2, "search matches step labels, any case")
check(RunsLogic.filter([a, b], query: "nothing here", onlyProblems: false).isEmpty, "no match, no rows")

check(RunsLogic.exportText(a).contains("2. Run tests [failed] at 2.0 s, took 6.0 s"), "export lists each step with its time")

let dnow = RunsLogic.date("2026-12-07T12:00:00.000Z")!
let dg = RunsLogic.digest([a, b, live], now: dnow)
check(dg?.runs == 2 && dg?.failed == 1, "digest counts finished runs this week and those with a problem")
check(dg?.topTool?.name == "Run" && dg?.topTool?.ms == 8_000, "digest finds the tool with the most time")
check(RunsLogic.digestLine(dg!) == "2 runs this week · 1 had a problem · 15 s of work · most time in Run (8.0 s)", "digest sentence")
check(RunsLogic.digest([a], now: RunsLogic.date("2026-12-20T00:00:00.000Z")!) == nil, "old runs make no digest")

check(RunsLogic.costShort("Estimated cost: $0.0073 (whole session)") == "session $0.0073", "a whole-session line is cut down for a row")
check(RunsLogic.costShort("$0.0003 (estimated)") == "$0.0003 (estimated)", "a run's own estimate stays")

print(failed == 0 ? "runs self-test: PASS" : "runs self-test: \(failed) FAILED")
exit(failed == 0 ? 0 : 1)
