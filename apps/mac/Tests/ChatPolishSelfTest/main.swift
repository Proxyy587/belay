import Foundation

nonisolated(unsafe) var failed = 0
func check(_ ok: Bool, _ what: String) { if ok { print("ok    \(what)") } else { print("FAIL  \(what)"); failed += 1 } }
let cal: Calendar = { var c = Calendar(identifier: .gregorian); c.timeZone = TimeZone(identifier: "UTC")!; return c }()
let now = cal.date(from: DateComponents(year: 2026, month: 12, day: 7, hour: 12))!
func d(_ day: Int, _ h: Int = 9) -> Date { cal.date(from: DateComponents(year: 2026, month: 12, day: day, hour: h))! }

check(ChatDay.label(d(7), now: now, calendar: cal) == "Today", "today")
check(ChatDay.label(d(6), now: now, calendar: cal) == "Yesterday", "yesterday")
check(ChatDay.label(d(3), now: now, calendar: cal) == "Thursday", "weekday inside a week")
check(ChatDay.label(d(1), now: now, calendar: cal) == "Tuesday", "six days back is still a weekday")

let a = UUID(), b = UUID(), c = UUID(), e = UUID(), f = UUID()
let h = ChatDay.headings([(a, d(6)), (b, d(6, 10)), (c, d(7)), (e, nil), (f, d(7, 11))], calendar: cal)
check(h == [a, c], "a heading above the first line and above each new day only")
check(ChatDay.headings([(e, nil)], calendar: cal).isEmpty, "undated lines get none")

check(ChatUnread.dividerIndex(seen: 3, count: 5) == 3, "divider sits after what you saw")
check(ChatUnread.dividerIndex(seen: 5, count: 5) == nil, "nothing new, no divider")
check(ChatUnread.dividerIndex(seen: nil, count: 5) == nil, "first visit, no divider")
check(ChatUnread.dividerIndex(seen: 0, count: 5) == nil, "an empty chat before has no divider")

let lines: [(mine: Bool, text: String)] = [(true, "hi"), (false, "hello"), (true, "do it"), (false, "I couldn't finish")]
check(ChatRetry.resend(lines, failedAt: 3) == "do it", "retry resends your nearest message")
check(ChatRetry.resend(lines, failedAt: 0) == nil, "nothing to resend before the first line")
check(ChatRetry.resend(lines, failedAt: 9) == nil, "out of range is safe")

let suite = "chatpolish-\(UUID().uuidString)"
let ud = UserDefaults(suiteName: suite)!
await MainActor.run {
    let m = ChatMarks(defaults: ud)
    m.togglePin("t", "remember the milk")
    check(m.isPinned("t", "remember the milk") && m.pinned("t") == "remember the milk", "pin")
    m.togglePin("t", "something else")
    check(m.pinned("t") == "something else", "pinning another replaces it")
    m.togglePin("t", "something else")
    check(m.pinned("t") == nil, "unpin")
    m.toggleReaction("t", "hi", "👍"); m.toggleReaction("t", "hi", "🎉")
    check(m.reacted("t", "hi") == ["👍", "🎉"], "two reactions")
    m.toggleReaction("t", "hi", "👍")
    check(m.reacted("t", "hi") == ["🎉"], "a reaction toggles off")
    check(m.reacted("other", "hi").isEmpty, "reactions are per chat")
    let again = ChatMarks(defaults: ud)
    check(again.reacted("t", "hi") == ["🎉"], "reactions survive a relaunch")
    ud.removePersistentDomain(forName: suite)
}
print(failed == 0 ? "chat polish self-test: PASS" : "chat polish self-test: \(failed) FAILED")
exit(failed == 0 ? 0 : 1)
