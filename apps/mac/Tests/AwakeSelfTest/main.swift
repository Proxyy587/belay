// Self-test for keeping the Mac awake while buddies work, and the quit warning (T-19F).
// Run: apps/mac/scripts/awake-selftest.sh
import Foundation

nonisolated(unsafe) var failures = 0
func check(_ ok: Bool, _ what: String) { print(ok ? "ok    \(what)" : "FAIL  \(what)"); if !ok { failures += 1 } }

let now = Date(timeIntervalSince1970: 1_800_000_000)
func min(_ m: Double) -> Date { now.addingTimeInterval(m * 60) }
func hold(on: Bool = true, running: Int = 0, queued: Int = 0, next: Date? = nil, battery: Int? = nil, onBattery: Bool = false) -> Bool {
    AwakeLogic.shouldHold(AwakeInput(setting: on, running: running, queued: queued, nextRunAt: next, now: now, batteryPercent: battery, onBattery: onBattery))
}

check(hold(running: 1), "holds while a buddy's turn runs")
check(hold(queued: 1), "holds while a message waits for a place")
check(hold(next: min(4)), "holds when a routine is due in 4 minutes")
check(hold(next: min(5)), "holds when a routine is due in exactly 5 minutes")
check(!hold(next: min(6)), "does not hold when the next routine is 6 minutes away")
check(hold(next: min(-1)), "holds when a routine was due a moment ago and has not started yet")
check(!hold(), "idle with nothing scheduled: released")
check(!hold(running: 0, queued: 0, next: nil), "after the last turn ends: released")
check(!hold(on: false, running: 2), "setting off: never holds")
check(!hold(running: 1, battery: 19, onBattery: true), "on battery under 20%: lets the Mac sleep")
check(hold(running: 1, battery: 20, onBattery: true), "on battery at 20%: still holds")
check(hold(running: 1, battery: 5, onBattery: false), "plugged in at 5%: holds")
check(hold(running: 1, battery: nil, onBattery: false), "a Mac with no battery: holds")

// When to look again: 5 minutes before the next run, never in the past, nothing when no run is scheduled or already holding for it.
check(AwakeLogic.nextCheck(nextRunAt: min(30), now: now) == min(25), "next check: 5 minutes before the run")
check(AwakeLogic.nextCheck(nextRunAt: min(3), now: now) == nil, "next check: none when the run is already inside the window")
check(AwakeLogic.nextCheck(nextRunAt: nil, now: now) == nil, "next check: none without a schedule")

// Quit warning.
check(AwakeLogic.quitPrompt(names: ["pip"], working: 1)?.title == "pip is still working. Quit anyway?", "quit: one buddy")
check(AwakeLogic.quitPrompt(names: ["pip", "ada"], working: 2)?.title == "pip and ada are still working. Quit anyway?", "quit: two buddies")
check(AwakeLogic.quitPrompt(names: ["pip", "ada", "bo"], working: 3)?.title == "pip and 2 others are still working. Quit anyway?", "quit: three buddies")
check(AwakeLogic.quitPrompt(names: [], working: 2)?.title == "2 buddies are still working. Quit anyway?", "quit: names unknown")
check(AwakeLogic.quitPrompt(names: [], working: 1)?.title == "A buddy is still working. Quit anyway?", "quit: one, name unknown")
check(AwakeLogic.quitPrompt(names: [], working: 0) == nil, "quit: nothing running, no question")
check(AwakeLogic.quitPrompt(names: ["pip"], working: 1)?.quit == "Quit", "quit: buttons say Quit and Keep working")
check(AwakeLogic.quitPrompt(names: ["pip"], working: 1)?.cancel == "Keep working", "quit: cancel button")

// Menu bar menu.
check(AwakeLogic.menuTitles == ["Open Belay", "Stop all", "Quit Belay"], "menu: Open Belay, Stop all, Quit")
check(AwakeLogic.stopAllEnabled(working: 0, queued: 0) == false, "stop all: greyed when nothing runs")
check(AwakeLogic.stopAllEnabled(working: 1, queued: 0) && AwakeLogic.stopAllEnabled(working: 0, queued: 1), "stop all: on when a turn runs or waits")

if failures > 0 { print("\n\(failures) FAILED"); exit(1) }
print("\nALL PASSED")
