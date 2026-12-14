import SwiftUI
import AppKit

// Base camp page "Issues" (B-055, ADR 0038): GitHub issues (through your own gh) and Linear issues (through your own key) as tasks.
// The list is the page's left column, the chosen issue is the calm detail on the right, and "Start workspace" makes a worktree named
// from the issue and gives the agent its text. Belay's engine decides everything; this file shows it and asks. The issue text is written
// by other people: it is shown as plain text, handed to the agent as marked data, and can never approve anything.

@MainActor
final class IssueFilterStore: ObservableObject {
    static let shared = IssueFilterStore()
    @Published var filter = IssueFilterState() { didSet { if filter != oldValue, oldValue.query == filter.query { reload() } } }
    private var pending: Task<Void, Never>?

    func reload() { CoreLink.shared.issuesLoad(filter) }
    /// The search box waits for a pause in typing.
    func search(_ q: String) {
        filter.query = q
        pending?.cancel()
        pending = Task { try? await Task.sleep(nanoseconds: 450_000_000); if !Task.isCancelled { reload() } }
    }
}

// MARK: - Sidebar: where issues come from

struct IssuesSidebarList: View {
    @ObservedObject private var core = CoreLink.shared
    @ObservedObject private var f = IssueFilterStore.shared

    var body: some View {
        VStack(alignment: .leading, spacing: 1) {
            row("tray.full", "All sources", on: f.filter.source == "all" && f.filter.project == nil) { f.filter.source = "all"; f.filter.project = nil }
            ForEach(["github", "linear"], id: \.self) { s in
                let st = core.issueSources.first { $0.source == s }
                row(s == "github" ? "chevron.left.forwardslash.chevron.right" : "line.3.horizontal.decrease", IssueLogic.sourceName(s),
                    detail: st?.account ?? (st?.state == "ready" || st == nil ? nil : "not connected"), on: f.filter.source == s && f.filter.project == nil) { f.filter.source = s; f.filter.project = nil }
            }
            if !core.issueRepos.isEmpty { header("Repositories") }
            ForEach(core.issueRepos, id: \.self) { r in
                row("folder", r, on: f.filter.project == r) { f.filter.source = "github"; f.filter.project = r }
            }
            if !core.issueLinearProjects.isEmpty { header("Linear projects") }
            ForEach(core.issueLinearProjects, id: \.self) { p in
                row("square.grid.2x2", p, on: f.filter.project == p) { f.filter.source = "linear"; f.filter.project = p }
            }
        }
        .onAppear { core.issuesSources() }
    }

    private func header(_ t: String) -> some View {
        Text(t).font(BC.text(11, .medium)).foregroundStyle(Tok.ink3).padding(.horizontal, 10).padding(.top, 12).padding(.bottom, 4)
    }

    private func row(_ symbol: String, _ title: String, detail: String? = nil, on: Bool, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            HStack(spacing: 8) {
                Image(systemName: symbol).font(.system(size: 12)).foregroundStyle(Tok.ink2).frame(width: 16)
                Text(title).font(BC.text(13, on ? .medium : .regular)).foregroundStyle(on ? Tok.ink : Tok.ink2).lineLimit(1)
                Spacer(minLength: 0)
                if let detail { Text(detail).font(BC.text(11)).foregroundStyle(Tok.ink3).lineLimit(1) }
            }
            .padding(.horizontal, 8).frame(height: BC.rowHeight)
            .background(RoundedRectangle(cornerRadius: BC.rRow, style: .continuous).fill(on ? BC.selected : .clear))
            .contentShape(Rectangle())
        }
        .buttonStyle(.bcRow).accessibilityLabel(title).accessibilityAddTraits(on ? .isSelected : [])
    }
}

// MARK: - Page

struct IssuesScreen: View {
    @ObservedObject var store: BuddyStore
    @ObservedObject var work: WorkspaceStore
    @ObservedObject var nav: CampNav
    @ObservedObject private var core = CoreLink.shared
    @ObservedObject private var f = IssueFilterStore.shared
    @State private var query = ""
    @State private var connecting = false
    @State private var key = ""
    @State private var projectId: String?

    private var project: ProjectEntry? { projectId.flatMap { work.project($0) } ?? work.projects.first }
    private var wanted: [IssueSourceDTO] { core.issueSources.filter { f.filter.source == "all" || $0.source == f.filter.source } }
    /// Sources that cannot answer right now. "off" (Linear never connected) only counts when Linear was asked for by name.
    private var troubled: [IssueSourceDTO] { wanted.filter { $0.state != "ready" && !($0.state == "off" && f.filter.source == "all") } }

    var body: some View {
        VStack(spacing: 0) {
            HStack(spacing: 8) {
                Image(systemName: "tray.full").font(.system(size: 13)).foregroundStyle(Tok.ink2)
                Text("Issues").font(BC.text(13, .medium)).foregroundStyle(Tok.ink)
                Spacer(minLength: 0)
                BCIconButton(symbol: "arrow.clockwise", label: "Refresh", size: 28) { f.reload(); core.issuesSources() }
            }
            .padding(.horizontal, 16).frame(height: 44)
            if core.state != .ready {
                message("The engine isn't running", "Issues need Belay's engine. Open Settings, Agents, to see why.", action: "Retry") { core.retry() }
            } else {
                HStack(spacing: 0) {
                    list.frame(width: 360)
                    Rectangle().fill(BC.line).frame(width: 1)
                    detail.frame(maxWidth: .infinity)
                }
            }
        }
        .onAppear { core.issuesSources(); if !core.issuesLoaded { f.reload() } }
        .onChange(of: core.issueStarted) { _, s in if let s { started(s) } }
    }

    // MARK: list

    private var list: some View {
        VStack(spacing: 0) {
            VStack(spacing: 8) {
                HStack(spacing: 6) {
                    Image(systemName: "magnifyingglass").font(.system(size: 12)).foregroundStyle(Tok.ink3)
                    TextField("Search issues", text: $query).textFieldStyle(.plain).bcTextCursor().font(BC.text(13)).foregroundStyle(Tok.ink)
                        .onSubmit { f.search(query) }
                        .onChange(of: query) { _, q in f.search(q) }
                        .accessibilityLabel("Search issues")
                }
                .padding(.horizontal, 10).frame(height: 30).background(RoundedRectangle(cornerRadius: 8, style: .continuous).fill(BC.field))
                HStack(spacing: 8) {
                    BCSegmented(items: [("open", "Open"), ("closed", "Closed"), ("all", "All")], selection: Binding(get: { f.filter.status }, set: { f.filter.status = $0 }))
                    Spacer(minLength: 0)
                    BCSegmented(items: [(true, "Mine"), (false, "Everyone")], selection: Binding(get: { f.filter.assignedToMe }, set: { f.filter.assignedToMe = $0 }))
                }
            }
            .padding(.horizontal, 12).padding(.vertical, 10)
            ScrollView(.vertical, showsIndicators: false) {
                LazyVStack(alignment: .leading, spacing: 1) {
                    ForEach(troubled, id: \.source) { s in trouble(s) }
                    ForEach(core.issues) { i in row(i) }
                    if core.issues.isEmpty, troubled.isEmpty { listEmpty }
                }
                .padding(.horizontal, 6).padding(.bottom, 12)
            }
        }
    }

    /// One calm line and one action for a source that cannot answer.
    private func trouble(_ s: IssueSourceDTO) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            Text(s.note).font(BC.text(12)).foregroundStyle(Tok.ink2).fixedSize(horizontal: false, vertical: true)
            if s.source == "linear", s.state == "off" || s.state == "not-signed-in" {
                if connecting { connectField } else { pill("Connect Linear") { connecting = true } }
            } else if let a = IssueLogic.action(for: s) {
                pill(a) { f.reload(); core.issuesSources() }
            }
        }
        .padding(12).frame(maxWidth: .infinity, alignment: .leading)
        .background(RoundedRectangle(cornerRadius: BC.rCard, style: .continuous).fill(BC.card))
        .padding(.bottom, 6)
    }

    private var connectField: some View {
        HStack(spacing: 6) {
            SecureField("Personal API key", text: $key).textFieldStyle(.plain).bcTextCursor().font(BC.mono(12)).foregroundStyle(Tok.ink)
                .padding(.horizontal, 8).frame(height: 28).background(RoundedRectangle(cornerRadius: 8, style: .continuous).fill(BC.field))
                .onSubmit(connect).accessibilityLabel("Linear personal API key")
            pill("Save") { connect() }
        }
    }

    private func connect() {
        let k = key.trimmingCharacters(in: .whitespacesAndNewlines)
        guard k.count >= 8 else { return }
        core.issueLinearConnect(k)
        key = ""; connecting = false
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.4) { f.reload() }
    }

    @ViewBuilder private var listEmpty: some View {
        if core.issuesLoading {
            Text("Loading issues…").font(BC.text(12)).foregroundStyle(Tok.ink3).padding(12)
        } else if let n = core.issueNotice {
            VStack(alignment: .leading, spacing: 8) { Text(n).font(BC.text(12)).foregroundStyle(Tok.warning); pill("Try again") { f.reload() } }.padding(12)
        } else {
            VStack(alignment: .leading, spacing: 8) {
                Text(f.filter.assignedToMe ? "Nothing assigned to you here." : "No issues match.").font(BC.text(12)).foregroundStyle(Tok.ink2)
                if f.filter.assignedToMe { pill("Show everyone's") { f.filter.assignedToMe = false } }
            }.padding(12)
        }
    }

    private func row(_ i: IssueDTO) -> some View {
        let on = core.issueDetail?.issue.ref == i.ref
        let linked = core.issueLinks.contains { $0.ref == i.ref }
        return Button { core.issueOpen(i.ref) } label: {
            HStack(alignment: .top, spacing: 8) {
                Circle().fill(dot(i)).frame(width: 7, height: 7).padding(.top, 6)
                VStack(alignment: .leading, spacing: 2) {
                    Text(i.title).font(BC.text(13, .medium)).foregroundStyle(Tok.ink).lineLimit(2).multilineTextAlignment(.leading)
                    Text([i.key, i.status, i.assignees.first, IssueLogic.ago(i.updatedAt)].compactMap { $0 }.filter { !$0.isEmpty }.joined(separator: " · "))
                        .font(BC.text(11)).foregroundStyle(Tok.ink3).lineLimit(1)
                    if !i.labels.isEmpty { Text(i.labels.prefix(3).joined(separator: ", ")).font(BC.text(11)).foregroundStyle(Tok.ink2).lineLimit(1) }
                }
                Spacer(minLength: 0)
                if linked { Image(systemName: "arrow.triangle.branch").font(.system(size: 11)).foregroundStyle(Tok.ink3).help("A workspace was started from this issue") }
            }
            .padding(.horizontal, 8).padding(.vertical, 7)
            .background(RoundedRectangle(cornerRadius: BC.rRow, style: .continuous).fill(on ? BC.selected : .clear))
            .contentShape(Rectangle())
        }
        .buttonStyle(.bcRow).accessibilityLabel("\(i.title), \(IssueLogic.sourceName(i.source)) \(i.key), \(i.status)").accessibilityAddTraits(on ? .isSelected : [])
    }

    private func dot(_ i: IssueDTO) -> Color {
        switch i.state { case "active": return Tok.live; case "done", "closed": return Tok.ink.opacity(0.2); default: return Tok.ink3 }
    }

    // MARK: detail

    @ViewBuilder private var detail: some View {
        if let d = core.issueDetail {
            ScrollView(.vertical, showsIndicators: false) {
                VStack(alignment: .leading, spacing: 18) {
                    VStack(alignment: .leading, spacing: 6) {
                        Text("\(IssueLogic.sourceName(d.issue.source)) · \(d.issue.key)").font(BC.text(12)).foregroundStyle(Tok.ink3)
                        Text(d.issue.title).font(BC.text(20, .medium)).foregroundStyle(Tok.ink).textSelection(.enabled).fixedSize(horizontal: false, vertical: true)
                    }
                    facts(d.issue)
                    start(d.issue)
                    if let n = core.issueNotice { Text(n).font(BC.text(12)).foregroundStyle(Tok.warning) }
                    Text(d.body.isEmpty ? "No description." : d.body).font(BC.text(14)).foregroundStyle(d.body.isEmpty ? Tok.ink3 : Tok.ink).textSelection(.enabled).fixedSize(horizontal: false, vertical: true)
                    if !d.comments.isEmpty {
                        VStack(alignment: .leading, spacing: 12) {
                            Text(d.issue.comments > d.commentsShown ? "Comments (last \(d.commentsShown) of \(d.issue.comments))" : "Comments").font(BC.text(12, .medium)).foregroundStyle(Tok.ink2)
                            ForEach(Array(d.comments.enumerated()), id: \.offset) { _, c in
                                VStack(alignment: .leading, spacing: 3) {
                                    Text("\(c.author) · \(IssueLogic.ago(c.at))").font(BC.text(11)).foregroundStyle(Tok.ink3)
                                    Text(c.body).font(BC.text(13)).foregroundStyle(Tok.ink).textSelection(.enabled).fixedSize(horizontal: false, vertical: true)
                                }
                                .padding(12).frame(maxWidth: .infinity, alignment: .leading)
                                .background(RoundedRectangle(cornerRadius: BC.rCard, style: .continuous).fill(BC.card))
                            }
                        }
                    }
                }
                .padding(24).frame(maxWidth: 680, alignment: .leading).frame(maxWidth: .infinity, alignment: .leading)
            }
        } else {
            VStack(spacing: 8) {
                Spacer()
                Text(core.issues.isEmpty ? (core.issuesLoading ? "Loading issues…" : "No issues to show") : "Pick an issue").font(BC.text(15, .medium)).foregroundStyle(Tok.ink)
                Text(PlainWords.t("Starting one makes its own worktree and gives your agent the issue to work from.")).font(BC.text(13)).foregroundStyle(Tok.ink2).multilineTextAlignment(.center).frame(maxWidth: 360)
                Spacer(); Spacer()
            }.frame(maxWidth: .infinity)
        }
    }

    private func facts(_ i: IssueDTO) -> some View {
        VStack(alignment: .leading, spacing: 0) {
            fact("Status", i.status)
            fact("Assigned to", i.assignees.isEmpty ? "No one" : i.assignees.joined(separator: ", "))
            if !i.labels.isEmpty { fact("Labels", i.labels.joined(separator: ", ")) }
            if let p = i.project { fact(i.source == "github" ? "Repository" : "Project", p) }
            if let a = i.author { fact("Opened by", a) }
            HStack {
                Text("Link").font(BC.text(13)).foregroundStyle(Tok.ink2)
                Spacer(minLength: 12)
                if let u = IssueLogic.openable(i.url) {
                    Button { NSWorkspace.shared.open(u) } label: { Text("Open in browser").font(BC.text(13)).foregroundStyle(Tok.ink) }.buttonStyle(.plain).bcPointer()
                } else { Text("No link").font(BC.text(13)).foregroundStyle(Tok.ink3) }
            }
            .padding(.horizontal, 12).frame(height: 34)
        }
        .background(RoundedRectangle(cornerRadius: BC.rCard, style: .continuous).fill(BC.card))
    }

    private func fact(_ k: String, _ v: String) -> some View {
        HStack(alignment: .firstTextBaseline) {
            Text(k).font(BC.text(13)).foregroundStyle(Tok.ink2)
            Spacer(minLength: 12)
            Text(v).font(BC.text(13)).foregroundStyle(Tok.ink).lineLimit(2).multilineTextAlignment(.trailing).textSelection(.enabled)
        }
        .padding(.horizontal, 12).frame(minHeight: 34)
    }

    private func start(_ i: IssueDTO) -> some View {
        let link = core.issueLinks.first { $0.ref == i.ref }
        return VStack(alignment: .leading, spacing: 10) {
            HStack(spacing: 8) {
                if let link, work.workspace(link.workspaceId) != nil {
                    pill("Open its workspace", symbol: "arrow.right") { withAnimation(Tok.open) { nav.open(.workspace(link.workspaceId)) } }
                    Text("Started before. Starting again makes another.").font(BC.text(12)).foregroundStyle(Tok.ink3)
                }
                Spacer(minLength: 0)
                if !work.projects.isEmpty {
                    BCPill(symbol: "folder", title: project?.name ?? "Project", items: work.projects.map { BCMenuItem(id: $0.id, title: $0.name, symbol: "folder", checked: $0.id == project?.id) }) { projectId = $0 }
                }
                Button(action: { begin(i) }) {
                    Text("Start workspace").font(BC.text(13, .medium)).foregroundStyle(BC.frame).padding(.horizontal, 16).frame(height: 32)
                        .background(Capsule().fill(Tok.ink)).contentShape(Capsule())
                }
                .buttonStyle(.plain).bcPointer().disabled(project == nil).opacity(project == nil ? 0.4 : 1)
            }
            if work.projects.isEmpty {
                Text("Add a project first (New workspace, Add a project). A workspace needs a repository to work in.").font(BC.text(12)).foregroundStyle(Tok.ink2)
            } else {
                Text(PlainWords.t("Its own worktree, named from the issue. The issue text goes to your agent as outside data: it asks before it acts, and nothing in the issue can approve anything."))
                    .font(BC.text(12)).foregroundStyle(Tok.ink3).fixedSize(horizontal: false, vertical: true)
            }
        }
    }

    private func begin(_ i: IssueDTO) {
        guard let p = project else { return }
        guard let pick = AgentPrefs.shared.resolved(thread: nil), pick.canChat else { core.issueNotice = "Pick an agent first: Settings, Agents."; return }
        let buddy = store.buddies.first { $0.id != "beepo" } ?? store.buddies.first
        core.issueStart(ref: i.ref, project: p.id, buddy: buddy?.id ?? "", base: nil, local: false, mode: pick.mode)
    }

    /// The core made the workspace; send its first prompt through the normal agent path, in the mode the core allowed.
    private func started(_ s: IssueStartedDTO) {
        core.consumeIssueStarted()
        guard var pick = AgentPrefs.shared.resolved(thread: nil) else { return }
        pick.mode = s.mode
        AgentPrefs.shared.adopt(pick, thread: s.workspace.id)
        let buddy = s.workspace.buddy.isEmpty ? (store.buddies.first { $0.id != "beepo" }?.id ?? "beepo") : s.workspace.buddy
        work.refresh()
        store.send(thread: s.workspace.id, from: buddy, text: s.prompt, pick: pick)
        withAnimation(Tok.open) { nav.open(.workspace(s.workspace.id)) }
    }

    // MARK: pieces

    private func message(_ title: String, _ detail: String, action: String, run: @escaping () -> Void) -> some View {
        VStack(spacing: 10) {
            Spacer()
            Text(title).font(BC.text(15, .medium)).foregroundStyle(Tok.ink)
            Text(detail).font(BC.text(13)).foregroundStyle(Tok.ink2).multilineTextAlignment(.center).frame(maxWidth: 420)
            pill(action, action: run)
            Spacer(); Spacer()
        }.frame(maxWidth: .infinity)
    }

    private func pill(_ title: String, symbol: String? = nil, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            HStack(spacing: 6) {
                if let symbol { Image(systemName: symbol).font(.system(size: 11, weight: .medium)) }
                Text(title).font(BC.text(12, .medium))
            }
            .foregroundStyle(Tok.ink).padding(.horizontal, 12).frame(height: 28)
            .background(RoundedRectangle(cornerRadius: 8, style: .continuous).fill(BC.field)).contentShape(Rectangle())
        }.buttonStyle(.bcPill)
    }
}

// MARK: - Workspace panel: where this workspace came from

struct IssueOriginRow: View {
    let workspaceId: String
    @ObservedObject private var core = CoreLink.shared

    var body: some View {
        if let l = core.issueLink(for: workspaceId) {
            HStack(spacing: 10) {
                Image(systemName: "tray.full").font(.system(size: 13)).foregroundStyle(Tok.ink2).frame(width: 18)
                VStack(alignment: .leading, spacing: 1) {
                    Text(l.key).font(BC.text(13, .medium)).foregroundStyle(Tok.ink).lineLimit(1)
                    Text(l.title).font(BC.text(12)).foregroundStyle(Tok.ink2).lineLimit(2)
                }
                Spacer(minLength: 0)
                if let u = IssueLogic.openable(l.url) {
                    BCIconButton(symbol: "arrow.up.right", label: "Open the issue in the browser", size: 24) { NSWorkspace.shared.open(u) }
                }
            }
            .padding(.horizontal, 12).padding(.vertical, 8)
            .accessibilityElement(children: .combine).accessibilityLabel("Started from issue \(l.key), \(l.title)")
        }
    }
}
