import Foundation
import Combine
import SwiftUI

/// Starts a task from one sentence, without the New workspace screen: the summon chat uses it. It picks what the box would (the project
/// you used last, the first Crew buddy, your default agent), makes the workspace, sends the sentence and opens it.
/// A task that works on your Mac, not on code, runs in the project folder itself (`local`), so no worktree is made for it.
@MainActor
final class QuickStart {
    static let shared = QuickStart()
    private var wait: AnyCancellable?
    private var timeout: Task<Void, Never>?

    enum Result: Equatable { case started, noProject, noBuddy, empty }

    /// Can it start right now, and if not, why.
    var blocker: Result? {
        if WorkspaceStore.shared.projects.isEmpty { return .noProject }
        if BuddyStore.shared.buddies.isEmpty { return .noBuddy }
        return nil
    }

    @discardableResult
    func start(_ text: String, local: Bool) -> Result {
        let clean = text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !clean.isEmpty else { return .empty }
        if let b = blocker { return b }
        let work = WorkspaceStore.shared, store = BuddyStore.shared
        guard let pid = NewTaskLogic.project(last: NewTaskLogic.recall(), among: work.projects.map(\.id)),
              let buddy = store.buddies.first(where: { $0.id != "beepo" }) ?? store.buddies.first else { return .noProject }
        NewTaskLogic.remember(pid)
        let title = DiffLogic.title(from: clean)
        let known = Set(work.workspaces.map(\.id))
        let buddyId = buddy.id
        if let id = work.create(project: pid, title: title, buddy: buddyId, base: nil, local: local) {
            finish(id, buddyId, clean)
        } else {
            wait = work.$workspaces.sink { [weak self] list in
                guard let w = list.first(where: { !known.contains($0.id) && $0.title == title && $0.buddy == buddyId }) else { return }
                let wid = w.id
                Task { @MainActor in self?.finish(wid, buddyId, clean) }
            }
            timeout?.cancel()
            timeout = Task { [weak self] in try? await Task.sleep(nanoseconds: 20_000_000_000); self?.wait = nil }
        }
        return .started
    }

    private func finish(_ id: String, _ buddy: String, _ text: String) {
        wait = nil; timeout?.cancel()
        let pick = AgentPrefs.shared.resolved(thread: nil)
        if let pick { AgentPrefs.shared.adopt(pick, thread: id) }
        BuddyStore.shared.send(thread: id, from: buddy, text: text, pick: pick)
        BaseCampController.shared.open(.workspace(id))
    }
}
