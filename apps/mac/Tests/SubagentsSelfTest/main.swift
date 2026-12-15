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


// The detail pane: facts are kept, never invented, and a late line does not erase the report.
var d: [SubagentDTO] = []
d = SubagentsLogic.apply(d, id: "t", name: "reviewer", state: "running", last: nil, facts: SubagentFactsDTO(toolCalls: 0, startedAt: "2026-12-15T10:00:00Z"))
d = SubagentsLogic.apply(d, id: "t", name: "reviewer", state: "running", last: "Read a.ts", facts: SubagentFactsDTO(toolCalls: 2, files: ["src/a.ts"], startedAt: "2026-12-15T10:00:05Z"))
d = SubagentsLogic.apply(d, id: "t", name: "reviewer", state: "done", last: "Done", facts: SubagentFactsDTO(report: "Fixed src/a.ts and docs/b.md.", toolCalls: 3, tokens: 4300, endedAt: "2026-12-15T10:01:20Z"))
d = SubagentsLogic.apply(d, id: "t", name: "reviewer", state: "done", last: "again")
check(d[0].report == "Fixed src/a.ts and docs/b.md." && d[0].files == ["src/a.ts"] && d[0].startedAt == "2026-12-15T10:00:00Z", "detail: facts merge and a late line keeps the report")
check(SubagentsLogic.footer(d[0]) == "3 tool calls · 4.3k tokens · 1m 20s", "detail: the footer says only what was seen")
check(SubagentsLogic.footer(SubagentDTO(id: "x", name: "n", state: "done", last: nil)) == "", "detail: nothing seen, nothing said")
check(SubagentsLogic.footer(SubagentDTO(id: "x", name: "n", state: "done", last: nil, toolCalls: 1)) == "1 tool call", "detail: one call")
check(SubagentsLogic.fileLinks(in: "Fixed src/a.ts and docs/b.md, see README.md:12 and v1.2. Not http://x.com/a.js") == ["src/a.ts", "docs/b.md", "README.md"], "detail: file paths in a report become links")
let ended2 = SubagentsLogic.endTurn(d.map { var r = $0; r.state = "running"; return r }, reason: "end")
check(ended2[0].report != nil && ended2[0].state == "done", "detail: ending a turn keeps the facts")
let sj = #"{"id":"t","name":"n","state":"done","last":null,"report":"r","toolCalls":4,"files":["a"],"tokens":null,"startedAt":"s","endedAt":null}"#
check((try? JSONDecoder().decode(SubagentDTO.self, from: Data(sj.utf8)))?.toolCalls == 4, "decode: a row with facts")
check((try? JSONDecoder().decode(SubagentDTO.self, from: Data(#"{"id":"t","name":"n","state":"done","last":null}"#.utf8)))?.report == nil, "decode: an old row without facts")

print(failed == 0 ? "subagents self-test: PASS" : "subagents self-test: \(failed) FAILED")
exit(failed == 0 ? 0 : 1)
