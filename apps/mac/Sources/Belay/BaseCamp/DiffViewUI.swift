import SwiftUI

// The diff pane's chrome (B-107): unified or side by side, find in the diff, and a branch's commits. The decisions (row pairing, matches,
// colours) are pure and tested in DiffSplit.swift and ContrastLogic.swift.

/// What the diff views share: the layout you chose (kept), the find box and the match it is on.
@MainActor
final class DiffViewPrefs: ObservableObject {
    static let shared = DiffViewPrefs()
    private static let key = "diff.split"
    @Published var split: Bool { didSet { UserDefaults.standard.set(split, forKey: Self.key) } }
    @Published var query = "" { didSet { if query != oldValue { current = nil } } }
    @Published var current: DiffMatch?
    /// Bumped by Cmd+F so the find box takes the keyboard.
    @Published var focusFind = 0

    private init() { split = UserDefaults.standard.bool(forKey: Self.key) }

    /// Go to the next (or previous) match among `all`, starting from where the last jump stopped.
    func step(_ d: Int, in all: [DiffMatch]) {
        guard !all.isEmpty else { current = nil; return }
        let i = current.flatMap { all.firstIndex(of: $0) }
        current = all[i.map { DiffLogic.step($0, d, count: all.count) } ?? (d >= 0 ? 0 : all.count - 1)]
    }
}

/// Unified or split, and the find box with its count and arrows. `files` are the diffs the matches are searched in.
struct DiffToolbar: View {
    @ObservedObject var prefs = DiffViewPrefs.shared
    let files: [DiffFile]
    @FocusState private var findFocus: Bool

    private var all: [DiffMatch] { DiffLogic.allMatches(files, prefs.query) }

    var body: some View {
        let hits = all
        let pos = prefs.current.flatMap { hits.firstIndex(of: $0) }
        HStack(spacing: 8) {
            HStack(spacing: 6) {
                Image(systemName: "magnifyingglass").font(.system(size: 11)).foregroundStyle(Tok.ink3)
                TextField("Find in the diff", text: $prefs.query).textFieldStyle(.plain).bcTextCursor().font(BC.text(12)).foregroundStyle(Tok.ink)
                    .focused($findFocus).onSubmit { prefs.step(1, in: hits) }
                    .onKeyPress(.escape) { if prefs.query.isEmpty { findFocus = false } else { prefs.query = "" }; return .handled }
                if !prefs.query.isEmpty {
                    Text(hits.isEmpty ? "No matches" : "\(pos.map { $0 + 1 } ?? 0) of \(hits.count)").font(BC.text(11)).foregroundStyle(Tok.ink3).monospacedDigit()
                    BCIconButton(symbol: "chevron.up", label: "Previous match", size: 20) { prefs.step(-1, in: hits) }.disabled(hits.isEmpty)
                    BCIconButton(symbol: "chevron.down", label: "Next match", size: 20) { prefs.step(1, in: hits) }.disabled(hits.isEmpty)
                }
            }
            .padding(.horizontal, 8).frame(height: 28)
            .background(RoundedRectangle(cornerRadius: 8, style: .continuous).fill(BC.field))
            HStack(spacing: 2) {
                modeButton("text.justify.left", "Unified", split: false)
                modeButton("rectangle.split.2x1", "Side by side", split: true)
            }
            .padding(2).background(RoundedRectangle(cornerRadius: 8, style: .continuous).fill(BC.field))
        }
        .onChange(of: prefs.focusFind) { _, _ in findFocus = true }
        .background { Button("") { prefs.focusFind &+= 1 }.keyboardShortcut("f", modifiers: .command).opacity(0).allowsHitTesting(false).accessibilityHidden(true) }
    }

    private func modeButton(_ symbol: String, _ label: String, split: Bool) -> some View {
        let on = prefs.split == split
        return Button { prefs.split = split } label: {
            Image(systemName: symbol).font(.system(size: 11, weight: .medium)).foregroundStyle(on ? Tok.ink : Tok.ink3)
                .frame(width: 28, height: 24).background(RoundedRectangle(cornerRadius: 6, style: .continuous).fill(on ? BC.selected : .clear)).contentShape(Rectangle())
        }
        .buttonStyle(.plain).bcPointer().help(label).accessibilityLabel(label).accessibilityAddTraits(on ? .isSelected : [])
    }
}

/// A line's text with the find matches marked.
@MainActor func diffText(_ text: String, query: String) -> Text {
    let shown = text.isEmpty ? " " : text
    let ranges = DiffLogic.ranges(in: shown, query)
    guard !ranges.isEmpty else { return Text(shown) }
    var a = AttributedString(shown)
    for r in ranges {
        if let lo = AttributedString.Index(r.lowerBound, within: a), let hi = AttributedString.Index(r.upperBound, within: a) {
            a[lo..<hi].backgroundColor = Tok.warning.opacity(0.35)
        }
    }
    return Text(a)
}

/// The branch's commits since its base. Click one for its diff.
struct CommitsList: View {
    @ObservedObject var core: CoreLink
    let workspace: WorkspaceEntry
    @State private var open: String?

    var body: some View {
        let list = core.commitLists[workspace.id]
        ScrollView(.vertical, showsIndicators: false) {
            LazyVStack(alignment: .leading, spacing: 2) {
                if let list {
                    if list.commits.isEmpty {
                        VStack(alignment: .leading, spacing: 6) {
                            Text("No commits yet").font(BC.text(13, .medium)).foregroundStyle(Tok.ink2)
                            Text("Commits on this branch since \(list.base) appear here.").font(BC.text(12)).foregroundStyle(Tok.ink3)
                        }.padding(.horizontal, 8).padding(.top, 6)
                    }
                    ForEach(list.commits) { c in commit(c) }
                } else {
                    Text("Loading commits…").font(BC.text(12)).foregroundStyle(Tok.ink3).padding(.horizontal, 8).padding(.top, 6)
                }
            }
            .padding(.horizontal, 8).padding(.bottom, 8)
        }
        .onAppear { core.listCommits(workspace.id) }
    }

    private func commit(_ c: CommitEntry) -> some View {
        let isOpen = open == c.sha
        return VStack(alignment: .leading, spacing: 0) {
            Button {
                withAnimation(Tok.hover) { open = isOpen ? nil : c.sha }
                if !isOpen, core.commitPatches[c.sha] == nil { core.loadCommitPatch(workspace.id, sha: c.sha) }
            } label: {
                HStack(spacing: 8) {
                    Image(systemName: "chevron.right").font(.system(size: 9, weight: .bold)).foregroundStyle(Tok.ink3).rotationEffect(.degrees(isOpen ? 90 : 0)).frame(width: 12)
                    VStack(alignment: .leading, spacing: 1) {
                        Text(c.subject).font(BC.text(13, .medium)).foregroundStyle(Tok.ink).lineLimit(1)
                        Text("\(c.author) · \(Self.ago(c.at)) · \(String(c.sha.prefix(7)))").font(BC.text(11)).foregroundStyle(Tok.ink3).lineLimit(1)
                    }
                    Spacer(minLength: 4)
                    if c.added > 0 { Text("+\(c.added)").font(BC.text(11, .medium)).foregroundStyle(BC.add) }
                    if c.removed > 0 { Text("−\(c.removed)").font(BC.text(11, .medium)).foregroundStyle(BC.remove) }
                }
                .padding(.horizontal, 8).frame(minHeight: 40).contentShape(Rectangle())
            }
            .buttonStyle(.plain).bcPointer()
            .accessibilityLabel("\(c.subject), \(c.added) added, \(c.removed) removed")
            if isOpen {
                if let files = core.commitPatches[c.sha] {
                    ForEach(files) { f in
                        VStack(alignment: .leading, spacing: 2) {
                            Text(f.path).font(BC.text(11)).foregroundStyle(Tok.ink3).lineLimit(1).truncationMode(.head).padding(.horizontal, 8).padding(.top, 4)
                            DiffFileView(file: f)
                        }
                    }
                } else {
                    Text("Loading the diff…").font(BC.text(12)).foregroundStyle(Tok.ink3).padding(.horizontal, 12).padding(.vertical, 6)
                }
            }
        }
    }

    private static func ago(_ s: String) -> String {
        let f = ISO8601DateFormatter()
        guard let d = f.date(from: s) else { return "" }
        return DiffLogic.ago(d, now: Date())
    }
}
