#!/bin/bash
# Checks version comparison for the "new version is out" card (UpdateChecker.swift, UpdateLogic).
set -e
d=$(mktemp -d); here=$(cd "$(dirname "$0")/.." && pwd)
{ echo "import Foundation"; sed -n '/^enum UpdateLogic/,/^@MainActor/p' "$here/Sources/Belay/MacBridge/UpdateChecker.swift" | sed '$d'; } > "$d/logic.swift"
cat > "$d/main.swift" <<'SW'
import Foundation
var fails = 0
func check(_ ok: Bool, _ m: String) { if !ok { print("FAIL \(m)"); fails += 1 } }
check(UpdateLogic.isNewer("v0.2.0", than: "0.0.1"), "newer minor")
check(UpdateLogic.isNewer("0.10.0", than: "0.9.9"), "ten beats nine")
check(!UpdateLogic.isNewer("v1.0", than: "1.0.0"), "1.0 equals 1.0.0")
check(!UpdateLogic.isNewer("0.0.1", than: "0.0.1"), "same")
check(!UpdateLogic.isNewer("0.0.1", than: "0.1.0"), "older")
check(UpdateLogic.isNewer("1.2.3-beta.1", than: "1.2.2"), "suffix ignored")
check(!UpdateLogic.isNewer("garbage", than: "0.0.1"), "garbage is not newer")
print(fails == 0 ? "update-selftest: PASS" : "update-selftest: FAIL"); exit(fails == 0 ? 0 : 1)
SW
swiftc -O "$d/logic.swift" "$d/main.swift" -o "$d/t" 2>&1 | grep -v warning || true
"$d/t"
