import Foundation

// Pure logic of the turn diffs: which chat line a Changes row sits under, and the words on the row and the send button.
nonisolated(unsafe) var failures = 0
func check(_ ok: Bool, _ what: String) { if ok { print("ok   \(what)") } else { print("FAIL \(what)"); failures += 1 } }

func turn(_ id: String, _ prompt: String, at: String, files: Int = 2) -> TurnDiffEntry {
    TurnDiffEntry(turnId: id, workspaceId: "ws-abc123", prompt: prompt, startedAt: at, endedAt: at,
                  files: (0..<files).map { TurnDiffFileEntry(path: "f\($0).txt", added: 3, removed: 1, binary: false) }, added: 3 * files, removed: files, truncated: false)
}

let chat: [(mine: Bool, text: String)] = [
    (true, "fix the   login bug"), (false, "On it."), (false, "Done, two files."),
    (true, "now add tests"), (false, "Added."),
    (true, "thanks"), (false, "Anytime."),
]
let t1 = turn("run-0000000001", "fix the login bug", at: "2026-12-10T10:00:00Z")
let t2 = turn("run-0000000002", "now add tests", at: "2026-12-10T10:05:00Z", files: 1)

let a = TurnDiffLogic.attach(lines: chat, turns: [t2, t1])
check(a.count == 2 && a[2]?.turnId == t1.turnId && a[4]?.turnId == t2.turnId, "attach: the row goes under the last line of the turn, whatever the order of turns")
check(TurnDiffLogic.attach(lines: chat, turns: [turn("run-0000000003", "something never said", at: "2026-12-10T11:00:00Z")]).isEmpty, "attach: a turn with no matching message is left out")
check(TurnDiffLogic.attach(lines: [(true, "hello")], turns: [turn("run-0000000004", "hello", at: "2026-12-10T10:00:00Z")]).isEmpty, "attach: no reply yet, no row")
let long = String(repeating: "word ", count: 100)
check(TurnDiffLogic.attach(lines: [(true, long + "\n\n📎 a.png"), (false, "ok")], turns: [turn("run-0000000005", TurnDiffLogic.normalize(long), at: "2026-12-10T10:00:00Z")]).count == 1, "attach: a long message with an attachment line still matches")
let same = [turn("run-0000000006", "again", at: "2026-12-10T10:00:00Z"), turn("run-0000000007", "again", at: "2026-12-10T10:10:00Z")]
let r = TurnDiffLogic.attach(lines: [(true, "again"), (false, "a"), (true, "again"), (false, "b")], turns: same)
check(r[1]?.turnId == "run-0000000006" && r[3]?.turnId == "run-0000000007", "attach: the same words twice map to their own turns in order")

check(TurnDiffLogic.title(t1) == "Changed 2 files" && TurnDiffLogic.title(t2) == "Changed 1 file", "words: the row")
check(TurnDiffLogic.sendLabel(open: 0, working: false) == "No comments to send", "words: nothing to send")
check(TurnDiffLogic.sendLabel(open: 1, working: false) == "Send 1 comment to the Crew buddy", "words: send one")
check(TurnDiffLogic.sendLabel(open: 3, working: false) == "Send 3 comments to the Crew buddy", "words: send many")
check(TurnDiffLogic.sendLabel(open: 3, working: true) == "Send 3 comments when it is done", "words: send while it works")
check(TurnDiffLogic.sentNotice(count: 2, queued: true).hasPrefix("Queued.") && TurnDiffLogic.sentNotice(count: 1, queued: false) == "Sent 1 comment to the Crew buddy.", "words: after sending")
check(TurnDiffLogic.lineLabel(line: 4, endLine: nil) == "line 4" && TurnDiffLogic.lineLabel(line: 4, endLine: 9) == "lines 4 to 9" && TurnDiffLogic.lineLabel(line: 4, endLine: 4) == "line 4", "words: line and range")

let f1 = TurnDiffFileEntry(path: "docs/tickets.md", added: 1, removed: 1, binary: false)
check(TurnDiffLogic.rowTitle(f1) == "Edited tickets.md" && TurnDiffLogic.fileName("a") == "a", "undo: the row says what changed")
check(TurnDiffLogic.rowTitle(TurnDiffFileEntry(path: "x/y.md", added: 0, removed: 0, binary: false, undone: true)) == "Undone y.md", "undo: an undone file says so")
check(TurnDiffLogic.canUndo(f1) && !TurnDiffLogic.canUndo(TurnDiffFileEntry(path: "p.png", added: 0, removed: 0, binary: true)) && !TurnDiffLogic.canUndo(TurnDiffFileEntry(path: "a", added: 1, removed: 0, binary: false, undone: true)), "undo: not offered for binary or already undone")
let many = turn("run-0000000009", "x", at: "2026-12-10T10:00:00Z", files: 7)
check(TurnDiffLogic.rows(many).shown.count == 3 && TurnDiffLogic.rows(many).more == 4, "rows: many files fold into 'N more'")
check(TurnDiffLogic.rows(t1).shown.count == 2 && TurnDiffLogic.rows(t1).more == 0, "rows: few files all show")
let ujson = #"{"turnId":"run-0000000010","workspaceId":"ws-abc123","prompt":"p","startedAt":"a","endedAt":"b","files":[{"path":"x","added":1,"removed":0,"binary":false,"undone":true}],"added":1,"removed":0,"truncated":false}"#
check((try? JSONDecoder().decode(TurnDiffEntry.self, from: Data(ujson.utf8)))?.files.first?.undone == true, "decode: undone from belayd")

let json = #"{"turnId":"run-0000000008","workspaceId":"ws-abc123","prompt":"p","startedAt":"a","endedAt":"b","files":[{"path":"x","added":1,"removed":0,"binary":false}],"added":1,"removed":0,"truncated":false}"#
check((try? JSONDecoder().decode(TurnDiffEntry.self, from: Data(json.utf8)))?.files.first?.path == "x", "decode: a turn as belayd sends it")
let cjson = #"{"id":"c-1","path":"x","line":2,"endLine":4,"turnId":"run-0000000008","side":"new","text":"t","lineText":"l","resolved":false,"sentAt":null}"#
let c = try? JSONDecoder().decode(ReviewCommentEntry.self, from: Data(cjson.utf8))
check(c?.endLine == 4 && TurnDiffLogic.comments([c!], turnId: "run-0000000008").count == 1, "decode: a range comment with its turn")

if failures > 0 { print("\(failures) failed"); exit(1) }
print("all passed")
