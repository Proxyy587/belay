// Self-test for the new-workspace box rules: suggestions, default project, hints (UI-D).
// Run: apps/mac/scripts/newtask-selftest.sh
import Foundation

nonisolated(unsafe) var failures = 0
func check(_ ok: Bool, _ what: String) { print(ok ? "ok    \(what)" : "FAIL  \(what)"); if !ok { failures += 1 } }

check(NewTaskLogic.suggestions.count == 3, "three suggestion chips")
check(NewTaskLogic.suggestions.first?.text == "Add tests where missing", "first suggestion")
check(Set(NewTaskLogic.suggestions.map(\.id)).count == 3, "suggestion ids are unique")
check(NewTaskLogic.showsSuggestions(prompt: "  \n", racing: false), "suggestions show for a blank box")
check(!NewTaskLogic.showsSuggestions(prompt: "fix it", racing: false), "suggestions hide once you type")
check(!NewTaskLogic.showsSuggestions(prompt: "", racing: true), "suggestions hide in a race")
check(NewTaskLogic.project(last: "b", among: ["a", "b"]) == "b", "project: last used wins")
check(NewTaskLogic.project(last: "gone", among: ["a", "b"]) == "a", "project: a removed project falls back to the first")
check(NewTaskLogic.project(last: nil, among: []) == nil, "project: none")
check(NewTaskLogic.hint(canSend: true, racing: false, hasProject: true) == "Return starts it", "hint: ready")
check(NewTaskLogic.hint(canSend: false, racing: false, hasProject: true) == "Type a sentence to start", "hint: empty")
check(NewTaskLogic.hint(canSend: false, racing: true, hasProject: true).contains("two"), "hint: race needs two")
check(NewTaskLogic.hint(canSend: false, racing: false, hasProject: false) == "Add a project to start", "hint: no project")
check(NewTaskLogic.placeholder(agentName: "Claude Code") == "Describe a task for Claude Code", "placeholder: names the agent")
check(NewTaskLogic.placeholder(agentName: nil) == "Describe a task for a Crew buddy", "placeholder: no agent")
let d = UserDefaults(suiteName: "newtask-selftest-\(UUID().uuidString)")!
check(NewTaskLogic.recall(in: d) == nil, "recall: nothing at first")
NewTaskLogic.remember("p1", in: d)
check(NewTaskLogic.recall(in: d) == "p1", "recall: remembered")

print(failures == 0 ? "\nall passed" : "\n\(failures) failed")
exit(failures == 0 ? 0 : 1)
