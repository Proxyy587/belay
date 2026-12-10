import Foundation

nonisolated(unsafe) var failed = 0
func check(_ ok: Bool, _ what: String) { if ok { print("ok    \(what)") } else { print("FAIL  \(what)"); failed += 1 } }

var list: [SubagentDTO] = []
list = SubagentsLogic.apply(list, id: "a", name: "reviewer", state: "running", last: "review the diff")
list = SubagentsLogic.apply(list, id: "b", name: "builder", state: "running", last: nil)
check(list.count == 2, "two sub-agents are two rows")
list = SubagentsLogic.apply(list, id: "a", name: "reviewer", state: "running", last: "Read src/a.ts")
check(list[0].last == "Read src/a.ts" && list.count == 2, "a later line updates the row in place")
list = SubagentsLogic.apply(list, id: "b", name: "builder", state: "waiting", last: "waiting for your answer")
check(SubagentsLogic.ordered(list).first?.id == "b", "the one that needs you comes first")
check(SubagentsLogic.summary(list) == "1 working, 1 needs you", "the header says who needs you")
list = SubagentsLogic.apply(list, id: "a", name: "reviewer", state: "done", last: "Found two problems.")
list = SubagentsLogic.apply(list, id: "a", name: "reviewer", state: "running", last: "late")
check(list.first { $0.id == "a" }?.state == "done" && list.first { $0.id == "a" }?.last == "Found two problems.", "a late line does not revive a finished one")
let ended = SubagentsLogic.endTurn(list, reason: "cancelled")
check(ended.first { $0.id == "b" }?.state == "stopped" && ended.first { $0.id == "a" }?.state == "done", "a stopped turn stops what still ran")
check(SubagentsLogic.endTurn(list, reason: "end").first { $0.id == "b" }?.state == "done", "a finished turn finishes it")
check(SubagentsLogic.summary(ended) == "2 finished", "all finished reads as finished")
check(SubagentsLogic.summary([]) == "", "no sub-agents: no header text")
check(SubagentsLogic.summary([SubagentDTO(id: "x", name: "n", state: "failed", last: nil), SubagentDTO(id: "y", name: "n", state: "done", last: nil)]) == "2 finished, 1 failed", "failures are counted")
var many: [SubagentDTO] = []
for i in 0..<70 { many = SubagentsLogic.apply(many, id: "s\(i)", name: "n", state: "done", last: nil) }
check(many.count == 60 && many.first?.id == "s10", "the list is capped, oldest first out")
check(SubagentsLogic.switchNote(from: "Claude Code", to: "Codex", turns: 3) == "Now answering with Codex instead of Claude Code: 3 turns carried over as a summary.", "the switch note says what was carried")
check(SubagentsLogic.switchNote(from: nil, to: "Codex", turns: 0) == "Now answering with Codex: nothing to carry yet.", "an empty thread carries nothing")
check(SubagentsLogic.switchNote(from: nil, to: "Codex", turns: 1).contains("1 turn carried"), "one turn is singular")

print(failed == 0 ? "subagents self-test: PASS" : "subagents self-test: \(failed) FAILED")
exit(failed == 0 ? 0 : 1)
