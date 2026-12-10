import Foundation

nonisolated(unsafe) var failed = 0
func check(_ ok: Bool, _ what: String) { if ok { print("ok    \(what)") } else { print("FAIL  \(what)"); failed += 1 } }

check(MessageQueue.preview("hello\nworld") == "hello world", "a chip is one line")
check(MessageQueue.preview(String(repeating: "a", count: 90)).hasSuffix("…") && MessageQueue.preview(String(repeating: "a", count: 90)).count == 61, "a long message is cut")
check(MessageQueue.label(index: 0) == "Next" && MessageQueue.label(index: 3) == "Then", "chip labels")
check(MessageQueue.label(index: 0, interrupting: true) == "Now" && MessageQueue.label(index: 1, interrupting: true) == "Then", "the message that cut in is Now")

print(failed == 0 ? "queue self-test: PASS" : "queue self-test: \(failed) FAILED")
exit(failed == 0 ? 0 : 1)
