// Self-test for theme files and theme contrast. Run: apps/mac/scripts/themes-selftest.sh
import Foundation

nonisolated(unsafe) var failures = 0
func check(_ ok: Bool, _ what: String) { print(ok ? "ok    \(what)" : "FAIL  \(what)"); if !ok { failures += 1 } }
func parse(_ s: String, base: Theme = .midnight) -> Result<ThemeFile.Parsed, ThemeFile.Failure> { ThemeFile.parse(Data(s.utf8), base: base) }

// Built-in themes
check(Theme.presets.count >= 6, "there is a real set of built-in themes")
check(Set(Theme.presets.map(\.name)).count == Theme.presets.count, "preset names are unique")
for t in Theme.presets {
    let bad = ThemeCheck.problems(t)
    check(bad.isEmpty, "\(t.name) passes every contrast check" + (bad.isEmpty ? "" : ": " + bad.map(ThemeCheck.message).joined(separator: " ")))
    check(t.rows == Theme.defaultRows, "\(t.name) leaves the notch rows alone")
}

// Parsing
if case .success(let p) = parse(##"{"name":"Mine","accent":"#abc"}"##) {
    check(p.theme.name == "Mine" && p.theme.accent == "#AABBCC", "short hex expands and upper-cases")
    check(p.theme.ink == Theme.midnight.ink && p.notes.isEmpty, "missing keys keep the base")
} else { check(false, "a minimal file parses") }
if case .success(let p) = parse(##"{"name":"X","textScale":9,"blur":-4,"width":401.4}"##) {
    check(p.theme.textScale == 1.3 && p.theme.blur == 0 && p.theme.width == 401, "numbers are clamped and rounded")
    check(p.notes.count == 2, "each clamp is reported")
} else { check(false, "out of range numbers parse") }
if case .success(let p) = parse(##"{"name":"X","ink":"red","density":"huge","uiFont":"","statusUppercase":"yes"}"##) {
    check(p.theme.ink == Theme.midnight.ink && p.theme.density == Theme.midnight.density, "bad colours and choices are skipped")
    check(p.notes.count == 4, "each skipped key is reported")
} else { check(false, "bad values still parse") }
if case .success(let p) = parse(##"{"name":"X","width":true}"##) { check(p.theme.width == Theme.midnight.width, "a boolean is not a number") }
check(parse("not json") == .failure(.notJSON), "garbage is not JSON")
check(parse("[1,2]") == .failure(.notATheme), "an array is not a theme")
check(parse(##"{"version":"1.0.0","scripts":{}}"##) == .failure(.notATheme), "a file with no theme keys is refused")
if case .success(let p) = parse(##"{"accent":"#112233"}"##) { check(p.theme.name == "Imported theme", "a nameless file gets a name") }
if case .success(let p) = parse(##"{"name":"X","rows":[{"kind":"nowPlaying","visible":false}]}"##) { check(p.theme.rows == Theme.defaultRows, "rows in a file are ignored") }
if case .success(let p) = parse(##"{"accent":"#112233"}"##, base: .dusk) { check(p.theme.backgroundColor == Theme.dusk.backgroundColor, "the base decides what a file leaves out") }

// Export round trip, and old full-theme exports still import
for t in Theme.presets {
    guard let data = ThemeFile.export(t), case .success(let p) = ThemeFile.parse(data) else { check(false, "\(t.name) exports and re-imports"); continue }
    var expected = t; expected.rows = Theme.midnight.rows
    check(p.theme == expected && p.notes.isEmpty, "\(t.name) round-trips through a file")
}
let exported = String(data: ThemeFile.export(.dusk)!, encoding: .utf8)!
check(exported.contains("\"belayTheme\"") && !exported.contains("\"rows\""), "export is versioned and carries no rows")
let legacy = try! JSONEncoder().encode(Theme.moss)
if case .success(let p) = ThemeFile.parse(legacy) { check(p.theme.name == "Moss" && p.theme.accent == Theme.moss.accent, "a plain encoded theme (old export) imports") } else { check(false, "old exports import") }

// Contrast
var weak = Theme.midnight; weak.ink = "#555555"; weak.accent = "#222222"
let names = ThemeCheck.problems(weak).map(\.label)
check(names.contains("Text on the notch") && names.contains("Accent on the notch"), "weak colours are named")
var pale = Theme.midnight; pale.accent = "#FFFF00"
check(ThemeCheck.problems(pale).map(\.label) == ["Accent in a light window"], "an accent that vanishes on white is caught, only there")
check(ThemeCheck.findings(.midnight).count == 7, "seven pairings are measured")
check(abs(Contrast.ratio("#000000", "#FFFFFF") - 21) < 0.01, "black on white is 21:1")

// Names
check(ThemeFile.uniqueName("Dusk", avoiding: ["Dusk", "Dusk 2"]) == "Dusk 3", "a taken name gets the next number")
check(ThemeFile.uniqueName("Mine", avoiding: ["Dusk"]) == "Mine", "a free name is kept")

print(failures == 0 ? "\nALL PASS" : "\n\(failures) FAILED")
exit(failures == 0 ? 0 : 1)
