import Foundation
nonisolated(unsafe) var failed = 0
func check(_ ok: Bool, _ what: String) { if ok { print("ok   \(what)") } else { print("FAIL \(what)"); failed += 1 } }
let t0 = Date(timeIntervalSince1970: 1000)
check(!CallLogic.shouldSend(text: "", lastChange: t0, now: t0 + 10), "silence with no words never sends")
check(!CallLogic.shouldSend(text: "hello", lastChange: t0, now: t0 + 1.0), "still within the pause")
check(CallLogic.shouldSend(text: "hello", lastChange: t0, now: t0 + 1.7), "a long enough pause sends")
let lines: [(fromBuddy: Bool, text: String)] = [(true, "hi"), (false, "plan my week"), (true, "On it"), (true, "Here you go")]
check(CallLogic.reply(lines: lines, known: 2) == "Here you go", "reply is the newest buddy line after you spoke")
check(CallLogic.reply(lines: lines, known: 4) == nil, "no new lines, no reply")
check(CallLogic.reply(lines: [(true, "a"), (false, "b")], known: 1) == nil, "your own line is not a reply")
func step(_ p: CallLogic.Phase, heard: String = "", ago: TimeInterval = 0, listening: Bool = true, busy: Bool = false, speaking: Bool = false, lines: [(fromBuddy: Bool, text: String)] = [], known: Int = 0, since: TimeInterval = 0) -> CallLogic.Step {
    CallLogic.step(phase: p, heard: heard, lastChange: t0, now: t0 + ago, listening: listening, agentBusy: busy, speaking: speaking, lines: lines, known: known, since: t0 - since)
}
check(step(.listening, heard: "hi", ago: 2) == .send, "listening: pause after words sends")
check(step(.listening, heard: "hi", ago: 0.5) == .wait, "listening: keep waiting mid-sentence")
check(step(.listening, heard: "", listening: false) == .listenAgain, "listening stopped with nothing heard restarts")
check(step(.listening, heard: "hi", ago: 0.2, listening: false) == .send, "recogniser ended with words sends them")
check(step(.thinking, busy: true, lines: lines, known: 2) == .wait, "thinking: agent still busy waits")
check(step(.thinking, lines: lines, known: 2) == .speak("Here you go"), "thinking: reply ready is spoken")
check(step(.thinking, since: 200) == .giveUp, "thinking: gives up after three minutes")
check(step(.speaking, speaking: true) == .wait, "speaking: keeps going")
check(step(.speaking, speaking: false) == .listenAgain, "speaking done: listen again")
exit(failed == 0 ? 0 : 1)
