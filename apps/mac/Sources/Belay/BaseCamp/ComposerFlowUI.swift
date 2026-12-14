import SwiftUI
import AppKit

// The parts of B-105 that touch the app: where stashed drafts are kept, the menu rows for "@" and "#", the jump to the next thread, and the
// selection read for Cmd+Shift+C. The decisions are in ComposerFlow.swift (tested by scripts/composer-selftest.sh).

/// Stashed drafts live in the app's preferences, so they are still there after a restart. They are your own words: nothing leaves the Mac.
@MainActor
final class StashStore: ObservableObject {
    static let shared = StashStore()
    private static let key = "composer.stash"
    @Published private(set) var stash: PromptStash

    private init() {
        if let d = UserDefaults.standard.data(forKey: Self.key), let s = try? JSONDecoder().decode(PromptStash.self, from: d) { stash = s } else { stash = PromptStash() }
    }

    @discardableResult func put(_ text: String) -> Bool { var s = stash; guard s.put(text) else { return false }; set(s); return true }
    func take(_ id: String) -> String? { var s = stash; let t = s.take(id); set(s); return t }
    func remove(_ id: String) { var s = stash; s.remove(id); set(s) }

    private func set(_ s: PromptStash) {
        stash = s
        if let d = try? JSONEncoder().encode(s) { UserDefaults.standard.set(d, forKey: Self.key) }
    }
}

@MainActor
enum ComposerNav {
    /// Cmd+Enter: after sending, open the next workspace that needs you (the sidebar's order). Returns false when there is none.
    @discardableResult
    static func goNext(from thread: String) -> Bool {
        let store = BuddyStore.shared
        let cands = WorkspaceStore.shared.workspaces.filter { !$0.archived }.map { w -> ComposerFlow.Candidate in
            let s = store.buddy(w.buddy).map { store.shown($0).state } ?? .idle
            return ComposerFlow.Candidate(id: w.id, needsYou: s == .waiting || s == .error || store.approvals[w.id] != nil, createdAt: w.createdAt)
        }
        guard let next = ComposerFlow.nextNeedsYou(after: thread, in: cands) else { return false }
        withAnimation(Tok.open) { BaseCampController.shared.nav.open(.workspace(next)) }
        return true
    }
}

extension Notification.Name {
    /// Asks the message box of a thread to take the keyboard (userInfo "thread").
    static let belayFocusComposer = Notification.Name("belay.focusComposer")
}

enum SelectionReader {
    /// The text selected in the key window's focused text view, if any. Chat text that is selectable is read this way; nothing is copied
    /// to the clipboard.
    @MainActor static func selectedText() -> String? {
        guard let tv = NSApp.keyWindow?.firstResponder as? NSTextView else { return nil }
        let r = tv.selectedRange()
        guard r.length > 0, let range = Range(r, in: tv.string) else { return nil }
        return String(tv.string[range])
    }
}

/// A row for a workspace, model or pull request in the "@" and "#" menus.
struct MentionRow: View {
    let item: MentionItem
    let selected: Bool
    let action: () -> Void
    var body: some View {
        PopupRow(symbol: item.kind == .workspace ? "square.stack.3d.up" : item.kind == .model ? "cpu" : item.kind == .skill ? "wand.and.stars" : "arrow.triangle.pull", title: item.title, detail: item.detail, selected: selected, action: action)
    }
}

/// The stashed drafts, newest first. Click to bring one back; the x lets it go.
struct StashList: View {
    @ObservedObject var stash = StashStore.shared
    let restore: (String) -> Void
    var body: some View {
        ComposerPopup(count: stash.stash.entries.count) {
            if stash.stash.entries.isEmpty {
                Text("Nothing stashed. Cmd+S in the box puts a draft aside.").font(BC.text(12)).foregroundStyle(Tok.ink3).padding(8)
            }
            ForEach(stash.stash.entries) { e in
                HStack(spacing: 4) {
                    PopupRow(symbol: "tray", title: PromptStash.preview(e.text), detail: DiffLogic.ago(e.at, now: Date()), selected: false) { restore(e.id) }
                    BCIconButton(symbol: "xmark", label: "Remove this stashed draft", size: 24) { stash.remove(e.id) }
                }
            }
        }
    }
}
