import Foundation
nonisolated(unsafe) var failed = 0
func check(_ ok: Bool, _ what: String) { if ok { print("ok   \(what)") } else { print("FAIL \(what)"); failed += 1 } }

/// The text of each span, so a test reads like the source it colours.
func tokens(_ text: String, _ lang: SyntaxLanguage) -> [String] {
    let u = Array(text.utf16)
    return Syntax.spans(text, language: lang).map { "\($0.kind.rawValue):" + String(utf16CodeUnits: Array(u[$0.location..<($0.location + $0.length)]), count: $0.length) }
}

// language by file name
check(SyntaxLanguage.forPath("src/app.tsx") == .typescript, "tsx is TypeScript")
check(SyntaxLanguage.forPath("a/b.swift") == .swift, "swift")
check(SyntaxLanguage.forPath("x.PY") == .python, "extension case does not matter")
check(SyntaxLanguage.forPath("package.json") == .json, "json")
check(SyntaxLanguage.forPath("README.md") == .markdown, "markdown")
check(SyntaxLanguage.forPath("Makefile") == nil && SyntaxLanguage.forPath("a.rs") == nil, "unknown stays plain")
check(Syntax.spans("let x = 1", language: nil).isEmpty, "no language, no spans")

// TypeScript
check(tokens("const a = 'hi'; // note", .typescript) == ["keyword:const", "string:'hi'", "comment:// note"], "ts: keyword, string, line comment")
check(tokens("/* a\nb */ let n = 0x1F + 2.5", .typescript) == ["comment:/* a\nb */", "keyword:let", "number:0x1F", "number:2.5"], "ts: block comment over two lines, hex and decimal")
check(tokens("class Foo extends Bar {}", .typescript) == ["keyword:class", "type:Foo", "keyword:extends", "type:Bar"], "ts: capitalised names are types")
check(tokens("const s = `a ${b}\nc`", .typescript) == ["keyword:const", "string:`a ${b}\nc`"], "ts: template string spans lines")
check(tokens("x = 'it\\'s' + 1", .typescript) == ["string:'it\\'s'", "number:1"], "ts: escaped quote stays inside the string")
check(tokens("const a = 'open\nlet b = 1", .typescript) == ["keyword:const", "string:'open", "keyword:let", "number:1"], "ts: an unterminated string ends at the line")
check(tokens("let url = \"http://x\"", .typescript) == ["keyword:let", "string:\"http://x\""], "ts: // inside a string is not a comment")
check(tokens("constant = nullable", .typescript).isEmpty, "ts: a keyword inside a longer word is not a keyword")
// Swift
check(tokens("func go() -> Int { return 1 }", .swift) == ["keyword:func", "type:Int", "keyword:return", "number:1"], "swift: func, type, return")
check(tokens("let s = \"\"\"\nhi \"there\"\n\"\"\"", .swift) == ["keyword:let", "string:\"\"\"\nhi \"there\"\n\"\"\""], "swift: multi-line string")
check(tokens("// c\nprivate var x", .swift) == ["comment:// c", "keyword:private", "keyword:var"], "swift: comment and modifiers")
// Python
check(tokens("def f(self): # hi\n    return None", .python) == ["keyword:def", "keyword:self", "comment:# hi", "keyword:return", "keyword:None"], "python: def, self, comment, None")
check(tokens("x = '''a\nb''' + 'c'", .python) == ["string:'''a\nb'''", "string:'c'"], "python: triple quotes span lines")
check(tokens("# only a comment", .python) == ["comment:# only a comment"], "python: hash comment")
// JSON
check(tokens("{\"a\": [1, -2.5, true, null], \"b\": \"x\"}", .json) == ["key:\"a\"", "number:1", "number:-2.5", "keyword:true", "keyword:null", "key:\"b\"", "string:\"x\""], "json: keys, numbers, literals, values")
check(tokens("{\"s\" : 1}", .json) == ["key:\"s\"", "number:1"], "json: a space before the colon still makes a key")
// Markdown
check(tokens("# Title\ntext `code` and **bold**", .markdown) == ["heading:# Title", "code:`code`", "emphasis:**bold**"], "markdown: heading, inline code, bold")
check(tokens("```swift\nlet x = 1\n```\nafter", .markdown) == ["marker:```swift", "code:let x = 1", "marker:```"], "markdown: fenced block")
check(tokens("- item\n> quote", .markdown) == ["marker:-", "quote:> quote"], "markdown: bullet and quote")
check(tokens("#nospace", .markdown).isEmpty, "markdown: a hash without a space is not a heading")
// safety
check(Syntax.spans(String(repeating: "a", count: Syntax.maxBytes + 1), language: .typescript).isEmpty, "a file over 1 MB stays plain")
check(!Syntax.spans(String(repeating: "let ", count: 1000), language: .swift).isEmpty, "a normal file is coloured")
check(Syntax.spans("", language: .typescript).isEmpty && Syntax.spans("\"", language: .json).count == 1, "empty and cut-off input do not trap")
check(Syntax.spans("é = '😀' // ✓", language: .typescript).map(\.kind) == [.string, .comment], "spans use UTF-16 offsets that survive emoji")
let emoji = "let a = '😀'; let b = 2"
let es = Syntax.spans(emoji, language: .typescript)
check((emoji as NSString).substring(with: NSRange(location: es[3].location, length: es[3].length)) == "2", "an NSRange from a span lands on the right text after an emoji")
let big = (0..<20000).map { "const v\($0) = \"s\\\($0)\"; // c" }.joined(separator: "\n")
let t0 = Date()
let bigSpans = Syntax.spans(big, language: .typescript)
check(bigSpans.count == 60000 && Date().timeIntervalSince(t0) < 2, "20 000 lines are coloured in well under two seconds")

// marks and folders
let marks = [FileMarkDTO(path: "src/a/x.ts", status: "modified"), FileMarkDTO(path: "src/b.ts", status: "untracked"), FileMarkDTO(path: "top.md", status: "deleted")]
let idx = FileMarkLogic.index(marks)
check(idx.files["src/b.ts"] == "untracked" && idx.files["top.md"] == "deleted", "file marks by path")
check(idx.folders == ["src": 2, "src/a": 1], "folders count the changed files inside")
check(FileMarkLogic.letter("modified") == "M" && FileMarkLogic.letter("untracked") == "U" && FileMarkLogic.letter("added") == "A" && FileMarkLogic.letter("deleted") == "D" && FileMarkLogic.letter("renamed") == "R", "mark letters")
check(FileMarkLogic.words("untracked") == "new, not tracked", "mark words for VoiceOver")

// preview kind
check(FilePreview.kind(path: "a/logo.PNG", binary: true) == .image, "an image by extension, even though it is binary")
check(FilePreview.kind(path: "README.md", binary: false) == .markdown, "markdown previews")
check(FilePreview.kind(path: "x.bin", binary: true) == .binary, "other binary is not shown")
check(FilePreview.kind(path: "x.ts", binary: false) == .text, "code is text")

// naming
check(FileNaming.problem("") == "Type a name." && FileNaming.problem("  ") == "Type a name.", "empty name")
check(FileNaming.problem("..") != nil && FileNaming.problem(".git") != nil && FileNaming.problem(".GIT") != nil, "dot names and .git are refused")
check(FileNaming.problem("notes.md") == nil, "a plain name is fine")
check(FileNaming.pathProblem("a/b/c.ts") == nil, "a nested path is fine")
check(FileNaming.pathProblem("/abs") != nil && FileNaming.pathProblem("a//b") != nil && FileNaming.pathProblem("a/") != nil && FileNaming.pathProblem("a/../b") != nil && FileNaming.pathProblem("a/.git/x") != nil, "bad paths are refused before sending")
check(FileNaming.join("", "x.ts") == "x.ts" && FileNaming.join("src", " x.ts ") == "src/x.ts", "join")
check(FileNaming.renamed("src/a/x.ts", to: "y.ts") == "src/a/y.ts" && FileNaming.renamed("x.ts", to: "y.ts") == "y.ts", "rename keeps the folder")
check(FileNaming.moved("src/a/x.ts", from: "src/a", to: "lib/a") == "lib/a/x.ts", "an open file follows its renamed folder")
check(FileNaming.moved("src/ab/x.ts", from: "src/a", to: "lib") == nil, "a sibling with the same prefix is not moved")
check(FileNaming.moved("x.ts", from: "x.ts", to: "y.ts") == "y.ts", "an open file follows its own rename")
check(FileNaming.isInside("src/a/x.ts", deleted: "src") && !FileNaming.isInside("srcs/x.ts", deleted: "src") && FileNaming.isInside("src", deleted: "src"), "inside a deleted folder")

// delete words
check(DeleteWords.title(["src/app.ts"]) == "Delete app.ts?" && DeleteWords.title(["a", "b", "c"]) == "Delete 3 items?", "delete titles")
check(DeleteWords.detail(count: nil, paths: ["a"]) == "It moves to the Trash, so you can put it back.", "small delete detail")
check(DeleteWords.detail(count: 40, paths: ["src"]).hasPrefix("This is 40 items in all"), "big delete says how many")
check(DeleteWords.summary(1) == "Moved 1 item to the Trash." && DeleteWords.summary(3) == "Moved 3 items to the Trash.", "delete summary")
print(failed == 0 ? "all passed" : "\(failed) failed")
exit(failed == 0 ? 0 : 1)
