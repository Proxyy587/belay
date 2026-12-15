import Foundation

nonisolated(unsafe) var failed = 0
func check(_ ok: Bool, _ what: String) { if ok { print("ok   \(what)") } else { print("FAIL \(what)"); failed += 1 } }

check(ServiceStatusLogic.login("connected") == .connected, "login connected")
check(ServiceStatusLogic.login("signin") == .signIn, "login signin")
check(ServiceStatusLogic.login("signing-in") == .waiting, "login signing-in waits")
check(ServiceStatusLogic.login("needs-setup") == .needsSetup, "login needs setup")
check(ServiceStatusLogic.login("error") == .error, "login error")
check(ServiceStatusLogic.login("anything else") == .signIn, "an unknown state is never shown as connected")

check(ServiceStatusLogic.connector(auth: "needs-signin", errorKind: nil, probeOK: nil, probing: false) == .signIn, "a 401 shows Sign in")
check(ServiceStatusLogic.connector(auth: "needs-signin", errorKind: "denied", probeOK: nil, probing: false) == .error, "a declined sign-in shows Error")
check(ServiceStatusLogic.connector(auth: "signed-in", errorKind: nil, probeOK: true, probing: false) == .connected, "signed in and checked is Connected")
check(ServiceStatusLogic.connector(auth: "signed-in", errorKind: nil, probeOK: false, probing: false) == .error, "signed in but the server fails is Error")
check(ServiceStatusLogic.connector(auth: "expired", errorKind: "expired", probeOK: nil, probing: false) == .signIn, "an expired sign-in asks to sign in again")
check(ServiceStatusLogic.connector(auth: "signing-in", errorKind: nil, probeOK: nil, probing: false) == .waiting, "browser open waits")
check(ServiceStatusLogic.connector(auth: "none", errorKind: nil, probeOK: nil, probing: false) == .waiting, "no sign-in and never checked is not Connected")
check(ServiceStatusLogic.connector(auth: nil, errorKind: nil, probeOK: true, probing: false) == .connected, "no sign-in and a good check is Connected")
check(ServiceStatusLogic.connector(auth: "none", errorKind: nil, probeOK: false, probing: false) == .error, "no sign-in and a bad check is Error")

check(ServiceStatus.connected.button == "Disconnect" && ServiceStatus.signIn.button == "Connect" && ServiceStatus.waiting.button == "Cancel", "one button per state")
check(!ServiceStatus.needsSetup.buttonEnabled && ServiceStatus.error.buttonEnabled, "needs setup has no working button")
check(ServiceStatusLogic.detail(status: .connected, account: "octocat", note: "x", setup: nil, hint: "h") == "octocat", "account first when connected")
check(ServiceStatusLogic.detail(status: .needsSetup, account: nil, note: nil, setup: "Do the one step", hint: "h") == "Do the one step", "setup names the step")
check(ServiceStatusLogic.detail(status: .signIn, account: nil, note: nil, setup: nil, hint: "Opens your browser") == "Opens your browser", "hint otherwise")
exit(failed == 0 ? 0 : 1)
