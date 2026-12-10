import Foundation

nonisolated(unsafe) var failed = 0
func check(_ ok: Bool, _ what: String) { if ok { print("ok    \(what)") } else { print("FAIL  \(what)"); failed += 1 } }

let t0 = Date(timeIntervalSince1970: 1000)
func c(_ id: String, _ needs: Bool, _ age: Double) -> ComposerFlow.Candidate { .init(id: id, needsYou: needs, createdAt: t0.addingTimeInterval(age)) }

// send and go next
let all = [c("a", true, 3), c("b", false, 2), c("c", true, 1), c("d", true, 0)]
check(ComposerFlow.nextNeedsYou(after: "a", in: all) == "c", "next skips threads that do not need you")
check(ComposerFlow.nextNeedsYou(after: "d", in: all) == "a", "wraps round to the newest")
check(ComposerFlow.nextNeedsYou(after: "b", in: all) == "c", "from a thread that does not need you: the next one down the list")
check(ComposerFlow.nextNeedsYou(after: "a", in: [c("a", true, 1)]) == nil, "only this thread: stays")
check(ComposerFlow.nextNeedsYou(after: "a", in: [c("a", false, 1), c("b", false, 0)]) == nil, "nothing needs you: stays")
check(ComposerFlow.nextNeedsYou(after: "x", in: all) == "a", "unknown current: the first that needs you")
check(ComposerFlow.nextNeedsYou(after: "a", in: []) == nil, "empty list")

// recall
var r = PromptRecall()
let sent = ["one", "two", "three"]
check(r.up(draft: "typing", sent: sent) == nil, "up with text in the box is left to the box")
check(r.up(draft: "", sent: []) == nil, "nothing sent yet")
check(r.up(draft: "", sent: sent) == "three", "up recalls the last prompt")
check(r.up(draft: "three", sent: sent) == "two", "up again goes older")
check(r.up(draft: "two", sent: sent) == "one", "and older")
check(r.up(draft: "one", sent: sent) == "one", "stops at the oldest")
check(r.down(sent: sent) == "two", "down goes newer")
check(r.down(sent: sent) == "three", "newer")
check(r.down(sent: sent) == "", "past the newest: back to what was typed")
check(!r.active && r.down(sent: sent) == nil, "walk ended")
var r2 = PromptRecall()
check(r2.up(draft: "  \n", sent: ["", "x"]) == "x", "blank prompts are skipped; whitespace counts as empty")

// stash
var st = PromptStash()
check(!st.put("   "), "an empty draft is not stashed")
st.put("first", id: "1"); st.put("second", id: "2")
check(st.entries.map(\.id) == ["2", "1"], "newest first")
st.put("first", id: "3")
check(st.entries.map(\.id) == ["3", "2"], "the same text is not kept twice")
check(st.take("2") == "second" && st.entries.count == 1, "take removes and returns")
check(st.take("nope") == nil, "unknown id")
for i in 0..<30 { st.put("d\(i)", id: "x\(i)") }
check(st.entries.count == PromptStash.limit && st.entries.first?.text == "d29", "capped at the limit, newest kept")
let enc = try JSONEncoder().encode(st)
check((try? JSONDecoder().decode(PromptStash.self, from: enc)) == st, "survives a restart (JSON round trip)")
check(PromptStash.preview("a\nb") == "a b" && PromptStash.preview(String(repeating: "x", count: 200)).count == 80, "preview is one short line")

// hash and at
check(HashLogic.query("see #12") == "12" && HashLogic.query("a#b") == nil && HashLogic.query("#") == "" && HashLogic.query("#12 ok") == nil, "hash query")
check(HashLogic.replacing("see #12", with: "x#12 ") == "see x#12 ", "hash replace")
let ws = [MentionRank.WorkspaceRef(id: "w1", title: "Fix login", branch: "fix/login"), .init(id: "w2", title: "Docs", branch: "docs/home"), .init(id: "w3", title: "Me", branch: "me")]
let ms = [MentionRank.ModelRef(id: "opus", name: "Opus", agent: "claude")]
check(MentionRank.at("", workspaces: ws, models: ms).count == 3, "empty query lists workspaces")
check(MentionRank.at("", workspaces: ws, models: ms).allSatisfy { $0.kind == .workspace }, "models only when asked for")
check(MentionRank.at("log", workspaces: ws, models: ms).first?.insert == "@fix/login ", "workspace is written as its branch")
check(MentionRank.at("op", workspaces: ws, models: ms).first?.kind == .model, "models complete by name")
check(MentionRank.at("", workspaces: ws, models: [], excluding: "w1").map(\.key).contains("w1") == false, "not the thread you are in")
let prs = [MentionRank.PullRef(number: 12, title: "Add search", repo: "a/b", author: "x"), .init(number: 120, title: "Fix", repo: "a/b", author: "y"), .init(number: 5, title: "Search more", repo: "a/b", author: "z")]
check(MentionRank.hash("12", pulls: prs).map(\.key) == ["a/b#12", "a/b#120"], "number exact then prefix")
check(MentionRank.hash("search", pulls: prs).count == 2, "by words of the title")
check(MentionRank.hash("zzz", pulls: prs).isEmpty, "no match")
check(MentionRank.hash("12", pulls: prs).first?.insert == "a/b#12 ", "a pull request is written as repo#number")

// cite
check(CiteLogic.appending("  ", to: "x") == nil, "nothing selected")
check(CiteLogic.appending("a\nb", to: "") == "> a\n> b\n\n", "quote into an empty box")
check(CiteLogic.appending("a", to: "why?") == "why?\n\n> a\n\n", "quote after what you typed")
check(CiteLogic.appending("a", to: "why?\n\n") == "why?\n\n> a\n\n", "no extra blank lines")

print(failed == 0 ? "composer self-test: PASS" : "composer self-test: \(failed) FAILED")
exit(failed == 0 ? 0 : 1)
