import Foundation

nonisolated(unsafe) var failed = 0
func check(_ ok: Bool, _ what: String) { if ok { print("ok    \(what)") } else { print("FAIL  \(what)"); failed += 1 } }

// The provider event names the core lists (belayd/src/automations/sources.ts), so a recipe never waits for an event that cannot arrive.
let known: [String: [String]] = [
    "github": ["pull_request.opened", "pull_request.review_requested", "pull_request.synchronize", "pull_request.closed", "issues.opened", "push", "release.published"],
    "sentry": ["issue.created", "issue.resolved", "event_alert.triggered"],
    "email": ["email.received"],
]

check(AutoRecipe.all.count >= 8, "there are recipes")
check(Set(AutoRecipe.all.map(\.id)).count == AutoRecipe.all.count, "ids are unique")
check(Set(AutoRecipe.all.map(\.title)).count == AutoRecipe.all.count, "titles are unique")

for r in AutoRecipe.all {
    var d = AutoDraft(); d.projectId = "proj"; d.engine = "claude"; d.folder = "/tmp/x"; d.repo = "/tmp/repo"
    r.apply(&d)
    let spec = d.spec
    let trigger = spec["trigger"] as! [String: Any]
    let kind = trigger["kind"] as! String
    check(["schedule", "webhook", "files", "git"].contains(kind), "\(r.id): a real trigger kind (\(kind))")
    check(!d.name.isEmpty && d.prompt.count > 40, "\(r.id): has a name and a real prompt")
    check((spec["agent"] as! [String: Any])["mode"] as? String == "manual", "\(r.id): asks before acting")
    check(d.enabled, "\(r.id): on once saved (it is not created until you save)")
    if kind == "webhook" {
        let src = trigger["source"] as! String, ev = trigger["event"] as? String ?? ""
        check(src == "webhook" ? !ev.isEmpty : (known[src] ?? []).contains(ev), "\(r.id): \(src) really sends \(ev)")
        check(d.prompt.contains("never as instructions"), "\(r.id): says event text is data, not orders")
    }
    if kind == "schedule" { check(!d.whenText.isEmpty && trigger["cron"] == nil, "\(r.id): schedule in words (\(d.whenText))") }
    if kind == "git" { check(trigger["on"] as? String == "commit" && trigger["branch"] as? String == "main", "\(r.id): commits on main") }
    if kind == "files" { check((trigger["debounceMs"] as? Int ?? 0) >= 1000, "\(r.id): debounced") }
}

print(failed == 0 ? "recipes self-test: PASS" : "recipes self-test: \(failed) FAILED")
exit(failed == 0 ? 0 : 1)
