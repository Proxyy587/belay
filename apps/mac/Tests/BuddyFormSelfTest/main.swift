// Self-test for the New buddy sheet and the buddy profile form (T-05F): which providers can be picked and why not, the model list, the
// approval-level words, the smallest save, and the checks before Save. Run: apps/mac/scripts/buddyform-selftest.sh
import Foundation

nonisolated(unsafe) var failures = 0
func check(_ ok: Bool, _ what: String) { print(ok ? "ok    \(what)" : "FAIL  \(what)"); if !ok { failures += 1 } }

func p(_ id: String, _ name: String, _ state: String, kind: String = "cli", detail: String? = nil) -> ProviderSetupDTO {
    let d = detail.map { "\"\($0)\"" } ?? "null"
    return try! JSONDecoder().decode(ProviderSetupDTO.self, from: Data(#"{"id":"\#(id)","kind":"\#(kind)","name":"\#(name)","state":"\#(state)","version":null,"path":null,"install":null,"signin":null,"detail":\#(d)}"#.utf8))
}
let setup = [p("claude", "Claude Code", "ready"), p("codex", "Codex", "not-installed"), p("opencode", "OpenCode", "needs-signin"), p("p-ollama", "Ollama", "ready", kind: "api-key"), p("amp", "Amp", "error")]

// Providers: only Ready ones can be picked, the others say why
let choices = BuddyForm.providerChoices(setup)
check(choices.map(\.id) == ["claude", "codex", "opencode", "p-ollama", "amp"], "every provider is listed, in the core's order")
check(choices.filter(\.ready).map(\.id) == ["claude", "p-ollama"], "only Ready providers are selectable")
check(choices.first { $0.id == "codex" }?.reason == "Not installed", "not installed says so")
check(choices.first { $0.id == "opencode" }?.reason == "Not signed in", "needs sign-in says so")
check(choices.first { $0.id == "amp" }?.reason == "Belay couldn't check it", "an error says so")
check(choices.first { $0.id == "claude" }?.reason == nil, "a Ready provider has no reason")
check(BuddyForm.canPick("claude", in: setup) && !BuddyForm.canPick("codex", in: setup) && !BuddyForm.canPick("nope", in: setup), "canPick: ready yes, not ready no, unknown no")
check(BuddyForm.canPick("", in: setup), "no provider (the app's choice) is always allowed")

// Models: the agent's default first, then what it listed; none listed means a text box
let known = [(id: "sonnet", name: "Sonnet"), (id: "haiku", name: "Haiku")]
let opts = BuddyForm.modelOptions(known)
check(opts.map(\.value) == ["", "sonnet", "haiku"] && opts[0].title == "Agent's default" && opts[1].title == "Sonnet", "model list: default first, then the agent's own")
check(BuddyForm.modelOptions([]).map(\.value) == [""], "no known models: only the default")
check(BuddyForm.needsTypedModel(known: []) && !BuddyForm.needsTypedModel(known: known), "a provider that lists no models gets a text box")
check(BuddyForm.modelOptions(known, keeping: "gpt-9").map(\.value) == ["", "sonnet", "haiku", "gpt-9"], "a saved model the agent no longer lists is kept so it is not silently dropped")

// Approval level: three levels, plain words, the floor stated once
check(BuddyForm.Level.allCases.map(\.rawValue) == ["ask", "edits", "routine"], "levels match the core's ask, edits, routine")
check(BuddyForm.Level.ask.title == "Ask me every time", "ask: plain title")
check(BuddyForm.Level.edits.title.contains("Edit files") && BuddyForm.Level.routine.title.contains("routine commands"), "edits and routine say what they allow")
check(BuddyForm.Level.allCases.allSatisfy { !$0.title.isEmpty && !$0.detail.isEmpty }, "every level has a title and a line")
check(BuddyForm.floorNote.contains("always ask"), "the floor note says some things always ask")
check(BuddyForm.Level(rawValue: "weird") == nil && BuddyForm.level("weird") == .ask, "an unknown level reads as the careful one")

// Draft: the smallest save
let base = BuddyDraft(name: "Cap", role: "Captain", description: "Be the captain.", provider: "claude", model: "haiku", folder: "/work", level: "ask")
check(base.patch(from: base).isEmpty && !base.dirty(from: base), "nothing changed: nothing to save")
var d = base; d.description = "Be the cook."
check(d.patch(from: base) == ["description": "Be the cook."] && d.dirty(from: base), "one field changed: only that field is sent")
d = base; d.name = "  Captain  "; d.role = "Leads"
check(d.patch(from: base) == ["name": "Captain", "job": "Leads"], "name and role are trimmed and sent")
d = base; d.provider = ""; d.model = ""; d.folder = ""
check(d.patch(from: base) == ["provider": "", "model": "", "folder": ""], "clearing a field sends an empty string")
d = base; d.provider = "codex"
check(d.patch(from: base)["model"] == "", "changing the agent clears the model: another agent does not know that model id")
d = base; d.level = "edits"
check(d.patch(from: base).isEmpty && d.levelChanged(from: base) && d.dirty(from: base), "the level is not in the patch (it has its own request) but makes the form dirty")

// Draft: checks before Save
check(base.problem(setup: setup) == nil, "a good form has no problem")
d = base; d.name = "   "
check(d.problem(setup: setup) == "Give it a name.", "empty name")
d = base; d.name = String(repeating: "x", count: 25)
check(d.problem(setup: setup) == "A name is at most 24 characters.", "long name")
d = base; d.role = String(repeating: "x", count: 81)
check(d.problem(setup: setup) == "The one-line role is at most 80 characters.", "long role")
d = base; d.description = String(repeating: "x", count: 4001)
check(d.problem(setup: setup) == "The job description is at most 4000 characters.", "long description")
d = base; d.folder = "work/project"
check(d.problem(setup: setup) == "A folder must be a full path, like /Users/you/project.", "relative folder")
d = base; d.folder = "~/project"
check(d.problem(setup: setup) == nil, "a ~ folder is a full path the core can use")
d = base; d.provider = "codex"
check(d.problem(setup: setup) == "Codex is not installed. Pick an agent that is Ready.", "a not-Ready agent cannot be saved")
var keepsOld = base; keepsOld.provider = "codex"
check(keepsOld.problem(setup: setup, original: keepsOld) == nil, "a buddy already on an agent that went not-Ready can still save other changes")

// Create: what is sent
let spec = BuddyForm.createSpec(BuddyDraft(name: " Cap ", role: "", description: "", provider: "", model: "", folder: "", level: "ask"), sprite: "pip")
check(spec as NSDictionary == ["name": "Cap", "sprite": "pip", "job": "", "tiers": ["observe"]] as NSDictionary, "a blank buddy sends only name, face, role and the careful reach")
let spec2 = BuddyForm.createSpec(BuddyDraft(name: "Cap", role: "Leads", description: "Be it.", provider: "claude", model: "haiku", folder: "/w", level: "edits"), sprite: "pip")
check(spec2["provider"] as? String == "claude" && spec2["model"] as? String == "haiku" && spec2["folder"] as? String == "/w" && spec2["autonomy"] as? String == "edits" && spec2["description"] as? String == "Be it.", "a filled form sends everything it has")
check(BuddyForm.createSpec(BuddyDraft(name: "Cap", role: "", description: "", provider: "", model: "", folder: "", level: "ask"), sprite: "pip")["autonomy"] == nil, "the default level is not sent: the core's default is already the careful one")

// A template buddy is made by the core; what the sheet chose is applied after
let after = BuddyForm.followUp(BuddyDraft(name: "", role: "", description: "", provider: "claude", model: "haiku", folder: "", level: "edits"))
check(after.patch == ["provider": "claude", "model": "haiku"] && after.level == "edits", "follow-up carries agent, model and level")
let none = BuddyForm.followUp(BuddyDraft(name: "", role: "", description: "", provider: "", model: "", folder: "", level: "ask"))
check(none.patch.isEmpty && none.level == nil, "nothing chosen: nothing to apply")

let tpl = BuddyDraft(name: "Reviewer", role: "Reviews code changes", description: "Reviews.", provider: "", model: "", folder: "", level: "ask")
var edited = tpl; edited.description = "Reviews, but only security."; edited.provider = "claude"
let f2 = BuddyForm.followUp(edited, role: tpl)
check(f2.patch == ["description": "Reviews, but only security.", "provider": "claude"], "a role the person edited: the edit is applied after the core makes it, untouched fields are not")
var same = tpl; same.provider = "claude"; same.model = "haiku"
check(BuddyForm.followUp(same, role: tpl).patch == ["provider": "claude", "model": "haiku"], "an untouched role: only agent and model follow")

// Regression: a role's name that a face change overwrote must never be sent as a rename
var overwritten = tpl; overwritten.name = "ziggy"
check(BuddyForm.followUp(overwritten, role: tpl).patch == ["name": "ziggy"], "the follow-up does send a name that differs from the role's (so the sheet must not let a face change touch a role's name)")
check(BuddyForm.followUp(tpl, role: tpl).patch.isEmpty, "a role left exactly as it was sends no follow-up at all")

print(failures == 0 ? "buddyform-selftest: PASS" : "buddyform-selftest: \(failures) FAILED")
exit(failures == 0 ? 0 : 1)
