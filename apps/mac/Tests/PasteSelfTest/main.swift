import Foundation

nonisolated(unsafe) var failed = 0
func check(_ ok: Bool, _ what: String) { if ok { print("ok    \(what)") } else { print("FAIL  \(what)"); failed += 1 } }

let short = PasteLogic.split("hello")
check(short.file == nil && short.text == "hello", "short text stays in the message")

let big = String(repeating: "a", count: PasteLogic.threshold)
let s = PasteLogic.split(big)
check(s.file?.count == PasteLogic.threshold && s.text.contains("pasted-text.txt"), "text at the threshold becomes a file")
check(PasteLogic.split(String(repeating: "a", count: PasteLogic.threshold - 1)).file == nil, "one byte under stays")

let multi = String(repeating: "é", count: PasteLogic.threshold / 2)
check(PasteLogic.split(multi).file != nil, "size counts bytes, not characters")
check(PasteLogic.split(String(repeating: "a", count: PasteLogic.ceiling + 1)).file == nil, "past the 8 MB limit it is left alone")

print(failed == 0 ? "paste self-test: PASS" : "paste self-test: \(failed) FAILED")
exit(failed == 0 ? 0 : 1)
