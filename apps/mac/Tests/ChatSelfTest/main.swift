import Foundation

nonisolated(unsafe) var failed = 0
func check(_ ok: Bool, _ what: String) { if ok { print("ok    \(what)") } else { print("FAIL  \(what)"); failed += 1 } }
typealias S = (label: String, status: String)

func steps(_ l: [String], status: String = "done") -> [S] { l.map { ($0, status) } }

check(StepGroupLogic.summary(steps(Array(repeating: "Ran ls", count: 8))) == "Ran 8 commands", "8 commands")
check(StepGroupLogic.summary(steps(["Ran ls", "Ran pwd"])) == "Ran 2 commands", "2 commands")
check(StepGroupLogic.summary(steps(["Read a.ts", "Read b.ts", "Read c.ts"])) == "Read 3 files", "3 reads")
check(StepGroupLogic.summary(steps(["Edited a.ts", "Edited b.ts"])) == "Made 2 edits", "edits")
check(StepGroupLogic.summary(steps(["Ran ls", "Read a.ts", "Edited a.ts"])) == "Ran 3 steps (1 command, 1 file read, 1 edit)", "mixed")
check(StepGroupLogic.summary([("Ran ls", "done"), ("Running cat", "running")]) == "Running cat · 1 done", "running names itself")
check(StepGroupLogic.summary([("Running cat · 3 s", "running")]) == "Running cat", "timing dropped")
check(StepGroupLogic.summary([("Ran a", "done"), ("Ran b", "failed")]).hasSuffix(", 1 failed"), "failures counted")
check(StepGroupLogic.collapses(2) && !StepGroupLogic.collapses(1), "one step stays a row")
check(StepGroupLogic.symbol(steps(["Ran a", "Ran b"])) == "terminal" && StepGroupLogic.symbol(steps(["Ran a", "Read b"])) == "square.stack.3d.up", "glyph")
check(StepGroupLogic.tidy(String(repeating: "x", count: 80)).count == 44, "long label cut")

check(DollarLogic.query("use $rep") == "rep" && DollarLogic.query("cost$5") == nil && DollarLogic.query("$a b") == nil && DollarLogic.query("$") == "", "dollar query")
check(DollarLogic.replacing("use $rep", with: "$report ") == "use $report ", "dollar replace")
let sk = [DollarLogic.Ref(name: "Weekly report", description: "summarise the week"), DollarLogic.Ref(name: "Triage inbox", description: "sort mail by report urgency"), DollarLogic.Ref(name: "report-bugs", description: "x")]
check(DollarLogic.rank("rep", skills: sk).map(\.name) == ["report-bugs", "Weekly report", "Triage inbox"], "prefix, contains, description")
check(DollarLogic.rank("", skills: sk).count == 3, "empty lists all")
check(DollarLogic.insert("Weekly report") == "$weekly-report ", "insert")

check(FuzzyLogic.score("cvw", "apps/mac/ConversationView.swift") != nil, "fuzzy subsequence")
check(FuzzyLogic.score("zzz", "a.swift") == nil, "fuzzy miss")
check(FuzzyLogic.score("conv", "src/Conversation.swift")! < FuzzyLogic.score("conv", "src/a/b/c/other/xconx/vvv.swift") ?? 999, "better match first")

let t = "Here: ![shot](/tmp/a.png) and /tmp/b.jpg, also ~/Pictures/c.PNG and https://x.com/d.png and rel/e.gif and /tmp/a.png"
let found = ImageRefs.find(in: [t], base: "/work", home: "/Users/me")
check(found == ["/tmp/a.png", "/tmp/b.jpg", "/Users/me/Pictures/c.PNG", "/work/rel/e.gif"], "image refs: \(found)")
check(ImageRefs.find(in: ["rel/e.gif"]).isEmpty, "relative with no base is skipped")
check(ImageRefs.find(in: ["notes.txt /tmp/x.swift"]).isEmpty, "non-images skipped")
check(ImageRefs.columns(1) == 1 && ImageRefs.columns(2) == 2 && ImageRefs.columns(3) == 3 && ImageRefs.columns(4) == 2 && ImageRefs.columns(7) == 3, "grid columns")

check(ImageRefs.withoutPictures("Look:\n\n![a](/tmp/a.png) ![b](/tmp/b.png)\n\nDone ![r](https://x.com/r.png)") == "Look:\n\nDone ![r](https://x.com/r.png)", "pictures leave the text: \(ImageRefs.withoutPictures("Look:\n\n![a](/tmp/a.png) ![b](/tmp/b.png)\n\nDone ![r](https://x.com/r.png)"))")
check(ScrollLogic.showJump(distanceFromEnd: 500) && !ScrollLogic.showJump(distanceFromEnd: 100), "jump pill")
check(ScrollLogic.followsEnd(distanceFromEnd: 20) && !ScrollLogic.followsEnd(distanceFromEnd: 400), "follow only at the end")

let ls: [(mine: Bool, text: String)] = [(true, "a"), (false, "b"), (true, "c"), (false, "d")]
check(TurnLogic.turn(of: 1, lines: ls) == 0 && TurnLogic.turn(of: 3, lines: ls) == 1 && TurnLogic.turn(of: 2, lines: ls) == 1, "turn of a line")
check(TurnLogic.turn(of: 0, lines: [(false, "hi")]) == nil, "no turn before your first message")

print(failed == 0 ? "chat self-test: PASS" : "chat self-test: \(failed) FAILED")
exit(failed == 0 ? 0 : 1)
