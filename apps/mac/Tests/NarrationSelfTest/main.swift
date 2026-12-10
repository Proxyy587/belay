import Foundation

nonisolated(unsafe) var failed = 0
func check(_ ok: Bool, _ what: String) { if ok { print("ok    \(what)") } else { print("FAIL  \(what)"); failed += 1 } }

check(NarrationLogic.plainMode(gitWords: false) && !NarrationLogic.plainMode(gitWords: true), "plain mode is the opposite of the git-words switch")
check(NarrationLogic.lineVisible(plainMode: true, working: true, text: "reading 3 files"), "the line shows while working")
check(!NarrationLogic.lineVisible(plainMode: false, working: true, text: "reading 3 files"), "the line is hidden when plain mode is off")
check(!NarrationLogic.lineVisible(plainMode: true, working: false, text: "reading 3 files"), "the line is hidden once the agent stopped")
check(!NarrationLogic.lineVisible(plainMode: true, working: true, text: nil) && !NarrationLogic.lineVisible(plainMode: true, working: true, text: "  "), "no sentence, no line")
for s in ["planning", "running", "needs-you", "paused"] { check(NarrationLogic.cardVisible(plainMode: true, taskState: s), "the card shows for \(s)") }
for s in ["done", "stopped", "failed", "blocked", "needs-plan-ok"] { check(!NarrationLogic.cardVisible(plainMode: true, taskState: s), "the card is hidden for \(s)") }
check(!NarrationLogic.cardVisible(plainMode: false, taskState: "running"), "the card is hidden when plain mode is off")
check(NarrationLogic.stepsLine(done: 2, total: 5) == "2 of 5 steps done", "steps line")
check(NarrationLogic.stepsLine(done: 0, total: 1) == "0 of 1 step done", "one step is singular")
check(NarrationLogic.stepsLine(done: 0, total: 0) == nil, "no plan, no steps line")
check(NarrationLogic.leftLine(done: 2, total: 5) == "3 left" && NarrationLogic.leftLine(done: 5, total: 5) == "last step done" && NarrationLogic.leftLine(done: 0, total: 0) == nil, "what is left")
check(NarrationLogic.nowLine(narration: "running the tests", step: "Run tests", taskState: "running") == "running the tests", "live narration wins over the step label")
check(NarrationLogic.nowLine(narration: nil, step: "Run tests", taskState: "running") == "Run tests", "the step label is the fallback")
check(NarrationLogic.nowLine(narration: " ", step: nil, taskState: "planning") == "making a plan", "planning has words")
check(NarrationLogic.nowLine(narration: nil, step: nil, taskState: "needs-you") == "waiting for you", "waiting has words")
check(NarrationLogic.fraction(done: 3, total: 4) == 0.75 && NarrationLogic.fraction(done: 9, total: 4) == 1 && NarrationLogic.fraction(done: 1, total: 0) == 0, "the bar never overflows")

print(failed == 0 ? "narration self-test: PASS" : "narration self-test: \(failed) FAILED")
exit(failed == 0 ? 0 : 1)
