import Foundation

nonisolated(unsafe) var failed = 0
func check(_ ok: Bool, _ what: String) { if ok { print("ok   \(what)") } else { print("FAIL \(what)"); failed += 1 } }

let apps: [ConnectAppsLogic.Facts] = [
    .init(id: "github", name: "GitHub", blurb: "Issues, pull requests, and code", category: "Code"),
    .init(id: "slack", name: "Slack", blurb: "Post updates and read channels", category: "Communication"),
    .init(id: "notion", name: "Notion", blurb: "Search, read and write pages", category: "Productivity"),
]
check(ConnectAppsLogic.filter(apps, query: "", category: "All") == ["github", "slack", "notion"], "all shows everything in order")
check(ConnectAppsLogic.filter(apps, query: "", category: "Code") == ["github"], "category narrows")
check(ConnectAppsLogic.filter(apps, query: "  SLACK ", category: "All") == ["slack"], "search ignores case and spaces")
check(ConnectAppsLogic.filter(apps, query: "pull", category: "All") == ["github"], "search reads the blurb")
check(ConnectAppsLogic.filter(apps, query: "pull", category: "Communication").isEmpty, "search and category both apply")
check(ConnectAppsLogic.connected(name: "GitHub", connectorNames: ["github"]), "connected matches by name, any case")
check(!ConnectAppsLogic.connected(name: "Slack", connectorNames: ["github"]), "not connected when absent")
check(ConnectAppsLogic.ready(keys: ["A", "B"], values: ["A": "x", "B": "y"]), "ready when every field has text")
check(!ConnectAppsLogic.ready(keys: ["A", "B"], values: ["A": "x", "B": "  "]), "blank field blocks Save")
check(!ConnectAppsLogic.ready(keys: [], values: [:]), "no fields is never ready")
exit(failed == 0 ? 0 : 1)
