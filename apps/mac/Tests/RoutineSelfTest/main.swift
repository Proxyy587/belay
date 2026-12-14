// Self-test for the Routines page words: next run times, the schedule preview states, result icons, run lines and where a run opens (T-08F).
// Run: apps/mac/scripts/routine-selftest.sh
import Foundation

nonisolated(unsafe) var failures = 0
func check(_ ok: Bool, _ what: String) { print(ok ? "ok    \(what)" : "FAIL  \(what)"); if !ok { failures += 1 } }

nonisolated(unsafe) var cal = Calendar(identifier: .gregorian)
cal.timeZone = TimeZone(identifier: "UTC")!
func at(_ d: Int, _ h: Int, _ m: Int = 0, _ s: Int = 0) -> Date { cal.date(from: DateComponents(year: 2026, month: 12, day: d, hour: h, minute: m, second: s))! }
let now = at(14, 10, 0)

// when: Today / Tomorrow / weekday / date
check(RoutineLogic.when(at(14, 15, 20), now: now, calendar: cal, locale: Locale(identifier: "en_US")) == "Today 3:20 PM", "when: today")
check(RoutineLogic.when(at(15, 9, 0), now: now, calendar: cal, locale: Locale(identifier: "en_US")) == "Tomorrow 9:00 AM", "when: tomorrow")
check(RoutineLogic.when(at(17, 9, 0), now: now, calendar: cal, locale: Locale(identifier: "en_US")) == "Thu 9:00 AM", "when: this week by weekday")
check(RoutineLogic.when(at(30, 9, 0), now: now, calendar: cal, locale: Locale(identifier: "en_US")) == "30 Dec 9:00 AM", "when: later by date")

// the schedule field: nothing, then the next 3, or a clear message
check(RoutineLogic.preview(text: "  ", reply: nil) == .empty, "field: empty shows nothing")
check(RoutineLogic.preview(text: "every 2 minutes", reply: nil) == .checking, "field: typed but not answered yet is checking")
let ok = ScheduleReply(text: "every 2 minutes", ok: true, next: ["2026-12-14T10:02:00.000Z", "2026-12-14T10:04:00.000Z", "2026-12-14T10:06:00.000Z"], say: "every 2 min", why: nil)
if case .ok(let next, let say) = RoutineLogic.preview(text: "every 2 minutes", reply: ok) { check(next.count == 3 && say == "every 2 min", "field: shows the next 3 run times") } else { check(false, "field: shows the next 3 run times") }
let bad = ScheduleReply(text: "sometimes", ok: false, next: [], say: nil, why: "I don't understand that. Try \"every 2 minutes\".")
check(RoutineLogic.preview(text: "sometimes", reply: bad) == .unclear("I don't understand that. Try \"every 2 minutes\"."), "field: a clear 'I don't understand that'")
check(RoutineLogic.preview(text: "every 5 minutes", reply: ok) == .checking, "field: an answer for older text is not shown for new text")
check(RoutineLogic.preview(text: "every 2 minutes ", reply: ok) != .checking, "field: trailing space does not matter")
check(RoutineLogic.unclearFallback == "I don't understand that.", "field: fallback words")

// can save
check(RoutineLogic.canSave(buddy: "pip", goal: "tidy", preview: .ok(next: [now], say: "x")), "save: buddy, goal and a good schedule")
check(!RoutineLogic.canSave(buddy: "", goal: "tidy", preview: .ok(next: [now], say: "x")), "save: needs a buddy")
check(!RoutineLogic.canSave(buddy: "pip", goal: "  ", preview: .ok(next: [now], say: "x")), "save: needs a goal")
check(!RoutineLogic.canSave(buddy: "pip", goal: "tidy", preview: .unclear("no")), "save: not with an unclear schedule")
check(!RoutineLogic.canSave(buddy: "pip", goal: "tidy", preview: .checking), "save: not while still checking")

// results: icon and word, never colour alone
for r in RunResult.allCases { check(!r.symbol.isEmpty && !r.label.isEmpty, "result \(r.rawValue): has an icon and a word") }
check(Set(RunResult.allCases.map(\.symbol)).count == RunResult.allCases.count, "results: every result has its own icon")
check(RunResult.from("done") == .done && RunResult.from("waiting") == .waiting && RunResult.from("skipped") == .skipped && RunResult.from("failed") == .failed && RunResult.from("???") == .failed, "results: reads the core's words")
check(RunResult.waiting.label == "Waiting for you" && RunResult.skipped.label == "Skipped", "results: plain labels")

// durations and run lines
check(RoutineLogic.duration(from: at(14, 10, 0), to: at(14, 10, 0, 4)) == "4 s", "duration: seconds")
check(RoutineLogic.duration(from: at(14, 10, 0), to: at(14, 10, 2, 3)) == "2 min 3 s", "duration: minutes")
check(RoutineLogic.duration(from: at(14, 10, 0), to: nil) == nil, "duration: none while running")
check(RoutineLogic.triggerNote("catch-up") == "ran once after the Mac was asleep", "trigger: catch-up says why it was late")
check(RoutineLogic.triggerNote("manual") == "Run now" && RoutineLogic.triggerNote("schedule") == nil, "trigger: manual noted, scheduled not")
check(RoutineLogic.detail(result: .skipped, why: "Skipped: the last run was still going.", message: nil) == "Skipped: the last run was still going.", "detail: a skip says why")
check(RoutineLogic.detail(result: .done, why: nil, message: "Wrote the time.") == "Wrote the time.", "detail: a finished run shows the buddy's last words")
check(RoutineLogic.detail(result: .failed, why: "Sign in to Claude Code", message: nil) == "Sign in to Claude Code", "detail: a failure says why")
check(RoutineLogic.detail(result: .waiting, why: "Run sudo ls", message: nil) == "Waiting on: Run sudo ls", "detail: a waiting run names the card")
check(RoutineLogic.detail(result: .done, why: nil, message: nil) == "Finished with nothing to say.", "detail: never blank")

// opening a run opens its chat at that point
check(RoutineLogic.focusIndex(lineStart: 10, lineCount: 14) == 10, "open: the line where the run starts")
check(RoutineLogic.focusIndex(lineStart: 10, lineCount: 10) == nil, "open: if the chat is shorter, go to the end instead")
check(RoutineLogic.focusIndex(lineStart: 0, lineCount: 3) == 0, "open: the first line")

// the two switches in words
check(RoutineLogic.modeSentence("continue").contains("remembers") && RoutineLogic.modeSentence("fresh").contains("new chat"), "mode: continue chat / start fresh sentences")
check(RoutineLogic.overlapSentence("skip").contains("skips") && RoutineLogic.overlapSentence("queue").contains("waits"), "overlap: skip / queue sentences")

if failures > 0 { print("\n\(failures) FAILED"); exit(1) }
print("\nALL PASSED")
