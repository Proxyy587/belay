import SwiftUI

// Markdown tables in chat: a header row, a separator row (---, :--, :-:), then rows. Pure parsing first (checked by
// scripts/table-selftest.sh), then a flat view: tonal, no outlines, with Copy as Markdown.

enum ChatTableLogic {
    struct Table: Equatable {
        var header: [String]
        var rows: [[String]]
        var align: [Int]   // 0 leading, 1 centre, 2 trailing
        var markdown: String
    }
    enum Seg: Equatable { case prose(String), table(Table) }

    /// Cells of one pipe row, trimmed; the outer pipes are optional.
    static func cells(_ line: Substring) -> [String] {
        var t = line.trimmingCharacters(in: .whitespaces)
        if t.hasPrefix("|") { t.removeFirst() }
        if t.hasSuffix("|") && !t.hasSuffix("\\|") { t.removeLast() }
        var out: [String] = [], cur = ""
        var esc = false
        for ch in t {
            if esc { cur.append(ch); esc = false }
            else if ch == "\\" { esc = true; if true { cur.append(ch) } }
            else if ch == "|" { out.append(cur.trimmingCharacters(in: .whitespaces)); cur = "" }
            else { cur.append(ch) }
        }
        out.append(cur.trimmingCharacters(in: .whitespaces))
        return out.map { $0.replacingOccurrences(of: "\\|", with: "|") }
    }

    /// A separator row: every cell is dashes with optional colons.
    static func separator(_ line: Substring) -> [Int]? {
        guard line.contains("-"), line.contains("|") || line.trimmingCharacters(in: .whitespaces).hasPrefix("-") else { return nil }
        let c = cells(line)
        var al: [Int] = []
        for cell in c {
            let core = cell.trimmingCharacters(in: CharacterSet(charactersIn: ":"))
            guard !core.isEmpty, core.allSatisfy({ $0 == "-" }) else { return nil }
            let l = cell.hasPrefix(":"), r = cell.hasSuffix(":")
            al.append(l && r ? 1 : r ? 2 : 0)
        }
        return al.isEmpty ? nil : al
    }

    /// Splits text into prose and tables. A table needs a header row directly above a separator row with the same number of cells.
    static func split(_ text: String) -> [Seg] {
        let lines = text.split(separator: "\n", omittingEmptySubsequences: false)
        var out: [Seg] = []
        var prose: [Substring] = []
        func flush() {
            let p = prose.joined(separator: "\n").trimmingCharacters(in: .whitespacesAndNewlines)
            if !p.isEmpty { out.append(.prose(p)) }
            prose = []
        }
        var i = 0
        while i < lines.count {
            let line = lines[i]
            if line.contains("|"), i + 1 < lines.count, let al = separator(lines[i + 1]) {
                let head = cells(line)
                if head.count == al.count, head.count >= 2 {
                    var rows: [[String]] = []
                    var j = i + 2
                    while j < lines.count, lines[j].contains("|"), !lines[j].trimmingCharacters(in: .whitespaces).isEmpty {
                        var r = cells(lines[j])
                        if r.count < head.count { r += Array(repeating: "", count: head.count - r.count) }
                        if r.count > head.count { r = Array(r.prefix(head.count)) }
                        rows.append(r); j += 1
                    }
                    flush()
                    let md = (lines[i..<j]).joined(separator: "\n")
                    out.append(.table(Table(header: head, rows: rows, align: al, markdown: md)))
                    i = j; continue
                }
            }
            prose.append(line); i += 1
        }
        flush()
        return out
    }
}

struct ChatTableView: View {
    let table: ChatTableLogic.Table
    @State private var hover = false

    private func alignment(_ i: Int) -> Alignment { table.align[i] == 1 ? .center : table.align[i] == 2 ? .trailing : .leading }
    private func cell(_ s: String, _ i: Int, head: Bool) -> some View {
        Text((try? AttributedString(markdown: s, options: .init(interpretedSyntax: .inlineOnlyPreservingWhitespace))) ?? AttributedString(s))
            .font(BC.text(13, head ? .semibold : .regular)).foregroundStyle(head ? Tok.ink2 : Tok.ink)
            .textSelection(.enabled).fixedSize(horizontal: false, vertical: true)
            .frame(maxWidth: .infinity, alignment: alignment(i))
            .padding(.horizontal, 12).padding(.vertical, head ? 8 : 7)
    }

    var body: some View {
        // One grid, so every row shares the same columns; the columns share the width and long cells wrap.
        Grid(horizontalSpacing: 0, verticalSpacing: 0) {
            GridRow { ForEach(table.header.indices, id: \.self) { cell(table.header[$0], $0, head: true) } }
            ForEach(table.rows.indices, id: \.self) { r in
                Rectangle().fill(Tok.ink.opacity(0.06)).frame(height: 1).gridCellColumns(max(1, table.header.count))
                GridRow { ForEach(table.rows[r].indices, id: \.self) { cell(table.rows[r][$0], $0, head: false) } }
            }
        }
        .padding(.vertical, 2)
        .frame(maxWidth: .infinity)
        .background(RoundedRectangle(cornerRadius: 12, style: .continuous).fill(BC.card))
        .overlay(alignment: .topTrailing) { CopyButton(text: table.markdown, label: "Copy table as Markdown").opacity(hover ? 1 : 0).padding(4) }
        .onHover { h in withAnimation(Tok.hover) { hover = h } }
        .accessibilityElement(children: .contain)
        .accessibilityLabel("Table, \(table.rows.count) rows")
    }
}
