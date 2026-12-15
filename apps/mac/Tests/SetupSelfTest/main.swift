// Self-test for the provider setup rows (T-04F): decoding what belayd sends, the dot, the command to copy, the Test line, and when the
// first-run welcome lets the person continue. Run: apps/mac/scripts/setup-selftest.sh
import Foundation

nonisolated(unsafe) var failures = 0
func check(_ ok: Bool, _ what: String) { print(ok ? "ok    \(what)" : "FAIL  \(what)"); if !ok { failures += 1 } }

func setup(_ json: String) -> ProviderSetupDTO? { try? JSONDecoder().decode(ProviderSetupDTO.self, from: Data(json.utf8)) }
func row(_ state: String, id: String = "claude", install: String? = nil, signin: String? = nil, version: String? = nil, kind: String = "cli") -> ProviderSetupDTO {
    let i = install.map { #"{"command":"\#($0)","url":"https://x.test"}"# } ?? "null"
    let s = signin.map { #"{"command":"\#($0)"}"# } ?? "null"
    let v = version.map { "\"\($0)\"" } ?? "null"
    return setup(#"{"id":"\#(id)","kind":"\#(kind)","name":"Claude Code","state":"\#(state)","version":\#(v),"path":null,"install":\#(i),"signin":\#(s),"detail":null}"#)!
}

// Decoding: exactly what protocol v1 sends
let ready = row("ready", version: "2.1.311 (Claude Code)")
check(ready.state == "ready" && ready.version == "2.1.311 (Claude Code)" && ready.install == nil, "decodes a ready row")
let missing = row("not-installed", id: "codex", install: "npm install -g @openai/codex")
check(missing.install?.command == "npm install -g @openai/codex" && missing.install?.url == "https://x.test", "decodes the install command and page")
let out = row("needs-signin", signin: "/opt/homebrew/bin/claude auth login")
check(out.signin?.command == "/opt/homebrew/bin/claude auth login", "decodes the sign-in command")
let t = try? JSONDecoder().decode(ProviderTestDTO.self, from: Data(#"{"id":"claude","ok":true,"errorKind":null,"message":"Claude answered in 2.1 s.","model":"haiku","ms":2100}"#.utf8))
check(t?.ok == true && t?.errorKind == nil && t?.ms == 2100, "decodes a test result")
check(setup(#"{"id":"x"}"#) == nil, "a malformed row is refused, not guessed")

// The dot and the words
check(SetupLogic.dot(ready) == .ready, "ready: green dot")
check(SetupLogic.dot(out) == .attention, "needs sign-in: amber dot")
check(SetupLogic.dot(row("error")) == .error, "error: red dot")
check(SetupLogic.dot(missing) == .off, "not installed: grey dot")
check(SetupLogic.stateWord(ready) == "Ready" && SetupLogic.stateWord(out) == "Needs sign-in" && SetupLogic.stateWord(missing) == "Not installed" && SetupLogic.stateWord(row("error")) == "Error", "state words")
check(SetupLogic.stateWord(setup(#"{"id":"a","kind":"cli","name":"A","state":"surprise","version":null,"path":null,"install":null,"signin":null,"detail":null}"#)!) == "Unknown", "an unknown state says Unknown, never Ready")
check(SetupLogic.dot(setup(#"{"id":"a","kind":"cli","name":"A","state":"surprise","version":null,"path":null,"install":null,"signin":null,"detail":null}"#)!) == .error, "an unknown state is not a green dot")

// The command to copy: install when missing, sign-in when signed out, nothing when ready
check(SetupLogic.command(missing) == "npm install -g @openai/codex", "not installed copies the install command")
check(SetupLogic.command(out) == "/opt/homebrew/bin/claude auth login", "needs sign-in copies the sign-in command")
check(SetupLogic.command(ready) == nil, "ready has nothing to copy")
check(SetupLogic.command(row("not-installed", install: "See the docs")) == nil, "a 'See the docs' line is not a command to copy")
check(SetupLogic.command(row("error", signin: "claude auth login")) == "claude auth login", "an error row with a sign-in command still offers it")
check(SetupLogic.command(row("not-installed", kind: "acp-custom")) == nil, "a custom agent with no command has nothing to copy")

check(SetupLogic.page(missing)?.absoluteString == "https://x.test", "a missing provider has an install page")
check(SetupLogic.page(ready) == nil, "a ready provider has no install page")

// Version: the first word of a long version line, none when absent
check(SetupLogic.version(ready) == "2.1.311", "version is the number, not 'Claude Code'")
check(SetupLogic.version(row("ready")) == nil, "no version, no version text")

// The Test line under the row
let ok = ProviderTestDTO(id: "claude", ok: true, errorKind: nil, message: "Claude answered in 2.1 s.", model: "haiku", ms: 2100)
let bad = ProviderTestDTO(id: "claude", ok: false, errorKind: "login", message: "Claude Code is not signed in. Run its sign-in command, then test again.", model: nil, ms: 90)
check(SetupLogic.testLine(ok) == "Working", "a passing test says Working")
check(SetupLogic.testLine(bad) == bad.message, "a failing test shows belayd's own plain sentence")
check(SetupLogic.testLine(ProviderTestDTO(id: "x", ok: false, errorKind: nil, message: "  ", model: nil, ms: 0)) == "The check failed.", "an empty failure message still says something")

// The welcome: continue only once one provider is Ready
check(!SetupLogic.canContinue([]), "welcome: nothing found, cannot continue")
check(!SetupLogic.canContinue([missing, out]), "welcome: nothing ready, cannot continue")
check(SetupLogic.canContinue([missing, out, ready]), "welcome: one ready is enough")
check(SetupLogic.found([missing, out, ready]).map(\.id) == ["claude", "claude"] && SetupLogic.found([missing]).isEmpty, "welcome: found means installed, not 'not-installed'")
check(SetupLogic.readyCount([missing, out, ready, ready]) == 2, "ready count")

// Choosing an agent for a buddy (T-05F): only Ready ones can be picked; the rest say why
let codexOff = row("not-installed", id: "codex", install: "npm install -g @openai/codex")
check(SetupLogic.pickable([missing, out, ready]).map(\.id) == ["claude"], "pick: only Ready providers are selectable")
check(SetupLogic.whyNot(codexOff) == "Claude Code is not installed", "pick: not installed says so")
check(SetupLogic.whyNot(out) == "Claude Code needs sign-in", "pick: signed out says so")
check(SetupLogic.whyNot(ready) == nil, "pick: a Ready provider has no reason")
check(SetupLogic.unavailable([missing, out, ready]).count == 2, "pick: the others are listed with reasons")
check(SetupLogic.unavailableLines([missing, codexOff, out]) == ["Needs sign-in: Claude Code", "Not installed: Claude Code, Claude Code"], "pick: reasons grouped into one line each")
check(SetupLogic.unavailableLines([ready]).isEmpty, "pick: nothing to explain when all are Ready")

print(failures == 0 ? "setup-selftest: PASS" : "setup-selftest: \(failures) FAILED")
exit(failures == 0 ? 0 : 1)
