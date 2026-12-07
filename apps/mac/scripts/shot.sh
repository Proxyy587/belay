#!/bin/bash
# Screenshot Belay's biggest window to the path given (default $TMPDIR/belay.png). A feedback-loop helper: run.sh, then this, then look.
out="${1:-${TMPDIR:-/tmp}/belay.png}"
id=$(swift - <<'SW'
import CoreGraphics
let l = CGWindowListCopyWindowInfo([.optionAll], kCGNullWindowID) as! [[String: Any]]
var best = (0, 0.0)
for w in l where (w[kCGWindowOwnerName as String] as? String) == "Belay" {
  let b = w[kCGWindowBounds as String] as! [String: Double]; let a = b["Width"]! * b["Height"]!
  if a > best.1 { best = (w[kCGWindowNumber as String] as! Int, a) }
}
print(best.0)
SW
)
screencapture -x -o -l "$id" "$out" && echo "$out"
