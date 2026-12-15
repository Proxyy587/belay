import Foundation

// Pure logic of the Context section: decoding what belayd sends, the bar's segments, and the words. Nothing unknown is drawn.
nonisolated(unsafe) var failed = 0
func check(_ ok: Bool, _ what: String) { if ok { print("ok    \(what)") } else { print("FAIL  \(what)"); failed += 1 } }

let json = #"""
{"id":"ws-abc123","engine":"claude","model":"claude-opus-5","windowTokens":200000,"usedTokens":52000,"percent":26,
 "autoCompact":{"enabled":true,"atTokens":167000},"source":"agent",
 "categories":[{"id":"systemPrompt","label":null,"tokens":3100},{"id":"messages","label":null,"tokens":31500},{"id":"mcpTools","label":null,"tokens":null},
   {"id":"other","label":"Mystery","tokens":500},{"id":"free","label":null,"tokens":113000},{"id":"buffer","label":null,"tokens":35000}],
 "mcpTools":[{"name":"click","detail":"browser","tokens":310},{"name":"screenshot","detail":"browser","tokens":640},{"name":"odd","detail":null,"tokens":null}],
 "memoryFiles":[{"name":"/Users/me/belay/CLAUDE.md","detail":"Project","tokens":1900}],"customAgents":[],"skills":[]}
"""#
let b = try! JSONDecoder().decode(ContextBreakdownDTO.self, from: Data(json.utf8))
check(b.usedTokens == 52000 && b.autoCompact.atTokens == 167000 && b.categories.count == 6, "decode: the answer as belayd sends it")
check(ContextLogic.headline(b) == "52k of 200k tokens", "words: used of window")
check(ContextLogic.usedWord(b) == "26% used", "words: percent used")
check(ContextLogic.known(b).count == 5, "known: a category with no number is left out, not shown as zero")
let seg = ContextLogic.segments(b)
check(seg.map(\.id) == ["systemPrompt", "messages", "other"], "bar: used categories only, free space and buffer are the empty track")
check(abs(seg[1].fraction - 31500.0 / 200000.0) < 1e-9, "bar: a segment is its share of the window")
check(ContextLogic.percent(31500, of: 200000) == "16%" && ContextLogic.percent(400, of: 200000) == "<1%" && ContextLogic.percent(0, of: 200000) == "0%", "words: category percent")
check(ContextLogic.name(b.categories[3]) == "Mystery" && ContextLogic.name(b.categories[0]) == "System prompt", "words: the agent's own name for an unknown category")
check(ContextLogic.autoCompactWord(b) == "Auto-compacts at 167k", "words: auto-compact threshold")
check(ContextLogic.sorted(b.mcpTools).map(\.name) == ["screenshot", "click", "odd"], "list: biggest first, no-number last")
check(ContextLogic.shortPath("/Users/me/belay/CLAUDE.md") == "belay/CLAUDE.md" && ContextLogic.shortPath("CLAUDE.md") == "CLAUDE.md", "words: short path")

let over = ContextBreakdownDTO(id: "w", engine: "claude", model: nil, windowTokens: 100, usedTokens: 130, percent: 100, autoCompact: ContextAutoCompactDTO(enabled: nil, atTokens: nil), source: "agent",
    categories: [ContextCategoryDTO(id: "messages", label: nil, tokens: 90), ContextCategoryDTO(id: "skills", label: nil, tokens: 40)], mcpTools: [], memoryFiles: [], customAgents: [], skills: [])
check(ContextLogic.segments(over).reduce(0) { $0 + $1.fraction } <= 1.0000001, "bar: never wider than the whole bar")
check(ContextLogic.autoCompactWord(over) == nil, "words: auto-compact not said, not shown")

let meter = ContextBreakdownDTO(id: "w", engine: "codex", model: nil, windowTokens: 400000, usedTokens: 40000, percent: 10, autoCompact: ContextAutoCompactDTO(enabled: nil, atTokens: nil), source: "meter",
    categories: [], mcpTools: [], memoryFiles: [], customAgents: [], skills: [])
check(ContextLogic.segments(meter).isEmpty && ContextLogic.partialNote(meter) != nil && ContextLogic.hasAnything(meter), "meter: figures, no segments, a note that says why")
let none = ContextBreakdownDTO(id: "w", engine: "claude", model: nil, windowTokens: nil, usedTokens: nil, percent: nil, autoCompact: ContextAutoCompactDTO(enabled: nil, atTokens: nil), source: "none",
    categories: [], mcpTools: [], memoryFiles: [], customAgents: [], skills: [])
check(!ContextLogic.hasAnything(none) && ContextLogic.headline(none) == nil && ContextLogic.usedWord(none) == nil && ContextLogic.segments(none).isEmpty, "none: nothing is drawn")
check(!ContextLogic.hasAnything(nil), "no answer yet: nothing is drawn")

exit(failed == 0 ? 0 : 1)
