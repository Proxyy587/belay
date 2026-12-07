import Foundation
nonisolated(unsafe) var failed = 0
func check(_ ok: Bool, _ what: String) { if ok { print("ok   \(what)") } else { print("FAIL \(what)"); failed += 1 } }
let good = HealthLogic.Facts(engineReady: true, agentsInstalled: 2, agentsSignedIn: 1, connectors: 1, freeGB: 80, micAllowed: true, speechAllowed: true, notificationsAllowed: true)
check(HealthLogic.summary(HealthLogic.check(good)) == "Everything checks out.", "all good says so")
var f = good; f.engineReady = false
check(HealthLogic.check(f).first?.level == .problem, "engine down is a problem")
check(HealthLogic.summary(HealthLogic.check(f)) == "One problem needs fixing.", "one problem is named")
f = good; f.agentsInstalled = 0; f.agentsSignedIn = 0
check(HealthLogic.check(f)[1].detail.contains("No agent is installed"), "no agent installed")
f = good; f.agentsSignedIn = 0
check(HealthLogic.check(f)[1].detail.contains("none signed in"), "installed but signed out")
f = good; f.connectors = 0
check(HealthLogic.check(f)[2].level == .note, "no connectors is a note, not a problem")
f = good; f.freeGB = 0.4
check(HealthLogic.check(f)[3].level == .problem, "under 1 GB is a problem")
f = good; f.freeGB = 3
check(HealthLogic.check(f)[3].level == .note, "under 5 GB is a note")
f = good; f.micAllowed = nil; f.speechAllowed = false
let items = HealthLogic.check(f)
check(items[4].detail.hasPrefix("Not asked yet"), "unasked permission says so")
check(items[5].detail.hasPrefix("Off."), "denied permission says off")
check(HealthLogic.summary(items) == "2 things to look at.", "notes are counted")
exit(failed == 0 ? 0 : 1)
