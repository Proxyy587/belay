import Foundation
nonisolated(unsafe) var failed = 0
func check(_ ok: Bool, _ what: String) { if ok { print("ok   \(what)") } else { print("FAIL \(what)"); failed += 1 } }

// open a PR or branch
check(OpenRefLogic.classify("42") == .pr("42"), "a number is a PR")
check(OpenRefLogic.classify(" #42 ") == .pr("42"), "#42 is a PR")
check(OpenRefLogic.classify("https://github.com/acme/belay/pull/7") == .pr("https://github.com/acme/belay/pull/7"), "a PR link is a PR")
check(OpenRefLogic.classify("feat/base-camp") == .branch("feat/base-camp"), "a name is a branch")
check(OpenRefLogic.classify("2024-fix") == .branch("2024-fix"), "digits with letters are a branch")
check(OpenRefLogic.classify("") == .invalid("Type a PR number, a PR link or a branch name."), "empty is invalid")
check(OpenRefLogic.classify("two words") == .invalid("A branch name has no spaces."), "spaces are invalid")
check(OpenRefLogic.calm("no such branch: nope\nstack trace here") == "no such branch: nope.", "calm keeps the first line only")
check(OpenRefLogic.calm("").hasSuffix("."), "calm never says nothing")
check(OpenRefLogic.calm(String(repeating: "x", count: 300)).count == 120, "calm is cut to one line")

// run script gating
check(ScriptRunLogic.run(own: "bun dev", repoRun: "", repoApproved: false, imported: false) == .ready, "your own script runs")
check(ScriptRunLogic.run(own: "bun dev", repoRun: "make", repoApproved: false, imported: false) == .ready, "your script replaces an unallowed one")
check(ScriptRunLogic.run(own: "", repoRun: "make", repoApproved: false, imported: true) == .needsApproval(imported: true), "an imported script needs the card first")
check(ScriptRunLogic.run(own: "", repoRun: "make", repoApproved: false, imported: false) == .needsApproval(imported: false), "a repository script needs the card first")
check(ScriptRunLogic.run(own: "", repoRun: "make", repoApproved: true, imported: false) == .ready, "an allowed repository script runs")
check(ScriptRunLogic.run(own: "  ", repoRun: "", repoApproved: true, imported: false) == .none, "no script, no Run")

// per-day quiet hours
var s = NotifySettingsDTO.initial
check(QuietDayLogic.mode(s, day: 1) == .same, "days start on the same hours")
QuietDayLogic.set(.off, day: 1, in: &s)
check(QuietDayLogic.mode(s, day: 1) == .off, "a day can be off")
QuietDayLogic.set(.custom, day: 6, in: &s)
check(QuietDayLogic.mode(s, day: 6) == .custom && QuietDayLogic.range(s, day: 6) == s.quietRange, "custom starts from the all-days range")
QuietDayLogic.setRange(QuietRangeDTO(start: "23:30", end: "09:00"), day: 6, in: &s)
check(QuietDayLogic.range(s, day: 6).start == "23:30", "a custom range keeps its own start")
QuietDayLogic.set(.custom, day: 6, in: &s)
check(QuietDayLogic.range(s, day: 6).end == "09:00", "choosing custom again keeps the range")
let json = s.json
let days = (json["quiet"] as? [String: Any])?["days"] as? [String: Any]
check(days?["1"] is NSNull, "an off day is sent as null")
check((days?["6"] as? [String: Any])?["start"] as? String == "23:30", "a custom day is sent as its range")
QuietDayLogic.set(.same, day: 6, in: &s)
check(QuietDayLogic.mode(s, day: 6) == .same && s.quietDays["6"] == nil, "same removes the day")
// activity tab: ports count as something to show, and a refused look hides stale ports
check(!ActivityLogic.isEmpty(helpers: 0, rules: 0, terminals: 0, hasBrowser: false, lines: 0, ports: 1, portCards: 0), "a running port is not 'nothing yet'")
check(!ActivityLogic.isEmpty(helpers: 0, rules: 0, terminals: 0, hasBrowser: false, lines: 0, ports: 0, portCards: 1), "a stop-port card is not 'nothing yet'")
check(ActivityLogic.isEmpty(helpers: 0, rules: 0, terminals: 0, hasBrowser: false, lines: 0, ports: 0, portCards: 0), "all empty is nothing yet")
check(ActivityLogic.shownPorts([8080, 3000], problem: "x").isEmpty, "stale ports are hidden after a refused look")
check(ActivityLogic.shownPorts([8080, 3000], problem: nil) == [8080, 3000], "ports show when there is no problem")
// editor: typing while a save is in flight stays unsaved
var doc = OpenDoc(path: "a.txt")
doc.text = "one"; doc.base = "one"; doc.loading = false
doc.text = "one two"
let sentText = doc.beginSave()
check(sentText == "one two" && doc.saving, "beginSave returns what is sent")
doc.text = "one two three"
doc.saved(mtimeMs: 5)
check(doc.base == "one two" && doc.dirty, "text typed during the save is still unsaved")
check(doc.mtimeMs == 5 && !doc.saving && !doc.conflict, "a save result clears saving and conflict")
var quiet = OpenDoc(path: "b.txt"); quiet.text = "x"; quiet.base = "x"; quiet.text = "xy"
_ = quiet.beginSave(); quiet.saved(mtimeMs: 1)
check(!quiet.dirty, "an untouched save leaves the document clean")

// one notification path: belayd's policy decides, the old per-toggle switches only narrow it
check(NoticeGate.allowed(kind: "finished", finish: false, ask: true) == false, "finish switch off hides finished notices")
check(NoticeGate.allowed(kind: "finished", finish: true, ask: false), "ask switch does not hide finished notices")
check(NoticeGate.allowed(kind: "approval", finish: true, ask: false) == false, "ask switch off hides approvals")
check(NoticeGate.allowed(kind: "question", finish: true, ask: false) == false, "ask switch off hides questions")
check(NoticeGate.allowed(kind: "failed", finish: false, ask: false), "a failure always shows")
exit(failed == 0 ? 0 : 1)
