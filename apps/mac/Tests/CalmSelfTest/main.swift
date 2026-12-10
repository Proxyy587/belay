// Self-test for plain-language words, calm states and the first-run plan. Run: apps/mac/scripts/calm-selftest.sh
import Foundation

nonisolated(unsafe) var failures = 0
func check(_ ok: Bool, _ what: String) { print(ok ? "ok    \(what)" : "FAIL  \(what)"); if !ok { failures += 1 } }

// Plain words
let s1 = "Each task a Crew buddy takes gets its own git worktree and branch here, so nothing touches your checkout."
check(PlainWords.say(s1, git: false) == "Each task a Crew buddy takes gets its own copy here, so nothing touches your checkout.", "plain: worktree and branch become its own copy")
check(PlainWords.say(s1, git: true) == s1, "git words on: text is untouched")
check(PlainWords.say("No workspaces yet", git: false) == "No tasks yet", "plain: workspaces become tasks")
check(PlainWords.say("Workspace", git: false) == "Task", "plain: capital kept")
check(PlainWords.say("Show worktrees in Finder", git: false) == "Show task copies in Finder", "plain: worktrees")
check(PlainWords.say("Worktrees folder", git: false) == "Task copies folder", "plain: a capital Worktrees is not pluralised into copys")
check(PlainWords.say("Worktree", git: false) == "Its own copy", "plain: pill title")
check(PlainWords.say("The branch it starts from", git: false) == "The version it starts from", "plain: branch it starts from")
let clean = "Press the pencil to give a Crew buddy a task."
check(PlainWords.say(clean, git: false) == clean, "plain: untouched when no git word")
check(PlainWords.say(PlainWords.say(s1, git: false), git: false) == PlainWords.say(s1, git: false), "plain: idempotent")
for w in ["worktree", "Worktree", "branch"] {
    let out = PlainWords.say("a \(w) \(w)es \(w)s", git: false)
    check(!out.lowercased().contains("worktree") && !out.contains("branch"), "plain: no '\(w)' left")
}

// Calm states: one line, at most one action; the action and its button agree
let all: [(String, CalmLine)] = [
    ("noProject", CalmStates.noProject()), ("noTask", CalmStates.noTask()),
    ("engineDown", CalmStates.engineDown(failure: nil)), ("engineDown+why", CalmStates.engineDown(failure: "Belay's engine started but didn't answer.")),
    ("noAgent0", CalmStates.noAgent(installed: 0, ready: 0)), ("noAgent1", CalmStates.noAgent(installed: 1, ready: 0)),
    ("offline", CalmStates.offline("GitHub")), ("denied", CalmStates.denied("The microphone", pane: "Privacy_Microphone")),
]
for (n, c) in all {
    check(!c.line.isEmpty && !c.line.contains("\n"), "\(n): one line")
    check((c.button == nil) == (c.action == nil), "\(n): button and action go together")
    check(!c.line.lowercased().contains("worktree") && !c.line.contains("!"), "\(n): calm, no git words, no shouting")
}
check(CalmStates.engineDown(failure: "  ").line.hasPrefix("Belay's engine isn't running"), "blank failure falls back to the default line")
check(CalmStates.noAgent(installed: 2, ready: 1).line.isEmpty, "a ready agent means no empty state")
check(CalmStates.denied("Speech recognition", pane: "Privacy_SpeechRecognition").action == .openPrivacy("Privacy_SpeechRecognition"), "denied opens its pane")

// First run
check(OnboardingPlan.make(installed: 0, ready: 0, projects: 0).step == .openAgents, "first run: nothing installed leads to agents")
check(OnboardingPlan.make(installed: 1, ready: 0, projects: 3).step == .openAgents, "first run: installed but signed out leads to agents")
check(OnboardingPlan.make(installed: 2, ready: 1, projects: 0).step == .addProject, "first run: ready, no project leads to add project")
check(OnboardingPlan.make(installed: 2, ready: 1, projects: 1).step == .newTask, "first run: ready and a project leads to a first task")
check(OnboardingPlan.make(installed: 1, ready: 1, projects: 1).hint.contains("Nothing runs"), "first run: says nothing runs unasked")
check(OnboardingPlan.hooksLine.contains("only adds them when you press"), "first run: hooks are explained, not installed")

if failures > 0 { print("\(failures) failed"); exit(1) }
print("all checks passed")
