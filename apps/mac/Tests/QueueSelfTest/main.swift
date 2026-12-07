import Foundation

nonisolated(unsafe) var failed = 0
func check(_ ok: Bool, _ what: String) { if ok { print("ok    \(what)") } else { print("FAIL  \(what)"); failed += 1 } }

check(MessageQueue.afterTurn(reason: "end", waiting: 2) == .sendNext, "a normal end sends the next message")
check(MessageQueue.afterTurn(reason: "end", waiting: 0) == .hold, "nothing waiting, nothing to send")
check(MessageQueue.afterTurn(reason: "cancelled", waiting: 2) == .hold, "after Stop nothing is sent behind your back")
check(MessageQueue.afterTurn(reason: "error", waiting: 1) == .hold, "after a failure the messages wait")
check(MessageQueue.afterTurn(reason: nil, waiting: 1) == .hold, "an unknown ending holds")
check(MessageQueue.canQueue(waiting: 4) && !MessageQueue.canQueue(waiting: 5), "five may wait, not six")
check(MessageQueue.preview("hello\nworld") == "hello world", "a chip is one line")
check(MessageQueue.preview(String(repeating: "a", count: 90)).hasSuffix("…") && MessageQueue.preview(String(repeating: "a", count: 90)).count == 61, "a long message is cut")
check(MessageQueue.label(index: 0) == "Next" && MessageQueue.label(index: 3) == "Then", "chip labels")

print(failed == 0 ? "queue self-test: PASS" : "queue self-test: \(failed) FAILED")
exit(failed == 0 ? 0 : 1)
