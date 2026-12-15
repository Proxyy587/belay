// Self-test for the words of workflows, team packs, skills import, routine budgets and route reasons (UI-D).
// Run: apps/mac/scripts/autotools-selftest.sh
import Foundation

nonisolated(unsafe) var failures = 0
func check(_ ok: Bool, _ what: String) { print(ok ? "ok    \(what)" : "FAIL  \(what)"); if !ok { failures += 1 } }

func run(_ status: String, steps: [String: String] = [:], why: String? = nil, started: String = "2026-12-14T10:00:00Z") -> WorkflowRunDTO {
    let json = """
    {"id":"wfabc","name":"Release","source":"workflow","status":"\(status)","cursor":1,
     "def":{"name":"Release","steps":[{"id":"build","type":"buddy","buddy":"kai","prompt":"Build it and run every test please, then report"},{"id":"ok","type":"approval","title":"Ship it?"},{"id":"cond","type":"condition"}]},
     "steps":{\(steps.map { "\"\($0.key)\":{\"status\":\"\($0.value)\"}" }.joined(separator: ","))},
     "startedAt":"\(started)","endedAt":null,"why":\(why.map { "\"\($0)\"" } ?? "null")}
    """
    return try! JSONDecoder().decode(WorkflowRunDTO.self, from: Data(json.utf8))
}

let r1 = run("running", steps: ["build": "done"])
check(WorkflowLogic.progress(r1) == "1 of 3 steps", "workflow: progress counts ended steps")
check(WorkflowLogic.line(r1) == "Running · 1 of 3 steps", "workflow: running line")
let r2 = run("waiting", steps: ["build": "done", "ok": "waiting"])
check(WorkflowLogic.line(r2) == "Waiting for you · Ship it?", "workflow: waiting names the question")
check(WorkflowLogic.line(run("failed", steps: ["build": "failed"], why: "tests failed")).hasSuffix("tests failed"), "workflow: failed says why")
check(WorkflowLogic.progress(run("running")) == "Starting", "workflow: before any step ends")
check(WorkflowLogic.isLive(r2) && !WorkflowLogic.isLive(run("done")), "workflow: live means running or waiting")
let rows = WorkflowLogic.stepRows(r2)
check(rows.map(\.status) == ["done", "waiting", "pending"], "workflow: step statuses")
check(rows[0].title.hasPrefix("kai: Build it") && rows[0].title.count < 80, "workflow: buddy step title is short")
check(rows[1].title == "Ship it?" && rows[1].symbol == "hand.raised", "workflow: approval step")
let ord = WorkflowLogic.ordered([run("done", started: "2026-12-14T12:00:00Z"), run("waiting", started: "2026-12-14T09:00:00Z"), run("done", started: "2026-12-14T13:00:00Z")])
check(ord.first?.status == "waiting" && ord[1].startedAt > ord[2].startedAt, "workflow: live first, then newest")
check(WorkflowLogic.format(forFile: "plan.MD") == "markdown" && WorkflowLogic.format(forFile: "plan.json") == "json", "workflow: format by extension")

// packs
let pv = try! JSONDecoder().decode(TeamPreviewDTO.self, from: Data(#"{"hash":"h","name":"Team","description":"d","buddies":[{"name":"A","willBeNamed":"A","sprite":"pip","job":"j","provider":null,"routines":["x","y"],"about":false},{"name":"B","willBeNamed":"B 2","sprite":"fig","job":"j","provider":"claude","routines":[],"about":true}],"warnings":[],"diff":[]}"#.utf8))
check(PackLogic.summary(pv) == "Adds 2 buddies and 2 routines.", "pack: preview summary")
check(PackLogic.done(kind: "install", buddies: 1, routines: 0, notes: 1, skipped: ["x"]).contains("Added 1 buddy, 0 routines and 1 suggested note") , "pack: install words")
check(PackLogic.done(kind: "export", buddies: 2, routines: 1, notes: 0, skipped: []).contains("left out"), "pack: export says secrets are left out")
check(PackLogic.fileName(team: "Dusk & Dawn Crew!") == "dusk-dawn-crew.md", "pack: file name is safe")
check(PackLogic.fileName(team: "!!!") == "team.md", "pack: empty name falls back")

// skills import
check(SkillsImportLogic.source("  ~/skills \n") == "~/skills", "skills: trims")
check(SkillsImportLogic.source("a\nb") == nil && SkillsImportLogic.source("  ") == nil, "skills: multi-line or empty refused")
check(SkillsImportLogic.done(added: [], skipped: []).contains("SKILL.md"), "skills: none found")
check(SkillsImportLogic.exported(path: "/tmp/x").contains("/tmp/x") && SkillsImportLogic.exported(path: " ") == "Exported.", "skills: export notice")
check(SkillsImportLogic.done(added: ["a", "b"], skipped: [("c", "too big")]).contains("Skipped 1: c (too big)"), "skills: skipped reasons")

// budgets
check(BudgetLogic.parseDollars("$5") == .value(5) && BudgetLogic.parseDollars("5.555") == .value(5.56), "budget: dollars")
check(BudgetLogic.parseDollars("") == .clear, "budget: empty clears")
check(BudgetLogic.parseDollars("-3") == .invalid && BudgetLogic.parseDollars("abc") == .invalid && BudgetLogic.parseDollars("0") == .invalid && BudgetLogic.parseDollars("999999") == .invalid, "budget: bad dollars")
check(BudgetLogic.parseRuns("12") == .value(12) && BudgetLogic.parseRuns("") == .clear && BudgetLogic.parseRuns("0") == .invalid && BudgetLogic.parseRuns("1.5") == .invalid, "budget: runs")
check(BudgetLogic.dollars(5) == "5" && BudgetLogic.dollars(5.5) == "5.50" && BudgetLogic.dollars(nil) == "", "budget: dollars text")
check(BudgetLogic.sentence(cap: nil, runs: nil).hasPrefix("No limit"), "budget: none")
check(BudgetLogic.sentence(cap: 5, runs: 3).contains("3 runs a day") && BudgetLogic.sentence(cap: 5, runs: 3).contains("$5"), "budget: both")
check(BudgetLogic.sentence(cap: nil, runs: 1).contains("1 run a day"), "budget: singular")

// route
check(RouteLogic.chip(by: "keywords", reason: "asked about tests") == "Picked by keywords: asked about tests", "route: keywords")
check(RouteLogic.chip(by: "lead", reason: "") == "Sent to the room's lead", "route: lead with no reason")
check(!RouteLogic.shows(by: "you") && RouteLogic.shows(by: "model"), "route: not shown for your own choice")

print(failures == 0 ? "\nall passed" : "\n\(failures) failed")
exit(failures == 0 ? 0 : 1)
