// Self-test for the failed-turn messages. Run: apps/mac/scripts/errorkind-selftest.sh
import Foundation

nonisolated(unsafe) var failures = 0
func check(_ ok: Bool, _ what: String) { print(ok ? "ok    \(what)" : "FAIL  \(what)"); if !ok { failures += 1 } }

let login = ErrorKindLogic.notice(kind: "login", engine: "claude", message: "Not logged in")
check(login.headline == "Sign in to Claude Code to continue.", "login: headline names the provider")
check(login.command == "claude auth login" && login.actionLabel == "Copy command", "login: exact command and a copy action")
check(ErrorKindLogic.notice(kind: "login", engine: "codex", message: nil).command == "codex login", "login: codex command")
let noCmd = ErrorKindLogic.notice(kind: "login", engine: "mystery", message: nil)
check(noCmd.command == nil && noCmd.actionLabel == nil && noCmd.headline == "Sign in to mystery to continue.", "login: unknown engine has no invented command")

let limit = ErrorKindLogic.notice(kind: "usage-limit", engine: "claude", message: "5-hour limit reached ∙ resets 3pm")
check(limit.headline == "Limit reached, try again after reset." && limit.detail == "Resets 3pm", "usage-limit: shows the reset time given")
check(ErrorKindLogic.notice(kind: "usage-limit", engine: "claude", message: "429 too many requests").detail == nil, "usage-limit: no reset time, none invented")
check(ErrorKindLogic.resetPhrase("limit reached ∙ resets 11:30am (Europe/London)") == "Resets 11:30am (Europe/London)", "reset: zone kept")
let now = Date(timeIntervalSince1970: 1_700_000_000)
check(ErrorKindLogic.resetPhrase("Claude AI usage limit reached|1700003600", now: now)?.hasPrefix("Resets ") == true, "reset: epoch becomes a time")
check(ErrorKindLogic.resetPhrase("Claude AI usage limit reached|1699990000", now: now) == nil, "reset: a past epoch is dropped")

let ns = ErrorKindLogic.notice(kind: "not-started", engine: "codex", message: "ENOENT")
check(ns.headline == "Couldn't start Codex." && ns.command == "npm install -g @openai/codex", "not-started: provider and install command")
let other = ErrorKindLogic.notice(kind: "other", engine: "claude", message: "Something odd")
check(other.headline == "I couldn't finish. Something odd" && other.command == nil, "other: the error text")
check(ErrorKindLogic.notice(kind: nil, engine: nil, message: "  ").headline == "I couldn't finish. The agent stopped.", "missing kind and text: safe default")

if failures > 0 { print("\(failures) failed"); exit(1) }
print("all passed")
