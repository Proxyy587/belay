import Foundation
nonisolated(unsafe) var failed = 0
func check(_ ok: Bool, _ what: String) { if ok { print("ok   \(what)") } else { print("FAIL \(what)"); failed += 1 } }

let dec = JSONDecoder()
let list = try! dec.decode([CheckpointEntryDTO].self, from: Data(#"[{"turnId":"0abc-x1","kind":"undo","label":"Before","at":"2026-12-10T10:00:00+00:00","commit":"abc"},{"turnId":"0abb-y2","kind":"turn","label":"fix it","at":"2026-12-10T09:00:00+00:00","commit":"def"}]"#.utf8))
check(list.count == 2 && list[0].id == "0abc-x1", "entries decode")
check(CheckpointLogic.latestUndo(list)?.turnId == "0abc-x1", "latest undo is the newest undo")
check(CheckpointLogic.latestUndo([list[1]]) == nil, "no undo point, no undo")
check(CheckpointLogic.canRewind(turnId: "0abb-y2", in: list, running: false), "rewind is offered for a saved turn")
check(!CheckpointLogic.canRewind(turnId: "0abb-y2", in: list, running: true), "not while the agent works")
check(!CheckpointLogic.canRewind(turnId: "0abc-x1", in: list, running: false), "an undo point is not a message")
check(!CheckpointLogic.canRewind(turnId: nil, in: list, running: false), "a message with no checkpoint has no rewind")
check(!CheckpointLogic.canRewind(turnId: "gone", in: list, running: false), "a pruned checkpoint has no rewind")

let pv = try! dec.decode(CheckpointPreviewDTO.self, from: Data(#"{"id":"ws-abc123","turnId":"0abb-y2","label":"fix it","files":[{"path":"a.txt","change":"added","binary":false},{"path":"b.bin","change":"deleted","binary":true}],"diff":"","truncated":false}"#.utf8))
check(pv.files.count == 2 && pv.files[1].binary, "preview decodes")
check(CheckpointLogic.summary(pv.files) == "2 files would change.", "summary of two")
check(CheckpointLogic.summary([pv.files[0]]) == "1 file would change.", "summary of one")
check(CheckpointLogic.summary([]) == "Nothing would change.", "summary of none")
check(CheckpointLogic.changeWord("added") == "comes back" && CheckpointLogic.changeWord("deleted") == "is removed" && CheckpointLogic.changeWord("modified") == "changes", "words per change")

check(CheckpointLogic.align(localCount: 3, remote: ["a", "b", "c"]) == [0: "a", 1: "b", 2: "c"], "turn ids line up")
check(CheckpointLogic.align(localCount: 2, remote: ["a", "b", "c"]) == [0: "b", 1: "c"], "from the end when belayd has more")
check(CheckpointLogic.align(localCount: 3, remote: [nil, "b"]) == [2: "b"], "an old line without an id stays without")
check(CheckpointLogic.align(localCount: 0, remote: ["a"]).isEmpty, "nothing on screen, nothing to tag")
check(CheckpointLogic.canSend("hi") && !CheckpointLogic.canSend("  \n "), "blank edits are not sent")
check(CheckpointLogic.calm("").count > 0 && CheckpointLogic.calm(String(repeating: "x", count: 500)).count == 240, "calm text is never empty or long")
check(CheckpointLogic.resultLine("Restored 3 files. Undo: rewind to \"Before\".") == "Restored 3 files.", "the undo hint is left to the button")
check(CheckpointLogic.resultLine("The files changed since this card was shown.") == "The files changed since this card was shown.", "a refusal is kept whole")
if failed > 0 { print("\(failed) failed"); exit(1) }
print("checkpoint selftest passed")
