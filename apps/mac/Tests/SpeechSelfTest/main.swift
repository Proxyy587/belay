// Self-test for what is read aloud. Run: apps/mac/scripts/speech-selftest.sh
import Foundation

nonisolated(unsafe) var failures = 0
func check(_ ok: Bool, _ what: String) { print(ok ? "ok    \(what)" : "FAIL  \(what)"); if !ok { failures += 1 } }

let md = """
# Plan

- **Fix** the `login` bug
1. Read [the docs](https://example.com/docs) first
> quoted line

```swift
let secret = 42
```

See https://example.com/x for more. ![chart](a.png)
---
| a | b |
"""
let p = SpeechLogic.plain(md)
check(!p.contains("let secret"), "code is not read")
check(p.contains("A code block is on screen."), "a code block is announced once")
check(p.contains("Fix the login bug"), "bold and code marks are dropped")
check(p.contains("Read the docs first") && !p.contains("example.com/docs"), "a link reads as its words")
check(p.contains("See a link for more."), "a bare address reads as 'a link'")
check(!p.contains("chart") && !p.contains("!["), "images are dropped")
check(!p.contains("#") && !p.contains("---") && !p.contains("1."), "headings, rules and list marks are dropped")
check(SpeechLogic.plain("") == "", "empty stays empty")
let long = String(repeating: "A sentence goes here. ", count: 400)
let s = SpeechLogic.spoken(long)
check(s.count < 4100 && s.hasSuffix("The rest is on screen."), "long replies are cut at a sentence")
check(SpeechLogic.spoken("Short.") == "Short.", "short replies are read whole")
print(failures == 0 ? "all passed" : "\(failures) failed")
exit(failures == 0 ? 0 : 1)
