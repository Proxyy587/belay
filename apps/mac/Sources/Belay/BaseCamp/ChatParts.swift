import SwiftUI

// Chat parts, after chatcn's primitives (chatcn.dev: Message, Message actions, Code block, Thinking indicator, Suggestions),
// drawn in Belay's tokens. Prose 15 pt on a 24 pt line, a 720 pt column, a 150 ms fade on copy. Nothing loops.

/// The workspace whose files a message's paths open (set on a workspace conversation; empty elsewhere, where a path stays plain text).
private struct ChatWorkspaceKey: EnvironmentKey { static let defaultValue: String? = nil }
extension EnvironmentValues {
    var chatWorkspace: String? {
        get { self[ChatWorkspaceKey.self] }
        set { self[ChatWorkspaceKey.self] = newValue }
    }
}

/// A message's text: prose with inline Markdown, and fenced code as blocks. In a workspace chat a file path in it is a link that opens the file.
struct MessageText: View {
    let text: String
    @Environment(\.chatWorkspace) private var workspace

    private enum Part: Identifiable {
        case prose(String), code(lang: String, body: String), table(ChatTableLogic.Table)
        var id: String {
            switch self {
            case .prose(let s): "p\(s.hashValue)"
            case .code(let l, let b): "c\(l)\(b.hashValue)"
            case .table(let t): "t\(t.markdown.hashValue)"
            }
        }
    }

    /// Splits on ``` fences. An unclosed fence (a message still being written) is shown as code until it closes.
    private var parts: [Part] {
        fenced.flatMap { part -> [Part] in
            guard case .prose(let s) = part else { return [part] }
            return ChatTableLogic.split(s).map { seg in
                switch seg { case .prose(let p): .prose(p); case .table(let t): .table(t) }
            }
        }
    }

    private var fenced: [Part] {
        var out: [Part] = []
        var prose: [Substring] = [], code: [Substring] = []
        var lang = "", inCode = false
        for line in text.split(separator: "\n", omittingEmptySubsequences: false) {
            if line.hasPrefix("```") {
                if inCode { out.append(.code(lang: lang, body: code.joined(separator: "\n"))); code = []; inCode = false }
                else {
                    let p = prose.joined(separator: "\n").trimmingCharacters(in: .whitespacesAndNewlines)
                    if !p.isEmpty { out.append(.prose(p)) }
                    prose = []; lang = String(line.dropFirst(3)).trimmingCharacters(in: .whitespaces); inCode = true
                }
            } else if inCode { code.append(line) } else { prose.append(line) }
        }
        if inCode { out.append(.code(lang: lang, body: code.joined(separator: "\n"))) }
        let p = prose.joined(separator: "\n").trimmingCharacters(in: .whitespacesAndNewlines)
        if !p.isEmpty { out.append(.prose(p)) }
        return out
    }

    /// Inline Markdown, with `code` drawn as a quiet chip (a tinted ground and the mono face) the way T3 Code does.
    static func chips(_ s: String, linking: Bool = false) -> AttributedString {
        guard var a = try? AttributedString(markdown: s, options: .init(interpretedSyntax: .inlineOnlyPreservingWhitespace)) else { return AttributedString(s) }
        for run in a.runs where run.inlinePresentationIntent?.contains(.code) == true {
            a[run.range].backgroundColor = Tok.ink.opacity(0.10)
            a[run.range].font = BC.mono(CGFloat(AppSettings.shared.campChatSize) - 2)
        }
        return linking ? linkPaths(a) : a
    }

    /// Every file path in the text becomes a `belay-file:` link (the click opens it in the workspace's Files tab). Only what looks like a path.
    static func linkPaths(_ input: AttributedString) -> AttributedString {
        var a = input
        let plain = String(a.characters)
        for p in SubagentsLogic.fileLinks(in: plain) {
            guard let url = URL(string: "belay-file:///" + (p.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed) ?? p)) else { continue }
            var from = a.startIndex
            while from < a.endIndex, let r = a[from...].range(of: p) {
                if a[r].link == nil {
                    a[r].link = url
                    a[r].foregroundColor = Tok.accent
                }
                from = r.upperBound
            }
        }
        return a
    }

    /// The path a `belay-file:` link carries.
    static func path(of url: URL) -> String? {
        guard url.scheme == "belay-file" else { return nil }
        let p = url.path.hasPrefix("/") ? String(url.path.dropFirst()) : url.path
        return p.isEmpty ? nil : p
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            ForEach(Array(parts.enumerated()), id: \.offset) { _, part in
                switch part {
                case .prose(let s):
                    Text(Self.chips(s, linking: workspace != nil))
                        .font(BC.text(CGFloat(AppSettings.shared.campChatSize))).foregroundStyle(Tok.ink).lineSpacing(CGFloat(AppSettings.shared.campChatSize) / 3).textSelection(.enabled).fixedSize(horizontal: false, vertical: true)
                        .environment(\.openURL, OpenURLAction { url in
                            guard let ws = workspace, let path = Self.path(of: url) else { return .systemAction }
                            FilesStore.shared.open(ws, path)
                            FilesStore.shared.wantsFiles = ws
                            return .handled
                        })
                case .code(let lang, let body):
                    CodeBlockView(language: lang, code: body)
                case .table(let t):
                    ChatTableView(table: t)
                }
            }
        }
    }
}

/// Copies text and shows a check for a moment (150 ms crossfade, as chatcn's Copy does).
struct CopyButton: View {
    let text: String
    var label = "Copy"
    @State private var done = false
    var body: some View {
        Button {
            NSPasteboard.general.clearContents()
            NSPasteboard.general.setString(text, forType: .string)
            withAnimation(Tok.hover) { done = true }
            DispatchQueue.main.asyncAfter(deadline: .now() + 1.4) { withAnimation(Tok.hover) { done = false } }
        } label: {
            Image(systemName: done ? "checkmark" : "doc.on.doc").font(.system(size: 11, weight: .medium))
                .foregroundStyle(done ? BC.add : Tok.ink3).frame(width: 24, height: 24).contentShape(Rectangle())
                .contentTransition(.symbolEffect(.replace))
        }
        .buttonStyle(.plain).bcPointer().help(label).accessibilityLabel(label)
    }
}

/// Code with a header (language, Copy) that folds after 24 lines ("Show N more lines").
struct CodeBlockView: View {
    let language: String
    let code: String
    @State private var expanded = false
    private let fold = 24

    var body: some View {
        let lines = code.split(separator: "\n", omittingEmptySubsequences: false)
        let shown = expanded || lines.count <= fold + 4 ? lines : Array(lines.prefix(fold))
        VStack(alignment: .leading, spacing: 0) {
            HStack {
                Text(language.isEmpty ? "code" : language).font(BC.mono(11)).foregroundStyle(Tok.ink3)
                Spacer(minLength: 0)
                CopyButton(text: code, label: "Copy code")
            }
            .padding(.leading, 12).padding(.trailing, 4).frame(height: 28)
            ScrollView(.horizontal, showsIndicators: false) {
                Text(shown.joined(separator: "\n")).font(BC.mono(12)).foregroundStyle(Tok.ink).lineSpacing(3).textSelection(.enabled)
                    .padding(.horizontal, 12).padding(.bottom, 12).padding(.top, 2).fixedSize(horizontal: true, vertical: false)
            }
            if shown.count < lines.count {
                Button { withAnimation(Tok.hover) { expanded = true } } label: {
                    Text("Show \(lines.count - shown.count) more lines").font(BC.text(12)).foregroundStyle(Tok.ink2)
                        .frame(maxWidth: .infinity).frame(height: 28).contentShape(Rectangle())
                }
                .buttonStyle(.plain).bcPointer()
            }
        }
        .background(RoundedRectangle(cornerRadius: 10, style: .continuous).fill(BC.frame.opacity(0.7)))
        .overlay(RoundedRectangle(cornerRadius: 10, style: .continuous).strokeBorder(BC.line, lineWidth: 1))
        .accessibilityElement(children: .contain)
        .accessibilityLabel("Code, \(language.isEmpty ? "plain" : language)")
    }
}

/// "Working · editing Settings.swift" with a live dot, while the buddy really is working. Still: a constant animation would
/// re-lay-out the whole window every frame (measured at 22% CPU), and Belay's rule is no idle loops (docs/design.md §7).
struct ThinkingRow: View {
    let label: String
    var face: BuddyID? = nil
    var mood: BuddyMood = .thinking
    var stop: (() -> Void)? = nil
    var body: some View {
        HStack(spacing: 8) {
            if let face { BuddyView(id: face, mood: mood, size: 22) } else { Circle().fill(Tok.live).frame(width: 6, height: 6) }
            Text(label).font(BC.text(13)).foregroundStyle(Tok.ink2)
            if let stop {
                Button(action: stop) {
                    HStack(spacing: 5) {
                        RoundedRectangle(cornerRadius: 2, style: .continuous).fill(Tok.danger).frame(width: 8, height: 8)
                        Text("Stop").font(BC.text(12, .medium)).foregroundStyle(Tok.ink)
                    }
                    .padding(.horizontal, 10).frame(height: 24).background(Capsule().fill(BC.hover)).contentShape(Capsule())
                }
                .buttonStyle(.plain).bcPointer().keyboardShortcut(".", modifiers: .command).accessibilityLabel("Stop")
            }
        }
        .accessibilityElement(children: .combine)
        .accessibilityLabel(label)
    }
}

/// Starting points under an empty conversation: chips that fill the box, never send.
struct SuggestionChips: View {
    let items: [String]
    var pick: (String) -> Void
    var body: some View {
        FlowLayout(spacing: 8) {
            ForEach(items, id: \.self) { s in
                Button { pick(s) } label: {
                    Text(s).font(BC.text(13)).foregroundStyle(Tok.ink2).padding(.horizontal, 12).frame(height: 30)
                        .background(Capsule().fill(BC.hover)).contentShape(Capsule())
                }
                .buttonStyle(.plain).bcPointer()
            }
        }
    }
}

/// Wraps its children onto lines.
struct FlowLayout: Layout {
    var spacing: CGFloat = 8
    func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
        let maxW = proposal.width ?? .infinity
        var x: CGFloat = 0, y: CGFloat = 0, rowH: CGFloat = 0, w: CGFloat = 0
        for v in subviews {
            let s = v.sizeThatFits(.unspecified)
            if x + s.width > maxW, x > 0 { y += rowH + spacing; x = 0; rowH = 0 }
            x += s.width + spacing; rowH = max(rowH, s.height); w = max(w, x - spacing)
        }
        return CGSize(width: w, height: y + rowH)
    }
    func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
        var x = bounds.minX, y = bounds.minY, rowH: CGFloat = 0
        for v in subviews {
            let s = v.sizeThatFits(.unspecified)
            if x + s.width > bounds.maxX, x > bounds.minX { y += rowH + spacing; x = bounds.minX; rowH = 0 }
            v.place(at: CGPoint(x: x, y: y), proposal: .unspecified)
            x += s.width + spacing; rowH = max(rowH, s.height)
        }
    }
}
