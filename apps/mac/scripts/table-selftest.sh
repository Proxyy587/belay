#!/bin/bash
# Checks the pure parts of Markdown tables in chat (ChatTable.swift) with swiftc; no window needed.
set -e
d=$(mktemp -d); here=$(cd "$(dirname "$0")/.." && pwd)
{ echo "import Foundation"; sed -n "/^enum ChatTableLogic/,/^struct ChatTableView/p" "$here/Sources/Belay/BaseCamp/ChatTable.swift" | sed "\$d"; } > "$d/logic.swift"
cat > "$d/main.swift" <<'SW'
import Foundation
var fails = 0
func check(_ ok: Bool, _ m: String) { if !ok { print("FAIL \(m)"); fails += 1 } }
let t = "Three fit:\n\n| Tool | Per seat | Gmail |\n|---|--:|:-:|\n| Hatch | $20 | Yes |\n| Plain \\| sight | $24 | Yes |\n\nPick Hatch."
let s = ChatTableLogic.split(t)
check(s.count == 3, "three segments, got \(s.count)")
if case .table(let tb) = s[1] {
  check(tb.header == ["Tool", "Per seat", "Gmail"], "header")
  check(tb.rows.count == 2, "rows")
  check(tb.rows[1][0] == "Plain | sight", "escaped pipe")
  check(tb.align == [0, 2, 1], "alignment")
} else { check(false, "middle is a table") }
check(ChatTableLogic.split("a | b\nno separator").count == 1, "no separator, no table")
check(ChatTableLogic.split("| a | b |\n|---|\n| 1 | 2 |").count == 1, "mismatched separator is prose")
let short = ChatTableLogic.split("a|b\n-|-\n1|")
if case .table(let tb) = short[0] { check(tb.rows[0] == ["1", ""], "short row padded") } else { check(false, "short table") }
print(fails == 0 ? "table-selftest: PASS" : "table-selftest: FAIL"); exit(fails == 0 ? 0 : 1)
SW
swiftc -O "$d/logic.swift" "$d/main.swift" -o "$d/t" 2>&1 | grep -v warning || true
"$d/t"
