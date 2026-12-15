// Self-test for the approval level picker, the notch Allow / Deny pick and where a notification click lands (T-07F). Run: apps/mac/scripts/approval-selftest.sh
import Foundation

nonisolated(unsafe) var failures = 0
func check(_ ok: Bool, _ what: String) { print(ok ? "ok    \(what)" : "FAIL  \(what)"); if !ok { failures += 1 } }

// Three levels, in order, each with a plain sentence
check(ApprovalLevel.allCases.map(\.title) == ["Ask first", "Auto edits", "Full access"], "picker: three steps in order")
check(ApprovalLevel.allCases.map(\.rawValue) == ["ask", "edits", "full"], "picker: the core's own words")
check(ApprovalLevel.allCases.allSatisfy { $0.sentence.count > 20 && $0.sentence.hasSuffix(".") }, "picker: a sentence under each")
check(ApprovalLevel.ask.sentence.lowercased().contains("before"), "picker: Ask first says it asks before acting")
check(ApprovalLevel.edits.sentence.lowercased().contains("own folder"), "picker: Auto edits says where")
check(ApprovalLevel.full.warning != nil && ApprovalLevel.ask.warning == nil && ApprovalLevel.edits.warning == nil, "picker: only Full access shows a warning")
check(ApprovalLevel.full.warning?.lowercased().contains("still") == true, "picker: the warning says the list still asks")
check(ApprovalLevel.from("ask") == .ask && ApprovalLevel.from("edits") == .edits && ApprovalLevel.from("full") == .full, "picker: reads the core's words")
check(ApprovalLevel.from("routine") == .edits, "picker: the old 'routine' reads as Auto edits, never wider")
check(ApprovalLevel.from("nonsense") == .ask && ApprovalLevel.from("") == .ask, "picker: anything unknown is Ask first")

// The notch bar: Allow / Deny from the card's own options
let opts = [ApprovalOption(id: "always", allow: true, label: "Always allow: running ls"), ApprovalOption(id: "allow", allow: true, label: "Allow"), ApprovalOption(id: "deny", allow: false, label: "Don't allow")]
check(ApprovalPick.allow(opts)?.id == "allow", "notch: Allow is the plain once-only yes, not the Always rule")
check(ApprovalPick.deny(opts)?.id == "deny", "notch: Deny is the no")
check(ApprovalPick.allow([ApprovalOption(id: "accept", allow: true, label: "Allow"), ApprovalOption(id: "acceptForSession", allow: true, label: "Allow for this session")])?.id == "accept", "notch: Allow prefers the first plain yes")
check(ApprovalPick.allow([ApprovalOption(id: "deny", allow: false, label: "No")]) == nil, "notch: no yes offered means no Allow button")
check(ApprovalPick.deny([ApprovalOption(id: "allow", allow: true, label: "Allow")]) == nil, "notch: no no offered means no Deny button")
check(ApprovalPick.allow([ApprovalOption(id: "always", allow: true, label: "Always allow: x")])?.id == "always", "notch: if only an Always yes is offered it is still offered")

// The line in the bar
check(ApprovalPick.line(buddy: "Pip", title: "Run sudo ls", more: 0) == "Pip: Run sudo ls", "bar: who and what")
check(ApprovalPick.line(buddy: "Pip", title: "Run sudo ls", more: 2) == "Pip: Run sudo ls · +2 more", "bar: the rest are counted")
check(ApprovalPick.line(buddy: "Pip", title: String(repeating: "x", count: 200), more: 0).count <= 90, "bar: a long title is cut")

// A notification for a waiting card opens Belay at that card: a buddy's own chat, else the workspace
let link = NotifyLinkDTO(workspaceId: "pip", taskId: nil, automationId: nil, runId: nil, routineRunId: "rr-1")
check(NotifyTarget.resolve(link, taskBuddy: { _ in nil }, isBuddy: { $0 == "pip" }) == .buddy("pip"), "click: a routine's card lands in the buddy's chat")
check(NotifyTarget.resolve(NotifyLinkDTO(workspaceId: "ws-9", taskId: nil, automationId: nil, runId: nil, routineRunId: nil), taskBuddy: { _ in nil }, isBuddy: { $0 == "pip" }) == .workspace("ws-9"), "click: a workspace's card lands in that workspace")
check(NotifyTarget.resolve(NotifyLinkDTO(workspaceId: nil, taskId: "t-1", automationId: nil, runId: nil, routineRunId: nil), taskBuddy: { _ in "pip" }) == .buddy("pip"), "click: a task still opens its buddy")
check(NotifyTarget.resolve(NotifyLinkDTO(workspaceId: nil, taskId: nil, automationId: nil, runId: nil, routineRunId: nil), taskBuddy: { _ in nil }) == .none, "click: nothing to open still opens Belay")

// Banner buttons: what the core offered decides the buttons; a standing rule is never one of them
func shown(approval: NotifyApprovalDTO? = nil, routine: String? = nil, reply: Bool? = nil) -> NotifyShowDTO {
    NotifyShowDTO(id: "n", kind: "approval", title: "t", body: "b", link: NotifyLinkDTO(workspaceId: "ws-1", taskId: nil, automationId: nil, runId: nil, routineRunId: nil), routineId: routine, approval: approval, reply: reply)
}
check(NotifyActions.category(shown(approval: NotifyApprovalDTO(workspaceId: "ws-1", approvalId: "a1", allowOptionId: "allow", denyOptionId: "deny"))) == .allowDeny, "banner: an approval gets Allow once and Don't allow")
check(NotifyActions.category(shown(approval: NotifyApprovalDTO(workspaceId: "ws-1", approvalId: "a1", allowOptionId: nil, denyOptionId: "deny"))) == .denyOnly, "banner: only a standing rule would allow, so Don't allow alone")
check(NotifyActions.category(shown(reply: true)) == .reply, "banner: a finished chat gets a Reply box")
check(NotifyActions.category(shown(routine: "au-abc123")) == .routine, "banner: a routine keeps Stop sending me these")
check(NotifyActions.category(shown()) == .plain, "banner: nothing else gets buttons")

// belay:// links: navigation only, ids strictly shaped, anything else ignored
func link(_ s: String) -> NotifyLinkDTO? { URL(string: s).flatMap { DeepLink.parse($0, automationOfRun: { $0 == "run-ab12cd34" ? "au-abc123" : nil }) } }
check(link("belay://workspace/ws-abc123")?.workspaceId == "ws-abc123", "link: belay://workspace/<id> opens that workspace")
check(link("belay://chat/pip")?.workspaceId == "pip", "link: belay://chat/<id> opens a buddy's chat")
check(link("belay://buddy/fizz-the-dj")?.workspaceId == "fizz-the-dj", "link: belay://buddy/<id>")
check(link("belay://automation/au-abc123")?.automationId == "au-abc123", "link: belay://automation/<id>")
check(link("belay://run/run-ab12cd34")?.automationId == "au-abc123" && link("belay://run/run-ab12cd34")?.runId == "run-ab12cd34", "link: belay://run/<id> finds its automation")
check(link("belay://run/run-zzzzzzzz")?.runId == "run-zzzzzzzz" && link("belay://run/run-zzzzzzzz")?.automationId == nil, "link: an unknown run still opens Automations")
check(link("belay://workspace/../../etc") == nil && link("belay://workspace/") == nil && link("belay://workspace/a b") == nil, "link: odd ids are ignored")
check(link("belay://delete/ws-1") == nil && link("https://example.com/workspace/ws-1") == nil, "link: unknown actions and other schemes are ignored")
check(link("belay://workspace/" + String(repeating: "a", count: 65)) == nil, "link: over-long ids are ignored")
check(DeepLink.url(workspace: "ws-abc123")?.absoluteString == "belay://workspace/ws-abc123", "link: a link can be built for a workspace")

if failures > 0 { print("\n\(failures) FAILED"); exit(1) }
print("\nALL PASSED")
