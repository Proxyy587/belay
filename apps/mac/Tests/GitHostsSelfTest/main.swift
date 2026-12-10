import Foundation

// Pure logic of review threads, fix-checks notices and git hosts (B-085, B-088): decoding what belayd sends and the words around it.
nonisolated(unsafe) var failures = 0
func check(_ ok: Bool, _ what: String) { if ok { print("ok   \(what)") } else { print("FAIL \(what)"); failures += 1 } }
func decode<T: Decodable>(_ type: T.Type, _ json: String) -> T? { try? JSONDecoder().decode(type, from: Data(json.utf8)) }

// threads
let tj = #"{"id":"PRRT_a1","path":"src/deep/a.ts","line":12,"resolved":false,"outdated":true,"comments":[{"author":"rev","body":"rename","createdAt":"t"}]}"#
let t = decode(PrThreadEntry.self, tj)
check(t?.comments.first?.author == "rev" && t?.outdated == true, "decode: a thread as belayd sends it")
check(t.map(GitFlowLogic.threadWhere) == "a.ts:12", "threadWhere: file name and line")
let general = decode(PrThreadEntry.self, #"{"id":"PRRT_g1","path":"","line":null,"resolved":false,"outdated":false,"comments":[]}"#)
check(general.map(GitFlowLogic.threadWhere) == "the pull request", "threadWhere: a general thread has no file")
let done = decode(PrThreadEntry.self, #"{"id":"PRRT_d1","path":"x","line":1,"resolved":true,"outdated":false,"comments":[]}"#)
check(GitFlowLogic.openThreads([t!, done!, general!]).map(\.id) == ["PRRT_a1", "PRRT_g1"], "openThreads: resolved ones are left out")

// fix checks
check(GitFlowLogic.fixSentNotice(checks: ["build"], skipped: []) == "Sent the failing log of build to the agent. Look for its reply in the chat.", "fixSentNotice: one check")
check(GitFlowLogic.fixSentNotice(checks: ["a", "b"], skipped: ["ext"]).contains("2 checks") && GitFlowLogic.fixSentNotice(checks: ["a", "b"], skipped: ["ext"]).contains("Could not read ext."), "fixSentNotice: several checks and one skipped")
check(GitFlowLogic.fixSentNotice(checks: ["a"], skipped: ["x", "y"]).contains("2 others"), "fixSentNotice: several skipped are counted")

// card words
let card = decode(PendingActionEntry.self, #"{"id":"act-1","workspaceId":"ws","kind":"pr.thread.reply","origin":"you","title":"Reply","lines":["a","b"]}"#)
check(card?.confirmLabel == "Post reply", "confirmLabel: reply")
check(decode(PendingActionEntry.self, #"{"id":"act-2","workspaceId":"ws","kind":"pr.thread.resolve","origin":"you","title":"R","lines":[]}"#)?.confirmLabel == "Resolve thread", "confirmLabel: resolve")

// hosts
check(GitHostLogic.validHostname("gitlab.com") && GitHostLogic.validHostname("git-1.acme.dev"), "validHostname: plain names")
check(!GitHostLogic.validHostname("https://gitlab.com") && !GitHostLogic.validHostname("gitlab.com/x") && !GitHostLogic.validHostname("a b.com") && !GitHostLogic.validHostname("ab"), "validHostname: no scheme, path, spaces or tiny names")
check(GitHostLogic.canSave(hostname: "gitlab.com", token: " glpat-123456 ") && !GitHostLogic.canSave(hostname: "gitlab.com", token: "short") && !GitHostLogic.canSave(hostname: "", token: "glpat-123456"), "canSave: needs a host name and a real token")
check(GitHostLogic.name("forgejo") == "Forgejo or Gitea" && GitHostLogic.defaultHostname("forgejo") == "" && GitHostLogic.defaultHostname("azure") == "dev.azure.com", "names and default hosts")
let h = decode(GitHostEntry.self, #"{"kind":"gitlab","hostname":"gitlab.com","connected":false,"projects":2}"#)
check(h?.id == "gitlab:gitlab.com" && h?.projects == 2, "decode: a host the projects need")

// pulls
let base = #"{"projectId":"p","projectName":"n","repo":"g/r","number":1,"url":"https://gitlab.com/g/r/-/merge_requests/1","title":"t","author":"a","headBranch":"h","baseBranch":"main","draft":false,"review":"none","mergeable":"yes","checks":[],"checksState":"none","updatedAt":"","mine":true,"reviewRequested":false,"workspaceId":null"#
let hostRow = decode(PullEntry.self, base + #","host":"gitlab"}"#)
let ghRow = decode(PullEntry.self, base + "}")
check(hostRow?.host == "gitlab" && ghRow?.host == nil, "decode: a pull request row with and without a host")
check(hostRow.flatMap { PullsLogic.safeURL($0) }?.host == "gitlab.com", "safeURL: a host row opens its own https page")
check(decode(PullEntry.self, base.replacingOccurrences(of: "https://gitlab.com", with: "http://gitlab.com") + #","host":"gitlab"}"#).flatMap { PullsLogic.safeURL($0) } == nil, "safeURL: a plain http page is never opened")
check(ghRow.flatMap { PullsLogic.safeURL($0) } == nil, "safeURL: a GitHub row only opens github.com addresses")
check(PullsLogic.problemWords("needs-token")?.action == "Add a token", "problemWords: needs-token points at the token sheet")

if failures > 0 { print("\(failures) failed"); exit(1) }
print("all passed")
