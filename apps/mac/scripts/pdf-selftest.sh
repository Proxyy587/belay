#!/bin/bash
# Checks the pure parts of Save as PDF (ReportPDF.swift): CSV fields and the page built for each report kind.
set -e
d=$(mktemp -d); here=$(cd "$(dirname "$0")/.." && pwd)
{ echo "import Foundation"; sed -n '/^enum ReportPDFLogic/,/^@MainActor final class ReportPDF/p' "$here/Sources/Belay/BaseCamp/ReportPDF.swift" | sed '$d'; } > "$d/logic.swift"
cat > "$d/main.swift" <<'SW'
import Foundation
var fails = 0
func check(_ ok: Bool, _ m: String) { if !ok { print("FAIL \(m)"); fails += 1 } }
check(ReportPDFLogic.csvRow("a,b,c") == ["a", "b", "c"], "plain")
check(ReportPDFLogic.csvRow("\"x, y\",2") == ["x, y", "2"], "quoted comma")
check(ReportPDFLogic.csvRow("\"say \"\"hi\"\"\",z") == ["say \"hi\"", "z"], "doubled quote")
check(ReportPDFLogic.csvRow("a,,c") == ["a", "", "c"], "empty field")
let h = ReportPDFLogic.html(name: "prices.csv", text: "Tool,Price\nHatch,$20\n")
check(h.contains("<th>Tool</th>") && h.contains("<td>Hatch</td>"), "csv table")
check(ReportPDFLogic.html(name: "n.md", text: "<script>x</script>").contains("&lt;script&gt;"), "text is escaped")
check(ReportPDFLogic.html(name: "p.html", text: "<b>x</b>").hasSuffix("<b>x</b>") && ReportPDFLogic.html(name: "p.html", text: "<b>x</b>").contains("Content-Security-Policy"), "html kept, with a policy that blocks fetching")
print(fails == 0 ? "pdf-selftest: PASS" : "pdf-selftest: FAIL"); exit(fails == 0 ? 0 : 1)
SW
swiftc -O "$d/logic.swift" "$d/main.swift" -o "$d/t" 2>&1 | grep -v warning || true
"$d/t"
