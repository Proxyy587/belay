import Combine
import Foundation

// Projects and workspaces, as Base camp shows them (docs/workspace-plan.md, Paradev's model): a project is a git repository you
// added; a workspace is one task in it, on its own branch and worktree, worked on by one buddy. belayd runs git and owns the
// truth (ADR 0001); this only holds what it last reported. `--buddies-demo` fills it in memory, like the crew.

/// What the user chose for a project (belayd keeps it). Empty string: not set.
struct ProjectSettingsEntry: Equatable {
    var icon = ""
    var baseBranch = ""
    var agent = ""
    var branchPrefix = "belay/"
    var install = ""
    var setup = ""
    var run = ""
    var teardown = ""
}

/// The repository's own `.belay/config.toml`, as belayd read it. Untrusted until `approved`.
struct RepoConfigEntry: Equatable {
    var found = false
    var error: String?
    var install = ""
    var setup = ""
    var run = ""
    var teardown = ""
    var ports: [Int] = []
    var hash = ""
    var approved = false
    /// The scripts were imported (from Paradev), not read from `.belay/config.toml`.
    var imported = false
    var sources: [String] = []

    /// The scripts, in the order they matter, with what they are for.
    var scripts: [(name: String, text: String)] {
        [("install", install), ("setup", setup), ("run", run), ("teardown", teardown)].filter { !$0.1.isEmpty }
    }
}

struct ProjectEntry: Identifiable, Equatable {
    let id: String
    var name: String
    var path: String
    var defaultBranch: String
    var branches: [String]
    var settings = ProjectSettingsEntry()
    var repo = RepoConfigEntry()

    /// The branch a new workspace starts from.
    var startBranch: String { settings.baseBranch.isEmpty ? defaultBranch : settings.baseBranch }
    /// The mark shown for it: the chosen emoji or letters, else the name's first letter.
    var mark: String { settings.icon.isEmpty ? String(name.prefix(1)).uppercased() : settings.icon }
}

struct WorkspaceEntry: Identifiable, Equatable {
    let id: String
    var projectId: String
    var title: String
    var branch: String
    var base: String
    var path: String
    /// The buddy working on it ("" when none).
    var buddy: String
    var createdAt: Date
    var archived: Bool
    /// True: the agent works in the project folder itself, on its current branch (no worktree).
    var local = false
    /// The workspace whose agent started this one as a helper (nil: you started it).
    var parent: String? = nil
}

struct FileChangeEntry: Identifiable, Equatable {
    var id: String { path }
    let path: String
    /// added, modified, deleted, renamed, untracked
    let status: String
    let additions: Int
    let deletions: Int
    /// Some of it is in the index (will be committed) / some of it is not.
    var staged = false
    var unstaged = true

    var letter: String {
        switch status {
        case "added", "untracked": "A"
        case "deleted": "D"
        case "renamed": "R"
        default: "M"
        }
    }
}

struct WorkspaceStatusEntry: Equatable {
    var branch: String
    var head: String
    var files: [FileChangeEntry]
    var additions: Int
    var deletions: Int
    var ahead: Int
    var behind: Int
}

@MainActor
final class WorkspaceStore: ObservableObject {
    static let shared = WorkspaceStore()
    @Published private(set) var projects: [ProjectEntry] = []
    @Published private(set) var workspaces: [WorkspaceEntry] = []
    @Published private(set) var statuses: [String: WorkspaceStatusEntry] = [:]
    @Published private(set) var diffs: [String: [DiffFile]] = [:]
    /// Why the last attempt was refused, in the core's words: shown until the next try.
    @Published var notice: String?
    #if DEBUG
    @Published private(set) var isDemo = false
    #else
    let isDemo = false
    #endif

    func project(_ id: String) -> ProjectEntry? { projects.first { $0.id == id } }
    func workspace(_ id: String) -> WorkspaceEntry? { workspaces.first { $0.id == id } }
    func workspaces(of buddy: String) -> [WorkspaceEntry] { workspaces.filter { $0.buddy == buddy && !$0.archived } }
    func status(_ id: String) -> WorkspaceStatusEntry? { statuses[id] }

    // MARK: asking the core

    func refresh() {
        if isDemo { return }
        CoreLink.shared.listWorkspaces()
    }

    func refreshStatus(_ id: String) {
        if isDemo { return }
        CoreLink.shared.workspaceStatus(id)
    }

    func loadDiff(_ id: String) {
        if isDemo { return }
        CoreLink.shared.workspaceDiff(id)
    }

    func addProject(path: String) {
        notice = nil
        if isDemo {
            let name = (path as NSString).lastPathComponent
            guard !projects.contains(where: { $0.path == path }) else { return }
            projects.append(ProjectEntry(id: name.lowercased(), name: name, path: path, defaultBranch: "main", branches: ["main"]))
            return
        }
        CoreLink.shared.addProject(path: path)
    }

    /// Makes a workspace for `buddy` and answers its id (the real one arrives from the core, so this is the demo's id only).
    @discardableResult
    func create(project: String, title: String, buddy: String, base: String? = nil, local: Bool = false) -> String? {
        notice = nil
        let clean = title.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !clean.isEmpty, let p = self.project(project) else { return nil }
        if isDemo {
            let slug = BuddyStore.slug(clean)
            let id = "ws-demo\(workspaces.count + 1)"
            workspaces.insert(WorkspaceEntry(id: id, projectId: p.id, title: clean, branch: "belay/\(slug)", base: base ?? p.defaultBranch,
                                             path: "\(p.path)/.belay/\(slug)", buddy: buddy, createdAt: Date(), archived: false), at: 0)
            statuses[id] = WorkspaceStatusEntry(branch: "belay/\(slug)", head: "a1b2c3d", files: [], additions: 0, deletions: 0, ahead: 0, behind: 0)
            return id
        }
        CoreLink.shared.createWorkspace(project: p.id, title: clean, buddy: buddy, base: base, local: local)
        return nil
    }

    func saveSettings(_ project: String, _ s: ProjectSettingsEntry) {
        notice = nil
        if isDemo {
            if let i = projects.firstIndex(where: { $0.id == project }) { projects[i].settings = s }
            return
        }
        CoreLink.shared.saveProjectSettings(project, s)
    }

    /// The answer to the approval card for a repository's scripts. `hash: ""` takes the approval back.
    func trustRepoScripts(_ project: String, hash: String) {
        notice = nil
        if isDemo {
            if let i = projects.firstIndex(where: { $0.id == project }) { projects[i].repo.approved = !hash.isEmpty }
            return
        }
        CoreLink.shared.trustProject(project, hash: hash)
    }

    func commit(_ id: String, message: String, onlyStaged: Bool = false, then: String? = nil) {
        notice = nil
        if isDemo {
            guard var s = statuses[id], !s.files.isEmpty else { return }
            s.files = []; s.additions = 0; s.deletions = 0; s.ahead += 1
            statuses[id] = s; diffs[id] = []
            return
        }
        CoreLink.shared.commitWorkspace(id, message: message, onlyStaged: onlyStaged, then: then)
    }

    /// belayd keeps the title and tells every window, so the sidebar, the tabs and the chat header read the same words.
    func rename(_ id: String, _ title: String) {
        if isDemo { if let i = workspaces.firstIndex(where: { $0.id == id }) { workspaces[i].title = title } }
        else { CoreLink.shared.renameWorkspace(id, title) }
    }

    func archive(_ id: String) {
        if isDemo { if let i = workspaces.firstIndex(where: { $0.id == id }) { workspaces[i].archived = true } }
        else { CoreLink.shared.archiveWorkspace(id) }
    }

    // MARK: following the core

    private var cancellables: [AnyCancellable] = []

    func attach(_ core: CoreLink) {
        cancellables.append(core.$workspaceState.sink { [weak self] st in
            guard let self, !self.isDemo, let st else { return }
            self.projects = st.projects
            self.workspaces = st.workspaces
            ThreadTitles.migrate(st.workspaces) { core.renameWorkspace($0, $1) }
        })
        cancellables.append(core.$workspaceStatuses.sink { [weak self] map in
            guard let self, !self.isDemo else { return }
            self.statuses = map
        })
        cancellables.append(core.$workspaceDiffs.sink { [weak self] map in
            guard let self, !self.isDemo else { return }
            self.diffs = map
        })
        cancellables.append(core.$workspaceNotice.sink { [weak self] why in
            guard let self, let why else { return }
            self.notice = why
            core.workspaceNotice = nil
        })
    }

    // MARK: demo

    #if DEBUG
    /// `--buddies-demo`: two projects, workspaces on them with changes, and one settled. In memory only.
    func loadDemo() {
        isDemo = true
        let now = Date()
        projects = [
            ProjectEntry(id: "belay", name: "belay", path: "~/Developer/belay", defaultBranch: "main", branches: ["main", "feat/base-camp", "perf/smooth"],
                         settings: ProjectSettingsEntry(icon: "🧗", setup: "bun install"),
                         repo: RepoConfigEntry(found: true, install: "bun install", setup: "cp .env.example .env", run: "bun dev", teardown: "docker compose down", ports: [3000], hash: "demo", approved: false)),
            ProjectEntry(id: "clarity", name: "clarity", path: "~/Developer/clarity", defaultBranch: "main", branches: ["main"]),
        ]
        workspaces = [
            WorkspaceEntry(id: "ws-theme", projectId: "belay", title: "Move the theme controls into their own tab", branch: "belay/theme-tab", base: "main",
                           path: "~/.belay/worktrees/belay/theme-tab", buddy: "bramble", createdAt: now.addingTimeInterval(-7 * 60), archived: false),
            WorkspaceEntry(id: "ws-flaky", projectId: "belay", title: "Fix the flaky checkout test", branch: "belay/flaky-checkout", base: "main",
                           path: "~/.belay/worktrees/belay/flaky-checkout", buddy: "sprout", createdAt: now.addingTimeInterval(-29 * 60), archived: false),
            WorkspaceEntry(id: "ws-copy", projectId: "clarity", title: "Onboarding copy pass", branch: "belay/onboarding-copy", base: "main",
                           path: "~/.belay/worktrees/clarity/onboarding-copy", buddy: "willo", createdAt: now.addingTimeInterval(-3 * 3600), archived: false),
            WorkspaceEntry(id: "ws-old", projectId: "clarity", title: "Changelog page", branch: "belay/changelog-page", base: "main",
                           path: "~/.belay/worktrees/clarity/changelog-page", buddy: "willo", createdAt: now.addingTimeInterval(-3 * 86_400), archived: true),
        ]
        statuses = [
            "ws-theme": WorkspaceStatusEntry(branch: "belay/theme-tab", head: "3f9c1de", files: [
                FileChangeEntry(path: "Sources/Belay/Settings/SettingsWindow.swift", status: "modified", additions: 86, deletions: 31),
                FileChangeEntry(path: "Sources/Belay/Settings/AppSettings.swift", status: "modified", additions: 27, deletions: 9),
                FileChangeEntry(path: "Sources/Belay/Settings/ThemeTab.swift", status: "added", additions: 15, deletions: 0),
            ], additions: 128, deletions: 40, ahead: 0, behind: 0),
            "ws-flaky": WorkspaceStatusEntry(branch: "belay/flaky-checkout", head: "9ab41c0", files: [
                FileChangeEntry(path: "src/cart.ts", status: "modified", additions: 9, deletions: 3),
            ], additions: 9, deletions: 3, ahead: 1, behind: 0),
            "ws-copy": WorkspaceStatusEntry(branch: "belay/onboarding-copy", head: "c0ffee1", files: [], additions: 0, deletions: 0, ahead: 2, behind: 0),
            "ws-old": WorkspaceStatusEntry(branch: "belay/changelog-page", head: "77ab9d2", files: [], additions: 0, deletions: 0, ahead: 3, behind: 0),
        ]
        diffs = [
            "ws-theme": DiffLogic.parse("""
            diff --git a/Sources/Belay/Settings/SettingsWindow.swift b/Sources/Belay/Settings/SettingsWindow.swift
            index 4e1a2b3..9c8d7f6 100644
            --- a/Sources/Belay/Settings/SettingsWindow.swift
            +++ b/Sources/Belay/Settings/SettingsWindow.swift
            @@ -14,7 +14,8 @@ enum SettingsTab: String, CaseIterable, Identifiable {
                 case general = "General", widgets = "Widgets", appearance = "Appearance", agents = "Agents", about = "About"
            +    case theme = "Theme"
                 var id: String { rawValue }
                 var symbol: String {
                     switch self {
            -        case .appearance: "paintbrush"
            +        case .appearance: "slider.horizontal.3"
            +        case .theme: "paintbrush"
                     case .general: "gearshape"
            """),
            "ws-flaky": DiffLogic.parse("""
            diff --git a/src/cart.ts b/src/cart.ts
            index 1a2b3c4..5d6e7f8 100644
            --- a/src/cart.ts
            +++ b/src/cart.ts
            @@ -41,6 +41,9 @@ export function reduce(state: Cart, action: Action): Cart {
               switch (action.type) {
                 case "add": {
            -      state.items.push(action.item);
            -      return state;
            +      const items = [...state.items, action.item];
            +      return { ...state, items };
                 }
            """),
        ]
    }
    #endif
}
