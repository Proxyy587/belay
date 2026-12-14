// Self-test for the failed-turn banners (T-06F). Run: apps/mac/scripts/errorkind-selftest.sh
import Foundation

nonisolated(unsafe) var failures = 0
func check(_ ok: Bool, _ what: String) { print(ok ? "ok    \(what)" : "FAIL  \(what)"); if !ok { failures += 1 } }

// login: "<name> is signed out" + the sign-in command to copy
let login = ErrorKindLogic.notice(kind: "login", engine: "claude", message: "Not logged in")
check(login.headline == "Claude Code is signed out", "login: headline names the provider")
check(login.command == "claude auth login" && login.actionLabel == "Copy sign-in command", "login: exact command and a copy action")
check(ErrorKindLogic.notice(kind: "login", engine: "codex", message: nil).command == "codex login", "login: codex command")
check(ErrorKindLogic.notice(kind: "login", engine: "claude", message: nil, signin: "/opt/homebrew/bin/claude auth login").command == "/opt/homebrew/bin/claude auth login", "login: the command belayd found wins")
let noCmd = ErrorKindLogic.notice(kind: "login", engine: "mystery", message: nil)
check(noCmd.command == nil && noCmd.actionLabel == nil && noCmd.headline == "mystery is signed out", "login: unknown engine has no invented command")

// usage-limit: "Limit reached, resets at 3 pm"
let limit = ErrorKindLogic.notice(kind: "usage-limit", engine: "claude", message: "5-hour limit reached ∙ resets 3pm")
check(limit.headline == "Limit reached, resets at 3 pm" && limit.command == nil && limit.actionLabel == nil, "usage-limit: shows the reset time given")
check(ErrorKindLogic.notice(kind: "usage-limit", engine: "claude", message: "429 too many requests").headline == "Limit reached, try again after the reset", "usage-limit: no reset time, none invented")
check(ErrorKindLogic.resetTime("limit reached ∙ resets 11:30am (Europe/London)") == "11:30 am (Europe/London)", "reset: zone kept")
let now = Date(timeIntervalSince1970: 1_700_000_000)
check(ErrorKindLogic.resetTime("Claude AI usage limit reached|1700003600", now: now) != nil, "reset: epoch becomes a time")
check(ErrorKindLogic.resetTime("Claude AI usage limit reached|1699990000", now: now) == nil, "reset: a past epoch is dropped")

// not-started: "<name> is not installed" + the install command
let ns = ErrorKindLogic.notice(kind: "not-started", engine: "codex", message: "ENOENT")
check(ns.headline == "Codex is not installed" && ns.command == "npm install -g @openai/codex" && ns.actionLabel == "Copy install command", "not-started: provider and install command")
check(ErrorKindLogic.notice(kind: "not-started", engine: "codex", message: nil, install: "brew install codex").command == "brew install codex", "not-started: the command belayd found wins")

// other: a short message and Show details
let other = ErrorKindLogic.notice(kind: "other", engine: "claude", message: "Something odd")
check(other.headline == "I couldn't finish. Something odd" && other.command == nil && other.details == nil && other.actionLabel == nil, "other: a short message needs no details")
let longMsg = "Connection reset by peer. " + String(repeating: "stack frame ", count: 40)
let long = ErrorKindLogic.notice(kind: "other", engine: "claude", message: longMsg)
check(long.headline == "I couldn't finish. Connection reset by peer." && long.details == longMsg.trimmingCharacters(in: .whitespaces) && long.actionLabel == "Show details", "other: first sentence shown, full text behind Show details")
check(ErrorKindLogic.notice(kind: nil, engine: nil, message: "  ").headline == "I couldn't finish. The agent stopped.", "missing kind and text: safe default")

if failures > 0 { print("\(failures) failed"); exit(1) }
print("all passed")
