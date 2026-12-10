import Foundation

// A small bundled tokenizer for the Files editor (B-111): TypeScript and JavaScript, Swift, Python, JSON and Markdown. It returns
// spans (UTF-16 offsets, so they go straight into an NSRange) and never throws: an unknown language, a file over 1 MB or a string
// it cannot make sense of gives plain text. Foundation only, so scripts/files-selftest.sh checks it without a window.

enum SyntaxLanguage: String, CaseIterable {
    case typescript, swift, python, json, markdown

    /// By file name; nil means no colours.
    static func forPath(_ path: String) -> SyntaxLanguage? {
        let ext = (path as NSString).pathExtension.lowercased()
        switch ext {
        case "ts", "tsx", "js", "jsx", "mjs", "cjs", "mts", "cts": return .typescript
        case "swift": return .swift
        case "py", "pyi": return .python
        case "json", "jsonc", "webmanifest": return .json
        case "md", "markdown", "mdx": return .markdown
        default: return nil
        }
    }
}

enum SyntaxKind: String, Equatable {
    case keyword, string, comment, number, type, key, heading, code, quote, marker, emphasis
}

struct SyntaxSpan: Equatable {
    let location: Int
    let length: Int
    let kind: SyntaxKind
}

enum Syntax {
    /// Files larger than this stay plain: colouring is not worth a pause.
    static let maxBytes = 1_000_000

    static func spans(_ text: String, language: SyntaxLanguage?) -> [SyntaxSpan] {
        guard let language, text.utf8.count <= maxBytes else { return [] }
        let u = Array(text.utf16)
        switch language {
        case .json: return json(u)
        case .markdown: return markdown(u)
        case .typescript: return code(u, Rules.typescript)
        case .swift: return code(u, Rules.swift)
        case .python: return code(u, Rules.python)
        }
    }

    // MARK: rules

    struct Rules {
        var keywords: Set<String>
        var lineComment: [UInt16]
        var blockComment: Bool
        var quotes: [UInt16]
        var tripleQuotes: Bool
        var backtickTemplates: Bool

        static let typescript = Rules(keywords: ["break", "case", "catch", "class", "const", "continue", "debugger", "default", "delete", "do", "else", "enum", "export", "extends", "false", "finally", "for", "from", "function", "if", "implements", "import", "in", "instanceof", "interface", "let", "new", "null", "of", "private", "protected", "public", "readonly", "return", "static", "super", "switch", "this", "throw", "true", "try", "type", "typeof", "undefined", "var", "void", "while", "with", "yield", "async", "await", "as", "is", "keyof", "namespace", "declare", "abstract"],
                                      lineComment: Array("//".utf16), blockComment: true, quotes: [0x22, 0x27], tripleQuotes: false, backtickTemplates: true)
        static let swift = Rules(keywords: ["actor", "as", "associatedtype", "async", "await", "break", "case", "catch", "class", "continue", "default", "defer", "deinit", "do", "else", "enum", "extension", "fallthrough", "false", "fileprivate", "final", "for", "func", "guard", "if", "import", "in", "init", "inout", "internal", "is", "let", "nil", "nonisolated", "open", "operator", "override", "private", "protocol", "public", "repeat", "rethrows", "return", "self", "Self", "some", "static", "struct", "subscript", "super", "switch", "throw", "throws", "true", "try", "typealias", "var", "where", "while", "any", "lazy", "mutating", "weak"],
                                 lineComment: Array("//".utf16), blockComment: true, quotes: [0x22], tripleQuotes: true, backtickTemplates: false)
        static let python = Rules(keywords: ["False", "None", "True", "and", "as", "assert", "async", "await", "break", "class", "continue", "def", "del", "elif", "else", "except", "finally", "for", "from", "global", "if", "import", "in", "is", "lambda", "nonlocal", "not", "or", "pass", "raise", "return", "try", "while", "with", "yield", "self"],
                                  lineComment: [0x23], blockComment: false, quotes: [0x22, 0x27], tripleQuotes: true, backtickTemplates: false)
    }

    // MARK: scanning helpers

    private static func isIdentStart(_ c: UInt16) -> Bool { (c >= 0x41 && c <= 0x5A) || (c >= 0x61 && c <= 0x7A) || c == 0x5F || c == 0x24 || c > 0x7F }
    private static func isDigit(_ c: UInt16) -> Bool { c >= 0x30 && c <= 0x39 }
    private static func isIdent(_ c: UInt16) -> Bool { isIdentStart(c) || isDigit(c) }
    private static func has(_ u: [UInt16], _ i: Int, _ p: [UInt16]) -> Bool {
        guard !p.isEmpty, i + p.count <= u.count else { return false }
        for k in 0..<p.count where u[i + k] != p[k] { return false }
        return true
    }

    /// The end of a number starting at `i`: digits, one dot, exponent, hex, underscores.
    private static func numberEnd(_ u: [UInt16], _ i: Int) -> Int {
        var j = i
        if u[j] == 0x30, j + 1 < u.count, [0x78, 0x58, 0x62, 0x42, 0x6F, 0x4F].contains(u[j + 1]) { j += 2; while j < u.count, isIdent(u[j]) { j += 1 }; return j }
        var dot = false
        while j < u.count {
            let c = u[j]
            if isDigit(c) || c == 0x5F { j += 1 }
            else if c == 0x2E, !dot, j + 1 < u.count, isDigit(u[j + 1]) { dot = true; j += 1 }
            else if (c == 0x65 || c == 0x45), j + 1 < u.count, isDigit(u[j + 1]) || u[j + 1] == 0x2D || u[j + 1] == 0x2B { j += 2 }
            else { break }
        }
        return j
    }

    /// The end of a string that opened at `i` with `q` (after any triple-quote opener): at the closing quote, or the end of line, or of text.
    private static func stringEnd(_ u: [UInt16], _ start: Int, quote q: UInt16, triple: Bool, multiline: Bool) -> Int {
        var j = start
        while j < u.count {
            let c = u[j]
            if c == 0x5C { j += 2; continue }
            if triple { if c == q, j + 2 < u.count, u[j + 1] == q, u[j + 2] == q { return j + 3 } }
            else if c == q { return j + 1 }
            if c == 0x0A, !multiline && !triple { return j }
            j += 1
        }
        return min(j, u.count)
    }

    // MARK: code languages

    static func code(_ u: [UInt16], _ r: Rules) -> [SyntaxSpan] {
        var out: [SyntaxSpan] = []
        var i = 0
        while i < u.count {
            let c = u[i]
            if has(u, i, r.lineComment) {
                var j = i; while j < u.count, u[j] != 0x0A { j += 1 }
                out.append(SyntaxSpan(location: i, length: j - i, kind: .comment)); i = j; continue
            }
            if r.blockComment, has(u, i, [0x2F, 0x2A]) {
                var j = i + 2
                while j < u.count, !(u[j] == 0x2A && j + 1 < u.count && u[j + 1] == 0x2F) { j += 1 }
                j = min(u.count, j + 2)
                out.append(SyntaxSpan(location: i, length: j - i, kind: .comment)); i = j; continue
            }
            if r.quotes.contains(c) || (r.backtickTemplates && c == 0x60) {
                let triple = r.tripleQuotes && i + 2 < u.count && u[i + 1] == c && u[i + 2] == c
                let from = i + (triple ? 3 : 1)
                let end = stringEnd(u, from, quote: c, triple: triple, multiline: c == 0x60)
                out.append(SyntaxSpan(location: i, length: end - i, kind: .string)); i = end; continue
            }
            if isDigit(c) {
                let j = numberEnd(u, i)
                out.append(SyntaxSpan(location: i, length: j - i, kind: .number)); i = j; continue
            }
            if isIdentStart(c) {
                var j = i + 1; while j < u.count, isIdent(u[j]) { j += 1 }
                let word = String(utf16CodeUnits: Array(u[i..<j]), count: j - i)
                if r.keywords.contains(word) { out.append(SyntaxSpan(location: i, length: j - i, kind: .keyword)) }
                else if c >= 0x41 && c <= 0x5A, j - i > 1, word.contains(where: \.isLowercase) { out.append(SyntaxSpan(location: i, length: j - i, kind: .type)) }
                i = j; continue
            }
            i += 1
        }
        return out
    }

    // MARK: JSON

    static func json(_ u: [UInt16]) -> [SyntaxSpan] {
        var out: [SyntaxSpan] = []
        var i = 0
        while i < u.count {
            let c = u[i]
            if c == 0x22 {
                let end = stringEnd(u, i + 1, quote: 0x22, triple: false, multiline: false)
                var k = end; while k < u.count, u[k] == 0x20 || u[k] == 0x09 { k += 1 }
                out.append(SyntaxSpan(location: i, length: end - i, kind: k < u.count && u[k] == 0x3A ? .key : .string)); i = end; continue
            }
            if has(u, i, [0x2F, 0x2F]) { var j = i; while j < u.count, u[j] != 0x0A { j += 1 }; out.append(SyntaxSpan(location: i, length: j - i, kind: .comment)); i = j; continue }
            if isDigit(c) || (c == 0x2D && i + 1 < u.count && isDigit(u[i + 1])) {
                let j = numberEnd(u, c == 0x2D ? i + 1 : i)
                out.append(SyntaxSpan(location: i, length: j - i, kind: .number)); i = j; continue
            }
            if isIdentStart(c) {
                var j = i + 1; while j < u.count, isIdent(u[j]) { j += 1 }
                let word = String(utf16CodeUnits: Array(u[i..<j]), count: j - i)
                if word == "true" || word == "false" || word == "null" { out.append(SyntaxSpan(location: i, length: j - i, kind: .keyword)) }
                i = j; continue
            }
            i += 1
        }
        return out
    }

    // MARK: Markdown

    static func markdown(_ u: [UInt16]) -> [SyntaxSpan] {
        var out: [SyntaxSpan] = []
        var i = 0
        var fenced = false
        while i < u.count {
            var e = i; while e < u.count, u[e] != 0x0A { e += 1 }
            let len = e - i
            let line = Array(u[i..<e])
            var lead = 0; while lead < line.count, line[lead] == 0x20 { lead += 1 }
            let isFence = lead < line.count && has(line, lead, [0x60, 0x60, 0x60]) || (lead < line.count && has(line, lead, [0x7E, 0x7E, 0x7E]))
            if isFence { out.append(SyntaxSpan(location: i, length: len, kind: .marker)); fenced.toggle() }
            else if fenced { if len > 0 { out.append(SyntaxSpan(location: i, length: len, kind: .code)) } }
            else if lead < line.count, line[lead] == 0x23 {
                var h = lead; while h < line.count, line[h] == 0x23 { h += 1 }
                if h < line.count, line[h] == 0x20 || h == line.count { out.append(SyntaxSpan(location: i, length: len, kind: .heading)) }
            } else if lead < line.count, line[lead] == 0x3E { out.append(SyntaxSpan(location: i, length: len, kind: .quote)) }
            else {
                if lead < line.count, [0x2D, 0x2A, 0x2B].contains(line[lead]), lead + 1 < line.count, line[lead + 1] == 0x20 { out.append(SyntaxSpan(location: i + lead, length: 1, kind: .marker)) }
                inline(line, base: i, into: &out)
            }
            i = e + 1
        }
        return out
    }

    /// `code` and **bold** inside one line.
    private static func inline(_ line: [UInt16], base: Int, into out: inout [SyntaxSpan]) {
        var i = 0
        while i < line.count {
            if line[i] == 0x60 {
                var j = i + 1; while j < line.count, line[j] != 0x60 { j += 1 }
                if j < line.count { out.append(SyntaxSpan(location: base + i, length: j - i + 1, kind: .code)); i = j + 1; continue }
            } else if has(line, i, [0x2A, 0x2A]) {
                var j = i + 2; while j + 1 < line.count, !(line[j] == 0x2A && line[j + 1] == 0x2A) { j += 1 }
                if j + 1 < line.count, j > i + 2 { out.append(SyntaxSpan(location: base + i, length: j - i + 2, kind: .emphasis)); i = j + 2; continue }
            }
            i += 1
        }
    }
}
