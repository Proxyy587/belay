import Foundation

nonisolated(unsafe) var failed = 0
func check(_ ok: Bool, _ what: String) { if ok { print("ok    \(what)") } else { print("FAIL  \(what)"); failed += 1 } }

check(RouterLogic.value(nil) == "", "no choice is the empty value")
check(RouterLogic.value(RouteChoiceDTO(engine: "claude", model: nil)) == "claude", "agent only")
check(RouterLogic.value(RouteChoiceDTO(engine: "claude", model: "opus")) == "claude|opus", "agent and model")
check(RouterLogic.choice("") == nil, "empty means the chat's own")
check(RouterLogic.choice("codex|gpt-5") == RouteChoiceDTO(engine: "codex", model: "gpt-5"), "round trip with a model")
check(RouterLogic.choice("p-ollama|llama3:8b") == RouteChoiceDTO(engine: "p-ollama", model: "llama3:8b"), "a model id with a colon survives")
check(RouterLogic.choice("opencode") == RouteChoiceDTO(engine: "opencode", model: nil), "round trip without a model")

let opts = RouterLogic.options([(id: "claude", name: "Claude Code", models: [(id: "opus", name: "Opus")]), (id: "codex", name: "Codex", models: [])])
check(opts.map(\.value) == ["", "claude", "claude|opus", "codex"], "options list the agent, then its models")
check(RouterLogic.withCurrent(opts, current: "gone|x").last?.title.hasSuffix("(not available)") == true, "a removed agent still shows, marked")
check(RouterLogic.withCurrent(opts, current: "claude").count == opts.count, "a present one adds nothing")

let json = #"{"enabled":true,"rules":{"code":{"engine":"codex","model":"gpt-5"},"quick":null}}"#.data(using: .utf8)!
let p = try! JSONDecoder().decode(RoutePolicyDTO.self, from: json)
check(p.enabled && p.rules["code"]??.engine == "codex" && p.rules["quick"]! == nil, "policy with null rules decodes")

let prev = RoutePreviewDTO(kind: "code", why: "it names a file (a.ts)", choice: RouteChoiceDTO(engine: "codex", model: "gpt-5"))
check(RouterLogic.previewLine(prev) == "Code, because it names a file (a.ts). It would go to codex · gpt-5.", "preview sentence")
check(RouterLogic.previewLine(RoutePreviewDTO(kind: "quick", why: "it is short and plain", choice: nil)).hasSuffix("the chat's own choice."), "no rule says so")

print(failed == 0 ? "router self-test: PASS" : "router self-test: \(failed) FAILED")
exit(failed == 0 ? 0 : 1)
